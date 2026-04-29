using DesktopBroker.FlaUi;
using System.Collections.Concurrent;

namespace DesktopBroker;

public interface IBrokerAutomationSessionRegistry
{
    IBrokerAutomationSession GetSession(string sessionId);
}

internal sealed class FixedBrokerAutomationSessionRegistry : IBrokerAutomationSessionRegistry
{
    private readonly IBrokerAutomationSession session;

    public FixedBrokerAutomationSessionRegistry(IBrokerAutomationSession session)
    {
        this.session = session;
    }

    public IBrokerAutomationSession GetSession(string sessionId)
    {
        return session;
    }
}

public sealed class BrokerAutomationSessionRegistry : IBrokerAutomationSessionRegistry, IDisposable
{
    private readonly Func<IBrokerAutomationSession> sessionFactory;
    private readonly ConcurrentDictionary<string, IBrokerAutomationSession> sessions = new(StringComparer.Ordinal);

    public BrokerAutomationSessionRegistry(Func<IBrokerAutomationSession> sessionFactory)
    {
        ArgumentNullException.ThrowIfNull(sessionFactory);
        this.sessionFactory = sessionFactory;
    }

    public IBrokerAutomationSession GetSession(string sessionId)
    {
        var key = string.IsNullOrWhiteSpace(sessionId) ? "default" : sessionId.Trim();
        return sessions.GetOrAdd(key, _ => sessionFactory());
    }

    public void Dispose()
    {
        foreach (var session in sessions.Values)
        {
            if (session is IDisposable disposable)
            {
                disposable.Dispose();
            }
        }
    }
}
