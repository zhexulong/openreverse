using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using DesktopBroker.FlaUi;

namespace DesktopBroker.Models;

public sealed class BrokerResponseEnvelope
{
    [JsonPropertyName("request_id")]
    public string RequestId { get; init; } = string.Empty;

    [JsonPropertyName("success")]
    public bool Success { get; init; }

    [JsonPropertyName("result")]
    public JsonNode? Result { get; init; }

    [JsonPropertyName("refusal_reason")]
    public string? RefusalReason { get; init; }

    [JsonPropertyName("review")]
    public BrokerReview Review { get; init; } = new();

    [JsonPropertyName("logs")]
    public IReadOnlyList<BrokerLogEntry> Logs { get; init; } = [];
}

public sealed class BrokerReview
{
    [JsonPropertyName("first_pass_ok")]
    public bool? FirstPassOk { get; init; }

    [JsonPropertyName("second_pass_ok")]
    public bool SecondPassOk { get; init; }

    [JsonPropertyName("allowlist_match")]
    public bool AllowlistMatch { get; init; }

    [JsonPropertyName("dry_run_used")]
    public bool? DryRunUsed { get; init; }

    [JsonPropertyName("destructive_blocked")]
    public bool? DestructiveBlocked { get; init; }
}

public sealed class BrokerLogEntry
{
    [JsonPropertyName("kind")]
    public string Kind { get; init; } = string.Empty;

    [JsonPropertyName("message")]
    public string Message { get; init; } = string.Empty;

    [JsonPropertyName("timestamp")]
    public string Timestamp { get; init; } = DateTimeOffset.UtcNow.ToString("O");
}

public sealed class CaptureWindowResult
{
    [JsonPropertyName("window_id")]
    public string WindowId { get; init; } = string.Empty;

    [JsonPropertyName("title")]
    public string Title { get; init; } = string.Empty;

    [JsonPropertyName("screenshot_id")]
    public string ScreenshotId { get; init; } = string.Empty;

    [JsonPropertyName("process_name")]
    public string? ProcessName { get; init; }

    [JsonPropertyName("scope")]
    public OpenReverseResolvedScopeResult? Scope { get; init; }

    [JsonPropertyName("captured_at")]
    public string CapturedAt { get; init; } = DateTimeOffset.UtcNow.ToString("O");
}

public sealed class EnumerateControlsResult
{
    [JsonPropertyName("nodes")]
    public IReadOnlyList<SnapshotNode> Nodes { get; init; } = [];

    [JsonPropertyName("raw_artifact_id")]
    public string? RawArtifactId { get; init; }
}

public sealed class SnapshotNode
{
    [JsonPropertyName("node_id")]
    public string NodeId { get; init; } = string.Empty;

    [JsonPropertyName("automation_id")]
    public string? AutomationId { get; init; }

    [JsonPropertyName("role")]
    public string Role { get; init; } = string.Empty;

    [JsonPropertyName("name")]
    public string Name { get; init; } = string.Empty;

    [JsonPropertyName("source")]
    public string Source { get; init; } = "uia";

    [JsonPropertyName("expanded")]
    public bool? Expanded { get; init; }

    [JsonPropertyName("actions")]
    public IReadOnlyList<string> Actions { get; init; } = [];

    [JsonPropertyName("children")]
    public IReadOnlyList<string> Children { get; init; } = [];

    [JsonPropertyName("attrs")]
    public JsonObject Attrs { get; init; } = new();
}

public sealed class ExecuteActionResult
{
    [JsonPropertyName("postcondition_verified")]
    public bool PostconditionVerified { get; init; }

    [JsonPropertyName("execution_backend")]
    public string ExecutionBackend { get; init; } = "native_adapter";
}

public sealed class VerifyPostconditionResult
{
    [JsonPropertyName("verified")]
    public bool Verified { get; init; }

    [JsonPropertyName("verified_state")]
    public string? VerifiedState { get; init; }

    [JsonPropertyName("verification_error_code")]
    public string? VerificationErrorCode { get; init; }

    [JsonPropertyName("top_level_target_hwnd")]
    public string? TopLevelTargetHwnd { get; init; }

    [JsonPropertyName("top_level_target_title")]
    public string? TopLevelTargetTitle { get; init; }

    [JsonPropertyName("top_level_target_pid")]
    public string? TopLevelTargetPid { get; init; }

    [JsonPropertyName("top_level_target_process_name")]
    public string? TopLevelTargetProcessName { get; init; }

    [JsonPropertyName("evidence")]
    public IReadOnlyList<string> Evidence { get; init; } = [];

    [JsonPropertyName("summary")]
    public string Summary { get; init; } = string.Empty;
}

public sealed class ExplainActionPlanResult
{
    [JsonPropertyName("dry_run")]
    public bool DryRun { get; init; } = true;

    [JsonPropertyName("summary")]
    public string Summary { get; init; } = string.Empty;

    [JsonPropertyName("planned_steps")]
    public IReadOnlyList<string> PlannedSteps { get; init; } = [];
}
