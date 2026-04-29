using FlaUI.Core.Exceptions;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace DesktopBroker.FlaUi;

public static class AutomationPropertyAccess
{
    private const int UiaElementNotAvailableHResult = unchecked((int)0x80040201);

    public static string? TryGetString(Func<string?> accessor)
    {
        try
        {
            return accessor();
        }
        catch (Exception exception) when (IsRecoverable(exception))
        {
            return null;
        }
    }

    public static int TryGetInt32(Func<int> accessor, int fallback = 0)
    {
        try
        {
            return accessor();
        }
        catch (Exception exception) when (IsRecoverable(exception))
        {
            return fallback;
        }
    }

    public static nint TryGetNativeInt(Func<nint> accessor, nint fallback = default)
    {
        try
        {
            return accessor();
        }
        catch (Exception exception) when (IsRecoverable(exception))
        {
            return fallback;
        }
    }

    public static bool TryEqualsIgnoreCase(Func<string?> accessor, string? expected)
    {
        if (string.IsNullOrWhiteSpace(expected))
        {
            return false;
        }

        var actual = TryGetString(accessor);
        return !string.IsNullOrWhiteSpace(actual)
            && string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase);
    }

    public static bool TryMatchesNormalizedIgnoreCase(Func<string?> accessor, string? expected)
    {
        if (string.IsNullOrWhiteSpace(expected))
        {
            return false;
        }

        var actual = NormalizeComparableLabel(TryGetString(accessor));
        var normalizedExpected = NormalizeComparableLabel(expected);
        return !string.IsNullOrWhiteSpace(actual)
            && !string.IsNullOrWhiteSpace(normalizedExpected)
            && string.Equals(actual, normalizedExpected, StringComparison.OrdinalIgnoreCase);
    }

    public static bool TryPerform(Action action)
    {
        try
        {
            action();
            return true;
        }
        catch (Exception exception) when (IsRecoverable(exception))
        {
            return false;
        }
    }

    private static bool IsRecoverable(Exception exception)
    {
        return exception is PropertyNotSupportedException
            || exception is COMException { HResult: UiaElementNotAvailableHResult };
    }

    private static string NormalizeComparableLabel(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return string.Empty;
        }

        var normalized = value.Trim();
        normalized = normalized.Replace("&", string.Empty, StringComparison.Ordinal);
        normalized = Regex.Replace(normalized, @"\s+", " ");
        normalized = Regex.Replace(normalized, @"\s*[\(\（][^)\）]{1,8}[\)\）]\s*$", string.Empty);
        normalized = Regex.Replace(normalized, @"\s*(\.{3}|…|:|：)\s*$", string.Empty);
        return normalized.Trim();
    }
}
