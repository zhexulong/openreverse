using DesktopBroker.Models;
using FlaUI.Core;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;
using FlaUI.UIA3;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace DesktopBroker.FlaUi;

public interface IBrokerAutomationSession
{
    Task<CaptureWindowResult> CaptureWindowAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<SnapshotNode>> EnumerateControlsAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default);
    bool IsTargetWindowForeground();
    bool TryActivateTargetWindow();
    OpenReverseHostForegroundSnapshot GetForegroundStateSnapshot();
    OpenReverseHostFocusedElementSnapshot GetFocusedElementStateSnapshot();
    object GetForegroundProofSnapshot();
    bool TryStabilizeWindowContext();
    bool TryStabilizeWindowContextAfterOverwrite();
    Task<BrokerActionExecution> ExecuteActionAsync(
        ExecuteActionPayload payload,
        BrokerElementReference? target,
        CancellationToken cancellationToken = default);
    Task<VerifyPostconditionResult> VerifyPostconditionAsync(VerifyPostconditionPayload payload, CancellationToken cancellationToken = default);
}

public interface IOpenReverseUiaSession
{
    Task<OpenReverseFocusResult> FocusWindowAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default);
    Task<OpenReverseWaitResult> WaitForWindowAsync(TargetWindow targetWindow, TargetSelector selector, int timeoutMs, CancellationToken cancellationToken = default);
    Task<OpenReverseValueResult> SetControlValueAsync(TargetWindow targetWindow, TargetSelector selector, string value, CancellationToken cancellationToken = default);
    Task<OpenReverseValueResult> GetControlValueAsync(TargetWindow targetWindow, TargetSelector selector, CancellationToken cancellationToken = default);
    Task TypeTextAsync(TargetWindow targetWindow, string text, CancellationToken cancellationToken = default);
}

public interface IOpenReverseScopeAwareSession
{
    OpenReverseResolvedScopeResult? GetCurrentResolvedScope();
}

public sealed class BrokerActionExecution
{
    public bool Success { get; init; }

    public string ExecutionBackend { get; init; } = "native_adapter";

    public string? FailureReason { get; init; }

    public string? FailureCode { get; init; }

    public string? Summary { get; init; }

    public IReadOnlyList<string> Evidence { get; init; } = [];

    public OpenReverseResolvedScopeResult? Scope { get; init; }

    public OpenReverseVerificationResult? Verification { get; init; }
}

public sealed class OpenReverseFocusResult
{
    public bool TargetResolved { get; init; }
    public bool TargetActivated { get; init; }
    public string? WindowRef { get; init; }
    public string? ActualProcessName { get; init; }
    public string? ActualWindowTitle { get; init; }
}

public sealed class OpenReverseWaitResult
{
    public bool TargetResolved { get; init; }
    public string? WindowRef { get; init; }
    public string? ActualProcessName { get; init; }
    public string? ActualWindowTitle { get; init; }
    public string? Summary { get; init; }
    public IReadOnlyList<string>? Evidence { get; init; }
    public OpenReverseResolvedScopeResult? Scope { get; init; }
    public OpenReverseVerificationResult? Verification { get; init; }
}

public sealed class OpenReverseValueResult
{
    public bool TargetResolved { get; init; }
    public string? WindowRef { get; init; }
    public string? ActualProcessName { get; init; }
    public string? ActualWindowTitle { get; init; }
    public string? Summary { get; init; }
    public IReadOnlyList<string>? Evidence { get; init; }
    public string? CurrentValue { get; init; }
    public string? BeforeValue { get; init; }
    public string? ExpectedValue { get; init; }
    public string? MatchedAutomationId { get; init; }
    public string? MatchedName { get; init; }
    public string? MatchedControlType { get; init; }
    public string? MatchedFrameworkId { get; init; }
    public bool? MatchedIsEnabled { get; init; }
    public OpenReverseResolvedScopeResult? Scope { get; init; }
    public OpenReverseVerificationResult? Verification { get; init; }
}

public sealed class OpenReverseResolvedScopeResult
{
    public string? ResolvedScopeId { get; init; }
    public string? ResolvedHwnd { get; init; }
    public string? ResolvedPid { get; init; }
    public string? ResolvedProcessName { get; init; }
    public string? ResolvedWindowTitle { get; init; }
    public string? ResolvedScopeKind { get; init; }
    public string? ScopeSource { get; init; }
    public string? ResolvedScopeStatus { get; init; }
    public string? ScopeBindingMode { get; init; }
    public string? StickyScopeStatus { get; init; }
    public string? StickyScopeTransition { get; init; }
    public string? ResolutionErrorCode { get; init; }
}

public sealed class OpenReverseVerificationResult
{
    public string? Verified { get; init; }
    public string? VerificationErrorCode { get; init; }
    public string? TopLevelTargetHwnd { get; init; }
    public string? TopLevelTargetTitle { get; init; }
    public string? TopLevelTargetPid { get; init; }
    public string? TopLevelTargetProcessName { get; init; }
}

internal sealed record ModalScopeState(
    string ScopeId,
    long Generation,
    string? Hwnd,
    string? Pid,
    string? ProcessName,
    string? WindowTitleSnapshot,
    string ScopeKind,
    string ScopeSource,
    string StickyScopeStatus,
    DateTimeOffset CreatedAt,
    DateTimeOffset? LastVerifiedAt,
    int VerificationFailCount,
    int VerificationInconclusiveCount);

internal sealed record ScopeIdentitySnapshot(
    string? ScopeId,
    string? Hwnd,
    string? Pid,
    string? ProcessName,
    string? WindowTitle,
    string ScopeKind);

internal sealed record ObservationStickyScopeContract(
    string? StickyScopeStatus,
    string? StickyScopeTransition,
    bool ShouldClearStickyScope);

internal sealed record StructuredPostconditionTemplate(
    string Type,
    string? Scope,
    TargetSelector? Selector,
    string? Subject,
    string? MatchMode,
    string? Value);

internal sealed record StructuredPostconditionRuntime(
    ScopeIdentitySnapshot? ResolvedScope,
    bool ResolvedScopeStillAvailable,
    bool SelectorPresentInResolvedScope,
    ScopeIdentitySnapshot? TopLevelTarget,
    string? ResolvedScopeTitleAfterAction,
    string? TopLevelTargetTitleAfterAction);

internal sealed record FreeTextPostconditionContext(
    string? CurrentWindowTitle,
    string? ForegroundWindowTitle,
    string? ForegroundProcessName,
    string? FocusedElementAutomationId,
    string? FocusedElementName,
    string? FocusedElementRole);

internal sealed record StickyVerificationOutcome(
    ModalScopeState? NextStickyScope,
    string ReportedResolvedScopeStatus,
    string ReportedStickyScopeStatus,
    string ReportedStickyScopeTransition);

public sealed class FlaUiSession : IBrokerAutomationSession, IOpenReverseUiaSession, IOpenReverseScopeAwareSession, IDisposable
{
    [DllImport("user32.dll", EntryPoint = "GetForegroundWindow")]
    private static extern IntPtr GetForegroundWindowNative();

    [DllImport("user32.dll", EntryPoint = "ShowWindowAsync")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindowAsyncNative(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll", EntryPoint = "SetForegroundWindow")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindowNative(IntPtr hWnd);

    [DllImport("user32.dll", EntryPoint = "SetActiveWindow")]
    private static extern IntPtr SetActiveWindowNative(IntPtr hWnd);

    [DllImport("user32.dll", EntryPoint = "BringWindowToTop")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BringWindowToTopNative(IntPtr hWnd);

    [DllImport("user32.dll", EntryPoint = "GetWindow")]
    private static extern IntPtr GetWindowNative(IntPtr hWnd, uint uCmd);

    [DllImport("user32.dll", EntryPoint = "GetAncestor")]
    private static extern IntPtr GetAncestorNative(IntPtr hWnd, uint gaFlags);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode, EntryPoint = "GetWindowTextW")]
    private static extern int GetWindowTextNative(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll", SetLastError = true, EntryPoint = "GetWindowThreadProcessId")]
    private static extern uint GetWindowThreadProcessIdNative(IntPtr hWnd, out uint processId);

    [DllImport("kernel32.dll", EntryPoint = "GetCurrentThreadId")]
    private static extern uint GetCurrentThreadIdNative();

    [DllImport("user32.dll", SetLastError = true, EntryPoint = "AttachThreadInput")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AttachThreadInputNative(uint idAttach, uint idAttachTo, bool fAttach);

    private const int SW_RESTORE = 9;
    private const uint GW_OWNER = 4;
    private const uint GA_ROOTOWNER = 3;

    private readonly Lazy<UIA3Automation> automation;
    private readonly OpenReverseValueResultCache valueResultCache = new(TimeSpan.FromSeconds(5));
    private AutomationElement? currentWindow;
    private TargetWindow? lastTargetWindow;
    private ModalScopeState? stickyScope;
    private OpenReverseResolvedScopeResult? lastScopeContract;
    private bool lastExplicitScopeRevalidated;
    private long nextScopeGeneration = 1;
    internal const int DefaultVerificationFailThreshold = 2;
    internal const int DefaultVerificationInconclusiveThreshold = 2;

    public FlaUiSession()
        : this(() => new UIA3Automation())
    {
    }

    public FlaUiSession(Func<UIA3Automation> automationFactory)
    {
        automation = new Lazy<UIA3Automation>(automationFactory);
    }

    public FlaUiSession(UIA3Automation automation)
        : this(() => automation)
    {
    }

    public Task<CaptureWindowResult> CaptureWindowAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        lastTargetWindow = targetWindow;
        var window = ResolveWindow(targetWindow);
        currentWindow = window;
        var stickyScopeContract = ReconcileStickyScopeForObservation();
        var scope = RememberScopeContract(BuildObservationScopeResult(
            targetWindow,
            window,
            scopeBindingMode: "fresh",
            stickyScopeStatusOverride: stickyScopeContract.StickyScopeStatus,
            stickyScopeTransitionOverride: stickyScopeContract.StickyScopeTransition));

        return Task.FromResult(new CaptureWindowResult
        {
            WindowId = ResolveWindowId(window),
            Title = AutomationPropertyAccess.TryGetString(() => window.Name)
                ?? targetWindow.Title
                ?? targetWindow.ProcessName
                ?? "window",
            ScreenshotId = $"uia:{DateTimeOffset.UtcNow:yyyyMMddHHmmssfff}",
            ProcessName = targetWindow.ProcessName,
            Scope = scope,
        });
    }

    public Task<IReadOnlyList<SnapshotNode>> EnumerateControlsAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        lastTargetWindow = targetWindow;
        var shouldResolveFreshWindow = RequiresFreshWindowResolve(targetWindow);
        var window = shouldResolveFreshWindow || currentWindow is null
            ? ResolveWindow(targetWindow)
            : currentWindow;
        var context = ResolveWindowContext(window);
        currentWindow = context.ActiveWindow;
        var stickyScopeContract = ReconcileStickyScopeForObservation();
        _ = RememberScopeContract(BuildObservationScopeResult(
            targetWindow,
            context.ActiveWindow,
            shouldResolveFreshWindow ? "fresh" : "reused",
            stickyScopeStatusOverride: stickyScopeContract.StickyScopeStatus,
            stickyScopeTransitionOverride: stickyScopeContract.StickyScopeTransition));
        var descendants = context.Descendants;
        var nodes = descendants.Select((element, index) => new SnapshotNode
        {
            NodeId = CreateNodeId(element, index),
            AutomationId = AutomationPropertyAccess.TryGetString(() => element.AutomationId),
            Name = AutomationPropertyAccess.TryGetString(() => element.Name) ?? string.Empty,
            Role = element.ControlType.ToString().ToLowerInvariant(),
            Source = "uia",
            Expanded = ResolveExpandedState(element),
            Actions = ResolveSupportedActions(element),
            Children = [],
        }).ToArray();

        return Task.FromResult<IReadOnlyList<SnapshotNode>>(nodes);
    }

    public bool IsTargetWindowForeground()
    {
        if (currentWindow is null || !currentWindow.Properties.NativeWindowHandle.IsSupported)
        {
            return false;
        }

        var currentHandle = currentWindow.Properties.NativeWindowHandle.ValueOrDefault;
        if (currentHandle == 0)
        {
            return false;
        }

        var foregroundHandle = GetForegroundWindowNative();
        return foregroundHandle != IntPtr.Zero && foregroundHandle.ToInt32() == currentHandle;
    }

    public bool TryActivateTargetWindow()
    {
        if (currentWindow is null || !currentWindow.Properties.NativeWindowHandle.IsSupported)
        {
            return false;
        }

        try
        {
            var currentHandle = currentWindow.Properties.NativeWindowHandle.ValueOrDefault;
            if (currentHandle == 0)
            {
                return false;
            }

            var processId = currentWindow.Properties.ProcessId.IsSupported
                ? currentWindow.Properties.ProcessId.ValueOrDefault
                : 0;
            var windowHandle = new IntPtr(currentHandle);
            ShowWindowAsyncNative(windowHandle, SW_RESTORE);
            _ = AutomationPropertyAccess.TryPerform(() => currentWindow.Focus());
            if (processId > 0)
            {
                _ = TryAppActivate(processId);
                TryForceForeground(windowHandle, processId);
            }
            SetForegroundWindowNative(windowHandle);
            SetActiveWindowNative(windowHandle);
            BringWindowToTopNative(windowHandle);

            for (var attempt = 0; attempt < 5; attempt += 1)
            {
                Thread.Sleep(100);
                if (ForegroundWindowMatchesTarget(lastTargetWindow ?? new TargetWindow
                {
                    ProcessName = ResolveProcessName(processId),
                    Pid = processId > 0 ? processId.ToString() : null,
                    Hwnd = currentHandle.ToString(),
                }))
                {
                    return true;
                }
            }

            _ = AutomationPropertyAccess.TryPerform(() => currentWindow.Focus());
            Thread.Sleep(150);
            return ForegroundWindowMatchesTarget(lastTargetWindow ?? new TargetWindow
            {
                ProcessName = ResolveProcessName(processId),
                Pid = processId > 0 ? processId.ToString() : null,
                Hwnd = currentHandle.ToString(),
            });
        }
        catch
        {
            return false;
        }
    }

    public async Task<OpenReverseFocusResult> FocusWindowAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        var capture = await CaptureWindowAsync(targetWindow, cancellationToken);
        var activated = TryActivateTargetWindow();
        if (!activated)
        {
            activated = ForegroundWindowMatchesTarget(targetWindow);
        }
        var foreground = CaptureForegroundWindowSnapshot();

        return new OpenReverseFocusResult
        {
            TargetResolved = true,
            TargetActivated = activated,
            WindowRef = capture.WindowId,
            ActualProcessName = foreground.ProcessName ?? targetWindow.ProcessName,
            ActualWindowTitle = foreground.Title ?? capture.Title,
        };
    }

    public Task<OpenReverseWaitResult> WaitForWindowAsync(TargetWindow targetWindow, TargetSelector selector, int timeoutMs, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        var timeout = timeoutMs <= 0 ? 3000 : timeoutMs;
        var started = DateTimeOffset.UtcNow;
        ScopedWindowDiagnostics? lastDiagnostics = null;

        while ((DateTimeOffset.UtcNow - started).TotalMilliseconds < timeout)
        {
            cancellationToken.ThrowIfCancellationRequested();

            try
            {
                lastTargetWindow = targetWindow;
                var scopedWindow = ResolveScopedWindow(targetWindow, selector, out var diagnostics);
                lastDiagnostics = diagnostics;
                if (scopedWindow is null)
                {
                    Thread.Sleep(100);
                    continue;
                }

                currentWindow = scopedWindow;

                var foregroundSnapshot = CaptureForegroundWindowSnapshot();
                var focusedSnapshot = GetFocusedElementStateSnapshot();
                if (ShouldPromoteForegroundWindowForWait(
                        selector,
                        resolvedWindowTitle: AutomationPropertyAccess.TryGetString(() => currentWindow.Name),
                        foregroundWindowTitle: foregroundSnapshot.Title,
                        focusedElementAutomationId: focusedSnapshot.AutomationId,
                        focusedElementName: focusedSnapshot.Name,
                        focusedElementRole: focusedSnapshot.Role,
                        scopeLooksLikeDialogBoundary: CandidateLooksLikeDialogBoundary(currentWindow) || ContainsSaveLikeControl(currentWindow)))
                {
                    var foregroundWindow = ResolveForegroundWindowElement(foregroundSnapshot);
                    if (foregroundWindow is not null &&
                        SelectorMatchesWindowTitle(selector, AutomationPropertyAccess.TryGetString(() => foregroundWindow.Name)))
                    {
                        currentWindow = foregroundWindow;
                        diagnostics = BuildResolvedScopedWindowDiagnostics(
                            "foreground_modal_title",
                            ResolveElementProcessName(foregroundWindow) ?? targetWindow.ProcessName,
                            foregroundWindow,
                            diagnostics.Evidence.Concat(["wait_scope_promoted_from_foreground"]).ToArray());
                        lastDiagnostics = diagnostics;
                    }
                }

                var windowTitle = AutomationPropertyAccess.TryGetString(() => currentWindow.Name) ?? string.Empty;
                var titleMatches = string.IsNullOrWhiteSpace(selector.Name)
                    ? true
                    : windowTitle.Contains(selector.Name, StringComparison.OrdinalIgnoreCase);
                var controlTypeMatches = string.IsNullOrWhiteSpace(selector.Role)
                    || string.Equals(selector.Role, "window", StringComparison.OrdinalIgnoreCase);

                if (titleMatches && controlTypeMatches)
                {
                    stickyScope = CreateStickyScope(scopedWindow, targetWindow, selector);
                    var scope = RememberScopeContract(BuildScopeResult(
                        stickyScope,
                        scopeSourceOverride: ResolveScopeSource(targetWindow, selector),
                        resolvedScopeStatus: "active",
                        scopeBindingMode: "fresh",
                        stickyScopeStatus: "active",
                        stickyScopeTransition: "created"));
                    return Task.FromResult(new OpenReverseWaitResult
                    {
                        TargetResolved = true,
                        WindowRef = ResolveWindowId(currentWindow),
                        ActualProcessName = diagnostics.ActualProcessName ?? targetWindow.ProcessName,
                        ActualWindowTitle = windowTitle,
                        Summary = diagnostics.Summary,
                        Evidence = diagnostics.Evidence,
                        Scope = scope,
                    });
                }
            }
            catch
            {
            }

            Thread.Sleep(100);
        }

        var timeoutForeground = CaptureForegroundWindowSnapshot();
        var timeoutFocus = GetFocusedElementStateSnapshot();
        var normalizedTimeoutDiagnostics = NormalizeWaitTimeoutDiagnostics(selector, lastDiagnostics, timeoutForeground, timeoutFocus);

        return Task.FromResult(new OpenReverseWaitResult
        {
            TargetResolved = false,
            ActualProcessName = normalizedTimeoutDiagnostics?.ActualProcessName ?? targetWindow.ProcessName,
            ActualWindowTitle = normalizedTimeoutDiagnostics?.ActualWindowTitle,
            Summary = normalizedTimeoutDiagnostics?.Summary ?? "UIA could not ground the requested modal/root scope before timeout.",
            Evidence = normalizedTimeoutDiagnostics?.Evidence ?? ["grounded_scope=none"],
        });
    }

