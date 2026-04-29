using DesktopBroker.FlaUi;
using DesktopBroker.Models;

namespace DesktopBroker;

public sealed class BrokerRequestHandler
{
    private readonly IBrokerAutomationSessionRegistry sessionRegistry;

    public BrokerRequestHandler()
        : this(new FixedBrokerAutomationSessionRegistry(new NoOpAutomationSession()))
    {
    }

    public BrokerRequestHandler(IBrokerAutomationSession session)
        : this(new FixedBrokerAutomationSessionRegistry(session))
    {
    }

    public BrokerRequestHandler(IBrokerAutomationSessionRegistry sessionRegistry)
    {
        this.sessionRegistry = sessionRegistry;
    }

    public async Task<OpenReverseHostResponseEnvelope> HandleAsync(OpenReverseHostRequestEnvelope request, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var startedAt = DateTimeOffset.UtcNow;
        var safetyEvent = ValidatePolicy(request);

        if (safetyEvent.Decision != "allowed")
        {
            return BuildResponse(request.RequestId, "blocked", startedAt, safetyEvent, [], null, null);
        }

        try
        {
            var session = sessionRegistry.GetSession(request.SessionId);
            return request.Action.Kind switch
            {
                "focus_window" => await HandleFocusWindowAsync(request, startedAt, safetyEvent, cancellationToken, session),
                "screenshot" => await HandleScreenshotAsync(request, startedAt, safetyEvent, cancellationToken, session),
                "enumerate_controls" => await HandleEnumerateControlsAsync(request, startedAt, safetyEvent, cancellationToken, session),
                "verify_postcondition" => await HandleVerifyPostconditionAsync(request, startedAt, safetyEvent, cancellationToken, session),
                "hotkey" => await HandleHotkeyAsync(request, startedAt, safetyEvent, cancellationToken, session),
                "type" => await HandleTypeAsync(request, startedAt, safetyEvent, cancellationToken, session),
                "uia_invoke" => await HandleExecuteUiActionAsync(request, startedAt, safetyEvent, "uia_invoke", cancellationToken, session),
                "uia_expand" => await HandleExecuteUiActionAsync(request, startedAt, safetyEvent, "uia_expand", cancellationToken, session),
                "uia_select" => await HandleExecuteUiActionAsync(request, startedAt, safetyEvent, "uia_select", cancellationToken, session),
                "uia_activate_target" => await HandleExecuteUiActionAsync(request, startedAt, safetyEvent, "uia_activate_target", cancellationToken, session),
                "bounded_visual_click" => await HandleExecuteUiActionAsync(request, startedAt, safetyEvent, "bounded_visual_click", cancellationToken, session),
                "bounded_text_input" => await HandleExecuteUiActionAsync(request, startedAt, safetyEvent, "bounded_text_input", cancellationToken, session),
                "uia_wait_window" => await HandleWaitWindowAsync(request, startedAt, safetyEvent, cancellationToken, session),
                "uia_set_value" => await HandleSetValueAsync(request, startedAt, safetyEvent, cancellationToken, session),
                "uia_get_value" => await HandleGetValueAsync(request, startedAt, safetyEvent, cancellationToken, session),
                _ => BuildResponse(
                    request.RequestId,
                    "blocked",
                    startedAt,
                    new OpenReverseHostSafetyEvent
                    {
                        Decision = "blocked",
                        Reason = $"Action kind '{request.Action.Kind}' is not allowed.",
                        PolicyRefs = ["allowed-action-set"]
                    },
                    [],
                    null,
                    new OpenReverseHostError
                    {
                        Code = "unsupported_action",
                        Message = $"Action kind '{request.Action.Kind}' is not allowed."
                    })
            };
        }
        catch (Exception exception)
        {
            return BuildResponse(
                request.RequestId,
                "failed",
                startedAt,
                new OpenReverseHostSafetyEvent
                {
                    Decision = "review_required",
                    Reason = exception.Message,
                    PolicyRefs = ["broker-error"]
                },
                [],
                null,
                new OpenReverseHostError
                {
                    Code = "broker_action_failed",
                    Message = exception.Message
                });
        }
    }

