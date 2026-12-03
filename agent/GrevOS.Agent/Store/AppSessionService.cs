using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Store;

/// <summary>What the kiosk's app launcher last reported (/run/grevos-kiosk/apps.json).</summary>
/// <param name="State">idle (no apps are open), running or failed.</param>
/// <param name="App">The last one opened.</param>
/// <param name="Request">The id of the last request the launcher handled.</param>
/// <param name="Swipes">How many times someone has swiped up from the bottom edge since the agent started.</param>
/// <param name="Idle">Milliseconds since the screen was touched, in an app or not.</param>
public sealed record AppSession(string State, string? App, string? Message, string? Request, string? Time, IReadOnlyList<OpenApp>? Open = null, long Swipes = 0, long Idle = 0);

/// <param name="Profile">Whose sign-ins it has open: "family" or a member's id in lower case.</param>
/// <param name="Back">Its page can go back.</param>
public sealed record OpenApp(string App, string Profile, bool Back = false, bool Forward = false);

/// <summary>The app to show on top of Grev Home (or none) and where, in the screen's pixels.</summary>
/// <param name="Profile">Whoever unlocked, as in <see cref="OpenApp"/>. Nobody else's web app is shown.</param>
/// <param name="Locked">Nobody has unlocked: the terminal and sign-in pages close.</param>
/// <param name="Colours">The keyboard's, so it matches Grev Home's own.</param>
public sealed record AppView(string? App, string? Profile, bool Locked, int X, int Y, int Width, int Height, Dictionary<string, string>? Colours);

/// <summary>
/// Opens and closes GrevStore apps on the screen. The agent (user grevos) can't start programs in the kiosk
/// (user grevhome), so the two talk through files that only their writer can change:
/// the agent writes a request to /run/grevos-apps/request.json, and the launcher in the kiosk
/// (/usr/lib/grevos/kiosk/app-launcher) opens the app, if it is in the catalogue, and reports in
/// /run/grevos-kiosk/apps.json. Grev Home says which open app to show beside its side bar (view.json).
/// </summary>
public sealed partial class AppSessionService
{
    private readonly AgentOptions options;
    private readonly StoreService store;
    private readonly TouchGestureService gestures;
    private readonly PressCounter swipes = new();
    private readonly object gate = new();

    public AppSessionService(AgentOptions options, StoreService store, TouchGestureService gestures)
    {
        (this.options, this.store, this.gestures) = (options, store, gestures);
        gestures.Swiped += swipes.Add;
    }

    private string RequestFile => Path.Combine(options.SystemPath(options.AppRequestDirectory), "request.json");
    private string StatusFile => Path.Combine(options.SystemPath(options.KioskStatusDirectory), "apps.json");

    /// <summary>Waits a moment, or until someone swipes up from the bottom edge (see PressCounter).</summary>
    public Task WaitAsync(long after, CancellationToken ct) => swipes.WaitAsync(after, TimeSpan.FromSeconds(1), ct);

    /// <summary>The launcher's last report, or null when no launcher is running (installer stick, development).</summary>
    public AppSession? Status()
    {
        try
        {
            if (!File.Exists(StatusFile)) return null;
            var session = JsonSerializer.Deserialize<AppSession>(File.ReadAllText(StatusFile), Json);
            if (session is null || string.IsNullOrEmpty(session.State)) return null;
            return session with { Open = [.. (session.Open ?? []).Select(WithArrows)], Swipes = swipes.Count, Idle = gestures.Idle };
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// Asks the launcher to open an app, signed in as one family member (each keeps their own web sign-ins) or, with no
    /// member, the family's shared sign-ins. Returns the request id, or an error.
    /// </summary>
    public (string? Request, string? Error) Open(string id, string? memberId = null)
    {
        if (store.Find(id) is not { } app) return (null, "That app is not in GrevStore.");
        if (!store.CanOpen(id)) return (null, $"{app.Name} isn't on this screen yet. Add it in GrevStore.");
        if (Status() is null) return (null, "Apps can't open right now. Restart the screen and try again.");
        return (Write("open", id, Profile(memberId)), null);
    }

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

    /// <summary>Asks the launcher to close an open app, or all of them. Returns the request id.</summary>
    public string Close(string? app = null) => Write("close", app);

    /// <summary>One of Grev Home's buttons for the app on the screen: "back", "forward" or "keyboard".</summary>
    public string? Press(string button) => button is "back" or "forward" or "keyboard" ? Write(button, null) : null;

    /// <summary>Says which app to show, and where.</summary>
    public void Show(AppView view)
    {
        var colours = view.Colours?.Where(c => ColourName().IsMatch(c.Key) && Colour().IsMatch(c.Value)).ToDictionary();
        WriteFile("view.json", view with { Colours = colours });
    }

    [GeneratedRegex("^[a-z]{1,10}$")] private static partial Regex ColourName();
    [GeneratedRegex("^(#[0-9a-fA-F]{3,8}|rgba?\\([0-9., ]{5,40}\\))$")] private static partial Regex Colour();

    /// <summary>Firefox says in a file which ways its page can go.</summary>
    private OpenApp WithArrows(OpenApp app)
    {
        try
        {
            var ways = File.ReadAllText(Path.Combine(Path.GetDirectoryName(StatusFile)!, "nav-" + Path.GetFileName(app.App)));
            return app with { Back = ways.Contains("back"), Forward = ways.Contains("forward") };
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return app; }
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
        WriteFile("members.json", new { profiles = remainingMemberIds.Select(Profile).ToList() });
        if (Status() is not null) Write("forget-member", null, Profile(memberId));
    }

    /// <summary>The launcher's name for whose sign-ins to use: "gh-…" for a member (lower case), "family" for everyone.</summary>
    public static string Profile(string? memberId) => memberId is null ? "family" : memberId.ToLowerInvariant();

    private string Write(string action, string? app, string? profile = null, string? url = null)
    {
        var request = Guid.NewGuid().ToString("N");
        WriteFile("request.json", new { id = request, action, app, profile, url, time = DateTimeOffset.UtcNow });
        return request;
    }

    private void WriteFile(string name, object value)
    {
        lock (gate)
        {
            var path = Path.Combine(options.SystemPath(options.AppRequestDirectory), name);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(value, Json));
            File.Move(path + ".tmp", path, overwrite: true);
        }
    }

    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
}
