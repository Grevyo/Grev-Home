using System.Text.RegularExpressions;
using GrevOS.Agent.Data;
using GrevOS.Agent.Dots;
using GrevOS.Agent.Store;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Assistant;

/// <summary>What was asked to be shown on the screen, in order, for Grev Home there to open (see watchDots in main.js).</summary>
public sealed class ScreenShows
{
    private readonly PressCounter _count = new();
    private readonly Queue<DotShow> _shows = new();
    private readonly Lock _gate = new();

    public long Count => _count.Count;

    public void Add(AiShow show, string text, string who)
    {
        lock (_gate)
        {
            _shows.Enqueue(new DotShow(_count.Count + 1, show, text, who));
            while (_shows.Count > 20) _shows.Dequeue();
            _count.Add();
        }
    }

    /// <summary>Waits for the next one after the one last seen, so none is missed when several come at once.</summary>
    public async Task<DotShow?> WaitAsync(long after, TimeSpan timeout, CancellationToken ct)
    {
        await _count.WaitAsync(after, timeout, ct);
        lock (_gate) return _shows.FirstOrDefault(s => s.Id > after);
    }
}

/// <summary>
/// What the AI can do to the screen: open and close apps, the volume, pausing, full screen. Each is really done, and
/// looked at afterwards, before it's said to be: an app is open once the launcher says it is.
/// </summary>
public sealed class ScreenActions(ScreenShows shows, AppSessionService apps, StoreService store, SoundService sound, MemberSessions sessions, ILogger<ScreenActions> logger)
{
    /// <summary>How long an app may take to open, and the launcher to answer anything else.</summary>
    internal static TimeSpan OpenWithin { get; set; } = TimeSpan.FromSeconds(15);
    internal static TimeSpan AnswerWithin { get; set; } = TimeSpan.FromSeconds(5);

    public static readonly string[] Controls = ["volume_up", "volume_down", "set_volume", "mute", "unmute", "pause", "resume", "next", "previous", "full_screen", "leave_full_screen", "go_home"];

    /// <summary>Whether there's a screen with a launcher that can say what it did (not on a development PC).</summary>
    public bool CanCheck => apps.Status() is not null;

    public void Show(AiShow show) => shows.Add(show, "", "");

    /// <summary>An app covers Grev Home, so a page asked for is only seen once the app is out of the way.</summary>
    public void Uncover() => apps.Hide("a page of Grev Home was asked for");

    /// <summary>Opens an app and waits until it has. Only when CanCheck.</summary>
    public async Task<(bool Done, string Say)> OpenAsync(StoreApp app, CancellationToken ct)
    {
        if (sessions.LockedNow) return (false, $"The screen's locked, so {app.Name} can't open. Unlock it and ask again.");
        var before = apps.Status()?.Request;
        Show(new AiShow("app", app.Id, app.Name));
        var until = DateTimeOffset.UtcNow + OpenWithin;
        while (DateTimeOffset.UtcNow < until)
        {
            await Task.Delay(100, ct);
            // Each request to the launcher has its own id, and it reports the last one it handled.
            if (apps.Status() is not { } now || now.Request == before) continue;
            if (now.State == "running" && now.App == app.Id) return (true, $"{app.Name} is open.");
            if (!string.IsNullOrEmpty(now.Message)) return (false, $"{app.Name} didn't open: {now.Message}");
        }
        logger.LogWarning("{App} was asked for, and hasn't opened", app.Id);
        return (false, $"I asked for {app.Name}, but it hasn't opened.");
    }

    /// <summary>Closes an app by name, "this" (the one on the screen, or the newest) or "everything", and says which really closed.</summary>
    public async Task<(bool Done, string Say)> CloseAsync(string wanted, CancellationToken ct)
    {
        var (open, shown) = apps.OpenNamed();
        var said = DotsService.Command(wanted).Replace("you tube", "youtube");
        List<(string Id, string Name)> closing;
        if (said is "everything" or "all" or "all apps" or "every app") closing = [.. open];
        else if (said is "" or "this" or "it" or "that" or "the app" or "app" or "current" or "current app" or "this app" or "the current app")
            closing = [.. open.Where(a => a.Id == shown).Concat(open.TakeLast(1)).Take(1)];
        else
        {
            var named = open.Where(a => DotsService.Command(a.Name) == said).ToList();
            closing = named.Count > 0 ? named : [.. open.Where(a => $" {DotsService.Command(a.Name)} ".Contains($" {said} ")).Take(1)];
            if (closing.Count == 0) return (false, $"{store.List().FirstOrDefault(a => a.Name.Equals(wanted, StringComparison.OrdinalIgnoreCase))?.Name ?? wanted} isn't open.");
        }
        Show(new AiShow("close", "", "")); // Grev Home's own player
        return closing.Count == 0 ? (false, "No apps are open.") : await CloseAsync(closing, ct);
    }

    public async Task<(bool Done, string Say)> CloseAsync(IReadOnlyList<(string Id, string Name)> closing, CancellationToken ct)
    {
        var closed = await apps.CloseAsync(closing.Select(a => a.Id), ct);
        var left = closing.Where(a => !closed.Contains(a.Id)).Select(a => a.Name).ToList();
        var done = closing.Where(a => closed.Contains(a.Id)).Select(a => a.Name).ToList();
        return (left.Count == 0, string.Join(" ", new[]
        {
            done.Count > 0 ? $"Closed {string.Join(" and ", done)}." : "",
            left.Count > 0 ? $"I asked {string.Join(" and ", left)} to close, but {(left.Count == 1 ? "it's" : "they're")} still open." : "",
        }.Where(x => x.Length > 0)));
    }

