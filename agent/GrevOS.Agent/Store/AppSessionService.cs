using System.Text.Json;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Store;

/// <summary>What the kiosk's app launcher last reported (/run/grevos-kiosk/apps.json).</summary>
/// <param name="Open">Every open app, on the screen or minimised, oldest first.</param>
/// <param name="State">idle (Grev Home is showing), running or failed.</param>
/// <param name="Request">The id of the last request the launcher handled.</param>
/// <param name="Next">What to open in Grev Home (ask, account, or "side:" and a side bar button), after that button on the app's bars.</param>
public sealed record AppSession(string State, string? App, string? Message, string? Request, string? Time, string? Next = null, IReadOnlyList<OpenApp>? Open = null);

/// <param name="Profile">Whose sign-ins it has: "gh-…" for a member, or "family".</param>
public sealed record OpenApp(string App, string Profile);

/// <summary>A button on Grev Home's side bar, which apps have too.</summary>
public sealed record SideButton(string? Id, string? Icon, string? Name, bool Active = false);

/// <summary>A notification, to show over an app too.</summary>
public sealed record AppNotification(string? Icon, string? Title, string? Detail, string? When);

/// <summary>
/// Opens and closes GrevStore apps on the screen. The agent (user grevos) can't start programs in the kiosk
/// (user grevhome, inside cage), so the two talk through files that only their writer can change:
/// the agent writes a request to /run/grevos-apps/request.json, and the launcher in the kiosk
/// (/usr/lib/grevos/kiosk/app-launcher) opens the app, if it is in the catalogue, and reports in
/// /run/grevos-kiosk/apps.json. An opened app covers Grev Home; when it closes or is minimised, Grev Home shows again.
/// </summary>
public sealed class AppSessionService
{
    private readonly AgentOptions options;
    private readonly StoreService store;
    private readonly ILogger<AppSessionService> logger;
    private readonly object gate = new();

    public AppSessionService(AgentOptions options, StoreService store, PowerButtonService power, TouchGestureService gestures, ILogger<AppSessionService> logger)
    {
        this.options = options;
        this.store = store;
        this.logger = logger;
        // A tap on the power button locks Grev Home: never leave an app open behind the lock screen.
        power.Tapped += () => Hide("the power button was tapped");
        // Swiping up from the bottom edge is the way back to Grev Home (cage can't show a button over an app).
        gestures.Swiped += () => Hide("swiped up from the bottom edge");
    }

    private string StatusFile => Path.Combine(options.SystemPath(options.KioskStatusDirectory), "apps.json");
    private string NextFile => Path.Combine(options.SystemPath(options.KioskStatusDirectory), "next");

