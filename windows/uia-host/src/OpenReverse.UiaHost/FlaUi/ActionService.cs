using DesktopBroker.Models;
using System.Text.Json.Nodes;

namespace DesktopBroker.FlaUi;

using System.Text.Json;

public sealed class ActionService
{
    private static readonly HashSet<string> AllowedActionTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "uia_invoke",
        "uia_expand",
        "uia_select",
        "uia_activate_target",
        "bounded_visual_click",
        "bounded_text_input",
        "uia_hotkey",
    };

    private static readonly HashSet<string> BlockedOperationFamilies = new(StringComparer.OrdinalIgnoreCase)
    {
        "power_shell",
        "file_delete",
        "file_overwrite",
        "registry_edit",
        "process_kill",
        "file_move_external",
        "ambiguous_confirmation",
    };

    private readonly IBrokerAutomationSession session;
    private readonly ElementRegistry registry;

    public ActionService(IBrokerAutomationSession session, ElementRegistry registry)
    {
        this.session = session;
        this.registry = registry;
    }

    public async Task<ActionExecutionOutcome> ExecuteAsync(ExecuteActionPayload payload, CancellationToken cancellationToken = default)
    {
        var policyFailure = GetPolicyFailureReason(payload);

        if (policyFailure is not null)
        {
            return Refused(policyFailure);
        }

        if (VerificationService.TryValidateTemplate(payload.ExpectedPostconditionTemplate, out var templateErrorCode, out var templateErrorMessage))
        {
            return Refused(templateErrorMessage!, code: templateErrorCode);
        }

        var logs = new List<BrokerLogEntry>
        {
            ForegroundProof("before_activation", session),
        };

        var target = RequiresGroundedTarget(payload.ActionType) ? registry.Resolve(payload.Target) : null;

        if (string.Equals(payload.ActionType, "bounded_visual_click", StringComparison.OrdinalIgnoreCase) &&
            payload.Target is not null &&
            target is null &&
            payload.Target.Bounds is null)
        {
            return Refused("bounded_visual_click requires visual target bounds when no registry-grounded target is available");
        }

        if (RequiresGroundedTarget(payload.ActionType) &&
            target is null &&
            !AllowsUnboundVisualTarget(payload) &&
            !AllowsGlobalVisualClick(payload))
        {
            return Refused("target could not be grounded through the element registry");
        }

        if (RequiresGroundedTarget(payload.ActionType) && target is not null && !TargetSupportsRequestedAction(target, payload.ActionType))
        {
            return Refused($"target does not advertise requested action: {payload.ActionType}");
        }

        if (!session.IsTargetWindowForeground())
        {
            var activated = session.TryActivateTargetWindow();
            logs.Add(ForegroundProof("after_activation", session));

            if (!activated)
            {
                return Refused("target window is no longer foreground; live action refused", logs);
            }
        }

        var result = await session.ExecuteActionAsync(payload, target, cancellationToken);
        var verification = await VerifyIfRequestedAsync(payload, result, cancellationToken);

        return new ActionExecutionOutcome
        {
            Success = result.Success,
            ExecutionBackend = result.ExecutionBackend,
            RefusalReason = result.FailureReason,
            RefusalCode = result.FailureCode,
            Summary = result.Summary,
            Evidence = result.Evidence,
            Scope = result.Scope,
            Verification = verification ?? result.Verification,
            Logs = logs,
        };
    }

    public string? GetPolicyFailureReason(ExecuteActionPayload payload)
    {
        if (payload.ActionType.Equals("raw_script", StringComparison.OrdinalIgnoreCase) || !string.IsNullOrWhiteSpace(payload.Script))
        {
            return "raw script payloads are refused by the FlaUI action service";
        }

        if (!string.IsNullOrWhiteSpace(payload.OperationFamily) && BlockedOperationFamilies.Contains(payload.OperationFamily))
        {
            return $"destructive helper requests are blocked by default: {payload.OperationFamily}";
        }

        if (!AllowedActionTypes.Contains(payload.ActionType))
        {
            return $"unsupported non-injection action: {payload.ActionType}";
        }

        return null;
    }

    private static bool TargetSupportsRequestedAction(BrokerElementReference target, string actionType)
    {
        return actionType switch
        {
            "uia_invoke" => target.Actions.Contains("click", StringComparer.OrdinalIgnoreCase) ||
                            target.Actions.Contains("invoke", StringComparer.OrdinalIgnoreCase) ||
                            target.Actions.Contains("uia_invoke", StringComparer.OrdinalIgnoreCase),
            "uia_expand" => target.Actions.Contains("expand", StringComparer.OrdinalIgnoreCase) ||
                            target.Actions.Contains("uia_expand", StringComparer.OrdinalIgnoreCase),
            "uia_select" => target.Actions.Contains("select", StringComparer.OrdinalIgnoreCase) ||
                             target.Actions.Contains("uia_select", StringComparer.OrdinalIgnoreCase),
            "uia_activate_target" => target.Actions.Contains("select", StringComparer.OrdinalIgnoreCase) ||
                                      target.Actions.Contains("click", StringComparer.OrdinalIgnoreCase) ||
                                      target.Actions.Contains("invoke", StringComparer.OrdinalIgnoreCase) ||
                                      target.Actions.Contains("uia_invoke", StringComparer.OrdinalIgnoreCase),
            "bounded_visual_click" => target.Actions.Contains("click", StringComparer.OrdinalIgnoreCase) ||
                                       target.Actions.Contains("invoke", StringComparer.OrdinalIgnoreCase) ||
                                       target.Actions.Contains("uia_invoke", StringComparer.OrdinalIgnoreCase),
            "bounded_text_input" => target.Actions.Contains("type", StringComparer.OrdinalIgnoreCase) ||
                                      target.Actions.Contains("text_input", StringComparer.OrdinalIgnoreCase) ||
                                      string.Equals(target.Role, "edit", StringComparison.OrdinalIgnoreCase) ||
                                     string.Equals(target.Role, "document", StringComparison.OrdinalIgnoreCase),
            _ => false,
        };
    }

    private static bool RequiresGroundedTarget(string actionType)
    {
        return !string.Equals(actionType, "uia_hotkey", StringComparison.OrdinalIgnoreCase);
    }

    private static bool AllowsUnboundVisualTarget(ExecuteActionPayload payload)
    {
        return string.Equals(payload.ActionType, "bounded_visual_click", StringComparison.OrdinalIgnoreCase)
               && payload.Target?.Bounds is not null;
    }

    private static bool AllowsGlobalVisualClick(ExecuteActionPayload payload)
    {
        return string.Equals(payload.ActionType, "bounded_visual_click", StringComparison.OrdinalIgnoreCase)
               && payload.Target is null;
    }

    private async Task<OpenReverseVerificationResult?> VerifyIfRequestedAsync(
        ExecuteActionPayload payload,
        BrokerActionExecution actionResult,
        CancellationToken cancellationToken)
    {
        if (!actionResult.Success)
        {
            return actionResult.Verification;
        }

        if (string.IsNullOrWhiteSpace(payload.ExpectedPostcondition) &&
            payload.ExpectedPostconditionTemplate is null)
        {
            return actionResult.Verification;
        }

        var verificationService = new VerificationService(session);
        var verificationResult = await verificationService.VerifyAsync(new VerifyPostconditionPayload
        {
            ExpectedCondition = payload.ExpectedPostcondition ?? string.Empty,
            ExpectedPostconditionTemplate = payload.ExpectedPostconditionTemplate,
            Target = payload.Target,
        }, cancellationToken);

        return new OpenReverseVerificationResult
        {
            Verified = verificationResult.VerifiedState ?? (verificationResult.Verified ? "verified_true" : "verified_false"),
            VerificationErrorCode = verificationResult.VerificationErrorCode,
            TopLevelTargetHwnd = verificationResult.TopLevelTargetHwnd,
            TopLevelTargetTitle = verificationResult.TopLevelTargetTitle,
            TopLevelTargetPid = verificationResult.TopLevelTargetPid,
            TopLevelTargetProcessName = verificationResult.TopLevelTargetProcessName,
        };
    }

    private static ActionExecutionOutcome Refused(string reason, IReadOnlyList<BrokerLogEntry>? logs = null, string? code = null)
    {
        return new ActionExecutionOutcome
        {
            Success = false,
            ExecutionBackend = "native_adapter",
            RefusalReason = reason,
            RefusalCode = code,
            Logs = logs ?? [],
        };
    }

    private static BrokerLogEntry ForegroundProof(string phase, IBrokerAutomationSession session)
    {
        return new BrokerLogEntry
        {
            Kind = "foreground-proof",
            Message = JsonSerializer.Serialize(new
            {
                phase,
                proof = session.GetForegroundProofSnapshot(),
            }),
        };
    }
}

public sealed class ActionExecutionOutcome
{
    public bool Success { get; init; }

    public string ExecutionBackend { get; init; } = "native_adapter";

    public string? RefusalReason { get; init; }

    public string? RefusalCode { get; init; }

    public string? Summary { get; init; }

    public IReadOnlyList<string> Evidence { get; init; } = [];

    public OpenReverseResolvedScopeResult? Scope { get; init; }

    public OpenReverseVerificationResult? Verification { get; init; }

    public IReadOnlyList<BrokerLogEntry> Logs { get; init; } = [];
}
