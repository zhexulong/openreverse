using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace DesktopBroker.Models;

public sealed class BrokerRequestEnvelope
{
    [JsonPropertyName("command")]
    public string Command { get; init; } = string.Empty;

    [JsonPropertyName("request_id")]
    public string RequestId { get; init; } = string.Empty;

    [JsonPropertyName("session_id")]
    public string SessionId { get; init; } = string.Empty;

    [JsonPropertyName("target_window")]
    public TargetWindow TargetWindow { get; init; } = new();

    [JsonPropertyName("source")]
    public string Source { get; init; } = "uia";

    [JsonPropertyName("risk_class")]
    public string RiskClass { get; init; } = "low";

    [JsonPropertyName("payload")]
    public JsonNode Payload { get; init; } = new JsonObject();
}

public sealed class TargetWindow
{
    [JsonPropertyName("title")]
    public string? Title { get; init; }

    [JsonPropertyName("process_name")]
    public string? ProcessName { get; init; }

    [JsonPropertyName("pid")]
    public string? Pid { get; init; }

    [JsonPropertyName("hwnd")]
    public string? Hwnd { get; init; }
}

public sealed class TargetSelector
{
    [JsonPropertyName("scope_id")]
    public string? ScopeId { get; init; }

    [JsonPropertyName("promote_scope")]
    public bool? PromoteScope { get; init; }

    [JsonPropertyName("node_id")]
    public string? NodeId { get; init; }

    [JsonPropertyName("root")]
    public string? Root { get; init; }

    [JsonPropertyName("automation_id")]
    public string? AutomationId { get; init; }

    [JsonPropertyName("name")]
    public string? Name { get; init; }

    [JsonPropertyName("role")]
    public string? Role { get; init; }

    [JsonPropertyName("bounds")]
    public BoundsModel? Bounds { get; init; }
}

public sealed class BoundsModel
{
    [JsonPropertyName("x")]
    public int X { get; init; }

    [JsonPropertyName("y")]
    public int Y { get; init; }

    [JsonPropertyName("width")]
    public int Width { get; init; }

    [JsonPropertyName("height")]
    public int Height { get; init; }
}

public sealed class ExecuteActionPayload
{
    [JsonPropertyName("action_type")]
    public string ActionType { get; init; } = string.Empty;

    [JsonPropertyName("operation_family")]
    public string? OperationFamily { get; init; }

    [JsonPropertyName("helper_name")]
    public string? HelperName { get; init; }

    [JsonPropertyName("target")]
    public TargetSelector? Target { get; init; }

    [JsonPropertyName("text")]
    public string? Text { get; init; }

    [JsonPropertyName("hotkey")]
    public string[]? Hotkey { get; init; }

    [JsonPropertyName("expected_postcondition")]
    public string? ExpectedPostcondition { get; init; }

    [JsonPropertyName("expected_postcondition_template")]
    public JsonNode? ExpectedPostconditionTemplate { get; init; }

    [JsonPropertyName("script")]
    public string? Script { get; init; }
}

public sealed class VerifyPostconditionPayload
{
    [JsonPropertyName("expected_condition")]
    public string ExpectedCondition { get; init; } = string.Empty;

    [JsonPropertyName("expected_postcondition_template")]
    public JsonNode? ExpectedPostconditionTemplate { get; init; }

    [JsonPropertyName("target")]
    public TargetSelector? Target { get; init; }
}
