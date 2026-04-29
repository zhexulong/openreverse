using DesktopBroker.Models;

namespace DesktopBroker.FlaUi;

public sealed class OpenReverseValueResultCache
{
    private readonly TimeSpan maxAge;
    private CacheEntry? entry;

    public OpenReverseValueResultCache(TimeSpan? maxAge = null)
    {
        this.maxAge = maxAge ?? TimeSpan.FromSeconds(5);
    }

    public void Remember(
        TargetWindow targetWindow,
        TargetSelector selector,
        OpenReverseValueResult result,
        DateTimeOffset? now = null)
    {
        if (!result.TargetResolved)
        {
            return;
        }

        entry = new CacheEntry(
            CloneTargetWindow(targetWindow),
            CloneTargetSelector(selector),
            result,
            now ?? DateTimeOffset.UtcNow);
    }

    public bool TryReuse(
        TargetWindow targetWindow,
        TargetSelector selector,
        out OpenReverseValueResult? result,
        DateTimeOffset? now = null)
    {
        result = null;

        if (entry is null)
        {
            return false;
        }

        var currentTime = now ?? DateTimeOffset.UtcNow;
        if (currentTime - entry.StoredAt > maxAge)
        {
            entry = null;
            return false;
        }

        if (!Matches(targetWindow, selector, entry))
        {
            return false;
        }

        result = entry.Result;
        return true;
    }

    private static bool Matches(TargetWindow targetWindow, TargetSelector selector, CacheEntry entry)
    {
        return MatchesString(targetWindow.ProcessName, entry.TargetWindow.ProcessName)
            && MatchesString(targetWindow.Title, entry.TargetWindow.Title)
            && MatchesString(targetWindow.Pid, entry.TargetWindow.Pid)
            && MatchesString(targetWindow.Hwnd, entry.TargetWindow.Hwnd)
            && MatchesString(selector.Root, entry.Selector.Root)
            && MatchesString(selector.NodeId, entry.Selector.NodeId)
            && MatchesString(selector.AutomationId, entry.Selector.AutomationId)
            && MatchesString(selector.Name, entry.Selector.Name)
            && MatchesString(selector.Role, entry.Selector.Role);
    }

    private static bool MatchesString(string? requested, string? cached)
    {
        if (string.IsNullOrWhiteSpace(requested))
        {
            return true;
        }

        return string.Equals(requested, cached, StringComparison.OrdinalIgnoreCase);
    }

    private static TargetWindow CloneTargetWindow(TargetWindow targetWindow)
    {
        return new TargetWindow
        {
            ProcessName = targetWindow.ProcessName,
            Title = targetWindow.Title,
            Pid = targetWindow.Pid,
            Hwnd = targetWindow.Hwnd,
        };
    }

    private static TargetSelector CloneTargetSelector(TargetSelector selector)
    {
        return new TargetSelector
        {
            Root = selector.Root,
            NodeId = selector.NodeId,
            AutomationId = selector.AutomationId,
            Name = selector.Name,
            Role = selector.Role,
            Bounds = selector.Bounds,
        };
    }

    private sealed record CacheEntry(
        TargetWindow TargetWindow,
        TargetSelector Selector,
        OpenReverseValueResult Result,
        DateTimeOffset StoredAt);
}