    public Task<OpenReverseValueResult> SetControlValueAsync(TargetWindow targetWindow, TargetSelector selector, string value, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (TryBuildExplicitScopeFailure(targetWindow, selector, out var explicitScopeFailure))
        {
            return Task.FromResult(new OpenReverseValueResult
            {
                TargetResolved = explicitScopeFailure.TargetResolved,
                WindowRef = explicitScopeFailure.WindowRef,
                ActualProcessName = explicitScopeFailure.ActualProcessName,
                ActualWindowTitle = explicitScopeFailure.ActualWindowTitle,
                Summary = explicitScopeFailure.Summary,
                Evidence = explicitScopeFailure.Evidence,
                Scope = explicitScopeFailure.Scope,
                Verification = explicitScopeFailure.Verification,
                ExpectedValue = value,
                MatchedAutomationId = selector.AutomationId,
                MatchedName = selector.Name,
                MatchedControlType = selector.Role,
            });
        }

        var element = ResolveValueElement(targetWindow, selector, out var diagnostics);

        if (element is null)
        {
            return Task.FromResult(new OpenReverseValueResult
            {
                TargetResolved = false,
                ActualProcessName = diagnostics.ActualProcessName ?? targetWindow.ProcessName,
                ActualWindowTitle = diagnostics.ActualWindowTitle,
                Summary = diagnostics.Summary,
                Evidence = diagnostics.Evidence,
                ExpectedValue = value,
                MatchedAutomationId = selector.AutomationId,
                MatchedName = selector.Name,
                MatchedControlType = selector.Role,
            });
        }

        var beforeValue = ReadElementValue(element);

        if (element.Patterns.Value.TryGetPattern(out var valuePattern))
        {
            valuePattern.SetValue(value);
        }
        else
        {
            element.Focus();
            Keyboard.TypeSimultaneously(VirtualKeyShort.CONTROL, VirtualKeyShort.KEY_A);
            Keyboard.Type(value);
        }

        var currentValue = ReadElementValue(element);
        var result = BuildValueResult(targetWindow, selector, element, currentValue, beforeValue, value);
        valueResultCache.Remember(targetWindow, selector, result);
        return Task.FromResult(result);
    }

    public Task<OpenReverseValueResult> GetControlValueAsync(TargetWindow targetWindow, TargetSelector selector, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (TryBuildExplicitScopeFailure(targetWindow, selector, out var explicitScopeFailure))
        {
            return Task.FromResult(explicitScopeFailure);
        }

        if (valueResultCache.TryReuse(targetWindow, selector, out var cachedResult))
        {
            return Task.FromResult(cachedResult!);
        }

        var element = ResolveValueElement(targetWindow, selector, out var diagnostics);

        if (element is null)
        {
            return Task.FromResult(new OpenReverseValueResult
            {
                TargetResolved = false,
                ActualProcessName = diagnostics.ActualProcessName ?? targetWindow.ProcessName,
                ActualWindowTitle = diagnostics.ActualWindowTitle,
                Summary = diagnostics.Summary,
                Evidence = diagnostics.Evidence,
                MatchedAutomationId = selector.AutomationId,
                MatchedName = selector.Name,
                MatchedControlType = selector.Role,
            });
        }

        var currentValue = ReadElementValue(element);
        var result = BuildValueResult(targetWindow, selector, element, currentValue, null, null);
        valueResultCache.Remember(targetWindow, selector, result);
        return Task.FromResult(result);
    }

    public Task TypeTextAsync(TargetWindow targetWindow, string text, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        lastTargetWindow = targetWindow;
        currentWindow = ResolveWindow(targetWindow);
        _ = AutomationPropertyAccess.TryPerform(() => currentWindow.Focus());
        Keyboard.Type(text);
        return Task.CompletedTask;
    }

    public OpenReverseResolvedScopeResult? GetCurrentResolvedScope()
    {
        if (lastScopeContract is not null)
        {
            return lastScopeContract;
        }

        if (lastTargetWindow is null)
        {
            return null;
        }

        var stickyScopeContract = ReconcileStickyScopeForObservation();
        if (stickyScope is not null)
        {
            return RememberScopeContract(BuildCurrentScopeResult(lastTargetWindow, new TargetSelector()));
        }

        return currentWindow is not null
            ? RememberScopeContract(BuildObservationScopeResult(
                lastTargetWindow,
                currentWindow,
                scopeBindingMode: "reused",
                stickyScopeStatusOverride: stickyScopeContract.StickyScopeStatus,
                stickyScopeTransitionOverride: stickyScopeContract.StickyScopeTransition))
            : null;
    }

    public OpenReverseHostForegroundSnapshot GetForegroundStateSnapshot()
    {
        var foreground = CaptureForegroundWindowSnapshot();
        return new OpenReverseHostForegroundSnapshot
        {
            Hwnd = foreground.Hwnd,
            Pid = foreground.Pid,
            ProcessName = foreground.ProcessName,
            WindowTitle = foreground.Title,
        };
    }

    public OpenReverseHostFocusedElementSnapshot GetFocusedElementStateSnapshot()
    {
        try
        {
            var focusedElement = automation.Value.FocusedElement();
            if (focusedElement is null)
            {
                return new OpenReverseHostFocusedElementSnapshot();
            }

            return new OpenReverseHostFocusedElementSnapshot
            {
                AutomationId = AutomationPropertyAccess.TryGetString(() => focusedElement.AutomationId),
                Name = AutomationPropertyAccess.TryGetString(() => focusedElement.Name),
                Role = focusedElement.ControlType.ToString().ToLowerInvariant(),
            };
        }
        catch
        {
            return new OpenReverseHostFocusedElementSnapshot();
        }
    }

    public object GetForegroundProofSnapshot()
    {
        var targetProcessName = lastTargetWindow?.ProcessName;
        var targetTitle = lastTargetWindow?.Title;
        var targetHwnd = lastTargetWindow?.Hwnd;
        var targetPid = lastTargetWindow?.Pid;

        string? currentTitle = null;
        string? currentHwnd = null;
        string? currentPid = null;

        if (currentWindow is not null)
        {
            currentTitle = AutomationPropertyAccess.TryGetString(() => currentWindow.Name);

            if (currentWindow.Properties.NativeWindowHandle.IsSupported)
            {
                var handle = currentWindow.Properties.NativeWindowHandle.ValueOrDefault;
                if (handle != 0)
                {
                    currentHwnd = handle.ToString();
                }
            }

            if (currentWindow.Properties.ProcessId.IsSupported)
            {
                var pid = currentWindow.Properties.ProcessId.ValueOrDefault;
                if (pid != 0)
                {
                    currentPid = pid.ToString();
                }
            }
        }

        var foreground = CaptureForegroundWindowSnapshot();

        return new
        {
            target = new
            {
                pid = targetPid,
                hwnd = targetHwnd,
                title = targetTitle,
                process_name = targetProcessName,
            },
            current = new
            {
                pid = currentPid,
                hwnd = currentHwnd,
                title = currentTitle,
            },
            foreground = new
            {
                pid = foreground.Pid,
                hwnd = foreground.Hwnd,
                title = foreground.Title,
                process_name = foreground.ProcessName,
            },
            is_foreground = IsTargetWindowForeground(),
        };
    }

    public bool TryStabilizeWindowContext()
    {
        if (lastTargetWindow is null)
        {
            return false;
        }

        currentWindow = null;

        for (var attempt = 0; attempt < 3; attempt += 1)
        {
            try
            {
                Thread.Sleep(200);
                currentWindow = ResolveWindow(lastTargetWindow);

                if (currentWindow is not null)
                {
                    return true;
                }
            }
            catch
            {
            }
        }

        return false;
    }

    public bool TryStabilizeWindowContextAfterOverwrite()
    {
        if (lastTargetWindow is null)
        {
            return false;
        }

        currentWindow = null;

        if (!TryParseTargetPid(lastTargetWindow.Pid, out var targetPid) && string.IsNullOrWhiteSpace(lastTargetWindow.ProcessName))
        {
            return false;
        }

        for (var attempt = 0; attempt < 5; attempt += 1)
        {
            try
            {
                Thread.Sleep(250);

                var desktop = automation.Value.GetDesktop();
                var currentWindowId = currentWindow is not null ? ResolveWindowId(currentWindow) : null;
                var topLevelCandidates = desktop.FindAllChildren()
                    .Where(window => window.ControlType == FlaUI.Core.Definitions.ControlType.Window)
                    .Where(window =>
                    {
                        if (targetPid != 0 && window.Properties.ProcessId.IsSupported)
                        {
                            return window.Properties.ProcessId.ValueOrDefault == targetPid;
                        }

                        if (!string.IsNullOrWhiteSpace(lastTargetWindow.ProcessName))
                        {
                            return WindowMatchesProcessName(window, NormalizeProcessName(lastTargetWindow.ProcessName));
                        }

                        return false;
                    })
                    .Where(window => currentWindowId is null || ResolveWindowId(window) != currentWindowId)
                    .ToArray();

                var candidate = topLevelCandidates.FirstOrDefault(window =>
                    !string.IsNullOrWhiteSpace(AutomationPropertyAccess.TryGetString(() => window.Name)))
                    ?? topLevelCandidates.FirstOrDefault();

                if (candidate is null)
                {
                    continue;
                }

                currentWindow = candidate;

                var currentPid = candidate.Properties.ProcessId.IsSupported
                    ? candidate.Properties.ProcessId.ValueOrDefault
                    : 0;
                var currentHandle = candidate.Properties.NativeWindowHandle.IsSupported
                    ? candidate.Properties.NativeWindowHandle.ValueOrDefault
                    : 0;

                lastTargetWindow = new TargetWindow
                {
                    ProcessName = lastTargetWindow.ProcessName,
                    Pid = currentPid > 0 ? currentPid.ToString() : lastTargetWindow.Pid,
                    Hwnd = currentHandle > 0 ? currentHandle.ToString() : lastTargetWindow.Hwnd,
                    Title = AutomationPropertyAccess.TryGetString(() => candidate.Name) ?? lastTargetWindow.Title,
                };

                return true;
            }
            catch
            {
            }
        }

        return false;
    }

    private WindowContext ResolveWindowContext(AutomationElement window)
    {
        var primaryDescendants = window.FindAllDescendants().ToArray();
        var hasExpandedBoundary = HasExpandedBoundary(primaryDescendants);
        var popupRoots = FindPopupContextRoots(window).ToArray();
        var currentWindowHandle = TryGetWindowHandle(window);
        var familyHandle = ResolveWindowFamilyHandle(window);
        var popupRootCandidates = popupRoots
            .Select(root => new
            {
                Root = root,
                Candidate = TryCreateWindowFamilyCandidate(root),
            })
            .Where(entry => entry.Candidate is not null)
            .ToArray();
        var activePopupCandidate = popupRootCandidates.Length > 0
            ? WindowFamilyScope.SelectActiveModalCandidate(
                familyHandle,
                currentWindowHandle,
                popupRootCandidates.Select(entry => entry.Candidate!).ToArray())
            : null;

        if (!hasExpandedBoundary && activePopupCandidate is null)
        {
            return new WindowContext(window, primaryDescendants);
        }
        var popupDescendants = popupRoots
            .SelectMany(root => root.FindAllDescendants())
            .ToArray();

        var activeWindow = activePopupCandidate is not null
            ? popupRootCandidates.First(entry => entry.Candidate!.Handle == activePopupCandidate.Handle).Root
            : popupRoots.FirstOrDefault(root => root.ControlType == FlaUI.Core.Definitions.ControlType.Window)
            ?? popupRoots.FirstOrDefault()
            ?? window;

        var mergedDescendants = primaryDescendants
            .Concat(popupDescendants)
            .GroupBy(element =>
                AutomationPropertyAccess.TryGetString(() => element.AutomationId) ??
                AutomationPropertyAccess.TryGetString(() => element.Name) ??
                element.ControlType.ToString())
            .Select(group => group.First())
            .ToArray();

        return new WindowContext(activeWindow, mergedDescendants);
    }

    private bool HasExpandedBoundary(IEnumerable<AutomationElement> descendants)
    {
        foreach (var element in descendants)
        {
            if (element.Patterns.ExpandCollapse.TryGetPattern(out var expandPattern) &&
                expandPattern.ExpandCollapseState == FlaUI.Core.Definitions.ExpandCollapseState.Expanded)
            {
                return true;
            }
        }

        return false;
    }

    private IEnumerable<AutomationElement> FindPopupContextRoots(AutomationElement window)
    {
        var desktop = automation.Value.GetDesktop();
        var currentProcessId = window.Properties.ProcessId.IsSupported
            ? window.Properties.ProcessId.ValueOrDefault
            : 0;
        var currentWindowId = ResolveWindowId(window);
        var familyHandle = ResolveWindowFamilyHandle(window);
        var foreground = CaptureForegroundWindowSnapshot();

        return desktop.FindAllChildren()
            .Where(candidate =>
            {
                if (ResolveWindowId(candidate) == currentWindowId)
                {
                    return false;
                }

                var controlType = candidate.ControlType;
                if (!IsPopupContextRootControlType(controlType))
                {
                    return false;
                }

                var handle = TryGetWindowHandle(candidate);
                var isSameProcess = currentProcessId != 0 &&
                                    candidate.Properties.ProcessId.IsSupported &&
                                    candidate.Properties.ProcessId.ValueOrDefault == currentProcessId;
                var isForeground = handle != 0 &&
                                   string.Equals(handle.ToString(), foreground.Hwnd, StringComparison.OrdinalIgnoreCase);

                return WindowFamilyScope.ShouldIncludePopupRoot(
                    handle,
                    GetOwnerWindowHandle(handle),
                    GetRootOwnerWindowHandle(handle),
                    familyHandle,
                    isSameProcess,
                    isForeground);
            });
    }

    private IEnumerable<AutomationElement> FindDescendantPopupContextRoots(AutomationElement window)
    {
        var currentWindowId = ResolveWindowId(window);

        return window.FindAllDescendants()
            .Where(candidate => IsPopupContextRootControlType(candidate.ControlType))
            .Where(candidate => ResolveWindowId(candidate) != currentWindowId)
            .Where(candidate =>
            {
                var title = AutomationPropertyAccess.TryGetString(() => candidate.Name);
                return !string.IsNullOrWhiteSpace(title) || CandidateLooksLikeDialogBoundary(candidate);
            });
    }