    public async Task<(bool Done, string Say)> ControlAsync(string action, double? level, CancellationToken ct)
    {
        var now = sound.Get();
        switch (action)
        {
            case "volume_up": return Volume(now.Volume + Step(level));
            case "volume_down": return Volume(now.Volume - Step(level));
            case "set_volume": return level is >= 0 and <= 100 ? Volume((int)Math.Round(level.Value)) : (false, "Say a volume from 0 to 100.");
            case "mute": sound.Set(now.Volume, true); return (true, "The sound's off.");
            case "unmute": return Volume(now.Volume);
            case "pause":
                apps.Pause();
                Show(new AiShow("pause", "", ""));
                return (true, "Paused.");
            case "resume" or "next" or "previous":
                return await AskAsync(action, action == "resume" ? "Playing again." : action == "next" ? "On to the next one." : "Back to the one before.", ct);
            case "full_screen": return await AskAsync("full-screen", "It's full screen.", ct);
            case "leave_full_screen": return await AskAsync("window", "It's out of full screen.", ct);
            case "go_home":
                if (sessions.LockedNow) return (false, "The screen's locked.");
                Uncover();
                Show(new AiShow("home", "", "Home"));
                return (true, "Home's on the screen.");
            default: return (false, $"There's no '{action}'. Nothing was done.");
        }

        static int Step(double? by) => by is > 0 and <= 100 ? (int)Math.Round(by.Value) : 10;
        (bool, string) Volume(int to)
        {
            var set = sound.Set(to, false);
            return set.Available ? (true, $"Volume's at {set.Volume}%.") : (false, "The tablet has nothing to play sound through.");
        }
    }

    /// <summary>Something the launcher does to the app on the screen, once it says it has (or why not).</summary>
    private async Task<(bool Done, string Say)> AskAsync(string action, string done, CancellationToken ct)
    {
        if (apps.Status() is not { State: "running" }) return (false, "No app is on the screen, so there's nothing to do that to.");
        var id = apps.Ask(action);
        var until = DateTimeOffset.UtcNow + AnswerWithin;
        while (DateTimeOffset.UtcNow < until)
        {
            await Task.Delay(100, ct);
            if (apps.Status() is { } now && now.Request == id) return string.IsNullOrEmpty(now.Message) ? (true, done) : (false, now.Message);
        }
        return (false, "The screen didn't answer, so I can't say whether that worked.");
    }
}

/// <summary>Whether something said asks for more than one thing. The AI works out what they are: this only stops a shortcut
/// that knows one of them from answering for the lot, and has the AI check that it has done them all.</summary>
internal static partial class Requests
{
    /// <summary>Roughly how many things are asked for: the parts of it that start with something to do.</summary>
    public static int Count(string said)
    {
        var verbs = Joins().Split(said.Replace('’', '\'')).Select(part => Doing().Match(Lead().Replace(part.Trim(), "")))
            .Where(m => m.Success).Select(m => m.Value.ToLowerInvariant()).ToList();
        // A reminder's words can sound like things to do now; and "close it, stop the song" is one thing.
        if (verbs.Count == 0 || verbs[0] is "remind" || verbs.All(v => v is "close" or "stop" or "shut" or "pause" or "exit" or "quit")) return Math.Min(verbs.Count, 1);
        return verbs.Count;
    }

    public static bool Several(string said) => Count(said) > 1;

    /// <summary>A longish thing said that asks and tells it nothing: people talking, or the television.</summary>
    public static bool JustTalk(string said) => said.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length >= 6 && !said.Contains('?') && Count(said) == 0 && !Asking().IsMatch(said);

    [GeneratedRegex(@"\b(?:grev\w*|please|i(?:'d|\s+would)\s+like|i\s+(?:want|need)|can\s+you|could\s+you|let(?:'s|\s+me)|give\s+me|help|explain|describe|suggest|recommend|say|sing|write|why|where|which|whether|how\s+(?:to|do|many|much|long)|run\s+out|thank(?:s|\s+you))\b", RegexOptions.IgnoreCase)]
    private static partial Regex Asking();

    [GeneratedRegex(@"(?:[.;!?,]+\s+|\s+)(?:and\s+then|and\s+also|and|then|also|plus|after\s+that)\s+|[.;!?]+\s+|,\s+", RegexOptions.IgnoreCase)]
    private static partial Regex Joins();

    [GeneratedRegex(@"^(?:(?:please|now|just|also|then|hey|ok|okay|right|so|grevmind|can\s+you|could\s+you|would\s+you|will\s+you|i\s+want\s+you\s+to|i(?:'d|\s+would)\s+like\s+you\s+to|i\s+need\s+you\s+to|i(?:'ve|\s+have)\s+asked\s+you\s+to|you\s+to)[\s,]+)+", RegexOptions.IgnoreCase)]
    private static partial Regex Lead();

    [GeneratedRegex(@"^(?:open|close|shut|exit|quit|play|pause|stop|resume|turn|switch|put|set|start|add|remove|delete|take|cross|tick|mark|show|bring|go|minimise|full\s*screen|make|mute|unmute|skip|find|search|look|tell|announce|remind|book|move|cancel|read|check|what|what's|when|when's|who|how|is|are|do|will)\b", RegexOptions.IgnoreCase)]
    private static partial Regex Doing();
}
