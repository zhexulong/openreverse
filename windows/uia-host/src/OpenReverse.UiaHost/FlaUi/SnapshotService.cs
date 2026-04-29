using DesktopBroker.Models;

namespace DesktopBroker.FlaUi;

public sealed class SnapshotService
{
    private readonly IBrokerAutomationSession session;
    private readonly ElementRegistry registry;

    public SnapshotService(IBrokerAutomationSession session, ElementRegistry registry)
    {
        this.session = session;
        this.registry = registry;
    }

    public Task<CaptureWindowResult> CaptureWindowAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default)
    {
        return session.CaptureWindowAsync(targetWindow, cancellationToken);
    }

    public async Task<EnumerateControlsResult> EnumerateControlsAsync(TargetWindow targetWindow, CancellationToken cancellationToken = default)
    {
        var nodes = await session.EnumerateControlsAsync(targetWindow, cancellationToken);
        registry.Replace(nodes);

        return new EnumerateControlsResult
        {
            Nodes = nodes,
            RawArtifactId = $"registry:{targetWindow.ProcessName ?? targetWindow.Title ?? "window"}",
        };
    }
}