    public Task<BrokerActionExecution> ExecuteActionAsync(
        ExecuteActionPayload payload,
        BrokerElementReference? target,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        ScopedWindowDiagnostics? scopedDiagnostics = null;
        var actionScope = BuildActionScopeForPayload(payload.Target);

        if (string.Equals(payload.ActionType, "uia_hotkey", StringComparison.OrdinalIgnoreCase))
        {
            var hotkey = ResolveHotkey(payload.Hotkey);

            if (hotkey.Count == 0)
            {
                return Task.FromResult(new BrokerActionExecution
                {
                    Success = false,
                    ExecutionBackend = "native_adapter",
                    FailureReason = "uia_hotkey requires at least one supported key.",
                    Scope = actionScope,
                });
            }

            currentWindow?.Focus();
            Keyboard.TypeSimultaneously(hotkey.ToArray());
            return Task.FromResult(Success(actionScope));
        }

        if (payload.Target is not null &&
            lastTargetWindow is not null &&
            RequiresActiveModalWindow(payload.Target))
        {
            var scopedWindow = ResolveScopedWindow(lastTargetWindow, payload.Target, out var diagnostics);
            scopedDiagnostics = diagnostics;
            if (scopedWindow is not null)
            {
                currentWindow = scopedWindow;
            }
        }

        var element = ResolveElement(target, payload.Target);

        if (element is null)
        {
            var diagnostics = payload.Target is not null
                ? DescribeSelectorMiss(
                    scopedDiagnostics ?? BuildFallbackScopedWindowDiagnostics(),
                    payload.Target,
                    currentWindow)
                : null;
            return Task.FromResult(new BrokerActionExecution
            {
                Success = false,
                ExecutionBackend = "native_adapter",
                FailureReason = "Target element could not be resolved through the live FlaUI session.",
                Summary = diagnostics?.Summary,
                Evidence = diagnostics?.Evidence ?? [],
                Scope = actionScope,
            });
        }

        switch (payload.ActionType)
        {
            case "uia_activate_target":
                element.Focus();

                if (payload.Hotkey is not null)
                {
                    var activationHotkey = ResolveHotkey(payload.Hotkey);

                    if (activationHotkey.Count == 0)
                    {
                        return Task.FromResult(new BrokerActionExecution
                        {
                            Success = false,
                            ExecutionBackend = "native_adapter",
                            FailureReason = "uia_activate_target requires at least one supported key.",
                            Scope = actionScope,
                        });
                    }

                    Keyboard.TypeSimultaneously(activationHotkey.ToArray());
                    return Task.FromResult(Success(actionScope));
                }

                if (element.Patterns.Invoke.TryGetPattern(out var activationInvokePattern))
                {
                    activationInvokePattern.Invoke();
                    return Task.FromResult(Success(actionScope));
                }

                return Task.FromResult(new BrokerActionExecution
                {
                    Success = false,
                    ExecutionBackend = "native_adapter",
                    FailureReason = "uia_activate_target requires either a supported activation hotkey or an invokable target.",
                    Summary = BuildUnsupportedActionSummary(element, payload.ActionType),
                    Evidence = BuildMatchedElementEvidence(element),
                    Scope = actionScope,
                });
            case "uia_invoke":
                if (element.Patterns.Invoke.TryGetPattern(out var invokePattern))
                {
                    invokePattern.Invoke();
                    return Task.FromResult(Success(actionScope));
                }
                break;
            case "uia_expand":
                if (element.Patterns.ExpandCollapse.TryGetPattern(out var expandPattern))
                {
                    var state = expandPattern.ExpandCollapseState;
                    if (state == FlaUI.Core.Definitions.ExpandCollapseState.Expanded)
                    {
                        expandPattern.Collapse();
                    }
                    else
                    {
                        expandPattern.Expand();
                    }
                    return Task.FromResult(Success(actionScope));
                }
                break;
            case "bounded_text_input":
                if (string.IsNullOrEmpty(payload.Text))
                {
                    return Task.FromResult(new BrokerActionExecution
                    {
                        Success = false,
                        ExecutionBackend = "native_adapter",
                        FailureReason = "bounded_text_input requires a non-empty text payload.",
                        Scope = actionScope,
                    });
                }

                if (IsKeyboardDocumentTarget(element, target))
                {
                    element.Focus();
                    Keyboard.Type(payload.Text);
                    return Task.FromResult(Success(actionScope));
                }

                if (element.Patterns.Value.TryGetPattern(out var valuePattern))
                {
                    valuePattern.SetValue(payload.Text);
                    return Task.FromResult(Success(actionScope));
                }

                element.Focus();
                Keyboard.Type(payload.Text);
                return Task.FromResult(Success(actionScope));
            case "uia_select":
                if (element.Patterns.SelectionItem.TryGetPattern(out var selectionPattern))
                {
                    selectionPattern.Select();
                    return Task.FromResult(Success(actionScope));
                }
                break;
        }

        return Task.FromResult(new BrokerActionExecution
        {
            Success = false,
            ExecutionBackend = "native_adapter",
            FailureReason = $"Requested action is not supported by the resolved element: {payload.ActionType}",
            Summary = BuildUnsupportedActionSummary(element, payload.ActionType),
            Evidence = BuildMatchedElementEvidence(element),
            Scope = actionScope,
        });
    }

    public Task<VerifyPostconditionResult> VerifyPostconditionAsync(VerifyPostconditionPayload payload, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (payload.ExpectedPostconditionTemplate is not null)
        {
            var template = ParseStructuredPostconditionTemplate(payload.ExpectedPostconditionTemplate);
            var runtime = BuildStructuredPostconditionRuntime(template);
            return Task.FromResult(FinalizeVerificationResult(EvaluateStructuredPostcondition(template, runtime)));
        }

        if (currentWindow is null)
        {
            currentWindow = lastTargetWindow is not null ? ResolveWindow(lastTargetWindow) : null;
        }

        var expected = payload.ExpectedCondition;
        var currentWindowTitle = currentWindow is not null
            ? AutomationPropertyAccess.TryGetString(() => currentWindow.Name)
            : null;
        var foregroundSnapshot = GetForegroundStateSnapshot();
        var focusedSnapshot = GetFocusedElementStateSnapshot();
        var matchedTitle = !string.IsNullOrWhiteSpace(currentWindowTitle) &&
                           !string.IsNullOrWhiteSpace(expected) &&
                           currentWindowTitle.Contains(expected, StringComparison.OrdinalIgnoreCase);
        var matchedTarget = payload.Target?.Name is not null &&
                            currentWindow is not null &&
                            currentWindow.FindFirstDescendant(cf => cf.ByName(payload.Target.Name)) is not null;
        var matchedAutomationIdCondition = !string.IsNullOrWhiteSpace(payload.Target?.AutomationId)
            && currentWindow is not null
            ? currentWindow.FindFirstDescendant(cf => cf.ByAutomationId(payload.Target.AutomationId))
            : null;
        var matchedAutomationIdName = matchedAutomationIdCondition is not null &&
                                      string.Equals(matchedAutomationIdCondition.Name, expected, StringComparison.OrdinalIgnoreCase);
        var matchedDesktopWindow = !string.IsNullOrWhiteSpace(expected) &&
                                   automation.Value.GetDesktop().FindFirstDescendant(cf => cf.ByName(expected)) is not null;

        if (matchedTitle || matchedTarget || matchedAutomationIdName || matchedDesktopWindow)
        {
            return Task.FromResult(FinalizeVerificationResult(new VerifyPostconditionResult
            {
                Verified = true,
                VerifiedState = "verified_true",
                Evidence = matchedTitle
                    ? ["window_changed"]
                    : matchedTarget
                        ? ["control_exists"]
                        : matchedAutomationIdName
                            ? ["control_exists"]
                            : ["window_changed"],
                Summary = "FlaUI session verified the requested postcondition.",
            }));
        }

        var semanticContext = new FreeTextPostconditionContext(
            CurrentWindowTitle: currentWindowTitle,
            ForegroundWindowTitle: foregroundSnapshot.WindowTitle,
            ForegroundProcessName: foregroundSnapshot.ProcessName,
            FocusedElementAutomationId: focusedSnapshot.AutomationId,
            FocusedElementName: focusedSnapshot.Name,
            FocusedElementRole: focusedSnapshot.Role);
        var semanticResult = EvaluateFreeTextPostcondition(expected, semanticContext);
        if (semanticResult.Verified ||
            !string.Equals(semanticResult.VerifiedState, "verification_inconclusive", StringComparison.OrdinalIgnoreCase))
        {
            return Task.FromResult(FinalizeVerificationResult(semanticResult));
        }

        if (currentWindow is null &&
            string.IsNullOrWhiteSpace(foregroundSnapshot.WindowTitle) &&
            string.IsNullOrWhiteSpace(focusedSnapshot.Name) &&
            string.IsNullOrWhiteSpace(focusedSnapshot.AutomationId))
        {
            return Task.FromResult(FinalizeVerificationResult(new VerifyPostconditionResult
            {
                Verified = false,
                VerifiedState = "verification_inconclusive",
                VerificationErrorCode = "no_window_context",
                Evidence = ["no-window-context"],
                Summary = "No live FlaUI window or focus context is available for postcondition verification.",
            }));
        }

        return Task.FromResult(FinalizeVerificationResult(new VerifyPostconditionResult
        {
            Verified = semanticResult.Verified,
            VerifiedState = semanticResult.VerifiedState,
            VerificationErrorCode = semanticResult.VerificationErrorCode,
            Evidence = semanticResult.Evidence,
            Summary = semanticResult.Summary,
        }));
    }

    internal static VerifyPostconditionResult EvaluateFreeTextPostcondition(string expectedCondition, FreeTextPostconditionContext context)
    {
        if (string.IsNullOrWhiteSpace(expectedCondition))
        {
            return BuildInconclusiveFreeTextResult("No free-text postcondition was provided.");
        }

        var normalizedExpected = NormalizeVerificationText(expectedCondition);
        var saveDialogVisible = LooksLikeSaveDialogTitle(context.CurrentWindowTitle) ||
                                LooksLikeSaveDialogTitle(context.ForegroundWindowTitle);
        var fileNameFocused = LooksLikeFileNameField(context.FocusedElementAutomationId, context.FocusedElementName, context.FocusedElementRole);
        var editorFocused = LooksLikeEditorSurface(context.FocusedElementName, context.FocusedElementRole);
        var mentionsSaveDialog = ContainsVerificationToken(normalizedExpected, "save as", "save dialog", "save picker", "save surface", "另存为", "保存对话框");
        var mentionsFileName = ContainsVerificationToken(normalizedExpected, "filename", "file name", "文件名");
        var mentionsEditor = ContainsVerificationToken(normalizedExpected, "editor", "text editor", "document", "文本编辑器", "编辑器", "文档");
        var mentionsOpen = ContainsVerificationToken(normalizedExpected, "open", "opened", "opens", "appear", "appeared", "appears", "show", "shown", "popup", "pop up", "surface", "surfaced", "grounded", "displayed", "打开", "出现", "弹出", "拉起", "唤起");
        var mentionsClose = ContainsVerificationToken(normalizedExpected, "close", "closed", "dismiss", "dismissed", "cancel", "cancelled", "submit", "submitted", "confirm", "confirmed", "return", "returned", "back", "关闭", "取消", "确认", "提交", "回到", "返回");
        var mentionsFocus = ContainsVerificationToken(normalizedExpected, "focus", "focused", "聚焦", "焦点");
        var looksNarrative = ContainsVerificationToken(normalizedExpected, "open", "opened", "opens", "close", "closed", "dismiss", "dismissed", "confirm", "confirmed", "cancel", "cancelled", "focus", "focused", "return", "returned", "back", "changed", "打开", "关闭", "确认", "取消", "聚焦", "返回", "回到", "变化", "已");

        if ((mentionsOpen || (mentionsFocus && !mentionsClose && !mentionsEditor)) &&
            (mentionsSaveDialog || mentionsFileName))
        {
            var requireDialogVisible = mentionsSaveDialog;
            var requireFileNameFocus = mentionsFileName || mentionsFocus;
            var verified = (!requireDialogVisible || saveDialogVisible) &&
                           (!requireFileNameFocus || fileNameFocused);

            return new VerifyPostconditionResult
            {
                Verified = verified,
                VerifiedState = verified ? "verified_true" : "verified_false",
                Evidence = verified
                    ? BuildFreeTextEvidence(saveDialogVisible, fileNameFocused, editorFocused)
                    : ["condition_unverified"],
                Summary = verified
                    ? "FlaUI session verified that the Save As surface is active."
                    : "FlaUI session did not observe the expected Save As surface state.",
            };
        }

        if ((mentionsClose && (mentionsSaveDialog || mentionsFileName || mentionsEditor)) ||
            ((mentionsClose || mentionsFocus) && mentionsEditor))
        {
            var dialogClosed = !saveDialogVisible;
            var requireEditorFocus = mentionsEditor || mentionsFocus;
            var verified = dialogClosed && (!requireEditorFocus || editorFocused);

            return new VerifyPostconditionResult
            {
                Verified = verified,
                VerifiedState = verified ? "verified_true" : "verified_false",
                Evidence = verified
                    ? BuildFreeTextEvidence(saveDialogVisible, fileNameFocused, editorFocused)
                    : ["condition_unverified"],
                Summary = verified
                    ? "FlaUI session verified that the modal save surface closed and focus returned to the document lane."
                    : "FlaUI session did not observe the expected modal-close state.",
            };
        }

        if (looksNarrative)
        {
            return BuildInconclusiveFreeTextResult("Free-text postcondition requires a structured template for deterministic verification.");
        }

        return new VerifyPostconditionResult
        {
            Verified = false,
            VerifiedState = "verified_false",
            Evidence = ["condition_unverified"],
            Summary = "FlaUI session could not verify the requested postcondition.",
        };
    }

    private static VerifyPostconditionResult BuildInconclusiveFreeTextResult(string summary)
    {
        return new VerifyPostconditionResult
        {
            Verified = false,
            VerifiedState = "verification_inconclusive",
            VerificationErrorCode = "free_text_postcondition_requires_template",
            Evidence = ["free-text-postcondition-inconclusive"],
            Summary = summary,
        };
    }

    private static IReadOnlyList<string> BuildFreeTextEvidence(bool saveDialogVisible, bool fileNameFocused, bool editorFocused)
    {
        var evidence = new List<string>();
        if (saveDialogVisible)
        {
            evidence.Add("save-dialog-visible");
        }

        if (fileNameFocused)
        {
            evidence.Add("filename-focused");
        }

        if (editorFocused)
        {
            evidence.Add("editor-focused");
        }

        if (evidence.Count == 0)
        {
            evidence.Add("condition_unverified");
        }

        return evidence;
    }

    private static string NormalizeVerificationText(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return string.Empty;
        }