    private OpenReverseHostSafetyEvent ValidatePolicy(OpenReverseHostRequestEnvelope request)
    {
        if (request.PolicyContext.RequiresHumanReview)
        {
            return new OpenReverseHostSafetyEvent
            {
                Decision = "review_required",
                Reason = "Action is marked as requiring human review.",
                PolicyRefs = ["human-review"]
            };
        }

        if (request.Action.Kind == "type" && request.Action.Text is { Length: > 200 })
        {
            return new OpenReverseHostSafetyEvent
            {
                Decision = "blocked",
                Reason = "Type action exceeds the bounded text length.",
                PolicyRefs = ["bounded-type"]
            };
        }

        return new OpenReverseHostSafetyEvent
        {
            Decision = "allowed",
            Reason = "Action passed the bounded broker policy checks.",
            PolicyRefs = ["allowed-action-set", "bounded-broker"]
        };
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleFocusWindowAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        var focusSession = session as IOpenReverseUiaSession ?? throw new InvalidOperationException("UIA focus support is unavailable.");
        var result = await focusSession.FocusWindowAsync(targetWindow, cancellationToken);
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();

        return BuildResponse(request.RequestId, "executed", startedAt, safetyEvent, [], WithInteractionEvidence(new OpenReverseHostStateHandle
        {
            WindowRef = result.WindowRef,
            StateLabel = "focus-complete",
            EvidenceRefs = [],
            TargetResolved = result.TargetResolved,
            TargetActivated = result.TargetActivated,
            ActualProcessName = result.ActualProcessName,
            ActualWindowTitle = result.ActualWindowTitle,
        }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter), null);
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleScreenshotAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        var capture = await session.CaptureWindowAsync(targetWindow, cancellationToken);
        var screenshotRef = capture.ScreenshotId;
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();

        var stateHandle = WithInteractionEvidence(new OpenReverseHostStateHandle
        {
            ScreenshotRef = screenshotRef,
            WindowRef = capture.WindowId,
            StateLabel = "captured",
            EvidenceRefs = [screenshotRef],
            TargetResolved = true,
            ScopeUsed = request.Action.Scope ?? "window",
            ActualProcessName = capture.ProcessName,
            ActualWindowTitle = capture.Title,
            VerifiedState = "not_checked",
            VerificationErrorCode = null,
        }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter);
        if (session is IOpenReverseScopeAwareSession scopeAwareSession)
        {
            ApplyScopeContract(stateHandle, capture.Scope ?? scopeAwareSession.GetCurrentResolvedScope());
        }

        return BuildResponse(request.RequestId, "executed", startedAt, safetyEvent, [
            new OpenReverseHostArtifact
            {
                Kind = "screenshot",
                MimeType = "image/png",
                Ref = screenshotRef,
            }
        ], stateHandle, null);
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleEnumerateControlsAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        var nodes = await session.EnumerateControlsAsync(targetWindow, cancellationToken);
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();
        var stateHandle = WithInteractionEvidence(new OpenReverseHostStateHandle
        {
            StateLabel = "enumerated",
            Nodes = nodes,
            RawArtifactId = $"registry:{targetWindow.ProcessName ?? targetWindow.Title ?? "window"}",
            TreeConfidence = nodes.Count > 0 ? 1 : 0,
            VerifiedState = "not_checked",
            VerificationErrorCode = null,
        }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter);
        if (session is IOpenReverseScopeAwareSession scopeAwareSession)
        {
            ApplyScopeContract(stateHandle, scopeAwareSession.GetCurrentResolvedScope());
        }

        return BuildResponse(request.RequestId, "executed", startedAt, safetyEvent, [], stateHandle, null);
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleVerifyPostconditionAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var verificationService = new VerificationService(session);
        var result = await verificationService.VerifyAsync(new VerifyPostconditionPayload
        {
            ExpectedCondition = request.Action.ExpectedCondition ?? string.Empty,
            ExpectedPostconditionTemplate = request.Action.ExpectedPostconditionTemplate,
            Target = ToTargetSelector(request.Action.ControlTarget),
        }, cancellationToken);
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();

        var status = result.VerificationErrorCode is "invalid_postcondition_template" or "missing_template_param"
            ? "failed"
            : "executed";

        var stateHandle = WithInteractionEvidence(new OpenReverseHostStateHandle
        {
            Verified = result.Verified,
            VerifiedState = result.VerifiedState ?? (result.Verified ? "verified_true" : "verified_false"),
            VerificationErrorCode = result.VerificationErrorCode,
            TopLevelTargetHwnd = result.TopLevelTargetHwnd,
            TopLevelTargetTitle = result.TopLevelTargetTitle,
            TopLevelTargetPid = result.TopLevelTargetPid,
            TopLevelTargetProcessName = result.TopLevelTargetProcessName,
            Evidence = result.Evidence,
            Summary = result.Summary,
        }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter);
        if (session is IOpenReverseScopeAwareSession scopeAwareSession)
        {
            ApplyScopeContract(stateHandle, scopeAwareSession.GetCurrentResolvedScope());
        }

        return BuildResponse(request.RequestId, status, startedAt, safetyEvent, [], stateHandle, status == "failed"
            ? new OpenReverseHostError
            {
                Code = result.VerificationErrorCode,
                Message = result.Summary,
            }
            : null);
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleHotkeyAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var scopeAwareSession = session as IOpenReverseScopeAwareSession;
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        var preActionScope = scopeAwareSession?.GetCurrentResolvedScope();
        var payload = new ExecuteActionPayload
        {
            ActionType = "uia_hotkey",
            OperationFamily = "uia_hotkey",
            Hotkey = request.Action.Keys?.ToArray(),
            ExpectedPostcondition = request.Action.ExpectedCondition,
            ExpectedPostconditionTemplate = request.Action.ExpectedPostconditionTemplate,
        };

        _ = await session.CaptureWindowAsync(targetWindow, cancellationToken);
        if (!session.IsTargetWindowForeground())
        {
            var activated = session.TryActivateTargetWindow();
            var foregroundAfterActivation = session.GetForegroundStateSnapshot();
            var focusedAfterActivation = session.GetFocusedElementStateSnapshot();

            if (!activated)
            {
                var blockedState = WithInteractionEvidence(new OpenReverseHostStateHandle
                {
                    StateLabel = "keyboard-action-complete",
                    WindowRef = targetWindow.ProcessName,
                    TargetResolved = false,
                    TargetActivated = false,
                    ActualProcessName = targetWindow.ProcessName,
                    ActualWindowTitle = targetWindow.Title,
                    Summary = "target window is no longer foreground; live action refused",
                }, foregroundBefore, foregroundAfterActivation, focusedBefore, focusedAfterActivation);

                if (session is IOpenReverseScopeAwareSession blockedScopeAwareSession)
                {
                    ApplyScopeContract(blockedState, blockedScopeAwareSession.GetCurrentResolvedScope());
                }

                return BuildResponse(request.RequestId, "failed", startedAt, safetyEvent, [], blockedState, new OpenReverseHostError
                {
                    Code = "target_window_not_foreground",
                    Message = "target window is no longer foreground; live action refused",
                });
            }
        }

        var actionService = new ActionService(session, new ElementRegistry());
        var result = await actionService.ExecuteAsync(payload, cancellationToken);
        var scope = PreferPreActionScopeForTemplateContractFailure(
            result.RefusalCode,
            preActionScope,
            scopeAwareSession?.GetCurrentResolvedScope() ?? result.Scope);
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();
        return ToExecutionResponse(request, startedAt, safetyEvent, new BrokerActionExecution
        {
            Success = result.Success,
            ExecutionBackend = result.ExecutionBackend,
            FailureReason = result.RefusalReason,
            FailureCode = result.RefusalCode,
            Summary = result.Summary,
            Evidence = result.Evidence,
            Scope = scope,
            Verification = result.Verification,
        }, WithInteractionEvidence(new OpenReverseHostStateHandle
        {
            StateLabel = "keyboard-action-complete",
            WindowRef = targetWindow.ProcessName,
            TargetResolved = true,
            TargetActivated = result.Success,
            ActualProcessName = targetWindow.ProcessName,
            ActualWindowTitle = targetWindow.Title,
        }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter));
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleExecuteUiActionAsync(
        OpenReverseHostRequestEnvelope request,
        DateTimeOffset startedAt,
        OpenReverseHostSafetyEvent safetyEvent,
        string actionType,
        CancellationToken cancellationToken,
        IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var scopeAwareSession = session as IOpenReverseScopeAwareSession;
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        var preActionScope = scopeAwareSession?.GetCurrentResolvedScope();
        var payload = new ExecuteActionPayload
        {
            ActionType = actionType,
            OperationFamily = actionType,
            Target = ToTargetSelector(request.Action.ControlTarget),
            Text = request.Action.Text,
            Hotkey = request.Action.Keys?.ToArray(),
            ExpectedPostcondition = request.Action.ExpectedCondition,
            ExpectedPostconditionTemplate = request.Action.ExpectedPostconditionTemplate,
        };

        _ = await session.CaptureWindowAsync(targetWindow, cancellationToken);
        if (!session.IsTargetWindowForeground())
        {
            var activated = session.TryActivateTargetWindow();
            var foregroundAfterActivation = session.GetForegroundStateSnapshot();
            var focusedAfterActivation = session.GetFocusedElementStateSnapshot();

            if (!activated)
            {
                var blockedState = WithInteractionEvidence(new OpenReverseHostStateHandle
                {
                    StateLabel = actionType,
                    WindowRef = targetWindow.ProcessName,
                    TargetResolved = false,
                    TargetActivated = false,
                    ActualProcessName = targetWindow.ProcessName,
                    ActualWindowTitle = targetWindow.Title,
                    Summary = "target window is no longer foreground; live action refused",
                }, foregroundBefore, foregroundAfterActivation, focusedBefore, focusedAfterActivation);

                if (session is IOpenReverseScopeAwareSession blockedScopeAwareSession)
                {
                    ApplyScopeContract(blockedState, blockedScopeAwareSession.GetCurrentResolvedScope());
                }

                return BuildResponse(request.RequestId, "failed", startedAt, safetyEvent, [], blockedState, new OpenReverseHostError
                {
                    Code = "target_window_not_foreground",
                    Message = "target window is no longer foreground; live action refused",
                });
            }
        }

        var execution = await session.ExecuteActionAsync(payload, null, cancellationToken);
        var verification = execution.Verification ?? await VerifyActionPostconditionIfRequested(session, request, payload, execution.Success, cancellationToken);
        var scope = PreferPreActionScopeForTemplateContractFailure(
            execution.FailureCode,
            preActionScope,
            scopeAwareSession?.GetCurrentResolvedScope() ?? execution.Scope);
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();
        return ToExecutionResponse(request, startedAt, safetyEvent, new BrokerActionExecution
        {
            Success = execution.Success,
            ExecutionBackend = execution.ExecutionBackend,
            FailureReason = execution.FailureReason,
            FailureCode = execution.FailureCode,
            Summary = execution.Summary,
            Evidence = execution.Evidence,
            Scope = scope,
            Verification = verification,
        }, WithInteractionEvidence(new OpenReverseHostStateHandle
        {
            StateLabel = actionType,
            WindowRef = targetWindow.ProcessName,
            TargetResolved = execution.Success,
            TargetActivated = execution.Success,
            ActualProcessName = targetWindow.ProcessName,
            ActualWindowTitle = targetWindow.Title,
        }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter));
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleTypeAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        if (session is IOpenReverseUiaSession focusSession)
        {
            await focusSession.TypeTextAsync(targetWindow, request.Action.Text ?? string.Empty, cancellationToken);
            var foregroundAfter = session.GetForegroundStateSnapshot();
            var focusedAfter = session.GetFocusedElementStateSnapshot();
            return BuildResponse(request.RequestId, "executed", startedAt, safetyEvent, [], WithInteractionEvidence(new OpenReverseHostStateHandle
            {
                StateLabel = "keyboard-action-complete",
                WindowRef = targetWindow.ProcessName,
                TargetResolved = true,
                TargetActivated = true,
                ActualProcessName = targetWindow.ProcessName,
            }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter), null);
        }

        var payload = new ExecuteActionPayload
        {
            ActionType = "bounded_text_input",
            Text = request.Action.Text,
        };
        var result = await session.ExecuteActionAsync(payload, null, cancellationToken);
        var foregroundAfterFallback = session.GetForegroundStateSnapshot();
        var focusedAfterFallback = session.GetFocusedElementStateSnapshot();
        return ToExecutionResponse(request, startedAt, safetyEvent, result, WithInteractionEvidence(new OpenReverseHostStateHandle
        {
            StateLabel = "keyboard-action-complete",
            WindowRef = targetWindow.ProcessName,
            TargetResolved = true,
            TargetActivated = true,
            ActualProcessName = targetWindow.ProcessName,
        }, foregroundBefore, foregroundAfterFallback, focusedBefore, focusedAfterFallback));
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleWaitWindowAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        var selector = ToTargetSelector(request.Action.ControlTarget);
        var waitSession = session as IOpenReverseUiaSession ?? throw new InvalidOperationException("UIA wait support is unavailable.");
        var result = await waitSession.WaitForWindowAsync(targetWindow, selector, request.Action.ControlTarget?.TimeoutMs ?? 3000, cancellationToken);
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();

        if (!result.TargetResolved)
        {
            var stateHandle = WithInteractionEvidence(new OpenReverseHostStateHandle
            {
                StateLabel = "uia-wait-window-timeout",
                WindowRef = result.WindowRef,
                TargetResolved = false,
                ActualProcessName = result.ActualProcessName,
                ActualWindowTitle = result.ActualWindowTitle,
                Summary = result.Summary,
                Evidence = result.Evidence,
            }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter);
            ApplyScopeContract(stateHandle, result.Scope);
            ApplyVerificationContract(stateHandle, result.Verification);

            return BuildResponse(request.RequestId, "failed", startedAt, safetyEvent, [], stateHandle, new OpenReverseHostError
            {
                Code = result.Scope?.ResolutionErrorCode ?? "uia_wait_window_timeout",
                Message = result.Scope?.ResolutionErrorCode == "stale_scope"
                    ? "The resolved UIA scope is stale and was cleared before the requested window could be grounded."
                    : "UIA wait window timed out before the requested modal/root could be grounded."
            });
        }

        var successStateHandle = WithInteractionEvidence(new OpenReverseHostStateHandle
            {
                StateLabel = "uia-wait-window-complete",
                WindowRef = result.WindowRef,
                TargetResolved = true,
                ActualProcessName = result.ActualProcessName,
                ActualWindowTitle = result.ActualWindowTitle,
                Summary = result.Summary,
                Evidence = result.Evidence,
            }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter);
        ApplyScopeContract(successStateHandle, result.Scope);
        ApplyVerificationContract(successStateHandle, result.Verification);

        return BuildResponse(request.RequestId, "executed", startedAt, safetyEvent, [], successStateHandle, null);
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleSetValueAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        var selector = ToTargetSelector(request.Action.ControlTarget);
        var setSession = session as IOpenReverseUiaSession ?? throw new InvalidOperationException("UIA set value support is unavailable.");
        var result = await setSession.SetControlValueAsync(targetWindow, selector, request.Action.Text ?? string.Empty, cancellationToken);
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();

        if (!result.TargetResolved)
        {
            var stateHandle = WithInteractionEvidence(new OpenReverseHostStateHandle
            {
                StateLabel = "uia-set-value-missed",
                WindowRef = result.WindowRef,
                TargetResolved = false,
                ActualProcessName = result.ActualProcessName,
                ActualWindowTitle = result.ActualWindowTitle,
                ExpectedValue = result.ExpectedValue,
                MatchedAutomationId = result.MatchedAutomationId,
                MatchedName = result.MatchedName,
                MatchedControlType = result.MatchedControlType,
                Summary = result.Summary,
                Evidence = result.Evidence,
            }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter);
            ApplyScopeContract(stateHandle, result.Scope);
            ApplyVerificationContract(stateHandle, result.Verification);

            return BuildResponse(request.RequestId, "failed", startedAt, safetyEvent, [], stateHandle, new OpenReverseHostError
            {
                Code = result.Scope?.ResolutionErrorCode ?? "uia_element_not_found",
                Message = result.Scope?.ResolutionErrorCode == "stale_scope"
                    ? "The resolved UIA scope is stale and was cleared before the requested element could be matched."
                    : "No UIA element matched the requested selector within the grounded modal/root scope."
            });
        }

        return BuildResponse(request.RequestId, "executed", startedAt, safetyEvent, [], WithInteractionEvidence(ToStateHandle("uia-set-value-complete", result), foregroundBefore, foregroundAfter, focusedBefore, focusedAfter), null);
    }

    private async Task<OpenReverseHostResponseEnvelope> HandleGetValueAsync(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, CancellationToken cancellationToken, IBrokerAutomationSession? resolvedSession = null)
    {
        var session = resolvedSession ?? sessionRegistry.GetSession(request.SessionId);
        var foregroundBefore = session.GetForegroundStateSnapshot();
        var focusedBefore = session.GetFocusedElementStateSnapshot();
        var targetWindow = ResolveTargetWindow(request);
        var selector = ToTargetSelector(request.Action.ControlTarget);
        var getSession = session as IOpenReverseUiaSession ?? throw new InvalidOperationException("UIA get value support is unavailable.");
        var result = await getSession.GetControlValueAsync(targetWindow, selector, cancellationToken);
        var foregroundAfter = session.GetForegroundStateSnapshot();
        var focusedAfter = session.GetFocusedElementStateSnapshot();

        if (!result.TargetResolved)
        {
            var failureStateHandle = WithInteractionEvidence(new OpenReverseHostStateHandle
            {
                StateLabel = "uia-get-value-missed",
                WindowRef = result.WindowRef,
                TargetResolved = false,
                ActualProcessName = result.ActualProcessName,
                ActualWindowTitle = result.ActualWindowTitle,
                MatchedAutomationId = result.MatchedAutomationId,
                MatchedName = result.MatchedName,
                MatchedControlType = result.MatchedControlType,
                Summary = result.Summary,
                Evidence = result.Evidence,
            }, foregroundBefore, foregroundAfter, focusedBefore, focusedAfter);
            ApplyScopeContract(failureStateHandle, result.Scope);
            ApplyVerificationContract(failureStateHandle, result.Verification);

            return BuildResponse(request.RequestId, "failed", startedAt, safetyEvent, [], failureStateHandle, new OpenReverseHostError
            {
                Code = result.Scope?.ResolutionErrorCode ?? "uia_element_not_found",
                Message = result.Scope?.ResolutionErrorCode == "stale_scope"
                    ? "The resolved UIA scope is stale and was cleared before the requested element could be matched."
                    : "No UIA element matched the requested selector within the grounded modal/root scope."
            });
        }

        var stateHandle = WithInteractionEvidence(ToStateHandle("uia-get-value-complete", result), foregroundBefore, foregroundAfter, focusedBefore, focusedAfter);
        if (request.ExpectedState is not null && request.ExpectedState.TryGetValue("expectedValue", out var expectedValue))
        {
            stateHandle.ExpectedValue = expectedValue?.ToString();
        }

        return BuildResponse(request.RequestId, "executed", startedAt, safetyEvent, [], stateHandle, null);
    }

    private static OpenReverseHostResponseEnvelope ToExecutionResponse(OpenReverseHostRequestEnvelope request, DateTimeOffset startedAt, OpenReverseHostSafetyEvent safetyEvent, BrokerActionExecution result, OpenReverseHostStateHandle stateHandle)
    {
        stateHandle.Summary = result.Summary;
        stateHandle.Evidence = result.Evidence;
        ApplyScopeContract(stateHandle, result.Scope);
        ApplyVerificationContract(stateHandle, result.Verification);
        if (stateHandle.VerifiedState is null && !string.IsNullOrWhiteSpace(stateHandle.ResolvedScopeId))
        {
            stateHandle.VerifiedState = "not_checked";
        }

        return BuildResponse(
            request.RequestId,
            result.Success ? "executed" : "failed",
            startedAt,
            safetyEvent,
            [],
            stateHandle,
            result.Success ? null : new OpenReverseHostError
            {
                Code = result.FailureCode ?? "uia_execution_failed",
                Message = result.FailureReason
            });
    }

    private static OpenReverseHostStateHandle ToStateHandle(string label, OpenReverseValueResult result)
    {
        var stateHandle = new OpenReverseHostStateHandle
        {
            StateLabel = label,
            WindowRef = result.WindowRef,
            TargetResolved = result.TargetResolved,
            ActualProcessName = result.ActualProcessName,
            ActualWindowTitle = result.ActualWindowTitle,
            CurrentValue = result.CurrentValue,
            BeforeValue = result.BeforeValue,
            ExpectedValue = result.ExpectedValue,
            MatchedAutomationId = result.MatchedAutomationId,
            MatchedName = result.MatchedName,
            MatchedControlType = result.MatchedControlType,
            MatchedFrameworkId = result.MatchedFrameworkId,
            MatchedIsEnabled = result.MatchedIsEnabled,
            Summary = result.Summary,
            Evidence = result.Evidence,
        };
        ApplyScopeContract(stateHandle, result.Scope);
        ApplyVerificationContract(stateHandle, result.Verification);
        return stateHandle;
    }

    private static OpenReverseHostResponseEnvelope BuildResponse(
        string requestId,
        string status,
        DateTimeOffset startedAt,
        OpenReverseHostSafetyEvent safetyEvent,
        IReadOnlyList<OpenReverseHostArtifact> artifacts,
        OpenReverseHostStateHandle? stateHandle,
        OpenReverseHostError? error)
    {
        return new OpenReverseHostResponseEnvelope
        {
            RequestId = requestId,
            Status = status,
            StartedAt = startedAt.ToString("O"),
            FinishedAt = DateTimeOffset.UtcNow.ToString("O"),
            Artifacts = artifacts.ToList(),
            StateHandle = EnsureInteractionEvidence(stateHandle),
            SafetyEvent = safetyEvent,
            Error = error,
        };
    }

    private static TargetWindow ResolveTargetWindow(OpenReverseHostRequestEnvelope request)
    {
        var explicitTargetWindow = request.Action.TargetWindow;
        var processName = explicitTargetWindow?.ProcessName ?? request.Action.ControlTarget?.ProcessName ?? request.Action.Target;
        return new TargetWindow
        {
            ProcessName = processName,
            Title = explicitTargetWindow?.Title,
            Pid = explicitTargetWindow?.Pid,
            Hwnd = explicitTargetWindow?.Hwnd,
        };
    }

    private static TargetSelector ToTargetSelector(OpenReverseHostControlTarget? controlTarget)
    {
        return new TargetSelector
        {
            ScopeId = controlTarget?.ScopeId,
            PromoteScope = controlTarget?.PromoteScope,
            Root = controlTarget?.Root,
            NodeId = controlTarget?.NodeId,
            AutomationId = controlTarget?.AutomationId,
            Name = controlTarget?.Name,
            Role = controlTarget?.ControlType,
            Bounds = controlTarget?.Bounds,
        };
    }

    private static void ApplyScopeContract(OpenReverseHostStateHandle handle, OpenReverseResolvedScopeResult? scope)
    {
        if (scope is null)
        {
            return;
        }

        handle.ResolvedScopeId = scope.ResolvedScopeId;
        handle.ResolvedHwnd = scope.ResolvedHwnd;
        handle.ResolvedPid = scope.ResolvedPid;
        handle.ResolvedProcessName = scope.ResolvedProcessName;
        handle.ResolvedWindowTitle = scope.ResolvedWindowTitle;
        handle.ResolvedScopeKind = scope.ResolvedScopeKind;
        handle.ScopeSource = scope.ScopeSource;
        handle.ResolvedScopeStatus = scope.ResolvedScopeStatus;
        handle.ScopeBindingMode = scope.ScopeBindingMode;
        handle.StickyScopeStatus = scope.StickyScopeStatus;
        handle.StickyScopeTransition = scope.StickyScopeTransition;
        handle.ResolutionErrorCode = scope.ResolutionErrorCode;
    }

    private static void ApplyVerificationContract(OpenReverseHostStateHandle handle, OpenReverseVerificationResult? verification)
    {
        if (verification is null)
        {
            return;
        }

        handle.VerifiedState = verification.Verified;
        handle.VerificationErrorCode = verification.VerificationErrorCode;
        handle.TopLevelTargetHwnd = verification.TopLevelTargetHwnd;
        handle.TopLevelTargetTitle = verification.TopLevelTargetTitle;
        handle.TopLevelTargetPid = verification.TopLevelTargetPid;
        handle.TopLevelTargetProcessName = verification.TopLevelTargetProcessName;
    }

    private static OpenReverseResolvedScopeResult? PreferPreActionScopeForTemplateContractFailure(
        string? failureCode,
        OpenReverseResolvedScopeResult? preActionScope,
        OpenReverseResolvedScopeResult? currentScope)
    {
        if (failureCode is "invalid_postcondition_template" or "missing_template_param" &&
            preActionScope is not null)
        {
            return preActionScope;
        }

        return currentScope;
    }

    private async Task<OpenReverseVerificationResult?> VerifyActionPostconditionIfRequested(
        IBrokerAutomationSession session,
        OpenReverseHostRequestEnvelope request,
        ExecuteActionPayload payload,
        bool actionSucceeded,
        CancellationToken cancellationToken)
    {
        if (!actionSucceeded)
        {
            return null;
        }

        if (string.IsNullOrWhiteSpace(request.Action.ExpectedCondition) &&
            request.Action.ExpectedPostconditionTemplate is null)
        {
            return null;
        }

        var verificationService = new VerificationService(session);
        var result = await verificationService.VerifyAsync(new VerifyPostconditionPayload
        {
            ExpectedCondition = request.Action.ExpectedCondition ?? string.Empty,
            ExpectedPostconditionTemplate = request.Action.ExpectedPostconditionTemplate,
            Target = payload.Target,
        }, cancellationToken);

        return new OpenReverseVerificationResult
        {
            Verified = result.VerifiedState ?? (result.Verified ? "verified_true" : "verified_false"),
            VerificationErrorCode = result.VerificationErrorCode,
            TopLevelTargetHwnd = result.TopLevelTargetHwnd,
            TopLevelTargetTitle = result.TopLevelTargetTitle,
            TopLevelTargetPid = result.TopLevelTargetPid,
            TopLevelTargetProcessName = result.TopLevelTargetProcessName,
        };
    }

    private static OpenReverseHostStateHandle WithInteractionEvidence(
        OpenReverseHostStateHandle handle,
        OpenReverseHostForegroundSnapshot? foregroundBefore,
        OpenReverseHostForegroundSnapshot? foregroundAfter,
        OpenReverseHostFocusedElementSnapshot? focusedBefore,
        OpenReverseHostFocusedElementSnapshot? focusedAfter)
    {
        handle.ForegroundBefore = foregroundBefore ?? new OpenReverseHostForegroundSnapshot();
        handle.ForegroundAfter = foregroundAfter ?? new OpenReverseHostForegroundSnapshot();
        handle.FocusedElementBefore = focusedBefore ?? new OpenReverseHostFocusedElementSnapshot();
        handle.FocusedElementAfter = focusedAfter ?? new OpenReverseHostFocusedElementSnapshot();
        return handle;
    }

    private static OpenReverseHostStateHandle? EnsureInteractionEvidence(OpenReverseHostStateHandle? handle)
    {
        if (handle is null)
        {
            return null;
        }

        handle.ForegroundBefore ??= new OpenReverseHostForegroundSnapshot();
        handle.ForegroundAfter ??= new OpenReverseHostForegroundSnapshot();
        handle.FocusedElementBefore ??= new OpenReverseHostFocusedElementSnapshot();
        handle.FocusedElementAfter ??= new OpenReverseHostFocusedElementSnapshot();
        return handle;
    }
}
