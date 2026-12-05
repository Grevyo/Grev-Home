using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Assistant;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Dots;

/// <summary>What a button press or a shortcut does. Kind: default (the Dot's own: volume, mute), listen (wake it up to
/// hear a question), run (do what Text says, as if it was asked: "turn off the kitchen lights"), stop (stop talking
/// or playing) or none.</summary>
public sealed record DotAction(string Kind, string? Text = null);

/// <summary>Saying Phrase runs each line of Run, straight away and with no AI.</summary>
public sealed record DotShortcut(string Phrase, string Run);

/// <summary>The light ring: its colour and brightness, and what it shows.</summary>
public sealed record DotRing(string Colour, int Brightness, bool Listening, bool Thinking, bool Timers, bool Alerts, bool NightLight, string NightColour);

/// <summary>Volume 0 to 10; between QuietFrom and QuietTo (HH:mm) it's no louder than QuietVolume and the ring is dimmed.</summary>
public sealed record DotSound(int Volume, bool Chime, bool QuietHours, string QuietFrom, string QuietTo, int QuietVolume);

/// <summary>The wake word, how easily it wakes (1 to 10), who it answers as (a member, or null for the household) and whether it says answers out loud.</summary>
public sealed record DotVoice(string WakeWord, int Sensitivity, string? MemberId, bool SpeakAnswers);

public sealed record DotSettings(string Name, string Room, DotRing Ring, DotSound Sound, DotVoice Voice,
    IReadOnlyDictionary<string, DotAction> Buttons, IReadOnlyList<DotShortcut> Shortcuts);

/// <summary>What the Dot last said about itself.</summary>
public sealed record DotState(int? Volume = null, bool? Muted = null, string? Version = null, string? Address = null, string? Model = null);

public sealed record GrevDot(string Id, DotSettings Settings, long Revision, DateTimeOffset Added, DateTimeOffset? LastSeen, DotState State, bool Online);

/// <summary>Something for a Dot to do now: flash (show which Dot it is), chime, or say Text.</summary>
public sealed record DotCommand(string Kind, string? Text = null);

/// <summary>A Dot waiting to be added: it shows or says Code, which is typed in on the screen.</summary>
public sealed record DotPairing(string Id, string Code, string? Model, string? Version, string? Address, DateTimeOffset Expires)
{
    public string? DotId { get; set; }
    public string? Token { get; set; }
}

/// <summary>What the screen should open because of something said to a Dot.</summary>
public sealed record DotShow(long Id, AiShow Show, string Text, string Dot);

/// <summary>
/// GrevDots: Echo Dots running the GrevDots program, one per room. Each is added with a code it shows, and then keeps
/// its own key. Its settings live here, and reach it straight away: the Dot waits on GET /dots/me, which answers as
/// soon as something changes. Its buttons and what's said to it come back here and are done like anything asked on
/// the screen.
/// </summary>
public sealed partial class DotsService
{
    public static readonly string[] Buttons = ["action", "up", "down", "mute"];
    public static readonly string[] ActionKinds = ["default", "listen", "run", "stop", "none"];
    /// <summary>Wake words the GrevDots program knows (openWakeWord models).</summary>
    public static readonly string[] WakeWords = ["alexa", "hey_jarvis", "hey_mycroft", "hey_rhasspy"];
    public const int MaxDots = 20;
    public static readonly TimeSpan OnlineFor = TimeSpan.FromSeconds(90);

    private readonly string _connectionString;
    private readonly AiAgentService _ai;
    private readonly ILogger<DotsService> _logger;
    private readonly Lock _gate = new();
    private readonly ConcurrentDictionary<string, DotPairing> _pairings = new();
    private readonly ConcurrentDictionary<string, ConcurrentQueue<DotCommand>> _commands = new();
    private readonly ConcurrentDictionary<string, DateTimeOffset> _seen = new();
    private readonly ConcurrentDictionary<string, DotState> _states = new();
    /// <summary>Goes up whenever any Dot's settings change or it has something to do.</summary>
    private readonly SystemServices.PressCounter _changes = new();
    private readonly SystemServices.PressCounter _shows = new();
    private DotShow? _lastShow;

