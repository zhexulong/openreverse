using System.Text.Json.Nodes;

namespace DesktopBroker.Models;

public sealed class OpenReverseHostRequestEnvelope
{
    public string RequestId { get; set; } = string.Empty;

    public string SessionId { get; set; } = string.Empty;

    public OpenReverseHostAction Action { get; set; } = new();

    public OpenReverseHostPolicyContext PolicyContext { get; set; } = new();

    public Dictionary<string, object?>? ExpectedState { get; set; }
}

public sealed class OpenReverseHostPolicyContext
{
    public List<string> AllowedRoots { get; set; } = [];

    public List<string> BlockedCapabilities { get; set; } = [];

    public string Operator { get; set; } = "openreverse";

    public bool RequiresHumanReview { get; set; }
}

public sealed class OpenReverseHostAction
{
    public string Kind { get; set; } = string.Empty;

    public string? Scope { get; set; }

    public string? Target { get; set; }

    public OpenReverseHostTargetWindow? TargetWindow { get; set; }

    public string? Text { get; set; }

    public List<string>? Keys { get; set; }

    public string? ExpectedCondition { get; set; }

    public JsonObject? ExpectedPostconditionTemplate { get; set; }

    public OpenReverseHostControlTarget? ControlTarget { get; set; }
}

public sealed class OpenReverseHostTargetWindow
{
    public string? ProcessName { get; set; }

    public string? Title { get; set; }

    public string? Pid { get; set; }

    public string? Hwnd { get; set; }
}

public sealed class OpenReverseHostControlTarget
{
    public string? ProcessName { get; set; }

    public string? ScopeId { get; set; }

    public bool? PromoteScope { get; set; }

    public string? Root { get; set; }

    public string? NodeId { get; set; }

    public string? AutomationId { get; set; }

    public string? ControlType { get; set; }

    public string? Name { get; set; }

    public BoundsModel? Bounds { get; set; }

    public int? TimeoutMs { get; set; }
}

public sealed class OpenReverseHostResponseEnvelope
{
    public string RequestId { get; set; } = string.Empty;

    public string Status { get; set; } = "failed";

    public string StartedAt { get; set; } = string.Empty;

    public string FinishedAt { get; set; } = string.Empty;

    public List<OpenReverseHostArtifact> Artifacts { get; set; } = [];

    public OpenReverseHostStateHandle? StateHandle { get; set; }

    public OpenReverseHostSafetyEvent SafetyEvent { get; set; } = new();

    public OpenReverseHostError? Error { get; set; }
}

public sealed class OpenReverseHostArtifact
{
    public string? Kind { get; set; }

    public string? MimeType { get; set; }

    public string? Ref { get; set; }

    public string? ContentBase64 { get; set; }
}

public sealed class OpenReverseHostStateHandle
{
    public string? ScreenshotRef { get; set; }

    public string? WindowRef { get; set; }

    public string? StateLabel { get; set; }

    public List<string>? EvidenceRefs { get; set; }

    public bool? TargetResolved { get; set; }

    public bool? TargetActivated { get; set; }

    public string? ScopeUsed { get; set; }

    public string? ResolvedScopeId { get; set; }

    public string? ResolvedHwnd { get; set; }

    public string? ResolvedPid { get; set; }

    public string? ResolvedProcessName { get; set; }

    public string? ResolvedWindowTitle { get; set; }

    public string? ResolvedScopeKind { get; set; }

    public string? ScopeSource { get; set; }

    public string? ResolvedScopeStatus { get; set; }

    public string? ScopeBindingMode { get; set; }

    public string? StickyScopeStatus { get; set; }

    public string? StickyScopeTransition { get; set; }

    public string? ResolutionErrorCode { get; set; }

    public string? VerificationErrorCode { get; set; }

    public string? VerifiedState { get; set; }

    public string? TopLevelTargetHwnd { get; set; }

    public string? TopLevelTargetTitle { get; set; }

    public string? TopLevelTargetPid { get; set; }

    public string? TopLevelTargetProcessName { get; set; }

    public OpenReverseHostForegroundSnapshot? ForegroundBefore { get; set; }

    public OpenReverseHostForegroundSnapshot? ForegroundAfter { get; set; }

    public OpenReverseHostFocusedElementSnapshot? FocusedElementBefore { get; set; }

    public OpenReverseHostFocusedElementSnapshot? FocusedElementAfter { get; set; }

    public string? ActualProcessName { get; set; }

    public string? ActualWindowTitle { get; set; }

    public string? CurrentValue { get; set; }

    public string? BeforeValue { get; set; }

    public string? ExpectedValue { get; set; }

    public string? MatchedAutomationId { get; set; }

    public string? MatchedName { get; set; }

    public string? MatchedControlType { get; set; }

    public string? MatchedFrameworkId { get; set; }

    public bool? MatchedIsEnabled { get; set; }

    public IReadOnlyList<SnapshotNode>? Nodes { get; set; }

    public string? RawArtifactId { get; set; }

    public double? TreeConfidence { get; set; }

    public bool? Verified { get; set; }

    public IReadOnlyList<string>? Evidence { get; set; }

    public string? Summary { get; set; }
}

public sealed class OpenReverseHostForegroundSnapshot
{
    public string? Hwnd { get; set; }

    public string? Pid { get; set; }

    public string? ProcessName { get; set; }

    public string? WindowTitle { get; set; }
}

public sealed class OpenReverseHostFocusedElementSnapshot
{
    public string? AutomationId { get; set; }

    public string? Name { get; set; }

    public string? Role { get; set; }
}

public sealed class OpenReverseHostSafetyEvent
{
    public string Decision { get; set; } = "review_required";

    public string? Reason { get; set; }

    public List<string>? PolicyRefs { get; set; }
}

public sealed class OpenReverseHostError
{
    public string? Code { get; set; }

    public string? Message { get; set; }
}
