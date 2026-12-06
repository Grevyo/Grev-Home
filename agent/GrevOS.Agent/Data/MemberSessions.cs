using System.Collections.Concurrent;
using System.Security.Cryptography;

namespace GrevOS.Agent.Data;

/// <summary>
/// Who is unlocked on the screen. Unlocking as a member starts a session; its token goes back in X-GrevOS-Member and
/// is what shows that member's private things. The Family account has no session, so it only sees shared things.
/// </summary>
public sealed class MemberSessions
{
    public const string Header = "X-GrevOS-Member";
    private static readonly TimeSpan Longest = TimeSpan.FromHours(12);
    private readonly ConcurrentDictionary<string, (string GrevId, DateTimeOffset Until)> _sessions = new();

    public string Start(string grevId)
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var (key, session) in _sessions) if (session.Until <= now) _sessions.TryRemove(key, out _);
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        _sessions[token] = (grevId, now + Longest);
        return token;
    }

    /// <summary>The member a request comes from, or null for the Family account and the lock screen.</summary>
    public string? Who(HttpRequest request) => WhoFor(request.Headers[Header].ToString());

    /// <summary>The member a session belongs to, while it lasts.</summary>
    public string? WhoFor(string session) =>
        _sessions.TryGetValue(session, out var found) && found.Until > DateTimeOffset.UtcNow ? found.GrevId : null;

    public void End(HttpRequest request) => _sessions.TryRemove(request.Headers[Header].ToString(), out _);

    private (string? GrevId, bool Locked, DateTimeOffset Seen) _screen;

    /// <summary>The screen says who's unlocked on it (null on the lock screen and for the Family account), and whether it's
    /// locked, every minute and whenever it changes.</summary>
    public void OnScreen(string? grevId, bool locked = false) => _screen = (grevId, locked, DateTimeOffset.UtcNow);

    /// <summary>The screen said lately that it's on the lock screen, where nothing opens.</summary>
    public bool LockedNow => _screen.Locked && DateTimeOffset.UtcNow - _screen.Seen < TimeSpan.FromMinutes(3);

    /// <summary>Who's unlocked on the screen right now, if the screen has said so lately.</summary>
    public string? OnScreenNow => _screen is { GrevId: { } id } screen && DateTimeOffset.UtcNow - screen.Seen < TimeSpan.FromMinutes(3) ? id : null;

    public void Forget(string grevId)
    {
        foreach (var (key, session) in _sessions) if (session.GrevId == grevId) _sessions.TryRemove(key, out _);
    }
}