        return Regex.Replace(value.Trim().ToLowerInvariant(), "\\s+", " ");
    }

    private static bool ContainsVerificationToken(string normalizedExpected, params string[] tokens)
    {
        foreach (var token in tokens)
        {
            if (string.IsNullOrWhiteSpace(token))
            {
                continue;
            }

            if (normalizedExpected.Contains(token.ToLowerInvariant(), StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    private static bool LooksLikeSaveDialogTitle(string? title)
    {
        var normalizedTitle = NormalizeVerificationText(title);
        if (string.IsNullOrWhiteSpace(normalizedTitle))
        {
            return false;
        }

        return ContainsVerificationToken(normalizedTitle, "save as", "save dialog", "另存为", "保存对话框");
    }

    private static bool LooksLikeFileNameField(string? automationId, string? name, string? role)
    {
        var normalizedAutomationId = NormalizeVerificationText(automationId);
        var normalizedName = NormalizeVerificationText(name);
        var normalizedRole = NormalizeVerificationText(role);

        return normalizedAutomationId is "1001" or "filenamecontrolhost" ||
               (ContainsVerificationToken(normalizedName, "filename", "file name", "文件名") &&
                ContainsVerificationToken(normalizedRole, "edit", "textbox", "document"));
    }

    private static bool LooksLikeEditorSurface(string? name, string? role)
    {
        var normalizedName = NormalizeVerificationText(name);
        var normalizedRole = NormalizeVerificationText(role);

        return ContainsVerificationToken(normalizedName, "text editor", "editor", "文本编辑器", "编辑器", "document", "文档") ||
               ContainsVerificationToken(normalizedRole, "document", "edit");
    }

    internal static StructuredPostconditionTemplate ParseStructuredPostconditionTemplate(JsonNode templateNode)
    {
        var templateObject = templateNode as JsonObject ?? new JsonObject();
        var paramsObject = templateObject["params"] as JsonObject ?? new JsonObject();

        return new StructuredPostconditionTemplate(
            Type: templateObject["type"]?.GetValue<string?>() ?? string.Empty,
            Scope: paramsObject["scope"]?.GetValue<string?>() ?? "resolved_scope",
            Selector: ParseSelector(paramsObject["selector"] as JsonObject),
            Subject: paramsObject["subject"]?.GetValue<string?>(),
            MatchMode: paramsObject["match_mode"]?.GetValue<string?>(),
            Value: paramsObject["value"]?.GetValue<string?>());
    }

    internal static VerifyPostconditionResult EvaluateStructuredPostcondition(StructuredPostconditionTemplate template, StructuredPostconditionRuntime runtime)
    {
        return template.Type switch
        {
            "window_closed" => EvaluateWindowClosed(runtime),
            "selector_present" => EvaluateSelectorPresent(template, runtime),
            "selector_absent" => EvaluateSelectorAbsent(template, runtime),
            "title_changed" => EvaluateTitleChanged(template, runtime),
            _ => new VerifyPostconditionResult
            {
                Verified = false,
                VerifiedState = "verification_inconclusive",
                VerificationErrorCode = "verification_not_run",
                Evidence = ["unsupported-structured-template"],
                Summary = $"Structured postcondition template '{template.Type}' is not supported by the FlaUI session.",
            },
        };
    }

    public void Dispose()
    {
        if (automation.IsValueCreated)
        {
            automation.Value.Dispose();
        }
    }

    private StructuredPostconditionRuntime BuildStructuredPostconditionRuntime(StructuredPostconditionTemplate template)
    {
        var resolvedScope = ResolveStructuredResolvedScope(out var resolvedWindow, out var resolvedScopeStillAvailable);
        var selectorPresent = template.Selector is not null &&
                              resolvedScopeStillAvailable &&
                              resolvedWindow is not null &&
                              SelectorExistsWithinWindow(resolvedWindow, template.Selector);
        var resolvedScopeTitleAfterAction = resolvedScopeStillAvailable && resolvedWindow is not null
            ? AutomationPropertyAccess.TryGetString(() => resolvedWindow.Name)
            : resolvedScope?.WindowTitle;

        var topLevelTarget = ResolveTopLevelTarget(resolvedScope, resolvedWindow, out var topLevelTargetWindow);
        var topLevelTargetTitleAfterAction = topLevelTargetWindow is not null
            ? AutomationPropertyAccess.TryGetString(() => topLevelTargetWindow.Name)
            : topLevelTarget?.WindowTitle;

        return new StructuredPostconditionRuntime(
            ResolvedScope: resolvedScope,
            ResolvedScopeStillAvailable: resolvedScopeStillAvailable,
            SelectorPresentInResolvedScope: selectorPresent,
            TopLevelTarget: topLevelTarget,
            ResolvedScopeTitleAfterAction: resolvedScopeTitleAfterAction,
            TopLevelTargetTitleAfterAction: topLevelTargetTitleAfterAction);
    }

    private ScopeIdentitySnapshot? ResolveStructuredResolvedScope(out AutomationElement? resolvedWindow, out bool resolvedScopeStillAvailable)
    {
        resolvedWindow = null;
        resolvedScopeStillAvailable = false;

        if (stickyScope is not null)
        {
            var scope = BuildScopeIdentitySnapshot(stickyScope);
            resolvedScopeStillAvailable = TryBindCurrentWindowToStickyScope();
            resolvedWindow = resolvedScopeStillAvailable ? currentWindow : null;
            return scope;
        }

        if (currentWindow is not null && IsWindowStillAvailable(currentWindow))
        {
            resolvedWindow = currentWindow;
            resolvedScopeStillAvailable = true;
            return BuildScopeIdentitySnapshot(currentWindow);
        }

        if (lastTargetWindow is null)
        {
            return null;
        }

        try
        {
            currentWindow = ResolveWindow(lastTargetWindow);
            resolvedWindow = currentWindow;
            resolvedScopeStillAvailable = currentWindow is not null;
            return currentWindow is not null ? BuildScopeIdentitySnapshot(currentWindow) : null;
        }
        catch
        {
            currentWindow = null;
            return null;
        }
    }

    private ScopeIdentitySnapshot? ResolveTopLevelTarget(
        ScopeIdentitySnapshot? resolvedScope,
        AutomationElement? resolvedWindow,
        out AutomationElement? topLevelTargetWindow)
    {
        topLevelTargetWindow = null;

        if (resolvedScope is null)
        {
            return null;
        }

        if (string.Equals(resolvedScope.ScopeKind, "top_level_window", StringComparison.OrdinalIgnoreCase))
        {
            topLevelTargetWindow = resolvedWindow;
            return resolvedScope;
        }

        var resolvedHandle = resolvedWindow is not null
            ? TryGetWindowHandle(resolvedWindow)
            : (TryParseTargetHwnd(resolvedScope.Hwnd, out var parsedHandle) ? parsedHandle : 0);
        if (resolvedHandle == 0)
        {
            return null;
        }

        var rootOwnerHandle = GetRootOwnerWindowHandle(resolvedHandle);
        if (rootOwnerHandle == 0)
        {
            return null;
        }

        topLevelTargetWindow = FindWindowByHandle(rootOwnerHandle);
        if (topLevelTargetWindow is null)
        {
            return null;
        }

        return BuildScopeIdentitySnapshot(topLevelTargetWindow);
    }

    private AutomationElement? FindWindowByHandle(int handle)
    {
        if (handle == 0)
        {
            return null;
        }

        return automation.Value.GetDesktop()
            .FindAllChildren()
            .FirstOrDefault(window => TryGetWindowHandle(window) == handle);
    }

    private static ScopeIdentitySnapshot BuildScopeIdentitySnapshot(ModalScopeState scope)
    {
        return new ScopeIdentitySnapshot(
            ScopeId: scope.ScopeId,
            Hwnd: scope.Hwnd,
            Pid: scope.Pid,
            ProcessName: scope.ProcessName,
            WindowTitle: scope.WindowTitleSnapshot,
            ScopeKind: scope.ScopeKind);
    }

    private static ScopeIdentitySnapshot BuildScopeIdentitySnapshot(AutomationElement window)
    {
        var handle = TryGetWindowHandle(window);
        var pid = window.Properties.ProcessId.IsSupported
            ? window.Properties.ProcessId.ValueOrDefault
            : 0;

        return new ScopeIdentitySnapshot(
            ScopeId: $"scope:{ResolveWindowId(window)}",
            Hwnd: handle == 0 ? null : handle.ToString(),
            Pid: pid == 0 ? null : pid.ToString(),
            ProcessName: pid > 0 ? ResolveProcessName(pid) : null,
            WindowTitle: AutomationPropertyAccess.TryGetString(() => window.Name),
            ScopeKind: "top_level_window");
    }

    private static TargetSelector? ParseSelector(JsonObject? selectorObject)
    {
        if (selectorObject is null)
        {
            return null;
        }

        return new TargetSelector
        {
            ScopeId = selectorObject["scope_id"]?.GetValue<string?>(),
            NodeId = selectorObject["node_id"]?.GetValue<string?>(),
            Root = selectorObject["root"]?.GetValue<string?>(),
            AutomationId = selectorObject["automation_id"]?.GetValue<string?>(),
            Name = selectorObject["name"]?.GetValue<string?>(),
            Role = selectorObject["role"]?.GetValue<string?>(),
        };
    }

    private bool SelectorExistsWithinWindow(AutomationElement scope, TargetSelector selector)
    {
        if (LooksLikeValueSelector(selector))
        {
            return ResolveValueElementWithinWindow(scope, selector) is not null;
        }

        return ResolveElementWithinWindow(scope, null, selector, allowLooseRoleFallback: false) is not null;
    }

    private static VerifyPostconditionResult EvaluateWindowClosed(StructuredPostconditionRuntime runtime)
    {
        if (runtime.ResolvedScope is null)
        {
            return BuildStructuredVerificationInconclusive(
                verificationErrorCode: "verification_not_run",
                evidence: ["resolved_scope_unavailable"],
                summary: "Structured postcondition verification could not run because no resolved scope identity is available.",
                topLevelTarget: null);
        }

        if (!runtime.ResolvedScopeStillAvailable)
        {
            return BuildStructuredVerificationSuccess(
                evidence: ["window_closed"],
                summary: "The pre-action resolved scope is no longer present.",
                topLevelTarget: null);
        }

        return BuildStructuredVerificationFalse(
            verificationErrorCode: "window_still_open",
            evidence: ["window_still_open"],
            summary: "The pre-action resolved scope is still present after the action.",
            topLevelTarget: null);
    }

    private static VerifyPostconditionResult EvaluateSelectorPresent(StructuredPostconditionTemplate template, StructuredPostconditionRuntime runtime)
    {
        if (runtime.ResolvedScope is null)
        {
            return BuildStructuredVerificationInconclusive(
                verificationErrorCode: "verification_not_run",
                evidence: ["resolved_scope_unavailable"],
                summary: "Structured selector_present verification could not run because no resolved scope identity is available.",
                topLevelTarget: null);
        }

        if (runtime.SelectorPresentInResolvedScope)
        {
            return BuildStructuredVerificationSuccess(
                evidence: ["selector_present"],
                summary: $"Selector '{DescribeSelector(template.Selector)}' is present in the resolved scope.",
                topLevelTarget: null);
        }

        return BuildStructuredVerificationFalse(
            verificationErrorCode: "selector_not_found",
            evidence: ["selector_not_found"],
            summary: $"Selector '{DescribeSelector(template.Selector)}' is not present in the resolved scope.",
            topLevelTarget: null);
    }

    private static VerifyPostconditionResult EvaluateSelectorAbsent(StructuredPostconditionTemplate template, StructuredPostconditionRuntime runtime)
    {
        if (runtime.ResolvedScope is null)
        {
            return BuildStructuredVerificationInconclusive(
                verificationErrorCode: "verification_not_run",
                evidence: ["resolved_scope_unavailable"],
                summary: "Structured selector_absent verification could not run because no resolved scope identity is available.",
                topLevelTarget: null);
        }

        if (!runtime.ResolvedScopeStillAvailable || !runtime.SelectorPresentInResolvedScope)
        {
            return BuildStructuredVerificationSuccess(
                evidence: !runtime.ResolvedScopeStillAvailable ? ["window_closed", "selector_absent"] : ["selector_absent"],
                summary: !runtime.ResolvedScopeStillAvailable
                    ? $"Selector '{DescribeSelector(template.Selector)}' is absent because the pre-action scope closed."
                    : $"Selector '{DescribeSelector(template.Selector)}' is absent from the resolved scope.",
                topLevelTarget: null);
        }

        return BuildStructuredVerificationFalse(
            verificationErrorCode: null,
            evidence: ["selector_still_present"],
            summary: $"Selector '{DescribeSelector(template.Selector)}' is still present in the resolved scope.",
            topLevelTarget: null);
    }

    private static VerifyPostconditionResult EvaluateTitleChanged(StructuredPostconditionTemplate template, StructuredPostconditionRuntime runtime)
    {
        var subject = template.Subject ?? "resolved_scope";

        if (string.Equals(subject, "top_level_target", StringComparison.OrdinalIgnoreCase))
        {
            if (runtime.TopLevelTarget is null)
            {
                return BuildStructuredVerificationInconclusive(
                    verificationErrorCode: "top_level_target_unresolved",
                    evidence: ["top_level_target_unresolved"],
                    summary: "Structured title_changed verification could not resolve the top-level target for the current scope.",
                    topLevelTarget: null);
            }

            return EvaluateTitleMatch(
                template,
                runtime.TopLevelTargetTitleAfterAction,
                "top_level_target",
                runtime.TopLevelTarget);
        }

        if (runtime.ResolvedScope is null)
        {
            return BuildStructuredVerificationInconclusive(
                verificationErrorCode: "verification_not_run",
                evidence: ["resolved_scope_unavailable"],
                summary: "Structured title_changed verification could not run because no resolved scope identity is available.",
                topLevelTarget: null);
        }

        return EvaluateTitleMatch(
            template,
            runtime.ResolvedScopeTitleAfterAction,
            "resolved_scope",
            null);
    }

    private static VerifyPostconditionResult EvaluateTitleMatch(
        StructuredPostconditionTemplate template,
        string? actualTitle,
        string subject,
        ScopeIdentitySnapshot? topLevelTarget)
    {
        if (MatchesTitle(actualTitle, template.MatchMode, template.Value))
        {
            return BuildStructuredVerificationSuccess(
                evidence: ["title_changed"],
                summary: $"Title for '{subject}' matched the requested {template.MatchMode} condition.",
                topLevelTarget: topLevelTarget);
        }

        return BuildStructuredVerificationFalse(
            verificationErrorCode: "window_not_changed",
            evidence: ["window_not_changed"],
            summary: $"Title for '{subject}' did not match the requested {template.MatchMode} condition.",
            topLevelTarget: topLevelTarget);
    }

    private static bool MatchesTitle(string? actualTitle, string? matchMode, string? expectedValue)
    {
        if (string.IsNullOrWhiteSpace(actualTitle) || string.IsNullOrWhiteSpace(matchMode) || string.IsNullOrWhiteSpace(expectedValue))
        {
            return false;
        }

        return matchMode switch
        {
            "equals" => string.Equals(actualTitle, expectedValue, StringComparison.OrdinalIgnoreCase),
            "contains" => actualTitle.Contains(expectedValue, StringComparison.OrdinalIgnoreCase),
            "regex" => Regex.IsMatch(actualTitle, expectedValue, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant),
            _ => false,
        };
    }

    private static string DescribeSelector(TargetSelector? selector)
    {
        if (selector is null)
        {
            return "selector";
        }

        if (!string.IsNullOrWhiteSpace(selector.AutomationId))
        {
            return selector.AutomationId;
        }

        if (!string.IsNullOrWhiteSpace(selector.Name))
        {
            return selector.Name;
        }

        return selector.Role ?? "selector";
    }

    private static VerifyPostconditionResult BuildStructuredVerificationSuccess(
        IReadOnlyList<string> evidence,
        string summary,
        ScopeIdentitySnapshot? topLevelTarget)
    {
        return new VerifyPostconditionResult
        {
            Verified = true,
            VerifiedState = "verified_true",
            VerificationErrorCode = null,
            Evidence = evidence,
            Summary = summary,
            TopLevelTargetHwnd = topLevelTarget?.Hwnd,
            TopLevelTargetTitle = topLevelTarget?.WindowTitle,
            TopLevelTargetPid = topLevelTarget?.Pid,
            TopLevelTargetProcessName = topLevelTarget?.ProcessName,
        };
    }

    private static VerifyPostconditionResult BuildStructuredVerificationFalse(
        string? verificationErrorCode,
        IReadOnlyList<string> evidence,
        string summary,
        ScopeIdentitySnapshot? topLevelTarget)
    {
        return new VerifyPostconditionResult
        {
            Verified = false,
            VerifiedState = "verified_false",
            VerificationErrorCode = verificationErrorCode,
            Evidence = evidence,
            Summary = summary,
            TopLevelTargetHwnd = topLevelTarget?.Hwnd,
            TopLevelTargetTitle = topLevelTarget?.WindowTitle,
            TopLevelTargetPid = topLevelTarget?.Pid,
            TopLevelTargetProcessName = topLevelTarget?.ProcessName,
        };
    }

    private static VerifyPostconditionResult BuildStructuredVerificationInconclusive(
        string verificationErrorCode,
        IReadOnlyList<string> evidence,
        string summary,
        ScopeIdentitySnapshot? topLevelTarget)
    {
        return new VerifyPostconditionResult
        {
            Verified = false,
            VerifiedState = "verification_inconclusive",
            VerificationErrorCode = verificationErrorCode,
            Evidence = evidence,
            Summary = summary,
            TopLevelTargetHwnd = topLevelTarget?.Hwnd,
            TopLevelTargetTitle = topLevelTarget?.WindowTitle,
            TopLevelTargetPid = topLevelTarget?.Pid,
            TopLevelTargetProcessName = topLevelTarget?.ProcessName,
        };
    }

    private VerifyPostconditionResult FinalizeVerificationResult(VerifyPostconditionResult result)
    {
        if (stickyScope is null)
        {
            return result;
        }

        var outcome = ApplyStickyVerificationOutcome(
            stickyScope,
            verifiedState: result.VerifiedState ?? (result.Verified ? "verified_true" : "verified_false"),
            verifiedAt: DateTimeOffset.UtcNow,
            failThreshold: DefaultVerificationFailThreshold,
            inconclusiveThreshold: DefaultVerificationInconclusiveThreshold);

        stickyScope = outcome.NextStickyScope;
        if (stickyScope is null)
        {
            currentWindow = null;
        }

        lastScopeContract = BuildScopeResult(
            scope: outcome.NextStickyScope ?? new ModalScopeState(
                ScopeId: lastScopeContract?.ResolvedScopeId ?? stickyScope?.ScopeId ?? string.Empty,
                Generation: stickyScope?.Generation ?? 0,
                Hwnd: lastScopeContract?.ResolvedHwnd,
                Pid: lastScopeContract?.ResolvedPid,
                ProcessName: lastScopeContract?.ResolvedProcessName,
                WindowTitleSnapshot: lastScopeContract?.ResolvedWindowTitle,
                ScopeKind: lastScopeContract?.ResolvedScopeKind ?? "active_modal_window",
                ScopeSource: lastScopeContract?.ScopeSource ?? "sticky_modal_scope",
                StickyScopeStatus: outcome.ReportedStickyScopeStatus,
                CreatedAt: DateTimeOffset.UtcNow,
                LastVerifiedAt: DateTimeOffset.UtcNow,
                VerificationFailCount: 0,
                VerificationInconclusiveCount: 0),
            scopeSourceOverride: lastScopeContract?.ScopeSource ?? "sticky_modal_scope",
            resolvedScopeStatus: outcome.ReportedResolvedScopeStatus,
            scopeBindingMode: lastScopeContract?.ScopeBindingMode,
            stickyScopeStatus: outcome.ReportedStickyScopeStatus,
            stickyScopeTransition: outcome.ReportedStickyScopeTransition,
            resolutionErrorCode: outcome.ReportedResolvedScopeStatus == "stale" ? "stale_scope" : null);

        return result;
    }

    internal static StickyVerificationOutcome ApplyStickyVerificationOutcome(
        ModalScopeState stickyScope,
        string verifiedState,
        DateTimeOffset verifiedAt,
        int failThreshold,
        int inconclusiveThreshold)
    {
        return verifiedState switch
        {
            "verified_true" => new StickyVerificationOutcome(
                NextStickyScope: stickyScope with
                {
                    StickyScopeStatus = "active",
                    LastVerifiedAt = verifiedAt,
                    VerificationFailCount = 0,
                    VerificationInconclusiveCount = 0,
                },
                ReportedResolvedScopeStatus: "active",
                ReportedStickyScopeStatus: "active",
                ReportedStickyScopeTransition: "unchanged"),
            "verified_false" => BuildNegativeStickyOutcome(
                stickyScope with
                {
                    LastVerifiedAt = verifiedAt,
                    VerificationFailCount = stickyScope.VerificationFailCount + 1,
                    VerificationInconclusiveCount = 0,
                },
                stickyScope.VerificationFailCount + 1 >= failThreshold),
            "verification_inconclusive" => BuildNegativeStickyOutcome(
                stickyScope with
                {
                    LastVerifiedAt = verifiedAt,
                    VerificationFailCount = stickyScope.VerificationFailCount,
                    VerificationInconclusiveCount = stickyScope.VerificationInconclusiveCount + 1,
                },
                stickyScope.VerificationInconclusiveCount + 1 >= inconclusiveThreshold),
            _ => new StickyVerificationOutcome(
                NextStickyScope: stickyScope,
                ReportedResolvedScopeStatus: "active",
                ReportedStickyScopeStatus: stickyScope.StickyScopeStatus,
                ReportedStickyScopeTransition: "unchanged"),
        };
    }

    private static StickyVerificationOutcome BuildNegativeStickyOutcome(ModalScopeState updatedScope, bool shouldClear)
    {
        if (shouldClear)
        {
            return new StickyVerificationOutcome(
                NextStickyScope: null,
                ReportedResolvedScopeStatus: "stale",
                ReportedStickyScopeStatus: "stale",
                ReportedStickyScopeTransition: "cleared");
        }

        return new StickyVerificationOutcome(
            NextStickyScope: updatedScope with { StickyScopeStatus = "active" },
            ReportedResolvedScopeStatus: "active",
            ReportedStickyScopeStatus: "active",
            ReportedStickyScopeTransition: "unchanged");
    }

    private AutomationElement ResolveWindow(TargetWindow targetWindow)
    {
        if (!OperatingSystem.IsWindows())
        {
            throw new PlatformNotSupportedException("FlaUI broker runtime requires a Windows host.");
        }

        var desktop = automation.Value.GetDesktop();
        AutomationElement? deferredPidWindowFallback = null;
        AutomationElement? deferredProcessWindowFallback = null;

        if (TryParseTargetHwnd(targetWindow.Hwnd, out var targetHwnd))
        {
            var windowByHandle = desktop.FindAllChildren()
                .FirstOrDefault(window =>
                    window.Properties.NativeWindowHandle.IsSupported &&
                    window.Properties.NativeWindowHandle.ValueOrDefault == targetHwnd);

            if (windowByHandle is not null)
            {
                return windowByHandle;
            }
        }

        if (TryParseTargetPid(targetWindow.Pid, out var targetPid))
        {
            var pidMatchedWindows = desktop.FindAllChildren()
                .Where(window =>
                    window.Properties.ProcessId.IsSupported &&
                    window.Properties.ProcessId.ValueOrDefault == targetPid)
                .ToArray();
            if (pidMatchedWindows.Length > 0)
            {
                var selectionPlan = CreateProcessWindowSelectionPlan(
                    targetWindow.Title,
                    currentWindow is not null ? AutomationPropertyAccess.TryGetString(() => currentWindow.Name) : null,
                    pidMatchedWindows.Select(window => AutomationPropertyAccess.TryGetString(() => window.Name)).ToArray());

                if (selectionPlan.StrongMatchIndex is int strongMatchIndex)
                {
                    return pidMatchedWindows[strongMatchIndex];
                }

                deferredPidWindowFallback = selectionPlan.WeakFallbackIndex is int weakFallbackIndex
                    ? pidMatchedWindows[weakFallbackIndex]
                    : null;

                if (!selectionPlan.DeferWeakFallbackUntilGlobalTitleSearch &&
                    deferredPidWindowFallback is not null)
                {
                    return deferredPidWindowFallback;
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(targetWindow.ProcessName))
        {
            var normalizedProcessName = NormalizeProcessName(targetWindow.ProcessName);
            var processWindows = desktop.FindAllChildren()
                .Where(window => WindowMatchesProcessName(window, normalizedProcessName))
                .ToArray();
            if (processWindows.Length > 0)
            {
                var selectionPlan = CreateProcessWindowSelectionPlan(
                    targetWindow.Title,
                    currentWindow is not null ? AutomationPropertyAccess.TryGetString(() => currentWindow.Name) : null,
                    processWindows.Select(window => AutomationPropertyAccess.TryGetString(() => window.Name)).ToArray());

                if (selectionPlan.StrongMatchIndex is int strongMatchIndex)
                {
                    return processWindows[strongMatchIndex];
                }

                deferredProcessWindowFallback = selectionPlan.WeakFallbackIndex is int weakFallbackIndex
                    ? processWindows[weakFallbackIndex]
                    : null;

                if (!selectionPlan.DeferWeakFallbackUntilGlobalTitleSearch &&
                    deferredProcessWindowFallback is not null)
                {
                    return deferredProcessWindowFallback;
                }
            }

            if (string.IsNullOrWhiteSpace(targetWindow.Title))
            {
                try
                {
                    var application = Application.Attach(normalizedProcessName);
                    var mainWindow = application.GetMainWindow(automation.Value);

                    if (mainWindow is not null)
                    {
                        return mainWindow;
                    }
                }
                catch
                {
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(targetWindow.Title))
        {
            var windowByTitle = desktop.FindFirstDescendant(cf => cf.ByName(targetWindow.Title));

            if (windowByTitle is not null)
            {
                return windowByTitle;
            }

            var normalizedTitle = targetWindow.Title.Trim();
            var topLevelWindow = desktop.FindAllChildren()
                .FirstOrDefault(window =>
                    WindowTitleMatches(window, normalizedTitle));

            if (topLevelWindow is not null)
            {
                return topLevelWindow;
            }
        }

        if (deferredPidWindowFallback is not null)
        {
            return deferredPidWindowFallback;
        }

        if (deferredProcessWindowFallback is not null)
        {
            return deferredProcessWindowFallback;
        }

        throw new InvalidOperationException("Unable to resolve a target window through FlaUI.");
    }

    public static bool TryParseTargetHwnd(string? hwnd, out int handle)
    {
        handle = 0;

        if (string.IsNullOrWhiteSpace(hwnd))
        {
            return false;
        }

        var normalized = hwnd.Trim();

        if (normalized.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
        {
            return int.TryParse(normalized[2..], System.Globalization.NumberStyles.HexNumber, null, out handle);
        }

        return int.TryParse(normalized, out handle);
    }

    public static bool TryParseTargetPid(string? pid, out int processId)
    {
        processId = 0;

        if (string.IsNullOrWhiteSpace(pid))
        {
            return false;
        }

        return int.TryParse(pid.Trim(), out processId);
    }

    public static bool RequiresExactValueResolution(TargetSelector selector)
    {
        return string.Equals(selector.Root, "active_modal_window", StringComparison.OrdinalIgnoreCase)
            && (!string.IsNullOrWhiteSpace(selector.AutomationId) || !string.IsNullOrWhiteSpace(selector.Name));
    }

    internal static bool RequiresFreshWindowResolve(TargetWindow targetWindow)
    {
        return !string.IsNullOrWhiteSpace(targetWindow.Title)
            || !string.IsNullOrWhiteSpace(targetWindow.Pid)
            || !string.IsNullOrWhiteSpace(targetWindow.Hwnd);
    }

    internal static (int? StrongMatchIndex, int? WeakFallbackIndex, bool DeferWeakFallbackUntilGlobalTitleSearch) CreateProcessWindowSelectionPlan(
        string? requestedTitle,
        string? currentWindowTitle,
        IReadOnlyList<string?> candidateTitles)
    {
        int? strongMatchIndex = null;
        if (!string.IsNullOrWhiteSpace(requestedTitle))
        {
            for (var index = 0; index < candidateTitles.Count; index += 1)
            {
                if (WindowTitleMatches(candidateTitles[index], requestedTitle))
                {
                    strongMatchIndex = index;
                    break;
                }
            }
        }

        int? weakFallbackIndex = null;
        if (!string.IsNullOrWhiteSpace(currentWindowTitle))
        {
            for (var index = 0; index < candidateTitles.Count; index += 1)
            {
                if (string.Equals(candidateTitles[index], currentWindowTitle, StringComparison.OrdinalIgnoreCase))
                {
                    weakFallbackIndex = index;
                    break;
                }
            }
        }

        if (weakFallbackIndex is null)
        {
            for (var index = 0; index < candidateTitles.Count; index += 1)
            {
                if (!string.IsNullOrWhiteSpace(candidateTitles[index]))
                {
                    weakFallbackIndex = index;
                    break;
                }
            }
        }

        weakFallbackIndex ??= candidateTitles.Count > 0 ? 0 : null;

        return (
            StrongMatchIndex: strongMatchIndex,
            WeakFallbackIndex: weakFallbackIndex,
            DeferWeakFallbackUntilGlobalTitleSearch: !string.IsNullOrWhiteSpace(requestedTitle) && strongMatchIndex is null
        );
    }

    private static bool WindowTitleMatches(AutomationElement window, string expectedTitle)
    {
        return WindowTitleMatches(AutomationPropertyAccess.TryGetString(() => window.Name), expectedTitle);
    }

    private static bool WindowTitleMatches(string? actualTitle, string expectedTitle)
    {
        var normalizedTitle = expectedTitle.Trim();
        var windowName = actualTitle?.Trim();

        return !string.IsNullOrWhiteSpace(windowName) &&
               (string.Equals(windowName, normalizedTitle, StringComparison.OrdinalIgnoreCase) ||
                windowName.Contains(normalizedTitle, StringComparison.OrdinalIgnoreCase) ||
                normalizedTitle.Contains(windowName, StringComparison.OrdinalIgnoreCase));
    }

    private AutomationElement? ResolveScopedWindow(TargetWindow targetWindow, TargetSelector selector, out ScopedWindowDiagnostics diagnostics)
    {
        var window = currentWindow ?? ResolveWindow(targetWindow);
        if (!RequiresActiveModalWindow(selector))
        {
            var context = ResolveWindowContext(window);
            var actualWindow = context.ActiveWindow;
            diagnostics = new ScopedWindowDiagnostics(
                ActualProcessName: targetWindow.ProcessName,
                ActualWindowTitle: AutomationPropertyAccess.TryGetString(() => actualWindow.Name),
                Summary: null,
                Evidence: []);
            return actualWindow;
        }

        if (CandidateContainsRequestedTarget(window, selector))
        {
            diagnostics = BuildResolvedScopedWindowDiagnostics(
                "current_window_exact_target",
                targetWindow.ProcessName,
                window,
                []);
            return window;
        }

        return ResolveActiveModalWindow(window, selector, out diagnostics);
    }

    private AutomationElement? ResolveActiveModalWindow(AutomationElement window, TargetSelector selector, out ScopedWindowDiagnostics diagnostics)
    {
        var context = ResolveWindowContext(window);
        var currentWindowId = ResolveWindowId(window);
        var currentWindowHandle = TryGetWindowHandle(window);
        var familyHandle = ResolveWindowFamilyHandle(window);
        var activeContextWindow = context.ActiveWindow;
        var activeContextWindowTitle = activeContextWindow is not null
            ? AutomationPropertyAccess.TryGetString(() => activeContextWindow.Name)
            : null;
        if (activeContextWindow is not null &&
            ResolveWindowId(activeContextWindow) != currentWindowId &&
            (IsElementAttachedToWindowFamily(activeContextWindow, familyHandle) ||
             CandidateContainsRequestedTarget(activeContextWindow, selector) ||
             SelectorMatchesWindowTitle(selector, activeContextWindowTitle)))
        {
            diagnostics = BuildResolvedScopedWindowDiagnostics(
                CandidateContainsRequestedTarget(activeContextWindow, selector)
                    ? "popup_context_exact_target"
                    : SelectorMatchesWindowTitle(selector, activeContextWindowTitle)
                        ? "popup_context_title"
                        : "popup_context",
                lastTargetWindow?.ProcessName,
                activeContextWindow,
                []);
            return activeContextWindow;
        }

        var currentProcessId = window.Properties.ProcessId.IsSupported
            ? window.Properties.ProcessId.ValueOrDefault
            : 0;
        var normalizedTargetProcessName = lastTargetWindow is not null &&
                                          !string.IsNullOrWhiteSpace(lastTargetWindow.ProcessName)
            ? NormalizeProcessName(lastTargetWindow.ProcessName)
            : null;
        var desktop = automation.Value.GetDesktop();
        var foreground = CaptureForegroundWindowSnapshot();
        var descendantPopupRootCandidates = FindDescendantPopupContextRoots(window)
            .Select(root => new
            {
                Element = root,
                Candidate = CreatePopupContextRootCandidate(
                    root,
                    selector,
                    foreground,
                    currentProcessId,
                    familyHandle,
                    normalizedTargetProcessName),
            })
            .ToArray();
        var popupRootCandidates = FindPopupContextRoots(window)
            .Select(root => new
            {
                Element = root,
                Candidate = CreatePopupContextRootCandidate(
                    root,
                    selector,
                    foreground,
                    currentProcessId,
                    familyHandle,
                    normalizedTargetProcessName),
            })
            .ToArray();
        var topLevelCandidates = desktop.FindAllChildren()
            .Where(candidate => IsPopupContextRootControlType(candidate.ControlType))
            .Where(candidate => ResolveWindowId(candidate) != currentWindowId)
            .Select(candidate =>
            {
                var handle = TryGetWindowHandle(candidate);
                var title = AutomationPropertyAccess.TryGetString(() => candidate.Name);
                var isForeground = candidate.Properties.NativeWindowHandle.IsSupported &&
                                   string.Equals(
                                       candidate.Properties.NativeWindowHandle.ValueOrDefault.ToString(),
                                       foreground.Hwnd,
                                       StringComparison.OrdinalIgnoreCase);
                var isSameProcess = currentProcessId != 0 &&
                                    candidate.Properties.ProcessId.IsSupported &&
                                    candidate.Properties.ProcessId.ValueOrDefault == currentProcessId;
                var matchesTargetProcess = !string.IsNullOrWhiteSpace(normalizedTargetProcessName) &&
                                           WindowMatchesProcessName(candidate, normalizedTargetProcessName);
                var titleMatchesSelector = SelectorMatchesWindowTitle(selector, title);
                var containsRequestedTarget = CandidateContainsRequestedTarget(candidate, selector);

                return new
                {
                    Element = candidate,
                    Candidate = new GroundedWindowCandidate(
                        Handle: handle,
                        OwnerHandle: GetOwnerWindowHandle(handle),
                        RootOwnerHandle: GetRootOwnerWindowHandle(handle),
                        Title: title,
                        IsForeground: isForeground,
                        IsSameProcess: isSameProcess || matchesTargetProcess,
                        TitleMatchesSelector: titleMatchesSelector,
                        ContainsRequestedTarget: containsRequestedTarget),
                };
            })
            .Where(entry =>
                entry.Candidate.Handle != 0 &&
                (entry.Candidate.IsSameProcess ||
                 entry.Candidate.IsForeground ||
                 entry.Candidate.TitleMatchesSelector ||
                 entry.Candidate.ContainsRequestedTarget))
            .ToArray();

        var selectedDescendantPopupRoot = WindowFamilyScope.SelectPopupContextRootCandidate(
            currentWindowHandle,
            descendantPopupRootCandidates.Select(entry => entry.Candidate).ToArray());

        if (selectedDescendantPopupRoot is not null)
        {
            var selectedElement = descendantPopupRootCandidates.First(entry =>
                PopupContextRootCandidateMatches(entry.Candidate, selectedDescendantPopupRoot)).Element;
            var scopeKind = selectedDescendantPopupRoot.ContainsRequestedTarget
                ? "descendant_popup_root_exact_target"
                : selectedDescendantPopupRoot.TitleMatchesSelector
                    ? "descendant_popup_root_title"
                    : "descendant_popup_root_family";
            diagnostics = BuildResolvedScopedWindowDiagnostics(
                scopeKind,
                lastTargetWindow?.ProcessName,
                selectedElement,
                BuildPopupContextEvidence("descendant_popup_roots", descendantPopupRootCandidates.Select(entry => entry.Candidate))
                    .Concat(BuildPopupContextEvidence("popup_roots", popupRootCandidates.Select(entry => entry.Candidate)))
                    .Concat(BuildCandidateEvidence(topLevelCandidates.Select(entry => entry.Candidate)))
                    .ToArray());
            return selectedElement;
        }

        var selectedPopupRoot = WindowFamilyScope.SelectPopupContextRootCandidate(
            currentWindowHandle,
            popupRootCandidates.Select(entry => entry.Candidate).ToArray());

        if (selectedPopupRoot is not null)
        {
            var selectedElement = popupRootCandidates.First(entry =>
                PopupContextRootCandidateMatches(entry.Candidate, selectedPopupRoot)).Element;
            var scopeKind = selectedPopupRoot.ContainsRequestedTarget
                ? "popup_root_exact_target"
                : selectedPopupRoot.TitleMatchesSelector
                    ? "popup_root_title"
                    : selectedPopupRoot.IsAttachedToFamily
                        ? "popup_root_family"
                        : "popup_root_foreground";
            diagnostics = BuildResolvedScopedWindowDiagnostics(
                scopeKind,
                lastTargetWindow?.ProcessName,
                selectedElement,
                BuildPopupContextEvidence("descendant_popup_roots", descendantPopupRootCandidates.Select(entry => entry.Candidate))
                    .Concat(BuildPopupContextEvidence("popup_roots", popupRootCandidates.Select(entry => entry.Candidate)))
                    .Concat(BuildCandidateEvidence(topLevelCandidates.Select(entry => entry.Candidate)))
                    .ToArray());
            return selectedElement;
        }

        var selectedCandidate = WindowFamilyScope.SelectGroundedModalCandidate(
            familyHandle,
            currentWindowHandle,
            topLevelCandidates.Select(entry => entry.Candidate).ToArray());

        if (selectedCandidate is not null)
        {
            var selectedElement = topLevelCandidates.First(entry => entry.Candidate.Handle == selectedCandidate.Handle).Element;
            var scopeKind = WindowFamilyScope.IsAttachedToWindowFamily(
                selectedCandidate.Handle,
                selectedCandidate.OwnerHandle,
                selectedCandidate.RootOwnerHandle,
                familyHandle)
                ? "window_family"
                : selectedCandidate.ContainsRequestedTarget
                    ? "foreground_exact_target"
                    : "foreground_modal_title";
            diagnostics = BuildResolvedScopedWindowDiagnostics(
                scopeKind,
                lastTargetWindow?.ProcessName,
                selectedElement,
                BuildPopupContextEvidence("descendant_popup_roots", descendantPopupRootCandidates.Select(entry => entry.Candidate))
                    .Concat(BuildPopupContextEvidence("popup_roots", popupRootCandidates.Select(entry => entry.Candidate)))
                    .Concat(BuildCandidateEvidence(topLevelCandidates.Select(entry => entry.Candidate)))
                    .ToArray());
            return selectedElement;
        }

        diagnostics = BuildUnresolvedScopedWindowDiagnostics(
            selector,
            foreground,
            window,
            descendantPopupRootCandidates.Select(entry => entry.Candidate),
            popupRootCandidates.Select(entry => entry.Candidate),
            topLevelCandidates.Select(entry => entry.Candidate));
        return null;
    }

    private static bool RequiresActiveModalWindow(TargetSelector selector)
    {
        return string.Equals(selector.Root, "active_modal_window", StringComparison.OrdinalIgnoreCase);
    }

    private bool ForegroundWindowMatchesTarget(TargetWindow targetWindow)
    {
        var currentHandle = currentWindow is not null && currentWindow.Properties.NativeWindowHandle.IsSupported
            ? (int)currentWindow.Properties.NativeWindowHandle.ValueOrDefault
            : 0;
        var foreground = CaptureForegroundWindowSnapshot();
        if (string.IsNullOrWhiteSpace(foreground.Hwnd) &&
            string.IsNullOrWhiteSpace(foreground.Pid) &&
            string.IsNullOrWhiteSpace(foreground.ProcessName))
        {
            return false;
        }

        return ForegroundWindowMatcher.Matches(targetWindow, currentHandle, foreground);
    }

    private AutomationElement? ResolveElement(BrokerElementReference? target, TargetSelector? selector)
    {
        if (currentWindow is null)
        {
            return null;
        }

        return ResolveElementWithinWindow(currentWindow, target, selector, allowLooseRoleFallback: true);
    }

    private static AutomationElement? ResolveElementWithinWindow(
        AutomationElement scope,
        BrokerElementReference? target,
        TargetSelector? selector,
        bool allowLooseRoleFallback)
    {
        if (selector is null && target is null)
        {
            return null;
        }

        var requestedNodeId = selector?.NodeId ?? target?.NodeId;
        if (!string.IsNullOrWhiteSpace(requestedNodeId))
        {
            var descendants = scope.FindAllDescendants();
            for (var index = 0; index < descendants.Length; index += 1)
            {
                if (string.Equals(CreateNodeId(descendants[index], index), requestedNodeId, StringComparison.OrdinalIgnoreCase))
                {
                    return descendants[index];
                }
            }
        }

        var requestedAutomationId = selector?.AutomationId ?? target?.AutomationId;
        if (!string.IsNullOrWhiteSpace(requestedAutomationId))
        {
            return scope.FindFirstDescendant(cf => cf.ByAutomationId(requestedAutomationId));
        }

        var requestedName = selector?.Name ?? target?.Name;
        var requestedRole = selector?.Role ?? target?.Role;
        if (!string.IsNullOrWhiteSpace(requestedName) && !string.IsNullOrWhiteSpace(requestedRole))
        {
            return scope.FindAllDescendants().FirstOrDefault(element =>
                AutomationPropertyAccess.TryMatchesNormalizedIgnoreCase(() => element.Name, requestedName) &&
                string.Equals(element.ControlType.ToString(), requestedRole, StringComparison.OrdinalIgnoreCase));
        }

        if (!string.IsNullOrWhiteSpace(requestedName))
        {
            return scope.FindAllDescendants().FirstOrDefault(element =>
                AutomationPropertyAccess.TryMatchesNormalizedIgnoreCase(() => element.Name, requestedName));
        }

        if (allowLooseRoleFallback && !string.IsNullOrWhiteSpace(requestedRole))
        {
            return scope.FindAllDescendants().FirstOrDefault(element =>
                string.Equals(element.ControlType.ToString(), requestedRole, StringComparison.OrdinalIgnoreCase));
        }

        return null;
    }

    private AutomationElement? ResolveValueElement(TargetWindow targetWindow, TargetSelector selector, out ScopedWindowDiagnostics diagnostics)
    {
        lastTargetWindow = targetWindow;
        var scopedWindow = ResolveScopedWindow(targetWindow, selector, out diagnostics);
        if (scopedWindow is null)
        {
            currentWindow = null;
            return null;
        }

        currentWindow = scopedWindow;

        var direct = ResolveValueElementWithinWindow(currentWindow, selector);
        if (direct is not null)
        {
            return direct;
        }

        diagnostics = DescribeSelectorMiss(diagnostics, selector, currentWindow);
        return null;
    }

    private AutomationElement? ResolveValueElementWithinWindow(AutomationElement scope, TargetSelector selector)
    {
        var direct = ResolveElementWithinWindow(scope, null, selector, allowLooseRoleFallback: false);
        if (IsWritableValueElement(direct))
        {
            return direct;
        }

        if (direct is not null)
        {
            var writableChild = direct.FindFirstDescendant(cf =>
                cf.ByControlType(FlaUI.Core.Definitions.ControlType.Edit));

            if (IsWritableValueElement(writableChild))
            {
                return writableChild;
            }
        }

        var byName = !string.IsNullOrWhiteSpace(selector.Name)
            ? scope.FindFirstDescendant(cf => cf.ByName(selector.Name))
            : null;
        if (IsWritableValueElement(byName))
        {
            return byName;
        }

        if (RequiresExactValueResolution(selector))
        {
            return null;
        }

        var firstEdit = scope.FindFirstDescendant(cf => cf.ByControlType(FlaUI.Core.Definitions.ControlType.Edit));
        return IsWritableValueElement(firstEdit) ? firstEdit : null;
    }

    private static bool SelectorMatchesWindowTitle(TargetSelector selector, string? title)
    {
        if (string.IsNullOrWhiteSpace(selector.Name) ||
            !string.Equals(selector.Role, "window", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        return !string.IsNullOrWhiteSpace(title) &&
               title.Contains(selector.Name, StringComparison.OrdinalIgnoreCase);
    }

    private bool CandidateContainsRequestedTarget(AutomationElement candidate, TargetSelector selector)
    {
        if (!HasStrongRequestedTarget(selector))
        {
            return false;
        }

        if (LooksLikeValueSelector(selector))
        {
            return ResolveValueElementWithinWindow(candidate, selector) is not null;
        }

        return ResolveElementWithinWindow(candidate, null, selector, allowLooseRoleFallback: false) is not null;
    }

    private static bool LooksLikeValueSelector(TargetSelector selector)
    {
        return string.Equals(selector.Role, "edit", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(selector.Role, "combobox", StringComparison.OrdinalIgnoreCase);
    }

    private static bool HasStrongRequestedTarget(TargetSelector selector)
    {
        if (!string.IsNullOrWhiteSpace(selector.NodeId) || !string.IsNullOrWhiteSpace(selector.AutomationId))
        {
            return true;
        }

        return !string.IsNullOrWhiteSpace(selector.Name) &&
               !string.Equals(selector.Role, "window", StringComparison.OrdinalIgnoreCase);
    }

    private static bool ContainsSaveLikeControl(AutomationElement scope)
    {
        return scope.FindAllDescendants().Any(element =>
        {
            if (element.ControlType != FlaUI.Core.Definitions.ControlType.Button)
            {
                return false;
            }

            var name = AutomationPropertyAccess.TryGetString(() => element.Name) ?? string.Empty;
            var automationId = AutomationPropertyAccess.TryGetString(() => element.AutomationId) ?? string.Empty;
            return name.Contains("保存", StringComparison.OrdinalIgnoreCase) ||
                   name.Contains("save", StringComparison.OrdinalIgnoreCase) ||
                   automationId.Contains("save", StringComparison.OrdinalIgnoreCase);
        });
    }

    private static bool CandidateLooksLikeDialogBoundary(AutomationElement scope)
    {
        return scope.FindAllDescendants().Any(element =>
        {
            var name = AutomationPropertyAccess.TryGetString(() => element.Name) ?? string.Empty;
            var automationId = AutomationPropertyAccess.TryGetString(() => element.AutomationId) ?? string.Empty;

            if (name.Contains("另存为", StringComparison.OrdinalIgnoreCase) ||
                name.Contains("save as", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            return automationId.Contains("FileNameControlHost", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(automationId, "1001", StringComparison.OrdinalIgnoreCase);
        });
    }

    private static ScopedWindowDiagnostics BuildResolvedScopedWindowDiagnostics(
        string scopeKind,
        string? actualProcessName,
        AutomationElement scopedWindow,
        IReadOnlyList<string> candidateEvidence)
    {
        var evidence = new List<string>
        {
            $"grounded_scope={scopeKind}",
        };
        evidence.AddRange(candidateEvidence);

        return new ScopedWindowDiagnostics(
            ActualProcessName: actualProcessName,
            ActualWindowTitle: AutomationPropertyAccess.TryGetString(() => scopedWindow.Name),
            Summary: null,
            Evidence: evidence);
    }

    private ScopedWindowDiagnostics BuildUnresolvedScopedWindowDiagnostics(
        TargetSelector selector,
        ForegroundWindowSnapshot foreground,
        AutomationElement fallbackWindow,
        IEnumerable<PopupContextRootCandidate> descendantPopupRoots,
        IEnumerable<PopupContextRootCandidate> popupRoots,
        IEnumerable<GroundedWindowCandidate> candidates)
    {
        var currentTitle = AutomationPropertyAccess.TryGetString(() => fallbackWindow.Name);
        var foregroundTitle = foreground.Title ?? "unknown";
        var foregroundProcessName = foreground.ProcessName ?? "unknown";
        var evidence = new List<string>
        {
            "grounded_scope=none",
            $"foreground={foregroundTitle} [{foregroundProcessName}]",
        };

        if (!string.IsNullOrWhiteSpace(currentTitle))
        {
            evidence.Add($"current_window={currentTitle}");
        }

        evidence.AddRange(BuildPopupContextEvidence("descendant_popup_roots", descendantPopupRoots));
        evidence.AddRange(BuildPopupContextEvidence("popup_roots", popupRoots));
        evidence.AddRange(BuildCandidateEvidence(candidates));

        var selectorLabel = !string.IsNullOrWhiteSpace(selector.Name)
            ? selector.Name
            : !string.IsNullOrWhiteSpace(selector.AutomationId)
                ? selector.AutomationId
                : selector.Role ?? "requested modal/root";

        return new ScopedWindowDiagnostics(
            ActualProcessName: foreground.ProcessName ?? lastTargetWindow?.ProcessName,
            ActualWindowTitle: foreground.Title ?? currentTitle,
            Summary: $"UIA could not ground the requested modal/root scope for '{selectorLabel}'.",
            Evidence: evidence);
    }

    private static IReadOnlyList<string> BuildCandidateEvidence(IEnumerable<GroundedWindowCandidate> candidates)
    {
        var summary = candidates
            .Take(5)
            .Select(candidate =>
                $"{candidate.Title ?? "<untitled>"}|fg={candidate.IsForeground}|same_process={candidate.IsSameProcess}|title_match={candidate.TitleMatchesSelector}|target_match={candidate.ContainsRequestedTarget}")
            .ToArray();

        return summary.Length > 0
            ? [$"candidate_windows={string.Join(" ; ", summary)}"]
            : ["candidate_windows=none"];
    }

    private static IReadOnlyList<string> BuildPopupContextEvidence(string label, IEnumerable<PopupContextRootCandidate> popupRoots)
    {
        var summary = popupRoots
            .Take(6)
            .Select(candidate =>
                $"{candidate.ControlType}:{candidate.Title ?? "<untitled>"}|handle={(candidate.Handle == 0 ? "none" : candidate.Handle.ToString())}|fg={candidate.IsForeground}|same_process={candidate.IsSameProcess}|attached={candidate.IsAttachedToFamily}|title_match={candidate.TitleMatchesSelector}|target_match={candidate.ContainsRequestedTarget}|save_like={candidate.ContainsSaveLikeControl}")
            .ToArray();

        return summary.Length > 0
            ? [$"{label}={string.Join(" ; ", summary)}"]
            : [$"{label}=none"];
    }

    private static ScopedWindowDiagnostics DescribeSelectorMiss(ScopedWindowDiagnostics diagnostics, TargetSelector selector, AutomationElement? scope)
    {
        var evidence = new List<string>(diagnostics.Evidence)
        {
            $"selector_role={selector.Role ?? "unknown"}",
        };

        if (!string.IsNullOrWhiteSpace(selector.AutomationId))
        {
            evidence.Add($"selector_automation_id={selector.AutomationId}");
        }

        if (!string.IsNullOrWhiteSpace(selector.Name))
        {
            evidence.Add($"selector_name={selector.Name}");
        }

        evidence.AddRange(BuildRoleCandidateEvidence(scope, selector));

        var selectorLabel = !string.IsNullOrWhiteSpace(selector.AutomationId)
            ? selector.AutomationId
            : !string.IsNullOrWhiteSpace(selector.Name)
                ? selector.Name
                : selector.Role ?? "selector";

        return diagnostics with
        {
            Summary = diagnostics.Summary ?? $"UIA grounded a scope but could not resolve the requested selector '{selectorLabel}'.",
            Evidence = evidence,
        };
    }

    private ScopedWindowDiagnostics BuildFallbackScopedWindowDiagnostics()
    {
        return new ScopedWindowDiagnostics(
            ActualProcessName: lastTargetWindow?.ProcessName,
            ActualWindowTitle: currentWindow is not null
                ? AutomationPropertyAccess.TryGetString(() => currentWindow.Name)
                : null,
            Summary: null,
            Evidence: ["grounded_scope=current_window"]);
    }

    private static IReadOnlyList<string> BuildMatchedElementEvidence(AutomationElement element)
    {
        var evidence = new List<string>
        {
            $"matched_role={element.ControlType.ToString().ToLowerInvariant()}",
        };

        var automationId = AutomationPropertyAccess.TryGetString(() => element.AutomationId);
        if (!string.IsNullOrWhiteSpace(automationId))
        {
            evidence.Add($"matched_automation_id={automationId}");
        }

        var name = AutomationPropertyAccess.TryGetString(() => element.Name);
        if (!string.IsNullOrWhiteSpace(name))
        {
            evidence.Add($"matched_name={name}");
        }

        var actions = ResolveSupportedActions(element);
        evidence.Add(actions.Count > 0
            ? $"matched_actions={string.Join(",", actions)}"
            : "matched_actions=none");

        return evidence;
    }

    private static string BuildUnsupportedActionSummary(AutomationElement element, string actionType)
    {
        var name = AutomationPropertyAccess.TryGetString(() => element.Name);
        var role = element.ControlType.ToString().ToLowerInvariant();
        var label = !string.IsNullOrWhiteSpace(name) ? name : role;
        return $"Resolved UIA control '{label}' does not support {actionType}.";
    }

    private static IReadOnlyList<string> BuildRoleCandidateEvidence(AutomationElement? scope, TargetSelector selector)
    {
        if (scope is null)
        {
            return [];
        }

        var requestedRole = selector.Role;
        var candidates = scope.FindAllDescendants()
            .Where(element =>
                string.IsNullOrWhiteSpace(requestedRole) ||
                string.Equals(element.ControlType.ToString(), requestedRole, StringComparison.OrdinalIgnoreCase))
            .Select(element =>
            {
                var role = element.ControlType.ToString().ToLowerInvariant();
                var name = AutomationPropertyAccess.TryGetString(() => element.Name) ?? string.Empty;
                var automationId = AutomationPropertyAccess.TryGetString(() => element.AutomationId) ?? string.Empty;
                var actions = ResolveSupportedActions(element);

                if (string.IsNullOrWhiteSpace(name) && string.IsNullOrWhiteSpace(automationId))
                {
                    return null;
                }

                return $"{role}:{name}|automation_id={automationId}|actions={(actions.Count > 0 ? string.Join(",", actions) : "none")}";
            })
            .Where(candidate => !string.IsNullOrWhiteSpace(candidate))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(6)
            .ToArray();

        return candidates.Length > 0
            ? [$"role_candidates={string.Join(" ; ", candidates)}"]
            : ["role_candidates=none"];
    }

    private static bool IsWritableValueElement(AutomationElement? element)
    {
        if (element is null)
        {
            return false;
        }

        return element.Patterns.Value.TryGetPattern(out _)
            || element.ControlType == FlaUI.Core.Definitions.ControlType.Edit
            || element.ControlType == FlaUI.Core.Definitions.ControlType.ComboBox;
    }

    private bool TryBuildExplicitScopeFailure(TargetWindow targetWindow, TargetSelector selector, out OpenReverseValueResult result)
    {
        result = default!;

        if (string.IsNullOrWhiteSpace(selector.ScopeId))
        {
            return false;
        }

        if (stickyScope is not null && string.Equals(selector.ScopeId, stickyScope.ScopeId, StringComparison.Ordinal))
        {
            if (TryBindCurrentWindowToStickyScope())
            {
                lastExplicitScopeRevalidated = true;
                return false;
            }

            var staleScope = BuildScopeResult(
                stickyScope,
                scopeSourceOverride: "explicit_scope_id",
                resolvedScopeStatus: "stale",
                scopeBindingMode: null,
                stickyScopeStatus: "stale",
                stickyScopeTransition: "cleared",
                resolutionErrorCode: "stale_scope");

            stickyScope = null;
            currentWindow = null;
            lastScopeContract = staleScope;
            lastExplicitScopeRevalidated = false;

            result = new OpenReverseValueResult
            {
                TargetResolved = false,
                ActualProcessName = targetWindow.ProcessName,
                ActualWindowTitle = null,
                Summary = "The requested explicit UIA scope is stale and has been cleared from the current session.",
                Evidence = ["resolved_scope=stale", "scope_source=explicit_scope_id"],
                Scope = staleScope,
                Verification = new OpenReverseVerificationResult
                {
                    Verified = "verification_inconclusive",
                },
            };
            return true;
        }

        result = new OpenReverseValueResult
        {
            TargetResolved = false,
            ActualProcessName = targetWindow.ProcessName,
            ActualWindowTitle = null,
            Summary = "The requested explicit UIA scope id does not exist in the current session.",
            Evidence = ["resolved_scope=missing", "scope_source=explicit_scope_id"],
            Scope = new OpenReverseResolvedScopeResult
            {
                ResolvedScopeId = selector.ScopeId,
                ScopeSource = "explicit_scope_id",
                ResolvedScopeStatus = "stale",
                StickyScopeStatus = stickyScope?.StickyScopeStatus,
                StickyScopeTransition = "unchanged",
                ResolutionErrorCode = "scope_not_found",
            },
            Verification = new OpenReverseVerificationResult
            {
                Verified = "verification_inconclusive",
            },
        };
        lastScopeContract = result.Scope;
        lastExplicitScopeRevalidated = false;
        return true;
    }

    private bool TryBindCurrentWindowToStickyScope()
    {
        if (stickyScope is null)
        {
            return false;
        }

        if (CurrentWindowMatchesStickyScope())
        {
            return true;
        }

        if (TryParseTargetHwnd(stickyScope.Hwnd, out var stickyHandle))
        {
            try
            {
                currentWindow = ResolveWindow(new TargetWindow
                {
                    Hwnd = stickyHandle.ToString(),
                    Pid = stickyScope.Pid,
                    ProcessName = stickyScope.ProcessName,
                    Title = stickyScope.WindowTitleSnapshot,
                });
                return CurrentWindowMatchesStickyScope();
            }
            catch
            {
                currentWindow = null;
                return false;
            }
        }

        return false;
    }

    private bool CurrentWindowMatchesStickyScope()
    {
        if (stickyScope is null || currentWindow is null || !IsWindowStillAvailable(currentWindow))
        {
            return false;
        }

        var handle = TryGetWindowHandle(currentWindow);
        var pid = currentWindow.Properties.ProcessId.IsSupported
            ? currentWindow.Properties.ProcessId.ValueOrDefault
            : 0;
        return WindowMatchesScopeIdentity(handle, pid, stickyScope);
    }

    private bool IsStickyScopeStillAvailable()
    {
        if (stickyScope is null)
        {
            return false;
        }

        if (CurrentWindowMatchesStickyScope())
        {
            return true;
        }

        if (TryParseTargetHwnd(stickyScope.Hwnd, out var stickyHandle))
        {
            try
            {
                return automation.Value.GetDesktop()
                    .FindAllDescendants()
                    .Any(candidate => TryGetWindowHandle(candidate) == stickyHandle);
            }
            catch
            {
                return false;
            }
        }

        if (TryParseTargetPid(stickyScope.Pid, out var stickyPid))
        {
            try
            {
                return automation.Value.GetDesktop()
                    .FindAllDescendants()
                    .Any(candidate =>
                    {
                        var candidatePid = candidate.Properties.ProcessId.IsSupported
                            ? candidate.Properties.ProcessId.ValueOrDefault
                            : 0;
                        if (candidatePid != stickyPid)
                        {
                            return false;
                        }

                        var candidateTitle = AutomationPropertyAccess.TryGetString(() => candidate.Name);
                        return string.Equals(candidateTitle, stickyScope.WindowTitleSnapshot, StringComparison.Ordinal);
                    });
            }
            catch
            {
                return false;
            }
        }

        return false;
    }

    private ObservationStickyScopeContract ReconcileStickyScopeForObservation()
    {
        var contract = BuildObservationStickyScopeContract(stickyScope, IsStickyScopeStillAvailable());
        if (contract.ShouldClearStickyScope)
        {
            stickyScope = null;
            lastExplicitScopeRevalidated = false;
        }

        return contract;
    }

    private bool IsWindowStillAvailable(AutomationElement? window)
    {
        if (window is null)
        {
            return false;
        }

        var handle = TryGetWindowHandle(window);
        if (handle == 0)
        {
            return false;
        }

        try
        {
            return automation.Value.GetDesktop()
                .FindAllDescendants()
                .Any(candidate => TryGetWindowHandle(candidate) == handle);
        }
        catch
        {
            return false;
        }
    }

    private ModalScopeState CreateStickyScope(AutomationElement scopedWindow, TargetWindow targetWindow, TargetSelector selector)
    {
        var handle = TryGetWindowHandle(scopedWindow);
        var pid = scopedWindow.Properties.ProcessId.IsSupported
            ? scopedWindow.Properties.ProcessId.ValueOrDefault
            : 0;
        var processName = (pid > 0 ? ResolveProcessName(pid) : null) ?? targetWindow.ProcessName;
        var windowTitle = AutomationPropertyAccess.TryGetString(() => scopedWindow.Name);

        return new ModalScopeState(
            ScopeId: $"scope:{nextScopeGeneration}:{(handle == 0 ? "none" : handle)}:{(pid == 0 ? "none" : pid)}",
            Generation: nextScopeGeneration++,
            Hwnd: handle == 0 ? null : handle.ToString(),
            Pid: pid == 0 ? null : pid.ToString(),
            ProcessName: processName,
            WindowTitleSnapshot: windowTitle,
            ScopeKind: RequiresActiveModalWindow(selector) ? "active_modal_window" : "top_level_window",
            ScopeSource: ResolveScopeSource(targetWindow, selector),
            StickyScopeStatus: "active",
            CreatedAt: DateTimeOffset.UtcNow,
            LastVerifiedAt: DateTimeOffset.UtcNow,
            VerificationFailCount: 0,
            VerificationInconclusiveCount: 0);
    }

    private OpenReverseResolvedScopeResult? BuildCurrentScopeResult(TargetWindow targetWindow, TargetSelector selector)
    {
        if (stickyScope is null)
        {
            return null;
        }

        var shouldReportRevalidatedReuse =
            !string.IsNullOrWhiteSpace(selector.ScopeId)
            && lastExplicitScopeRevalidated
            && string.Equals(selector.ScopeId, stickyScope.ScopeId, StringComparison.Ordinal);
        var scopeSource = !string.IsNullOrWhiteSpace(selector.ScopeId)
            ? "explicit_scope_id"
            : stickyScope.ScopeSource;
        var bindingMode = shouldReportRevalidatedReuse
            ? "revalidated_reuse"
            : "reused";
        var transition = shouldReportRevalidatedReuse
            ? "revalidated"
            : "unchanged";
        lastExplicitScopeRevalidated = false;

        return BuildScopeResult(
            stickyScope,
            scopeSourceOverride: scopeSource,
            resolvedScopeStatus: "active",
            scopeBindingMode: bindingMode,
            stickyScopeStatus: stickyScope.StickyScopeStatus,
            stickyScopeTransition: transition);
    }

    private OpenReverseResolvedScopeResult BuildObservationScopeResult(TargetWindow targetWindow, AutomationElement window, string scopeBindingMode)
        => BuildObservationScopeResult(targetWindow, window, scopeBindingMode, null, null);

    private OpenReverseResolvedScopeResult BuildObservationScopeResult(
        TargetWindow targetWindow,
        AutomationElement window,
        string scopeBindingMode,
        string? stickyScopeStatusOverride,
        string? stickyScopeTransitionOverride)
    {
        var handle = TryGetWindowHandle(window);
        var pid = window.Properties.ProcessId.IsSupported
            ? window.Properties.ProcessId.ValueOrDefault
            : 0;

        return new OpenReverseResolvedScopeResult
        {
            ResolvedScopeId = $"scope:{ResolveWindowId(window)}",
            ResolvedHwnd = handle == 0 ? null : handle.ToString(),
            ResolvedPid = pid == 0 ? null : pid.ToString(),
            ResolvedProcessName = (pid > 0 ? ResolveProcessName(pid) : null) ?? targetWindow.ProcessName,
            ResolvedWindowTitle = AutomationPropertyAccess.TryGetString(() => window.Name),
            ResolvedScopeKind = "top_level_window",
            ScopeSource = ResolveScopeSource(targetWindow, new TargetSelector()),
            ResolvedScopeStatus = "active",
            ScopeBindingMode = scopeBindingMode,
            StickyScopeStatus = stickyScopeStatusOverride ?? stickyScope?.StickyScopeStatus,
            StickyScopeTransition = stickyScopeTransitionOverride ?? (stickyScope is null ? null : "unchanged"),
        };
    }

    private OpenReverseResolvedScopeResult? RememberScopeContract(OpenReverseResolvedScopeResult? scope)
    {
        lastScopeContract = scope;
        return scope;
    }

    private OpenReverseResolvedScopeResult? BuildActionScopeForPayload(TargetSelector? selector)
    {
        if (selector is not null)
        {
            var scope = BuildCurrentScopeResult(lastTargetWindow ?? new TargetWindow(), selector);
            if (scope is null && currentWindow is not null)
            {
                scope = BuildResolvedWindowScopeResult(lastTargetWindow ?? new TargetWindow(), selector, currentWindow, "fresh");
            }

            return RememberScopeContract(scope);
        }

        if (stickyScope is null)
        {
            return null;
        }

        return RememberScopeContract(BuildScopeResult(
            stickyScope,
            scopeSourceOverride: stickyScope.ScopeSource,
            resolvedScopeStatus: "active",
            scopeBindingMode: "reused",
            stickyScopeStatus: stickyScope.StickyScopeStatus,
            stickyScopeTransition: "unchanged"));
    }

    private static OpenReverseResolvedScopeResult? BuildScopeResult(
        ModalScopeState? scope,
        string? scopeSourceOverride,
        string? resolvedScopeStatus,
        string? scopeBindingMode,
        string? stickyScopeStatus,
        string? stickyScopeTransition,
        string? resolutionErrorCode = null)
    {
        if (scope is null)
        {
            return null;
        }

        return new OpenReverseResolvedScopeResult
        {
            ResolvedScopeId = scope.ScopeId,
            ResolvedHwnd = scope.Hwnd,
            ResolvedPid = scope.Pid,
            ResolvedProcessName = scope.ProcessName,
            ResolvedWindowTitle = scope.WindowTitleSnapshot,
            ResolvedScopeKind = scope.ScopeKind,
            ScopeSource = scopeSourceOverride ?? scope.ScopeSource,
            ResolvedScopeStatus = resolvedScopeStatus,
            ScopeBindingMode = scopeBindingMode,
            StickyScopeStatus = stickyScopeStatus,
            StickyScopeTransition = stickyScopeTransition,
            ResolutionErrorCode = resolutionErrorCode,
        };
    }

    internal static OpenReverseResolvedScopeResult BuildTransientScopeResult(
        string? hwnd,
        string? pid,
        string? processName,
        string? windowTitle,
        string scopeKind,
        string scopeSource,
        string scopeBindingMode,
        string? stickyScopeStatus = null,
        string? stickyScopeTransition = null)
    {
        return new OpenReverseResolvedScopeResult
        {
            ResolvedScopeId = $"scope:transient:{hwnd ?? "none"}:{pid ?? "none"}:{scopeKind}",
            ResolvedHwnd = hwnd,
            ResolvedPid = pid,
            ResolvedProcessName = processName,
            ResolvedWindowTitle = windowTitle,
            ResolvedScopeKind = scopeKind,
            ScopeSource = scopeSource,
            ResolvedScopeStatus = "active",
            ScopeBindingMode = scopeBindingMode,
            StickyScopeStatus = stickyScopeStatus,
            StickyScopeTransition = stickyScopeTransition,
        };
    }

    internal static string? ResolveActionActualWindowTitle(string? currentWindowTitle, OpenReverseResolvedScopeResult? scope)
    {
        return scope?.ResolvedWindowTitle ?? currentWindowTitle;
    }

    internal static bool ShouldPromoteForegroundWindowForWait(
        TargetSelector selector,
        string? resolvedWindowTitle,
        string? foregroundWindowTitle,
        string? focusedElementAutomationId,
        string? focusedElementName,
        string? focusedElementRole,
        bool scopeLooksLikeDialogBoundary)
    {
        if (!string.Equals(selector.Role, "window", StringComparison.OrdinalIgnoreCase) ||
            string.IsNullOrWhiteSpace(selector.Name))
        {
            return false;
        }

        if (SelectorMatchesWindowTitle(selector, resolvedWindowTitle))
        {
            return false;
        }

        if (!SelectorMatchesWindowTitle(selector, foregroundWindowTitle))
        {
            return false;
        }

        return scopeLooksLikeDialogBoundary ||
               LooksLikeFileNameField(focusedElementAutomationId, focusedElementName, focusedElementRole);
    }

    internal static bool WindowMatchesScopeIdentity(int windowHandle, int processId, ModalScopeState stickyScope)
    {
        if (TryParseTargetHwnd(stickyScope.Hwnd, out var stickyHandle) && stickyHandle != 0)
        {
            return windowHandle == stickyHandle;
        }

        if (TryParseTargetPid(stickyScope.Pid, out var stickyPid) && stickyPid != 0)
        {
            return processId == stickyPid;
        }

        return false;
    }

    internal static ObservationStickyScopeContract BuildObservationStickyScopeContract(
        ModalScopeState? stickyScope,
        bool stickyScopeStillAvailable)
    {
        if (stickyScope is null)
        {
            return new ObservationStickyScopeContract(null, null, false);
        }

        if (stickyScopeStillAvailable)
        {
            return new ObservationStickyScopeContract(stickyScope.StickyScopeStatus, "unchanged", false);
        }

        return new ObservationStickyScopeContract("cleared", "cleared", true);
    }

    private string ResolveScopeSource(TargetWindow targetWindow, TargetSelector selector)
    {
        if (!string.IsNullOrWhiteSpace(selector.ScopeId))
        {
            return "explicit_scope_id";
        }

        if (!string.IsNullOrWhiteSpace(targetWindow.Title) ||
            !string.IsNullOrWhiteSpace(targetWindow.Pid) ||
            !string.IsNullOrWhiteSpace(targetWindow.Hwnd) ||
            !string.IsNullOrWhiteSpace(selector.Root))
        {
            return "explicit_target_window";
        }

        return stickyScope is not null ? "sticky_modal_scope" : "process_name_fallback";
    }

    private OpenReverseResolvedScopeResult? BuildResolvedWindowScopeResult(
        TargetWindow targetWindow,
        TargetSelector selector,
        AutomationElement? window,
        string scopeBindingMode)
    {
        if (window is null)
        {
            return null;
        }

        var handle = TryGetWindowHandle(window);
        var pid = window.Properties.ProcessId.IsSupported
            ? window.Properties.ProcessId.ValueOrDefault
            : 0;
        var processName = (pid > 0 ? ResolveProcessName(pid) : null) ?? targetWindow.ProcessName;
        var windowTitle = AutomationPropertyAccess.TryGetString(() => window.Name);

        return BuildTransientScopeResult(
            hwnd: handle == 0 ? null : handle.ToString(),
            pid: pid == 0 ? null : pid.ToString(),
            processName: processName,
            windowTitle: windowTitle,
            scopeKind: RequiresActiveModalWindow(selector) ? "active_modal_window" : "top_level_window",
            scopeSource: ResolveScopeSource(targetWindow, selector),
            scopeBindingMode: scopeBindingMode,
            stickyScopeStatus: stickyScope?.StickyScopeStatus,
            stickyScopeTransition: stickyScope is null ? null : "unchanged");
    }

    private static string? ReadElementValue(AutomationElement element)
    {
        if (element.Patterns.Value.TryGetPattern(out var valuePattern))
        {
            return valuePattern.Value;
        }

        return AutomationPropertyAccess.TryGetString(() => element.Name);
    }

    private OpenReverseValueResult BuildValueResult(
        TargetWindow targetWindow,
        TargetSelector selector,
        AutomationElement element,
        string? currentValue,
        string? beforeValue,
        string? expectedValue)
    {
        var scope = RememberScopeContract(
            BuildCurrentScopeResult(targetWindow, selector) ??
            BuildResolvedWindowScopeResult(targetWindow, selector, currentWindow, "fresh"));
        var actualWindowTitle = ResolveActionActualWindowTitle(
            currentWindow is not null
                ? AutomationPropertyAccess.TryGetString(() => currentWindow.Name)
                : null,
            scope);

        return new OpenReverseValueResult
        {
            TargetResolved = true,
            WindowRef = currentWindow is not null ? ResolveWindowId(currentWindow) : null,
            ActualProcessName = scope?.ResolvedProcessName ?? targetWindow.ProcessName,
            ActualWindowTitle = actualWindowTitle,
            CurrentValue = currentValue,
            BeforeValue = beforeValue,
            ExpectedValue = expectedValue,
            MatchedAutomationId = AutomationPropertyAccess.TryGetString(() => element.AutomationId) ?? selector.AutomationId,
            MatchedName = AutomationPropertyAccess.TryGetString(() => element.Name) ?? selector.Name,
            MatchedControlType = element.ControlType.ToString().ToLowerInvariant(),
            MatchedFrameworkId = element.FrameworkType.ToString(),
            MatchedIsEnabled = element.Properties.IsEnabled.IsSupported ? element.Properties.IsEnabled.ValueOrDefault : null,
            Scope = scope,
        };
    }

    private AutomationElement? ResolveForegroundWindowElement(ForegroundWindowSnapshot foreground)
    {
        if (!TryParseTargetHwnd(foreground.Hwnd, out var foregroundHandle) || foregroundHandle == 0)
        {
            return null;
        }

        try
        {
            return automation.Value.GetDesktop()
                .FindAllChildren()
                .FirstOrDefault(candidate => TryGetWindowHandle(candidate) == foregroundHandle);
        }
        catch
        {
            return null;
        }
    }

    private ScopedWindowDiagnostics? NormalizeWaitTimeoutDiagnostics(
        TargetSelector selector,
        ScopedWindowDiagnostics? diagnostics,
        ForegroundWindowSnapshot foreground,
        OpenReverseHostFocusedElementSnapshot focused)
    {
        if (diagnostics is null)
        {
            return null;
        }

        if (!ShouldPromoteForegroundWindowForWait(
                selector,
                resolvedWindowTitle: diagnostics.ActualWindowTitle,
                foregroundWindowTitle: foreground.Title,
                focusedElementAutomationId: focused.AutomationId,
                focusedElementName: focused.Name,
                focusedElementRole: focused.Role,
                scopeLooksLikeDialogBoundary: false))
        {
            return diagnostics;
        }

        var evidence = diagnostics.Evidence.ToList();
        evidence.Add($"timeout_foreground_candidate={(foreground.Title ?? "unknown")} [{(foreground.ProcessName ?? "unknown")}]");
        if (!string.IsNullOrWhiteSpace(focused.Name))
        {
            evidence.Add($"timeout_focus={focused.Name} [{focused.Role ?? "unknown"}]");
        }

        var selectorLabel = !string.IsNullOrWhiteSpace(selector.Name)
            ? selector.Name
            : selector.Role ?? "requested modal/root";

        return diagnostics with
        {
            ActualProcessName = foreground.ProcessName ?? diagnostics.ActualProcessName,
            ActualWindowTitle = foreground.Title ?? diagnostics.ActualWindowTitle,
            Summary = $"UIA observed foreground evidence for '{selectorLabel}' but could not establish a grounded modal/root scope before timeout.",
            Evidence = evidence,
        };
    }

    private static string? ResolveElementProcessName(AutomationElement element)
    {
        var pid = element.Properties.ProcessId.IsSupported
            ? element.Properties.ProcessId.ValueOrDefault
            : 0;

        return pid > 0 ? ResolveProcessName(pid) : null;
    }

    private static string NormalizeProcessName(string processName)
    {
        return Path.GetFileNameWithoutExtension(processName.Trim()).ToLowerInvariant();
    }

    private static string? ResolveProcessName(int processId)
    {
        if (processId <= 0)
        {
            return null;
        }

        try
        {
            return Process.GetProcessById(processId).ProcessName;
        }
        catch
        {
            return null;
        }
    }

    private static bool WindowMatchesProcessName(AutomationElement window, string normalizedProcessName)
    {
        if (!window.Properties.ProcessId.IsSupported)
        {
            return false;
        }

        var processId = window.Properties.ProcessId.ValueOrDefault;

        if (processId <= 0)
        {
            return false;
        }

        try
        {
            var process = Process.GetProcessById(processId);
            return string.Equals(process.ProcessName, normalizedProcessName, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static int TryGetWindowHandle(AutomationElement element)
    {
        if (!element.Properties.NativeWindowHandle.IsSupported)
        {
            return 0;
        }

        return (int)AutomationPropertyAccess.TryGetNativeInt(() => element.Properties.NativeWindowHandle.ValueOrDefault);
    }

    internal static bool IsPopupContextRootControlType(FlaUI.Core.Definitions.ControlType controlType)
    {
        return controlType == FlaUI.Core.Definitions.ControlType.Window ||
               controlType == FlaUI.Core.Definitions.ControlType.Menu ||
               controlType == FlaUI.Core.Definitions.ControlType.Pane;
    }

    private WindowFamilyCandidate? TryCreateWindowFamilyCandidate(AutomationElement element)
    {
        var handle = TryGetWindowHandle(element);
        if (handle == 0)
        {
            return null;
        }

        var foreground = CaptureForegroundWindowSnapshot();
        return new WindowFamilyCandidate(
            Handle: handle,
            OwnerHandle: GetOwnerWindowHandle(handle),
            RootOwnerHandle: GetRootOwnerWindowHandle(handle),
            Title: AutomationPropertyAccess.TryGetString(() => element.Name),
            IsForeground: string.Equals(handle.ToString(), foreground.Hwnd, StringComparison.OrdinalIgnoreCase));
    }

    private PopupContextRootCandidate CreatePopupContextRootCandidate(
        AutomationElement element,
        TargetSelector selector,
        ForegroundWindowSnapshot foreground,
        int currentProcessId,
        int familyHandle,
        string? normalizedTargetProcessName)
    {
        var handle = TryGetWindowHandle(element);
        var title = AutomationPropertyAccess.TryGetString(() => element.Name);
        var isSameProcess = currentProcessId != 0 &&
                            element.Properties.ProcessId.IsSupported &&
                            element.Properties.ProcessId.ValueOrDefault == currentProcessId;
        var matchesTargetProcess = !string.IsNullOrWhiteSpace(normalizedTargetProcessName) &&
                                   WindowMatchesProcessName(element, normalizedTargetProcessName);
        var isForeground = handle != 0 &&
                           string.Equals(handle.ToString(), foreground.Hwnd, StringComparison.OrdinalIgnoreCase);
        var ownerHandle = GetOwnerWindowHandle(handle);
        var rootOwnerHandle = GetRootOwnerWindowHandle(handle);
        var attachedToFamily = WindowFamilyScope.IsAttachedToWindowFamily(
            handle,
            ownerHandle,
            rootOwnerHandle,
            familyHandle);

        return new PopupContextRootCandidate(
            Handle: handle,
            OwnerHandle: ownerHandle,
            RootOwnerHandle: rootOwnerHandle,
            ControlType: element.ControlType.ToString(),
            Title: title,
            IsForeground: isForeground,
            IsSameProcess: isSameProcess || matchesTargetProcess,
            IsAttachedToFamily: attachedToFamily,
            TitleMatchesSelector: SelectorMatchesWindowTitle(selector, title),
            ContainsRequestedTarget: CandidateContainsRequestedTarget(element, selector),
            ContainsSaveLikeControl: ContainsSaveLikeControl(element));
    }

    private static bool PopupContextRootCandidateMatches(PopupContextRootCandidate left, PopupContextRootCandidate right)
    {
        return left.Handle == right.Handle &&
               left.OwnerHandle == right.OwnerHandle &&
               left.RootOwnerHandle == right.RootOwnerHandle &&
               string.Equals(left.ControlType, right.ControlType, StringComparison.OrdinalIgnoreCase) &&
               string.Equals(left.Title, right.Title, StringComparison.Ordinal) &&
               left.IsForeground == right.IsForeground &&
               left.IsSameProcess == right.IsSameProcess &&
               left.IsAttachedToFamily == right.IsAttachedToFamily &&
               left.TitleMatchesSelector == right.TitleMatchesSelector &&
               left.ContainsRequestedTarget == right.ContainsRequestedTarget &&
               left.ContainsSaveLikeControl == right.ContainsSaveLikeControl;
    }

    private static int ResolveWindowFamilyHandle(AutomationElement window)
    {
        var handle = TryGetWindowHandle(window);
        if (handle == 0)
        {
            return 0;
        }

        var rootOwnerHandle = GetRootOwnerWindowHandle(handle);
        return rootOwnerHandle != 0 ? rootOwnerHandle : handle;
    }

    private static bool IsElementAttachedToWindowFamily(AutomationElement element, int familyHandle)
    {
        var handle = TryGetWindowHandle(element);
        if (handle == 0 || familyHandle == 0)
        {
            return false;
        }

        return WindowFamilyScope.IsAttachedToWindowFamily(
            handle,
            GetOwnerWindowHandle(handle),
            GetRootOwnerWindowHandle(handle),
            familyHandle);
    }

    private static int GetOwnerWindowHandle(int handle)
    {
        if (handle == 0)
        {
            return 0;
        }

        return GetWindowNative(new IntPtr(handle), GW_OWNER).ToInt32();
    }

    private static int GetRootOwnerWindowHandle(int handle)
    {
        if (handle == 0)
        {
            return 0;
        }

        return GetAncestorNative(new IntPtr(handle), GA_ROOTOWNER).ToInt32();
    }

    private static string ResolveWindowId(AutomationElement window)
    {
        return window.Properties.NativeWindowHandle.IsSupported
            ? AutomationPropertyAccess.TryGetNativeInt(() => window.Properties.NativeWindowHandle.Value).ToString()
            : AutomationPropertyAccess.TryGetString(() => window.AutomationId)
                ?? AutomationPropertyAccess.TryGetString(() => window.Name)
                ?? "window";
    }

    private static string CreateNodeId(AutomationElement element, int index)
    {
        var automationId = AutomationPropertyAccess.TryGetString(() => element.AutomationId);

        return !string.IsNullOrWhiteSpace(automationId)
            ? automationId
            : $"uia-node-{index}";
    }

    private static IReadOnlyList<string> ResolveSupportedActions(AutomationElement element)
    {
        var actions = new List<string>();

        if (element.Patterns.Invoke.TryGetPattern(out _))
        {
            actions.Add("click");
        }

        if (element.Patterns.ExpandCollapse.TryGetPattern(out _))
        {
            actions.Add("expand");
        }

        if (element.Patterns.SelectionItem.TryGetPattern(out _))
        {
            actions.Add("select");
        }

        if (element.Patterns.Value.TryGetPattern(out _))
        {
            actions.Add("type");
        }

        return actions;
    }

    private static List<VirtualKeyShort> ResolveHotkey(IReadOnlyList<string>? hotkey)
    {
        if (hotkey is null)
        {
            return [];
        }

        var keys = new List<VirtualKeyShort>();

        foreach (var token in hotkey)
        {
            if (TryResolveVirtualKey(token, out var key))
            {
                keys.Add(key);
            }
        }

        return keys;
    }

    private static bool TryResolveVirtualKey(string? token, out VirtualKeyShort key)
    {
        key = default;

        if (string.IsNullOrWhiteSpace(token))
        {
            return false;
        }

        var normalized = token.Trim().ToUpperInvariant();

        switch (normalized)
        {
            case "CTRL":
            case "CONTROL":
                key = VirtualKeyShort.CONTROL;
                return true;
            case "SHIFT":
                key = VirtualKeyShort.SHIFT;
                return true;
            case "ALT":
                key = VirtualKeyShort.ALT;
                return true;
            case "ENTER":
            case "RETURN":
                key = VirtualKeyShort.RETURN;
                return true;
            case "TAB":
                key = VirtualKeyShort.TAB;
                return true;
            case "ESC":
            case "ESCAPE":
                key = VirtualKeyShort.ESCAPE;
                return true;
        }

        if (normalized.Length == 1 && char.IsLetterOrDigit(normalized[0]))
        {
            var enumName = $"KEY_{normalized}";

            if (Enum.TryParse(enumName, out VirtualKeyShort parsedKey))
            {
                key = parsedKey;
                return true;
            }
        }

        return false;
    }

    private static bool IsKeyboardDocumentTarget(AutomationElement element, BrokerElementReference? target)
    {
        if (string.Equals(target?.Role, "document", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return element.ControlType == FlaUI.Core.Definitions.ControlType.Document;
    }

    private sealed record WindowContext(AutomationElement ActiveWindow, IReadOnlyList<AutomationElement> Descendants);

    private sealed record ScopedWindowDiagnostics(
        string? ActualProcessName,
        string? ActualWindowTitle,
        string? Summary,
        IReadOnlyList<string> Evidence);

    private static bool? ResolveExpandedState(AutomationElement element)
    {
        if (!element.Patterns.ExpandCollapse.TryGetPattern(out var expandPattern))
        {
            return null;
        }

        return expandPattern.ExpandCollapseState == FlaUI.Core.Definitions.ExpandCollapseState.Expanded;
    }

    private static BrokerActionExecution Success(OpenReverseResolvedScopeResult? scope)
    {
        return new BrokerActionExecution
        {
            Success = true,
            ExecutionBackend = "native_adapter",
            Scope = scope,
        };
    }

    private ForegroundWindowSnapshot CaptureForegroundWindowSnapshot()
    {
        var foregroundHandle = GetForegroundWindowNative();
        if (foregroundHandle == IntPtr.Zero)
        {
            return new ForegroundWindowSnapshot();
        }

        _ = GetWindowThreadProcessIdNative(foregroundHandle, out var processId);

        var title = string.Empty;
        try
        {
            var titleBuilder = new StringBuilder(1024);
            _ = GetWindowTextNative(foregroundHandle, titleBuilder, titleBuilder.Capacity);
            title = titleBuilder.ToString();
        }
        catch
        {
            title = string.Empty;
        }

        var processName = processId != 0 ? ResolveProcessName((int)processId) : null;
        return new ForegroundWindowSnapshot
        {
            Hwnd = foregroundHandle.ToInt64().ToString(),
            Pid = processId != 0 ? processId.ToString() : null,
            ProcessName = processName,
            Title = string.IsNullOrWhiteSpace(title) ? null : title,
        };
    }

    private void TryForceForeground(IntPtr windowHandle, int processId)
    {
        var currentThreadId = GetCurrentThreadIdNative();
        var foregroundHandle = GetForegroundWindowNative();
        var foregroundThreadId = foregroundHandle != IntPtr.Zero ? GetWindowThreadProcessIdNative(foregroundHandle, out _) : 0u;
        var targetThreadId = GetWindowThreadProcessIdNative(windowHandle, out _);
        var attachedForeground = false;
        var attachedTarget = false;

        try
        {
            if (foregroundThreadId != 0 && foregroundThreadId != currentThreadId)
            {
                attachedForeground = AttachThreadInputNative(currentThreadId, foregroundThreadId, true);
            }

            if (targetThreadId != 0 && targetThreadId != currentThreadId)
            {
                attachedTarget = AttachThreadInputNative(currentThreadId, targetThreadId, true);
            }

            ShowWindowAsyncNative(windowHandle, SW_RESTORE);
            SetForegroundWindowNative(windowHandle);
            SetActiveWindowNative(windowHandle);
            BringWindowToTopNative(windowHandle);
            _ = TryAppActivate(processId);
        }
        finally
        {
            if (attachedTarget)
            {
                _ = AttachThreadInputNative(currentThreadId, targetThreadId, false);
            }

            if (attachedForeground)
            {
                _ = AttachThreadInputNative(currentThreadId, foregroundThreadId, false);
            }
        }
    }

    private static bool TryAppActivate(int processId)
    {
        object? shell = null;
        try
        {
            var shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType is null)
            {
                return false;
            }

            shell = Activator.CreateInstance(shellType);
            var result = shellType.InvokeMember("AppActivate", BindingFlags.InvokeMethod, null, shell, [processId]);
            return result is bool activated && activated;
        }
        catch
        {
            return false;
        }
        finally
        {
            if (shell is not null && Marshal.IsComObject(shell))
            {
                Marshal.ReleaseComObject(shell);
            }
        }
    }
}

internal sealed class NoOpAutomationSession : IBrokerAutomationSession
{
    public Task<CaptureWindowResult> CaptureWindowAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();

        return Task.FromResult(new CaptureWindowResult
        {
            WindowId = $"stub:{targetWindow.ProcessName ?? targetWindow.Title ?? "window"}",
            Title = targetWindow.Title ?? targetWindow.ProcessName ?? "Broker Runtime Ready",
            ScreenshotId = "stub-screenshot",
            ProcessName = targetWindow.ProcessName,
        });
    }

    public Task<IReadOnlyList<SnapshotNode>> EnumerateControlsAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult<IReadOnlyList<SnapshotNode>>([]);
    }

    public bool IsTargetWindowForeground()
    {
        return false;
    }

    public bool TryActivateTargetWindow()
    {
        return false;
    }

    public OpenReverseHostForegroundSnapshot GetForegroundStateSnapshot()
    {
        return new OpenReverseHostForegroundSnapshot();
    }

    public OpenReverseHostFocusedElementSnapshot GetFocusedElementStateSnapshot()
    {
        return new OpenReverseHostFocusedElementSnapshot();
    }

    public object GetForegroundProofSnapshot()
    {
        return new
        {
            target = new { pid = (string?)null, hwnd = (string?)null, title = (string?)null, process_name = (string?)null },
            current = new { pid = (string?)null, hwnd = (string?)null, title = (string?)null },
            foreground = new { pid = (string?)null, hwnd = (string?)null, title = (string?)null },
            is_foreground = false,
        };
    }

    public bool TryStabilizeWindowContext()
    {
        return false;
    }

    public bool TryStabilizeWindowContextAfterOverwrite()
    {
        return false;
    }

    public Task<BrokerActionExecution> ExecuteActionAsync(
        ExecuteActionPayload payload,
        BrokerElementReference? target,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(new BrokerActionExecution
        {
            Success = false,
            ExecutionBackend = "native_adapter",
            FailureReason = "No real FlaUI session is attached to the broker runtime.",
        });
    }

    public Task<VerifyPostconditionResult> VerifyPostconditionAsync(VerifyPostconditionPayload payload, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(new VerifyPostconditionResult
        {
            Verified = false,
            Evidence = ["no-op-session"],
            Summary = "No real FlaUI session is attached to the broker runtime.",
        });
    }
}
