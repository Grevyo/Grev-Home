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
    public string? Who(HttpRequest request) =>
        _sessions.TryGetValue(request.Headers[Header].ToString(), out var session) && session.Until > DateTimeOffset.UtcNow ? session.GrevId : null;

    public void End(HttpRequest request) => _sessions.TryRemove(request.Headers[Header].ToString(), out _);

    public void Forget(string grevId)
    {
        foreach (var (key, session) in _sessions) if (session.GrevId == grevId) _sessions.TryRemove(key, out _);
    }
}
