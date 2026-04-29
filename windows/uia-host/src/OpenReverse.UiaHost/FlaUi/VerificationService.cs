using DesktopBroker.Models;
using System.Text.Json.Nodes;

namespace DesktopBroker.FlaUi;

public sealed class VerificationService
{
    private readonly IBrokerAutomationSession session;

    public VerificationService(IBrokerAutomationSession session)
    {
        this.session = session;
    }

    public Task<VerifyPostconditionResult> VerifyAsync(VerifyPostconditionPayload payload, CancellationToken cancellationToken = default)
    {
        if (TryValidateTemplate(payload.ExpectedPostconditionTemplate, out var errorCode, out var errorMessage))
        {
            return Task.FromResult(new VerifyPostconditionResult
            {
                Verified = false,
                VerifiedState = "verification_inconclusive",
                VerificationErrorCode = errorCode,
                Evidence = ["invalid-postcondition-template"],
                Summary = errorMessage ?? "Postcondition template is invalid.",
            });
        }

        if (LooksLikeOverwriteConfirmation(payload.ExpectedCondition))
        {
            var stabilized = session.TryStabilizeWindowContextAfterOverwrite();
            if (stabilized)
            {
                return Task.FromResult(new VerifyPostconditionResult
                {
                    Verified = true,
                    VerifiedState = "verified_true",
                    Evidence = ["overwrite-stabilized"],
                    Summary = "Overwrite confirmation stabilized back to the main document context.",
                });
            }
        }
        else
        {
            session.TryStabilizeWindowContext();
        }
        return session.VerifyPostconditionAsync(payload, cancellationToken);
    }

    private static bool LooksLikeOverwriteConfirmation(string expectedCondition)
    {
        return expectedCondition.Contains("overwrite", StringComparison.OrdinalIgnoreCase) ||
               expectedCondition.Contains("确认另存为", StringComparison.OrdinalIgnoreCase);
    }

    internal static bool TryValidateTemplate(JsonNode? template, out string? errorCode, out string? errorMessage)
    {
        errorCode = null;
        errorMessage = null;

        if (template is null)
        {
            return false;
        }

        if (template is not JsonObject templateObject)
        {
            errorCode = "invalid_postcondition_template";
            errorMessage = "Postcondition template must be a JSON object.";
            return true;
        }

        var type = templateObject["type"]?.GetValue<string?>();
        if (string.IsNullOrWhiteSpace(type))
        {
            errorCode = "missing_template_param";
            errorMessage = "Postcondition template requires a non-empty 'type'.";
            return true;
        }

        switch (type)
        {
            case "window_closed":
                if (templateObject["params"] is not null && templateObject["params"] is not JsonObject)
                {
                    errorCode = "invalid_postcondition_template";
                    errorMessage = "window_closed params must be an object when provided.";
                    return true;
                }

                return false;
            case "selector_present":
            case "selector_absent":
                if (templateObject["params"] is not JsonObject paramsObject)
                {
                    errorCode = "invalid_postcondition_template";
                    errorMessage = "Postcondition template requires an object 'params' field.";
                    return true;
                }

                if (paramsObject["selector"] is not JsonObject)
                {
                    errorCode = "missing_template_param";
                    errorMessage = $"{type} requires params.selector.";
                    return true;
                }

                return false;
            case "title_changed":
                if (templateObject["params"] is not JsonObject titleParamsObject)
                {
                    errorCode = "invalid_postcondition_template";
                    errorMessage = "Postcondition template requires an object 'params' field.";
                    return true;
                }

                var subject = titleParamsObject["subject"]?.GetValue<string?>();
                if (string.IsNullOrWhiteSpace(subject))
                {
                    errorCode = "missing_template_param";
                    errorMessage = "title_changed requires params.subject.";
                    return true;
                }

                if (!string.Equals(subject, "resolved_scope", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(subject, "top_level_target", StringComparison.OrdinalIgnoreCase))
                {
                    errorCode = "invalid_postcondition_template";
                    errorMessage = "title_changed params.subject must be 'resolved_scope' or 'top_level_target'.";
                    return true;
                }

                var matchMode = titleParamsObject["match_mode"]?.GetValue<string?>();
                if (string.IsNullOrWhiteSpace(matchMode))
                {
                    errorCode = "missing_template_param";
                    errorMessage = "title_changed requires params.match_mode.";
                    return true;
                }

                if (!string.Equals(matchMode, "equals", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(matchMode, "contains", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(matchMode, "regex", StringComparison.OrdinalIgnoreCase))
                {
                    errorCode = "invalid_postcondition_template";
                    errorMessage = "title_changed params.match_mode must be 'equals', 'contains', or 'regex'.";
                    return true;
                }

                if (titleParamsObject["value"] is null || string.IsNullOrWhiteSpace(titleParamsObject["value"]?.GetValue<string?>()))
                {
                    errorCode = "missing_template_param";
                    errorMessage = "title_changed requires params.value.";
                    return true;
                }

                return false;
            default:
                errorCode = "invalid_postcondition_template";
                errorMessage = $"Unsupported postcondition template type '{type}'.";
                return true;
        }
    }
}
