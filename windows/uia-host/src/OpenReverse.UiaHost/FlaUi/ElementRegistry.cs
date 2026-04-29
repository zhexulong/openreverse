using DesktopBroker.Models;

namespace DesktopBroker.FlaUi;

public sealed class ElementRegistry
{
    private readonly Dictionary<string, BrokerElementReference> elements = new(StringComparer.OrdinalIgnoreCase);

    public void Replace(IEnumerable<SnapshotNode> nodes)
    {
        elements.Clear();

        foreach (var node in nodes)
        {
            elements[node.NodeId] = new BrokerElementReference(
                node.NodeId,
                node.AutomationId,
                node.Name,
                node.Role,
                node.Actions,
                node);
        }
    }

    public BrokerElementReference? Resolve(TargetSelector? target)
    {
        if (target is null)
        {
            return null;
        }

        if (!string.IsNullOrWhiteSpace(target.NodeId) && elements.TryGetValue(target.NodeId, out var byNodeId))
        {
            return byNodeId;
        }

        return elements.Values.FirstOrDefault(element =>
            (!string.IsNullOrWhiteSpace(target.AutomationId) && string.Equals(element.AutomationId, target.AutomationId, StringComparison.OrdinalIgnoreCase)) ||
            (!string.IsNullOrWhiteSpace(target.Name) && AutomationPropertyAccess.TryMatchesNormalizedIgnoreCase(() => element.Name, target.Name)));
    }

}

public sealed record BrokerElementReference(
    string NodeId,
    string? AutomationId,
    string Name,
    string Role,
    IReadOnlyList<string> Actions,
    SnapshotNode Snapshot);