    public DotsService(AgentOptions options, AiAgentService ai, ILogger<DotsService> logger)
    {
        _ai = ai;
        _logger = logger;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = false }.ToString();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE IF NOT EXISTS grev_dots (
                id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, settings TEXT NOT NULL, revision INTEGER NOT NULL,
                added TEXT NOT NULL, state TEXT NULL);
            """;
        command.ExecuteNonQuery();
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }

    public static DotSettings Defaults(string name, string room) => new(name, room,
        new DotRing("#2FC7FF", 70, Listening: true, Thinking: true, Timers: true, Alerts: true, NightLight: false, NightColour: "#FF9A3C"),
        new DotSound(Volume: 5, Chime: true, QuietHours: false, QuietFrom: "21:00", QuietTo: "07:00", QuietVolume: 2),
        new DotVoice("alexa", 5, null, SpeakAnswers: true),
        new Dictionary<string, DotAction>
        {
            ["action.press"] = new("listen"), ["action.hold"] = new("stop"),
            ["up.press"] = new("default"), ["up.hold"] = new("default"),
            ["down.press"] = new("default"), ["down.hold"] = new("default"),
            ["mute.press"] = new("default"), ["mute.hold"] = new("none"),
        },
        []);

    // ---- the Dots --------------------------------------------------------------------------------

    public IReadOnlyList<GrevDot> List()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, settings, revision, added, state FROM grev_dots ORDER BY added";
        using var reader = command.ExecuteReader();
        var dots = new List<GrevDot>();
        while (reader.Read()) dots.Add(Read(reader));
        return dots;
    }

    public GrevDot? Get(string id) => List().FirstOrDefault(d => d.Id == id);

    private GrevDot Read(SqliteDataReader reader)
    {
        var id = reader.GetString(0);
        var settings = Tidy(JsonSerializer.Deserialize<DotSettings>(reader.GetString(1), Json) ?? Defaults("Dot", ""));
        var state = _states.TryGetValue(id, out var live) ? live
            : reader.IsDBNull(4) ? new DotState() : JsonSerializer.Deserialize<DotState>(reader.GetString(4), Json) ?? new DotState();
        DateTimeOffset? seen = _seen.TryGetValue(id, out var at) ? at : null;
        return new GrevDot(id, settings, reader.GetInt64(2), DateTimeOffset.Parse(reader.GetString(3), System.Globalization.CultureInfo.InvariantCulture),
            seen, state, seen is { } s && DateTimeOffset.UtcNow - s < OnlineFor);
    }

    /// <summary>Saves a Dot's settings (made sensible first) and tells it. Null when there's no such Dot.</summary>
    public GrevDot? Save(string id, DotSettings settings)
    {
        lock (_gate)
        {
            using var connection = Open();
            using var command = connection.CreateCommand();
            command.CommandText = "UPDATE grev_dots SET settings = $s, revision = revision + 1 WHERE id = $id";
            command.Parameters.AddWithValue("$s", JsonSerializer.Serialize(Tidy(settings), Json));
            command.Parameters.AddWithValue("$id", id);
            if (command.ExecuteNonQuery() == 0) return null;
        }
        _changes.Add();
        return Get(id);
    }

    public bool Remove(string id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM grev_dots WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        var removed = command.ExecuteNonQuery() > 0;
        _commands.TryRemove(id, out _);
        _seen.TryRemove(id, out _);
        _states.TryRemove(id, out _);
        _changes.Add(); // its waiting request finds it gone
        return removed;
    }

    /// <summary>Asks a Dot to flash, chime or say something. False when there's no such Dot.</summary>
    public bool Send(string id, DotCommand command)
    {
        if (Get(id) is null) return false;
        _commands.GetOrAdd(id, _ => new()).Enqueue(command);
        _changes.Add();
        return true;
    }

    /// <summary>Makes settings safe to keep and send: lengths, ranges, known choices, times.</summary>
    public static DotSettings Tidy(DotSettings s)
    {
        static string Text(string? t, int max) => (t ?? "").Trim() is var v && v.Length > max ? v[..max] : v;
        static int Range(int v, int min, int max) => Math.Clamp(v, min, max);
        static string Colour(string? c, string fallback) => c is not null && ColourPattern().IsMatch(c) ? c.ToUpperInvariant() : fallback;
        static string Time(string? t, string fallback) => TimeOnly.TryParseExact(t, "HH:mm", out _) ? t! : fallback;
        var defaults = Defaults("Dot", "");
        var ring = s.Ring ?? defaults.Ring;
        var sound = s.Sound ?? defaults.Sound;
        var voice = s.Voice ?? defaults.Voice;
        var buttons = new Dictionary<string, DotAction>();
        foreach (var (key, fallback) in defaults.Buttons)
        {
            var action = s.Buttons?.GetValueOrDefault(key) is { } a && ActionKinds.Contains(a.Kind) ? a : fallback;
            buttons[key] = action.Kind == "run" ? (Text(action.Text, 300) is { Length: > 0 } run ? action with { Text = run } : new DotAction("none")) : action with { Text = null };
        }
        return new DotSettings(Text(s.Name, 40) is { Length: > 0 } name ? name : "Dot", Text(s.Room, 40),
            new DotRing(Colour(ring.Colour, "#2FC7FF"), Range(ring.Brightness, 0, 100), ring.Listening, ring.Thinking, ring.Timers, ring.Alerts, ring.NightLight, Colour(ring.NightColour, "#FF9A3C")),
            new DotSound(Range(sound.Volume, 0, 10), sound.Chime, sound.QuietHours, Time(sound.QuietFrom, "21:00"), Time(sound.QuietTo, "07:00"), Range(sound.QuietVolume, 0, 10)),
            new DotVoice(WakeWords.Contains(voice.WakeWord) ? voice.WakeWord : "alexa", Range(voice.Sensitivity, 1, 10), Text(voice.MemberId, 40) is { Length: > 0 } m ? m : null, voice.SpeakAnswers),
            buttons,
            [.. (s.Shortcuts ?? []).Select(x => new DotShortcut(Text(x.Phrase, 60), Text(x.Run, 600))).Where(x => x.Phrase.Length > 0 && x.Run.Length > 0).Take(30)]);
    }

    // ---- adding a Dot ----------------------------------------------------------------------------

    /// <summary>A Dot asks to be added: it gets a four-digit code to show or say, and an id to ask with.</summary>
    public DotPairing StartPairing(string? model, string? version, string? address)
    {
        foreach (var (key, old) in _pairings) if (old.Expires < DateTimeOffset.UtcNow) _pairings.TryRemove(key, out _);
        if (_pairings.Count > 50) throw new InvalidOperationException("Too many Dots are waiting to be added.");
        string code;
        do code = RandomNumberGenerator.GetInt32(1000, 10000).ToString(System.Globalization.CultureInfo.InvariantCulture);
        while (_pairings.Values.Any(p => p.Code == code));
        var pairing = new DotPairing(Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant(), code,
            Clip(model, 60), Clip(version, 30), Clip(address, 60), DateTimeOffset.UtcNow.AddMinutes(10));
        _pairings[pairing.Id] = pairing;
        return pairing;
    }

    /// <summary>The screen adds the Dot showing this code. Null when no Dot is showing it.</summary>
    public GrevDot? Pair(string code, string name, string room)
    {
        var pairing = _pairings.Values.FirstOrDefault(p => p.Code == code.Trim() && p.DotId is null && p.Expires > DateTimeOffset.UtcNow);
        if (pairing is null) return null;
        if (List().Count >= MaxDots) throw new InvalidOperationException($"Up to {MaxDots} Dots can be added.");
        var id = "dot-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
        var state = new DotState(Version: pairing.Version, Address: pairing.Address, Model: pairing.Model);
        using (var connection = Open())
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "INSERT INTO grev_dots (id, token_hash, settings, revision, added, state) VALUES ($id, $t, $s, 1, $a, $st)";
            command.Parameters.AddWithValue("$id", id);
            command.Parameters.AddWithValue("$t", Hash(token));
            command.Parameters.AddWithValue("$s", JsonSerializer.Serialize(Tidy(Defaults(name, room)), Json));
            command.Parameters.AddWithValue("$a", DateTimeOffset.UtcNow.ToString("o"));
            command.Parameters.AddWithValue("$st", JsonSerializer.Serialize(state, Json));
            command.ExecuteNonQuery();
        }
        pairing.DotId = id;
        pairing.Token = token;
        _seen[id] = DateTimeOffset.UtcNow;
        _logger.LogInformation("GrevDots: added {Name}", name);
        return Get(id);
    }

    /// <summary>The Dot asks whether it's been added: once it has, it gets its id and key (just this once).</summary>
    public (bool Known, string? DotId, string? Token) CheckPairing(string pairingId)
    {
        if (!_pairings.TryGetValue(pairingId, out var pairing) || pairing.Expires < DateTimeOffset.UtcNow && pairing.DotId is null) return (false, null, null);
        if (pairing.DotId is null) return (true, null, null);
        _pairings.TryRemove(pairingId, out _);
        return (true, pairing.DotId, pairing.Token);
    }

    // ---- what a Dot asks -------------------------------------------------------------------------

    /// <summary>Which Dot a key belongs to, or null.</summary>
    public string? Who(string? token)
    {
        if (string.IsNullOrEmpty(token) || token.Length > 100) return null;
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id FROM grev_dots WHERE token_hash = $t";
        command.Parameters.AddWithValue("$t", Hash(token));
        var id = command.ExecuteScalar() as string;
        if (id is not null) _seen[id] = DateTimeOffset.UtcNow;
        return id;
    }

    /// <summary>
    /// The Dot's settings and anything to do. With the revision it has, waits (up to the timeout) until there's
    /// something new. Null when the Dot has been removed.
    /// </summary>
    public async Task<(GrevDot Dot, IReadOnlyList<DotCommand> Commands)?> WaitAsync(string id, long? revision, TimeSpan timeout, CancellationToken ct)
    {
        var until = DateTimeOffset.UtcNow + timeout;
        while (true)
        {
            var seen = _changes.Count;
            if (Get(id) is not { } dot) return null;
            var waiting = _commands.TryGetValue(id, out var queue) && !queue.IsEmpty;
            var left = until - DateTimeOffset.UtcNow;
            if (revision is null || dot.Revision != revision || waiting || left <= TimeSpan.Zero)
            {
                var commands = new List<DotCommand>();
                while (queue is not null && queue.TryDequeue(out var c)) commands.Add(c);
                _seen[id] = DateTimeOffset.UtcNow;
                return (dot, commands);
            }
            await _changes.WaitAsync(seen, left, ct);
        }
    }

    public void Report(string id, DotState state)
    {
        var tidy = new DotState(state.Volume is { } v ? Math.Clamp(v, 0, 10) : null, state.Muted, Clip(state.Version, 30), Clip(state.Address, 60), Clip(state.Model, 60));
        _states[id] = tidy;
        _seen[id] = DateTimeOffset.UtcNow;
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE grev_dots SET state = $st WHERE id = $id";
        command.Parameters.AddWithValue("$st", JsonSerializer.Serialize(tidy, Json));
        command.Parameters.AddWithValue("$id", id);
        command.ExecuteNonQuery();
    }

    /// <summary>What a Dot does or says: Say is spoken (when its settings say to); Listen wakes it to hear a question; Stop stops it talking or playing; Own leaves it to the Dot.</summary>
    public sealed record DotReply(string? Say = null, bool Listen = false, bool Stop = false, bool Own = false, AiShow? Show = null);

    /// <summary>A button was pressed (or held).</summary>
    public async Task<DotReply> PressAsync(string id, string button, bool hold, CancellationToken ct)
    {
        if (Get(id) is not { } dot || !Buttons.Contains(button)) return new();
        var action = dot.Settings.Buttons.GetValueOrDefault($"{button}.{(hold ? "hold" : "press")}") ?? new DotAction("default");
        return action.Kind switch
        {
            "listen" => new(Listen: true),
            "stop" => new(Stop: true),
            "run" when action.Text is { Length: > 0 } text => await RunAsync(dot, text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries), ct),
            "none" => new(),
            _ => new(Own: true),
        };
    }

    /// <summary>Something was said to the Dot (already turned into words): a shortcut, or anything Grev Home can answer.</summary>
    public async Task<DotReply> AskAsync(string id, string text, CancellationToken ct)
    {
        if (Get(id) is not { } dot || string.IsNullOrWhiteSpace(text)) return new();
        text = text.Trim();
        if (text.Length > 500) text = text[..500];
        var said = Normalise(text);
        if (dot.Settings.Shortcuts.FirstOrDefault(s => Normalise(s.Phrase) == said) is { } shortcut)
            return await RunAsync(dot, shortcut.Run.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries), ct);
        var reply = await _ai.AskAsync(text, [], dot.Settings.Voice.MemberId, null, ct);
        if (reply.Show is { } show) ShowOnScreen(show, reply.Reply, dot.Settings.Name);
        return new(Say: reply.Reply, Show: reply.Show);
    }

    private async Task<DotReply> RunAsync(GrevDot dot, IEnumerable<string> lines, CancellationToken ct)
    {
        var said = new List<string>();
        AiShow? shown = null;
        foreach (var line in lines.Take(10))
        {
            var reply = await _ai.AskAsync(line, [], dot.Settings.Voice.MemberId, null, ct);
            said.Add(reply.Reply);
            if (reply.Show is { } show) { shown = show; ShowOnScreen(show, reply.Reply, dot.Settings.Name); }
        }
        return new(Say: string.Join(" ", said), Show: shown);
    }

    // ---- the screen ------------------------------------------------------------------------------

    private void ShowOnScreen(AiShow show, string text, string dot)
    {
        lock (_gate) _lastShow = new DotShow(_shows.Count + 1, show, text, dot);
        _shows.Add();
    }

    /// <summary>For the screen: waits for something a Dot wants shown, after the one it last saw.</summary>
    public async Task<DotShow?> WaitShowAsync(long after, TimeSpan timeout, CancellationToken ct)
    {
        await _shows.WaitAsync(after, timeout, ct);
        lock (_gate) return _lastShow is { } last && last.Id > after ? last : null;
    }

    public long Shows => _shows.Count;

    private static string Normalise(string s) => SpacePattern().Replace(s.ToLowerInvariant().Replace('’', '\'').Trim().TrimEnd('.', '!', '?'), " ");

    private static string? Clip(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    private static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true };

    [GeneratedRegex("^#[0-9A-Fa-f]{6}$")]
    private static partial Regex ColourPattern();

    [GeneratedRegex(@"\s+")]
    private static partial Regex SpacePattern();
}