    /// <summary>The launcher's last report, or null when no launcher is running (installer stick, development).</summary>
    public AppSession? Status()
    {
        try
        {
            if (!File.Exists(StatusFile)) return null;
            var session = JsonSerializer.Deserialize<AppSession>(File.ReadAllText(StatusFile), Json);
            if (session is null || string.IsNullOrEmpty(session.State)) return null;
            return session with { Next = File.Exists(NextFile) ? File.ReadAllText(NextFile) : null };
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// Asks the launcher to open an app, signed in as one family member (each keeps their own web sign-ins) or, with no
    /// member, the family's shared sign-ins. Returns the request id, or an error.
    /// With a link (a page on a web app's own site, like a song in YouTube Music), it opens there, even if the app isn't
    /// on the home screen: a web app needs nothing installed. Asked: they asked for it by name, which opens a web app too.
    /// </summary>
    public (string? Request, string? Error) Open(string id, string? memberId = null, IReadOnlyList<SideButton>? side = null, string? link = null, bool asked = false)
    {
        if (store.Find(id) is not { } app) return (null, "That app is not in GrevStore.");
        if (link is not null && (app.Kind != "web" || !Uri.TryCreate(link, UriKind.Absolute, out var page) || !Uri.TryCreate(app.Url, UriKind.Absolute, out var site)
            || page.Scheme != Uri.UriSchemeHttps || page.Host != site.Host || link.Length > 300))
            return (null, "That page isn't on the app's own site.");
        // A web app opened at a link (a song asked for) can come back from the side bar without one while it's open.
        if (Status() is not { } status) return (null, "Apps can't open right now. Restart the screen and try again.");
        var open = status.Open?.Any(o => o.App == id && o.Profile == Profile(memberId)) == true;
        if (!store.CanOpen(id) && !((link is not null || asked) && app.Kind == "web") && !open) return (null, $"{app.Name} isn't on this screen yet. Add it in GrevStore.");
        lock (gate) WriteFile("side.json", side ?? []);
        return (Write("open", id, Profile(memberId), link), null);
    }

    /// <summary>Keeps the notifications for the panel over an app.</summary>
    public void Notify(IReadOnlyList<AppNotification> notifications) { lock (gate) WriteFile("notifications.json", notifications); }

    /// <summary>Asks the launcher to open a terminal (an admin approved it). Returns the request id, or an error.</summary>
    public (string? Request, string? Error) OpenTerminal() =>
        Status() is null ? (null, "The terminal can't open right now. Restart the screen and try again.") : (Write("terminal", null), null);

    /// <summary>Asks the launcher to open Google's sign-in page in a browser that forgets everything. Returns an error, or null.</summary>
    public string? OpenSignIn(string url)
    {
        if (Status() is null) return "The sign-in page can't open right now. Restart the screen and try again.";
        Write("sign-in", null, url: url);
        return null;
    }

    /// <summary>
    /// Asks the launcher to open a page behind a story in someone's news, in a browser that forgets everything. Only call
    /// it with an address from that person's own news. Returns the request id, or an error.
    /// </summary>
    public (string? Request, string? Error) OpenArticle(string url, string memberId, IReadOnlyList<SideButton>? side)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var page) || page.Scheme is not ("https" or "http") || !page.IsDefaultPort || page.UserInfo.Length > 0
            || page.HostNameType != UriHostNameType.Dns || !page.IdnHost.Contains('.') || page.AbsoluteUri.Length > 2000)
            return (null, "That page can't be opened here. Scan its code to read it on a phone.");
        if (Status() is null) return (null, "Pages can't open right now. Restart the screen and try again.");
        lock (gate) WriteFile("side.json", side ?? []);
        return (Write("article", null, Profile(memberId), $"https://{page.IdnHost}{page.PathAndQuery}"), null);
    }

    /// <summary>Asks the launcher to close an app, or the one on the screen. Returns the request id.</summary>
    public string Close(string? id = null) => Write("close", id);

    /// <summary>The launcher gives an app six seconds to close before it ends it.</summary>
    internal static TimeSpan CloseWithin { get; set; } = TimeSpan.FromSeconds(8);

    /// <summary>Closes apps, one at a time (the launcher reads one request at a time), and returns those that really have closed.</summary>
    public async Task<IReadOnlyList<string>> CloseAsync(IEnumerable<string> ids, CancellationToken ct = default)
    {
        var closed = new List<string>();
        foreach (var id in ids)
        {
            Close(id);
            var until = DateTimeOffset.UtcNow + CloseWithin;
            bool open;
            while ((open = IsOpen(id)) && DateTimeOffset.UtcNow < until) await Task.Delay(100, ct);
            if (!open) closed.Add(id);
            else logger.LogWarning("{App} was asked to close, and is still open", id);
        }
        return closed;
        // A report that can't be read (or no launcher) doesn't say it has closed.
        bool IsOpen(string id) => Status() is not { } now || (now.Open ?? []).Any(o => o.App == id);
    }

    /// <summary>Asks the launcher to pause whatever the open apps are playing (a song in YouTube Music, a video).</summary>
    public void Pause()
    {
        if (Status() is not null) Write("pause", null);
    }

    /// <summary>Asks the launcher for something it does to the app on the screen or what's playing (resume, next, previous, full-screen, window). Returns the request id.</summary>
    public string Ask(string action) => Write(action, null);

    /// <summary>The open apps with their names, oldest first, and the one on the screen (if any).</summary>
    public (IReadOnlyList<(string Id, string Name)> Open, string? Shown) OpenNamed()
    {
        if (Status() is not { } status) return ([], null);
        var open = (status.Open ?? []).Select(o => o.App).Distinct().Select(id => (id, store.Find(id)?.Name ?? id)).ToList();
        return (open, status.State == "running" ? status.App : null);
    }

    /// <summary>Asks the launcher to delete what a web app kept (sign-ins, history) after it was removed.</summary>
    public void Forget(string id)
    {
        if (Status() is not null) Write("forget", id);
    }

    /// <summary>
    /// Asks the launcher to delete a removed family member's web sign-ins in every app. It also gets the whole list
    /// of members still here (members.json), and deletes the sign-ins of anyone not on it, so a clean-up isn't lost
    /// when two members are removed before the launcher reads the first request (or while the screen is off).
    /// </summary>
    public void ForgetMember(string memberId, IEnumerable<string> remainingMemberIds)
    {
        lock (gate) WriteFile("members.json", new { profiles = remainingMemberIds.Select(Profile).ToList() });
        if (Status() is not null) Write("forget-member", null, Profile(memberId));
    }

    /// <summary>The launcher's name for whose sign-ins to use: "gh-…" for a member (lower case), "family" for everyone.</summary>
    public static string Profile(string? memberId) => memberId is null ? "family" : memberId.ToLowerInvariant();

    /// <summary>Minimises the app on the screen, if any.</summary>
    public void Hide(string reason)
    {
        if (Status() is not { State: "running" } session) return;
        logger.LogInformation("Minimising {App}: {Reason}", session.App, reason);
        Write("hide", null);
    }

    private string Write(string action, string? app, string? profile = null, string? url = null)
    {
        var request = Guid.NewGuid().ToString("N");
        lock (gate) WriteFile("request.json", new { id = request, action, app, profile, url, time = DateTimeOffset.UtcNow });
        return request;
    }

    /// <summary>A file for the launcher, which never sees half of it.</summary>
    private void WriteFile(string name, object content)
    {
        var path = Path.Combine(options.SystemPath(options.AppRequestDirectory), name);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(content, Json));
        File.Move(path + ".tmp", path, overwrite: true);
    }

    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
}
