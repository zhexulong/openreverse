namespace DesktopBroker.FlaUi;

internal sealed record WindowFamilyCandidate(
    int Handle,
    int OwnerHandle,
    int RootOwnerHandle,
    string? Title,
    bool IsForeground);

internal sealed record GroundedWindowCandidate(
    int Handle,
    int OwnerHandle,
    int RootOwnerHandle,
    string? Title,
    bool IsForeground,
    bool IsSameProcess,
    bool TitleMatchesSelector,
    bool ContainsRequestedTarget);

internal sealed record PopupContextRootCandidate(
    int Handle,
    int OwnerHandle,
    int RootOwnerHandle,
    string ControlType,
    string? Title,
    bool IsForeground,
    bool IsSameProcess,
    bool IsAttachedToFamily,
    bool TitleMatchesSelector,
    bool ContainsRequestedTarget,
    bool ContainsSaveLikeControl);

internal static class WindowFamilyScope
{
    public static bool ShouldIncludePopupRoot(
        int candidateHandle,
        int ownerHandle,
        int rootOwnerHandle,
        int familyHandle,
        bool isSameProcess,
        bool isForeground)
    {
        return isSameProcess ||
               isForeground ||
               IsAttachedToWindowFamily(candidateHandle, ownerHandle, rootOwnerHandle, familyHandle);
    }

    public static bool IsAttachedToWindowFamily(
        int candidateHandle,
        int ownerHandle,
        int rootOwnerHandle,
        int familyHandle)
    {
        if (candidateHandle == 0 || familyHandle == 0 || candidateHandle == familyHandle)
        {
            return false;
        }

        return ownerHandle == familyHandle || rootOwnerHandle == familyHandle;
    }

    public static WindowFamilyCandidate? SelectActiveModalCandidate(
        int familyHandle,
        int currentWindowHandle,
        IReadOnlyList<WindowFamilyCandidate> candidates)
    {
        return candidates
            .Where(candidate => candidate.Handle != currentWindowHandle)
            .Where(candidate => IsAttachedToWindowFamily(
                candidate.Handle,
                candidate.OwnerHandle,
                candidate.RootOwnerHandle,
                familyHandle))
            .OrderByDescending(candidate => candidate.IsForeground)
            .ThenBy(candidate => candidate.OwnerHandle == familyHandle ? 0 : 1)
            .ThenBy(candidate => string.IsNullOrWhiteSpace(candidate.Title) ? 1 : 0)
            .ThenBy(candidate => candidate.Handle)
            .FirstOrDefault();
    }

    public static GroundedWindowCandidate? SelectGroundedModalCandidate(
        int familyHandle,
        int currentWindowHandle,
        IReadOnlyList<GroundedWindowCandidate> candidates)
    {
        return candidates
            .Where(candidate => candidate.Handle != currentWindowHandle)
            .Select(candidate => new
            {
                Candidate = candidate,
                IsAttachedToFamily = IsAttachedToWindowFamily(
                    candidate.Handle,
                    candidate.OwnerHandle,
                    candidate.RootOwnerHandle,
                    familyHandle),
            })
            .Where(entry =>
                entry.IsAttachedToFamily ||
                entry.Candidate.TitleMatchesSelector ||
                entry.Candidate.ContainsRequestedTarget)
            .OrderByDescending(entry => entry.IsAttachedToFamily)
            .ThenByDescending(entry => entry.Candidate.ContainsRequestedTarget)
            .ThenByDescending(entry => entry.Candidate.TitleMatchesSelector)
            .ThenByDescending(entry => entry.Candidate.IsForeground)
            .ThenByDescending(entry => entry.Candidate.IsSameProcess)
            .ThenBy(entry => string.IsNullOrWhiteSpace(entry.Candidate.Title) ? 1 : 0)
            .ThenBy(entry => entry.Candidate.Handle)
            .Select(entry => entry.Candidate)
            .FirstOrDefault();
    }

    public static PopupContextRootCandidate? SelectPopupContextRootCandidate(
        int currentWindowHandle,
        IReadOnlyList<PopupContextRootCandidate> candidates)
    {
        return candidates
            .Where(candidate => candidate.Handle == 0 || candidate.Handle != currentWindowHandle)
            .Where(candidate =>
                candidate.IsAttachedToFamily ||
                candidate.ContainsRequestedTarget ||
                candidate.TitleMatchesSelector ||
                (candidate.IsForeground && candidate.IsSameProcess))
            .OrderByDescending(candidate => candidate.ContainsRequestedTarget)
            .ThenByDescending(candidate => candidate.TitleMatchesSelector)
            .ThenByDescending(candidate => candidate.IsAttachedToFamily)
            .ThenByDescending(candidate => candidate.ContainsSaveLikeControl)
            .ThenByDescending(candidate => candidate.IsForeground)
            .ThenByDescending(candidate => candidate.IsSameProcess)
            .ThenBy(candidate => string.Equals(candidate.ControlType, "window", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
            .ThenBy(candidate => string.IsNullOrWhiteSpace(candidate.Title) ? 1 : 0)
            .ThenBy(candidate => candidate.Handle == 0 ? 0 : 1)
            .ThenBy(candidate => candidate.Handle)
            .FirstOrDefault();
    }
}
