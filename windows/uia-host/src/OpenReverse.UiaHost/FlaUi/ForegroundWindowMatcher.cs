using DesktopBroker.Models;
using System.IO;

namespace DesktopBroker.FlaUi;

internal sealed class ForegroundWindowSnapshot
{
    public string? Hwnd { get; init; }

    public string? Pid { get; init; }

    public string? ProcessName { get; init; }

    public string? Title { get; init; }
}

internal static class ForegroundWindowMatcher
{
    public static bool Matches(TargetWindow targetWindow, int currentWindowHandle, ForegroundWindowSnapshot snapshot)
    {
        if (!string.IsNullOrWhiteSpace(snapshot.Hwnd))
        {
            if (currentWindowHandle > 0 &&
                string.Equals(snapshot.Hwnd, currentWindowHandle.ToString(), StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (FlaUiSession.TryParseTargetHwnd(targetWindow.Hwnd, out var targetHandle) &&
                string.Equals(snapshot.Hwnd, targetHandle.ToString(), StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        if (!string.IsNullOrWhiteSpace(snapshot.Pid) &&
            FlaUiSession.TryParseTargetPid(targetWindow.Pid, out var targetPid) &&
            string.Equals(snapshot.Pid, targetPid.ToString(), StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (!string.IsNullOrWhiteSpace(targetWindow.ProcessName) &&
            !string.IsNullOrWhiteSpace(snapshot.ProcessName))
        {
            var targetProcess = Path.GetFileNameWithoutExtension(targetWindow.ProcessName.Trim());
            var foregroundProcess = Path.GetFileNameWithoutExtension(snapshot.ProcessName.Trim());

            if (string.Equals(targetProcess, foregroundProcess, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }
}
