using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Data;
using GrevOS.Agent.Store;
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
public sealed record DotSound(int Volume, bool Chime, bool QuietHours, string QuietFrom, string QuietTo, int QuietVolume, string MusicOn = "dot");

/// <summary>The wake word, how easily it wakes (1 to 10), who it answers as and whether it says answers out loud.
/// MemberId: null works out who's asking (see DotsService.AskAsync), "family" is always the household, or a member's id is always them.</summary>
/// StopWord: said while it's listening, it stops at once ("" for none). With something said before it, that's answered;
/// by itself, nothing is.
public sealed record DotVoice(string WakeWord, int Sensitivity, string? MemberId, bool SpeakAnswers, string StopWord = "hey_mycroft");

public sealed record DotSettings(string Name, string Room, DotRing Ring, DotSound Sound, DotVoice Voice,
    IReadOnlyDictionary<string, DotAction> Buttons, IReadOnlyList<DotShortcut> Shortcuts);

/// <summary>A song for the Dot to play itself: YouTube video ids, best first (stream each from the voice server's audio
/// service, GET :10600/audio/{id}, trying the next if one fails), and what it is.</summary>
public sealed record DotPlay(IReadOnlyList<string> Youtube, string Title);

/// <summary>What the Dot last said about itself.</summary>
/// <param name="Can">What its program can do beyond the basics: "play" (play a song itself).</param>
public sealed record DotState(int? Volume = null, bool? Muted = null, string? Version = null, string? Address = null, string? Model = null, IReadOnlyList<string>? Can = null);

public sealed record GrevDot(string Id, DotSettings Settings, long Revision, DateTimeOffset Added, DateTimeOffset? LastSeen, DotState State, bool Online);

/// <summary>Something for a Dot to do now: flash (show which Dot it is), chime, say Text, or learn-voice: read out a few
/// sentences for Member (named Text) to repeat, and send each one's voiceprint to POST /dots/me/voice.</summary>
public sealed record DotCommand(string Kind, string? Text = null, string? Member = null);

/// <summary>Who's talking to a Dot: a member (GrevId), the household ("family") or a guest.</summary>
public sealed record DotSpeaker(string Kind, string? GrevId = null, string? Name = null)
{
    public static readonly DotSpeaker Family = new("family");
    public static readonly DotSpeaker Guest = new("guest");
}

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
    /// <summary>What a Dot's program can say it does (DotState.Can).</summary>
    public static readonly string[] Abilities = ["play", "speaker"];
    /// <summary>Where songs asked of a Dot play: on the Dot itself, or on the screen (YouTube, or YouTube Music when asked for by name).</summary>
    public static readonly string[] MusicPlaces = ["dot", "screen"];
    /// <summary>Said to a Dot, these stop what it's saying or playing, and pause what's playing on the tablet.</summary>
    private static readonly HashSet<string> StopWords = ["stop", "stop it", "stop the music", "stop music", "stop playing", "pause", "pause the music", "be quiet", "quiet", "enough", "turn it off", "turn the music off"];
    public static readonly string[] ActionKinds = ["default", "listen", "run", "stop", "none"];
    /// <summary>Wake words the server's openWakeWord knows: grevmind is our own model (in its custom-model folder), the rest are built in.</summary>
    public static readonly string[] WakeWords = ["grevmind", "alexa", "hey_jarvis", "hey_mycroft", "hey_rhasspy"];
    /// <summary>Words that stop it listening: ones the server knows too, that nobody says by accident or in a request.</summary>
    public static readonly string[] StopListeningWords = ["hey_mycroft", "hey_jarvis"];
    public const int MaxDots = 20;
    public static readonly TimeSpan OnlineFor = TimeSpan.FromSeconds(90);

    /// <summary>How long a Dot remembers who's talking to it, after each question.</summary>
    public static readonly TimeSpan RememberSpeaker = TimeSpan.FromMinutes(10);
    /// <summary>How long it waits for an answer to "Who's asking?", and to finish learning a voice.</summary>
    public static readonly TimeSpan AnswerWithin = TimeSpan.FromSeconds(45), LearnWithin = TimeSpan.FromMinutes(5);

    private readonly string _connectionString;
    private readonly AiAgentService _ai;
    private readonly HomeStore _store;
    private readonly MemberSessions _sessions;
    private readonly VoiceService _voices;
    private readonly ConcurrentDictionary<string, (DotSpeaker Speaker, DateTimeOffset Until)> _speakers = new();
    private readonly ConcurrentDictionary<string, (string Question, int Tries, DateTimeOffset Until)> _asking = new();
    private readonly ConcurrentDictionary<string, (string GrevId, DateTimeOffset Until, int Heard)> _learning = new();
    private readonly ILogger<DotsService> _logger;
    private readonly Lock _gate = new();
    private readonly ConcurrentDictionary<string, DotPairing> _pairings = new();
    private readonly ConcurrentDictionary<string, ConcurrentQueue<DotCommand>> _commands = new();
    private readonly ConcurrentDictionary<string, DateTimeOffset> _seen = new();
    private readonly ConcurrentDictionary<string, DotState> _states = new();
    /// <summary>Goes up whenever any Dot's settings change or it has something to do.</summary>
    private readonly SystemServices.PressCounter _changes = new();
    private readonly ScreenShows _shows;
    private readonly ScreenActions _screen;

    private readonly AppSessionService _apps;

    public DotsService(AgentOptions options, AiAgentService ai, HomeStore store, MemberSessions sessions, VoiceService voices, AppSessionService apps, ScreenShows shows, ScreenActions screen, ILogger<DotsService> logger,
        IServiceProvider? services = null)
    {
        _services = services;
        _ai = ai;
        _apps = apps;
        _shows = shows;
        _screen = screen;
        _store = store;
        _sessions = sessions;
        _voices = voices;
        _logger = logger;
        _options = options;
        StartSoundOut();
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = true }.ToString();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE IF NOT EXISTS grev_dots (
                id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, settings TEXT NOT NULL, revision INTEGER NOT NULL,
                added TEXT NOT NULL, state TEXT NULL);
            CREATE TABLE IF NOT EXISTS grev_dot_heard (
                n INTEGER PRIMARY KEY AUTOINCREMENT, dot TEXT NOT NULL, at TEXT NOT NULL, wake TEXT NULL, score REAL NULL,
                heard TEXT NOT NULL, why TEXT NOT NULL, said TEXT NULL, owner TEXT NULL);
            """;
        command.ExecuteNonQuery();
    }

    /// <summary>One thing a Dot heard: when, the wake word and how sure it was (when the Dot says), the words, why
    /// Grev Home did what it did, and what it said back. Kept a week, and never more than 1000.</summary>
    public sealed record DotHeard(long N, string Dot, DateTimeOffset At, string? Wake, double? Score, string Heard, string Why, string? Said, bool Private = false);

    private static readonly TimeSpan KeepHeard = TimeSpan.FromDays(7);

    private void Log(string dot, string? wake, double? score, string heard, string why, DotReply? reply, string? owner = null)
    {
        var said = reply is null ? null
            : reply.Stop && string.IsNullOrEmpty(reply.Say) ? "(stopped)"
            : reply.Say ?? (reply.Play is not null ? "(played it)" : reply.Show is not null ? "(showed it on the screen)" : null);
        try
        {
            using var connection = Open();
            using var command = connection.CreateCommand();
            command.CommandText = """
                INSERT INTO grev_dot_heard (dot, at, wake, score, heard, why, said, owner) VALUES ($dot, $at, $wake, $score, $heard, $why, $said, $owner);
                DELETE FROM grev_dot_heard WHERE at < $old OR n <= (SELECT MAX(n) FROM grev_dot_heard) - 1000;
                """;
            command.Parameters.AddWithValue("$dot", dot);
            command.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToString("O"));
            command.Parameters.AddWithValue("$wake", (object?)wake?[..Math.Min(40, wake.Length)] ?? DBNull.Value);
            command.Parameters.AddWithValue("$score", score is { } v && double.IsFinite(v) ? Math.Clamp(v, 0, 1) : DBNull.Value);
            command.Parameters.AddWithValue("$heard", heard.Length > 500 ? heard[..500] : heard);
            command.Parameters.AddWithValue("$why", why);
            command.Parameters.AddWithValue("$said", (object?)(said is { Length: > 1000 } ? said[..1000] : said) ?? DBNull.Value);
            command.Parameters.AddWithValue("$owner", (object?)owner ?? DBNull.Value);
            command.Parameters.AddWithValue("$old", (DateTimeOffset.UtcNow - KeepHeard).ToString("O"));
            command.ExecuteNonQuery();
        }
        catch (SqliteException ex) { _logger.LogWarning(ex, "Couldn't keep what a Dot heard"); }
    }

    /// <summary>What the Dots heard in the last week, newest first: one Dot's, or all of them. An answer given as a member
    /// shows only to them (viewer, whoever's unlocked); to anyone else it says it was private.</summary>
    public IReadOnlyList<DotHeard> HeardLog(string? dot, string? viewer, int limit = 200)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            DELETE FROM grev_dot_heard WHERE at < $old;
            SELECT n, dot, at, wake, score, heard, why, said, owner FROM grev_dot_heard WHERE $dot IS NULL OR dot = $dot ORDER BY n DESC LIMIT $limit;
            """;
        command.Parameters.AddWithValue("$old", (DateTimeOffset.UtcNow - KeepHeard).ToString("O"));
        command.Parameters.AddWithValue("$dot", (object?)dot ?? DBNull.Value);
        command.Parameters.AddWithValue("$limit", Math.Clamp(limit, 1, 1000));
        using var reader = command.ExecuteReader();
        var list = new List<DotHeard>();
        while (reader.Read())
        {
            var owner = reader.IsDBNull(8) ? null : reader.GetString(8);
            var hidden = owner is not null && owner != viewer;
            list.Add(new DotHeard(reader.GetInt64(0), reader.GetString(1), DateTimeOffset.Parse(reader.GetString(2)),
                reader.IsDBNull(3) ? null : reader.GetString(3), reader.IsDBNull(4) ? null : reader.GetDouble(4),
                reader.GetString(5), reader.GetString(6), hidden ? null : reader.IsDBNull(7) ? null : reader.GetString(7), hidden));
        }
        return list;
    }

    /// <summary>Forgets what the Dots heard: one Dot's, or all of them.</summary>
    public void ClearHeard(string? dot)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM grev_dot_heard WHERE $dot IS NULL OR dot = $dot";
        command.Parameters.AddWithValue("$dot", (object?)dot ?? DBNull.Value);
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
        new DotVoice("grevmind", 5, null, SpeakAnswers: true),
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

    /// <summary>
    /// Says something on the Dots: all of them, or only those named (by id). The Dot it was asked on (except) doesn't say
    /// it again. Returns the names of the Dots it went to.
    /// </summary>
    public IReadOnlyList<string> Announce(string text, IReadOnlyCollection<string>? to = null, string? except = null)
    {
        text = text.Trim();
        if (text.Length == 0) return [];
        if (text.Length > 200) text = text[..200];
        var sent = new List<string>();
        foreach (var dot in List().Where(d => d.Id != except && (to is null || to.Count == 0 || to.Contains(d.Id))))
        {
            _commands.GetOrAdd(dot.Id, _ => new()).Enqueue(new DotCommand("say", text));
            sent.Add(dot.Settings.Name);
        }
        if (sent.Count > 0) _changes.Add();
        return sent;
    }

    /// <summary>The Dots in a room, or with that name ("the kitchen", "Robin's room").</summary>
    public IReadOnlyList<string> DotsIn(string where)
    {
        var w = Normalise(where).Trim();
        if (w.StartsWith("the ")) w = w[4..];
        return List().Where(d => Normalise(d.Settings.Room) == w || Normalise(d.Settings.Name) == w || Normalise(d.Settings.Name) == w + " dot").Select(d => d.Id).ToList();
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
            new DotSound(Range(sound.Volume, 0, 10), sound.Chime, sound.QuietHours, Time(sound.QuietFrom, "21:00"), Time(sound.QuietTo, "07:00"), Range(sound.QuietVolume, 0, 10), MusicPlaces.Contains(sound.MusicOn) ? sound.MusicOn : "dot"),
            new DotVoice(WakeWords.Contains(voice.WakeWord) ? voice.WakeWord : "alexa", Range(voice.Sensitivity, 1, 10), Text(voice.MemberId, 40) is { Length: > 0 } m ? m : null, voice.SpeakAnswers,
                voice.StopWord is "" || StopListeningWords.Contains(voice.StopWord) && voice.StopWord != voice.WakeWord ? voice.StopWord : StopListeningWords.First(w => w != voice.WakeWord)),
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
        var tidy = new DotState(state.Volume is { } v ? Math.Clamp(v, 0, 10) : null, state.Muted, Clip(state.Version, 30), Clip(state.Address, 60), Clip(state.Model, 60),
            state.Can?.Where(Abilities.Contains).Distinct().ToList() is { Count: > 0 } can ? can : null);
        _states[id] = tidy;
        _seen[id] = DateTimeOffset.UtcNow;
        if (Get(id) is { } reported) Follow(reported);
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE grev_dots SET state = $st WHERE id = $id";
        command.Parameters.AddWithValue("$st", JsonSerializer.Serialize(tidy, Json));
        command.Parameters.AddWithValue("$id", id);
        command.ExecuteNonQuery();
    }

    /// <summary>What a Dot does or says: Say is spoken (when its settings say to); Listen wakes it to hear a question; Stop stops it talking or playing; Own leaves it to the Dot; Play is a song for it to play after saying Say.</summary>
    public sealed record DotReply(string? Say = null, bool Listen = false, bool Stop = false, bool Own = false, AiShow? Show = null, DotPlay? Play = null);

    /// <summary>A button was pressed (or held).</summary>
    public async Task<DotReply> PressAsync(string id, string button, bool hold, CancellationToken ct)
    {
        if (Get(id) is not { } dot || !Buttons.Contains(button)) return new();
        var action = dot.Settings.Buttons.GetValueOrDefault($"{button}.{(hold ? "hold" : "press")}") ?? new DotAction("default");
        return action.Kind switch
        {
            "listen" => new(Listen: true),
            "stop" => Stopped(id),
            "run" when action.Text is { Length: > 0 } text => await RunAsync(dot, text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries), ct),
            "none" => new(),
            _ => new(Own: true),
        };
    }

    /// <summary>
    /// Something was said to the Dot (already turned into words), with its voiceprint when the Dot sends one: a
    /// shortcut, or anything Grev Home can answer. It answers as whoever's asking: the Dot's own setting if it has one;
    /// otherwise whoever's unlocked on the screen, then whose voice it is, then whoever it was talking to in the last few
    /// minutes. If it still doesn't know, it asks "Who's asking?" and listens: a name, "guest" or "family".
    /// </summary>
    public async Task<DotReply> AskAsync(string id, string text, IReadOnlyList<float>? voice, CancellationToken ct, string? wake = null, double? score = null)
    {
        if (Get(id) is not { } dot) return new();
        if (string.IsNullOrWhiteSpace(text))
        {
            // It woke (the wake word, or a button) but no words came: kept so a Dot waking by itself shows up.
            if (wake is not null) Log(id, wake, score, "", "Woke, but heard no words after it", null);
            return new();
        }
        if (Silenced(text, dot.Settings.Voice.StopWord) is not { } heard)
        {
            // Told to stop listening, or it was never talking to it: nothing is said, and nothing is waited for.
            _asking.TryRemove(id, out _);
            _started.TryRemove(id, out _);
            Log(id, wake, score, text.Trim(), "Told to stop listening", null);
            return new();
        }
        if (Noise(heard))
        {
            Log(id, wake, score, text.Trim(), "Didn't sound like anyone asking for something, so it was ignored", null);
            return new();
        }
        text = heard;
        var (reply, why, owner) = await AskWhyAsync(dot, text.Trim(), voice, ct);
        Log(id, wake, score, text.Trim(), why, reply, owner);
        return reply;
    }

    /// <summary>What to say back, why, and whose answer it is (a member's answers can hold their private things, so only
    /// they see it in the log).</summary>
    private async Task<(DotReply Reply, string Why, string? Owner)> AskWhyAsync(GrevDot dot, string text, IReadOnlyList<float>? voice, CancellationToken ct)
    {
        var id = dot.Id;
        if (text.Length > 500) text = text[..500];
        var now = DateTimeOffset.UtcNow;

        // "Stop" and "pause" stop, and "close" closes, even while it's waiting to hear who's asking (which it then forgets).
        var command = Command(text);
        if (StopWords.Contains(command) || PausePattern().IsMatch(command))
        {
            _asking.TryRemove(id, out _);
            return (Stopped(id), "Heard stop or pause", null);
        }
        // "Close this and open that" is for the AI, which does both.
        var several = _ai.Connection is not null && Requests.Several(text);
        if (!several && await ClosedAsync(id, text, ct) is { } closed) return (closed, "Heard close", null);

        if (_asking.TryRemove(id, out var asked) && asked.Until > now)
        {
            if (SpeakerIn(text) is { } answer) return (await AnswerAsync(dot, asked.Question, Remember(id, answer), ct), $"The answer to Who's asking? ({SpeakerName(answer)}), so it answered \"{asked.Question}\"", Owner(answer));
            if (asked.Tries == 0)
            {
                _asking[id] = (asked.Question, 1, now + AnswerWithin);
                return (new(Say: $"Sorry, I didn't catch that. Say your name, or guest, or family.", Listen: true), "Asked who's asking, and didn't hear a name", null);
            }
            var asGuest = await AnswerAsync(dot, asked.Question, Remember(id, DotSpeaker.Guest), ct);
            return (asGuest with { Say = $"I didn't catch the name, so I'll answer as a guest. {asGuest.Say}".Trim() }, $"Still no name, so it answered \"{asked.Question}\" as a guest", null);
        }

        // "Announce tea's ready", "tell everyone tea's ready", "announce in the kitchen tea's ready": the other Dots say it.
        if (AnnouncePattern().Match(text) is { Success: true } announce)
        {
            var room = announce.Groups["where"].Success ? DotsIn(announce.Groups["where"].Value) : null;
            if (room is { Count: 0 }) return (new(Say: $"I couldn't find a Dot in {announce.Groups["where"].Value.Trim()}."), "Asked to announce, but no Dot is there", null);
            var to = Announce(announce.Groups["what"].Value, room, except: id);
            return (new(Say: to.Count == 0 ? "There are no other Dots to tell." : to.Count == 1 ? $"Told the {to[0]}." : "Told everyone."), $"Announced on {(to.Count == 0 ? "no other Dots" : string.Join(", ", to))}", null);
        }

        var said = Normalise(text);
        if (dot.Settings.Shortcuts.FirstOrDefault(s => Normalise(s.Phrase) == said) is { } shortcut)
            return (await RunAsync(dot, shortcut.Run.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries), ct), $"Matched the shortcut \"{shortcut.Phrase}\"", dot.Settings.Voice.MemberId is { } m && m != "family" ? m : null);

        var (speaker, because) = Identify(dot, voice);
        if (speaker is not null)
        {
            var answer = await AnswerAsync(dot, text, Remember(id, speaker), ct);
            return (answer, answer == new DotReply() ? "Sounded like the telly or people talking, so it said nothing" : $"Answered as {SpeakerName(speaker)}: {because}", Owner(speaker));
        }
        _asking[id] = (text, 0, now + AnswerWithin);
        return (new(Say: "Who's asking?", Listen: true), "Didn't know whose voice it was, so it asked", null);
    }

    private static string? Owner(DotSpeaker s) => s.Kind == "member" ? s.GrevId : null;

    private static string SpeakerName(DotSpeaker s) => s.Name ?? (s.Kind == "guest" ? "a guest" : "the family");

    /// <summary>Who's talking to this Dot, if it can tell without asking.</summary>
    public DotSpeaker? WhoIsAsking(GrevDot dot, IReadOnlyList<float>? voice) => Identify(dot, voice).Speaker;

    private (DotSpeaker? Speaker, string Why) Identify(GrevDot dot, IReadOnlyList<float>? voice)
    {
        var members = _store.GetMembers();
        DotSpeaker? Member(string? grevId) => members.FirstOrDefault(m => m.GrevId == grevId) is { } m ? new DotSpeaker("member", m.GrevId, m.Name) : null;
        if (dot.Settings.Voice.MemberId is { } fixedTo) return (fixedTo == "family" ? DotSpeaker.Family : Member(fixedTo) ?? DotSpeaker.Family, "this Dot is set to answer as them");
        if (Member(_sessions.OnScreenNow) is { } onScreen) return (onScreen, "they're unlocked on the screen");
        if (Member(_voices.Match(voice)) is { } heard) return (heard, "it knew their voice");
        return _speakers.TryGetValue(dot.Id, out var last) && last.Until > DateTimeOffset.UtcNow ? (last.Speaker, "they spoke to it in the last few minutes") : (null, "");
    }

    private DotSpeaker Remember(string id, DotSpeaker speaker)
    {
        _speakers[id] = (speaker, DateTimeOffset.UtcNow + RememberSpeaker);
        return speaker;
    }

    /// <summary>A name, "guest" or "family" in the answer to "Who's asking?".</summary>
    public DotSpeaker? SpeakerIn(string text)
    {
        var said = WordPattern().Matches(Normalise(text)).Select(m => m.Value).ToList();
        var words = said.ToHashSet();
        var spoken = $" {string.Join(' ', said)} ";
        foreach (var m in _store.GetMembers())
        {
            // Whole words only: "everyone" isn't Eve.
            var name = WordPattern().Matches(Normalise(m.Name)).Select(x => x.Value).ToList();
            if (name.Count > 0 && (words.Contains(name[0]) || spoken.Contains($" {string.Join(' ', name)} "))) return new DotSpeaker("member", m.GrevId, m.Name);
        }
        if (words.Overlaps(["guest", "visitor", "friend", "visiting"])) return DotSpeaker.Guest;
        if (words.Overlaps(["family", "everyone", "everybody", "household", "us"])) return DotSpeaker.Family;

        // Speech to text often gets a name a letter or two wrong ("Grev" heard as "Grave" or "Brev"): the closest name,
        // if it's close and no one else's is as close.
        var close = _store.GetMembers()
            .Select(m => (Member: m, First: WordPattern().Matches(Normalise(m.Name)).Select(x => x.Value).FirstOrDefault() ?? ""))
            .Where(m => m.First.Length >= 2)
            .SelectMany(m => said.Where(w => !Filler.Contains(w) && Math.Abs(w.Length - m.First.Length) <= 2)
                .Select(w => (m.Member, Distance: Assistant.NearMiss.Distance(w, m.First), Allowed: m.First.Length <= 3 ? 1 : 2)))
            .Where(x => x.Distance <= x.Allowed)
            .GroupBy(x => x.Member.GrevId).Select(g => g.OrderBy(x => x.Distance).First())
            .OrderBy(x => x.Distance).ToList();
        if (close.Count > 0 && (close.Count == 1 || close[1].Distance > close[0].Distance))
            return new DotSpeaker("member", close[0].Member.GrevId, close[0].Member.Name);
        return null;
    }

    private static readonly HashSet<string> Filler = ["it's", "its", "it", "is", "this", "i'm", "im", "i", "am", "me", "the", "a", "hi", "hello", "yes", "yeah", "erm", "um", "umm", "hmm", "uh", "oh", "no", "who", "and", "my", "name", "names", "name's", "called", "call", "speaking", "here", "hey", "just", "only", "asking", "it's", "that's", "thats", "that", "was", "be", "will", "please"];

    private async Task<DotReply> AnswerAsync(GrevDot dot, string question, DotSpeaker speaker, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        // Cut off part way ("add to the calendar", "remind me to"): ask them to go on, and put the two together.
        var joined = _started.TryRemove(dot.Id, out var started) && started.Until > now;
        if (joined) question = started.Text + " " + question;
        if (!joined && LooksCutOff(question))
        {
            _started[dot.Id] = (question, now + TimeSpan.FromSeconds(30));
            return new(Say: "Go on.", Listen: true);
        }
        // Not for a guest: the day ahead is the family's (a guest's "good morning" goes to the AI, which keeps to what guests may hear).
        if (!joined && speaker.Kind != "guest" && await GreetingAsync(dot, question, speaker.GrevId, ct) is { } greeting) return greeting;
        // A conversation: the answer to its question goes with what was said before (the same person, for a little while).
        var history = _talks.TryGetValue(dot.Id, out var talk) && talk.Until > now && talk.Who == speaker.GrevId ? talk.Said : [];
        var reply = await _ai.AskAsync(question, history, speaker.GrevId, speaker.GrevId, ct, guest: speaker.Kind == "guest", heard: true);
        // The AI could tell it was the telly or people talking to each other: nothing is said, and it's no part of the conversation.
        if (AiAgentService.NotForMe(reply) || history.Count == 0 && AiAgentService.OnlyTalked(reply) && Requests.JustTalk(question)) return new();
        _talks[dot.Id] = (speaker.GrevId, [.. history.TakeLast(8), new AiMessage("user", question), new AiMessage("assistant", reply.Reply)], now + Conversation);
        var done = Shown(dot, reply.Reply, reply.Show, Requests.Several(question));
        // It asked something back: the Dot listens straight away, with no wake word.
        return done.Play is null && done.Show is null && AsksBack(reply.Reply) ? done with { Listen = true } : done;
    }

    private readonly IServiceProvider? _services;

    /// <summary>
    /// "Good morning" (the day at a glance, as on the Today screen) and "goodnight" (the screen goes to sleep, and what's
    /// first tomorrow). Null when it's neither, or there's no briefing to give.
    /// </summary>
    private async Task<DotReply?> GreetingAsync(GrevDot dot, string said, string? who, CancellationToken ct)
    {
        // Their own daily news, with its page beside it when it's their screen that's unlocked.
        if (_services?.GetService(typeof(Assistant.NewsReader)) is Assistant.NewsReader news && news.Answer(said, who) is { } read)
        {
            if (read.Page is { } page && who is not null && _sessions.OnScreenNow == who && !_sessions.LockedNow) ShowOnScreen(new AiShow("news", $"{page}::{read.Edition}", "Daily news"), "", dot.Settings.Name);
            return new(Say: read.Say);
        }
        if (_services?.GetService(typeof(Assistant.BriefingService)) is not Assistant.BriefingService briefing) return null;
        if (GoodnightPattern().IsMatch(said))
        {
            ShowOnScreen(new AiShow("sleep", "", "Goodnight"), said, dot.Settings.Name);
            var tomorrow = await briefing.GetAsync(who, true, ct);
            var first = tomorrow.Items.Where(i => i.Kind is "event" or "bins" or "bag" or "school" or "reminder").Take(3).Select(i => i.Text.TrimEnd('.')).ToList();
            return new(Say: first.Count == 0 ? "Goodnight! Nothing's on first thing tomorrow." : $"Goodnight! Tomorrow: {string.Join("; ", first)}.");
        }
        if (Assistant.WeekSummaryService.IsAsk(said) && _services.GetService(typeof(Assistant.WeekSummaryService)) is Assistant.WeekSummaryService week) return new(Say: week.Build(DateTime.Now).Spoken);
        if (!Assistant.BriefingService.IsAsk(said)) return null;
        var day = await briefing.GetAsync(who, said.Contains("tomorrow", StringComparison.OrdinalIgnoreCase) ? true : null, ct);
        return new(Say: day.Spoken);
    }

    [GeneratedRegex(@"^\W*(?:(?:hey|ok|okay)\s+)?(?:grev(?:mind)?[,!]?\s*)?(?:good\s*night|night(?:\s*night)?|nighty?\s*night)(?:\s+(?:everyone|everybody|all|grev(?:mind)?|house))?\W*$", RegexOptions.IgnoreCase)]
    private static partial Regex GoodnightPattern();

    /// <summary>Whether an answer asks something back, so the Dot should listen for it: its last sentence is a question.</summary>
    internal static bool AsksBack(string reply)
    {
        // Past anything after the question mark that isn't words: quotes, brackets, emoji.
        var end = reply.TrimEnd();
        var i = end.Length - 1;
        while (i >= 0 && !char.IsLetterOrDigit(end[i]) && end[i] is not ('?' or '.' or '!')) i--;
        if (i < 0 || end[i] != '?') return false;
        // "What would you like to do today?" isn't waiting for anything, and listening for an answer picks up the room.
        var from = i == 0 ? 0 : end.LastIndexOfAny(['.', '!', '?'], i - 1) + 1;
        return !Offer().IsMatch(end[from..(i + 1)]);
    }

    [GeneratedRegex(@"\b(?:anything|something|what)\b.*\b(?:else|help(?:\s+(?:you|with))?|can\s+i\s+(?:do|get)|specific|(?:would|did)\s+you\s+(?:like|want)\s+to|on\s+your\s+mind)\b|\bhow\s+(?:can|may)\s+i\s+help\b|\bneed\s+any\s+help\b", RegexOptions.IgnoreCase)]
    private static partial Regex Offer();

    /// <summary>What's left to answer once the words that stop it listening are taken off the end, or null when nothing is.</summary>
    internal static string? Silenced(string text, string stopWord)
    {
        var said = StopHeard(stopWord) is { } word ? word.Replace(text, "").Trim() : text.Trim();
        return !WordPattern().IsMatch(said) && said.Length < text.Trim().Length || StopListening().IsMatch(said) ? null : said;
    }

    /// <summary>The word that stops it, as speech to text writes it, with everything after it.</summary>
    private static Regex? StopHeard(string stopWord) => stopWord switch
    {
        "hey_mycroft" => HeyMycroft(), "hey_jarvis" => HeyJarvis(), _ => null,
    };

    [GeneratedRegex(@"\W*\bhey\W+my\W?c(?:ro|raw)ft\b.*$", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex HeyMycroft();
    [GeneratedRegex(@"\W*\bhey\W+jarvis\b.*$", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex HeyJarvis();

    // "GrevMind, stop listening." "No, I want you to stop listening to me."
    [GeneratedRegex(@"(?:^|[.,!?]\s*)\W*(?:(?:no|grev\s?mind|hey|ok|okay|please|just|now|can\s+you|i\s+want\s+you\s+to|i\s+said|you\s+can)[\s,.]+)*stop\s+listening(?:\s+to\s+(?:me|us))?(?:\s+(?:now|please))*\W*$", RegexOptions.IgnoreCase)]
    private static partial Regex StopListening();

    /// <summary>
    /// What speech to text makes of a noisy room: no words at all, or the same few over and over ("Close your eyes. Close
    /// your eyes. Close your eyes."). Someone repeating themselves once is still asking.
    /// </summary>
    internal static bool Noise(string text)
    {
        if (!WordPattern().IsMatch(text)) return true;
        var parts = SentenceEnd().Split(text).Select(p => string.Join(' ', WordPattern().Matches(Normalise(p)).Select(m => m.Value))).Where(p => p.Length > 0).ToList();
        return parts.Count >= 3 && parts.Distinct().Count() == 1;
    }

    private static readonly TimeSpan Conversation = TimeSpan.FromMinutes(2);
    private readonly ConcurrentDictionary<string, (string? Who, List<AiMessage> Said, DateTimeOffset Until)> _talks = new();
    private readonly ConcurrentDictionary<string, (string Text, DateTimeOffset Until)> _started = new();

    /// <summary>What someone was cut off saying: it ends on a word that can't end a request, or is a request with nothing in it.</summary>
    internal static bool LooksCutOff(string text)
    {
        // A question is whole ("What can you play?"), and so is anything that starts like one.
        if (text.TrimEnd().EndsWith('?')) return false;
        var words = WordPattern().Matches(Normalise(text)).Select(m => m.Value).ToList();
        if (words.Count == 0 || Asking.Contains(words[0])) return false;
        if (words.Count > 1 && Unfinished.Contains(words[^1])) return true;
        return Bare.Contains(string.Join(' ', words));
    }

    private static readonly HashSet<string> Unfinished = ["to", "for", "at", "and", "the", "a", "an", "of", "with", "my", "called", "says", "saying", "add", "remind", "play"];
    private static readonly HashSet<string> Asking = ["what", "what's", "whats", "who", "who's", "where", "where's", "when", "why", "how", "which", "is", "are", "do", "does", "did", "will", "would", "should", "have", "has"];
    private static readonly HashSet<string> Bare = ["add", "add to the calendar", "add to calendar", "add to my calendar", "add to the list", "add to the shopping list", "put on the calendar", "remind me", "set a timer", "set a reminder", "play", "can you", "could you", "please"];

    // ---- learning a voice ------------------------------------------------------------------------

    /// <summary>Asks a Dot to learn someone's voice: it reads out a few sentences for them to repeat.</summary>
    public bool StartLearning(string id, Member member)
    {
        if (!Send(id, new DotCommand("learn-voice", member.Name, member.GrevId))) return false;
        // One at a time for each person, so "heard" is this one's progress.
        foreach (var (dot, learning) in _learning) if (learning.GrevId == member.GrevId) _learning.TryRemove(dot, out _);
        _learning[id] = (member.GrevId, DateTimeOffset.UtcNow + LearnWithin, 0);
        return true;
    }

    /// <summary>How many sentences each person has said since a Dot was last asked to learn their voice.</summary>
    public IReadOnlyDictionary<string, int> Heard() => _learning.Values.Where(l => l.Until > DateTimeOffset.UtcNow)
        .GroupBy(l => l.GrevId).ToDictionary(g => g.Key, g => g.Max(l => l.Heard));

    /// <summary>One sentence's voiceprint, from a Dot that was asked to learn this person's voice.</summary>
    public bool Learn(string id, string? grevId, IReadOnlyList<float>? voice)
    {
        if (grevId is null || !_learning.TryGetValue(id, out var learning) || learning.GrevId != grevId || learning.Until <= DateTimeOffset.UtcNow || !_voices.Add(grevId, voice)) return false;
        _learning[id] = learning with { Heard = learning.Heard + 1 };
        return true;
    }

    private async Task<DotReply> RunAsync(GrevDot dot, IEnumerable<string> lines, CancellationToken ct)
    {
        var said = new List<string>();
        AiShow? shown = null;
        DotPlay? play = null;
        foreach (var line in lines.Take(10))
        {
            var member = dot.Settings.Voice.MemberId is { } m && m != "family" ? m : null;
            var reply = await _ai.AskAsync(line, [], member, member, ct);
            var done = Shown(dot, reply.Reply, reply.Show);
            said.Add(done.Say ?? reply.Reply); // where it really is (or that the screen's locked)
            if (done.Play is not null) play = done.Play;
            else if (done.Show is not null) shown = done.Show;
        }
        return new(Say: string.Join(" ", said), Show: shown, Play: play);
    }

    /// <summary>
    /// Something the answer opens: a song plays on the Dot that was asked (if its program can, and its settings don't say
    /// the screen), and anything else opens on the screen. What it says is where it really is: nothing opens on the lock
    /// screen, so it says so instead.
    /// </summary>
    private DotReply Shown(GrevDot dot, string say, AiShow? show, bool several = false)
    {
        if (show is null) return new(Say: say);
        var ids = show.Screen is "music" or "youtube" && show.Part.StartsWith("yt", StringComparison.Ordinal)
            ? show.Part[(show.Part.IndexOf(':') + 1)..].Split(',', StringSplitOptions.RemoveEmptyEntries) : [];
        if ((show.Screen == "music" || show.Song) && ids.Length > 0 && dot.Settings.Sound.MusicOn == "dot" && dot.State.Can?.Contains("play") == true)
            return new(Say: several ? say : $"Playing {show.Title}.", Play: new DotPlay(ids, show.Title));
        // A timer runs on the tablet whether or not it's locked.
        if (show.Screen == KitchenTimer.Screen) { ShowOnScreen(show, "", dot.Settings.Name); return new(Say: say); }
        if (_sessions.LockedNow)
        {
            // Nothing opens over the lock screen, but a song's sound can play behind it.
            if (ids.Length > 0 && SongSound(ids[0], show.Title) is { } sound)
            {
                ShowOnScreen(sound, "", dot.Settings.Name);
                HearOn(dot);
                return new(Say: $"Playing {show.Title} on the tablet.");
            }
            return new(Say: $"I found {show.Title}, but the screen's locked, so it can't open. Unlock it and ask again.");
        }
        ShowOnScreen(show, say, dot.Settings.Name);
        if (show.Screen is "music" or "youtube") HearOn(dot);
        return new(Say: show.Screen == "music" && !several ? $"Playing {show.Title} on the screen." : say, Show: show);
    }

    /// <summary>Opens an answer's page on the screen for something other than a Dot, and says where it really is.</summary>
    public string ShowFor(string who, string say, AiShow? show)
    {
        if (show is null) return say;
        if (_sessions.LockedNow && show.Screen != KitchenTimer.Screen) return $"I found {show.Title}, but the screen's locked, so it can't open. Unlock it and ask again.";
        ShowOnScreen(show, show.Screen == KitchenTimer.Screen ? "" : say, who);
        return show.Screen == "music" ? $"Playing {show.Title} on the screen." : say;
    }

    /// <summary>
    /// A song's sound for the screen to play on its own (its "sound" page: a station, like the radio), from the GrevDots
    /// audio service on the voice server, which is the server the AI is on. Null when there's no AI to find it by.
    /// </summary>
    private AiShow? SongSound(string id, string title)
    {
        if (!Uri.TryCreate(_ai.Connection?.Url, UriKind.Absolute, out var ai) || !SongId().IsMatch(id)) return null;
        var station = new { id = "song:" + id, name = title, url = $"http://{ai.Host}:{AudioPort}/audio/{id}", favicon = (string?)null, country = (string?)null, tags = (string?)null };
        return new AiShow("sound", JsonSerializer.Serialize(station), title);
    }

    /// <summary>
    /// Stops the Dot, however it's asked, and pauses everything playing on the tablet: songs and videos in the apps
    /// (YouTube Music, YouTube), and Grev Home's own player and radio. A song playing behind the lock screen stops.
    /// </summary>
    private DotReply Stopped(string id)
    {
        // Whatever it was part way through is dropped, so the next request starts afresh.
        _started.TryRemove(id, out _);
        _talks.TryRemove(id, out _);
        _apps.Pause();
        ShowOnScreen(new AiShow("pause", "", ""), "", "");
        return new(Stop: true);
    }

    /// <summary>
    /// "Close YouTube" closes that app; "close it", "close the app" or "close the music" closes the app on the screen (or
    /// the newest one open, if it's minimised), "close everything" all of them, and each closes Grev Home's own player. It
    /// says an app is closed only once it is. Null when it isn't about an app or something playing ("close the blinds"),
    /// so the AI can answer it.
    /// </summary>
    private async Task<DotReply?> ClosedAsync(string id, string text, CancellationToken ct)
    {
        var (open, shown) = _apps.OpenNamed();
        if (ToClose(text, [.. open.Select(a => a.Name)]) is not { } wanted) return null;
        List<(string Id, string Name)> closing = wanted.Names.Count > 0 ? [.. open.Where(a => wanted.Names.Contains(a.Name))]
            : wanted.NotOpen is not null ? []
            : wanted.All ? [.. open]
            : [.. open.Where(a => a.Id == shown).Concat(open.TakeLast(1)).Take(1)];
        _asking.TryRemove(id, out _);
        _started.TryRemove(id, out _);
        _talks.TryRemove(id, out _);
        ShowOnScreen(new AiShow("close", "", ""), "", "");
        if (closing.Count == 0) return new(Say: wanted.NotOpen is { } name ? $"{name} isn't open." : "No apps are open.", Stop: true);
        return new(Say: (await _screen.CloseAsync(closing, ct)).Say, Stop: true);
    }

    /// <summary>What "close …" is about. Names: the open apps meant; NotOpen: an app named that isn't open; All: everything.</summary>
    internal sealed record Closing(IReadOnlyList<string> Names, string? NotOpen, bool All);

    /// <summary>
    /// Finds a request to close something on the screen however it's put ("I want you to close YouTube Music", "YouTube's
    /// still open, close it", "close that down and stop the song"), or null. Only when every word after "close" is about apps
    /// or playing, so "close the blinds" and "remind me to close the window" aren't. Next to "YouTube", one word may be misheard.
    /// </summary>
    internal static Closing? ToClose(string text, IReadOnlyList<string> open)
    {
        foreach (var sentence in SentenceEnd().Split(text).Reverse())
        {
            var said = Command(sentence).Replace("you tube", "youtube");
            if (CloseVerb().Match(said) is not { Success: true } verb) continue;
            var before = verb.Groups["before"].Value.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            var after = verb.Groups["after"].Value.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (before.Any(NotClosing.Contains) || (before.Length > 0 && (Asking.Contains(before[0]) || after.Length == 0))) return null;

            // The app: named after "close", or before it ("YouTube Music is still open, close it").
            var names = open.Select(n => (Name: n, Words: Command(n))).OrderByDescending(n => n.Words.Length).ToList();
            var afterText = $" {string.Join(' ', after)} ";
            var youtube = afterText.Contains(" youtube ");
            // "YouTube news" is how "YouTube Music" is most often misheard.
            var music = MusicHeard().IsMatch(afterText);
            var rest = after.Where(w => !CloseWords.Contains(w)).ToList();
            var named = names.Where(n => afterText.Contains($" {n.Words} ")).Select(n => n.Name).Take(1).ToList();
            var all = after.Any(w => w is "everything" or "all");
            if (youtube)
            {
                if (rest.Count(w => w != "youtube" && !(music && w is "news" or "musical" or "musics")) > 1) return null;
                var tubes = names.Where(n => n.Words.Contains("youtube")).ToList();
                named = [.. (all ? tubes : music ? tubes.Where(n => n.Words == "youtube music") : tubes.Where(n => n.Words == "youtube").Concat(tubes).Take(1)).Select(n => n.Name).OrderBy(n => open.ToList().IndexOf(n))];
                return named.Count > 0 ? new(named, null, false) : new([], music ? "YouTube Music" : "YouTube", false);
            }
            if (named.Count > 0) return rest.Except(Command(named[0]).Split(' ')).Count() > 1 ? null : new(named, null, false);
            // Part of a name ("close Prime" for Prime Video).
            if (rest.Count > 0)
            {
                var part = string.Join(' ', rest);
                return names.FirstOrDefault(n => $" {n.Words} ".Contains($" {part} ")) is { Name: { } match } ? new([match], null, false) : null;
            }
            if (all) return new([], null, true);
            var beforeText = $" {string.Join(' ', before)} ";
            return names.FirstOrDefault(n => beforeText.Contains($" {n.Words} ")) is { Name: { } earlier } ? new([earlier], null, false) : new([], null, false);
        }
        return null;
    }

    /// <summary>Words after "close" that say no more about what: any other word means it's about something else.</summary>
    private static readonly HashSet<string> CloseWords = ["the", "that", "this", "it", "my", "a", "of", "on", "for", "me", "us", "and", "down", "up", "off", "out", "please", "now", "then", "again", "just", "app", "apps",
        "application", "program", "tab", "window", "thing", "one", "screen", "tablet", "everything", "all", "open", "stop", "pause", "playing", "music", "song", "songs", "video", "videos", "player", "radio"];
    /// <summary>Before "close", these make it something else: a reminder, a list, or not to.</summary>
    private static readonly HashSet<string> NotClosing = ["don't", "dont", "not", "never", "remind", "reminder", "add", "put", "play", "tell", "announce", "timer", "note", "how"];

    [GeneratedRegex(@"[.?!;]+(?:\s+|$)")]
    private static partial Regex SentenceEnd();

    [GeneratedRegex(@"^(?<before>(?:.* )?)(?:close|exit|quit|shut)(?<after>(?: .*)?)$")]
    private static partial Regex CloseVerb();

    [GeneratedRegex(@" youtube(?:'s)? (?:music|news|musical|musics) ")]
    private static partial Regex MusicHeard();

    /// <summary>What was said, as a command: lower case words only, without "please", "can you" and the like.</summary>
    internal static string Command(string text)
    {
        var said = string.Join(' ', WordPattern().Matches(Normalise(text)).Select(m => m.Value));
        return PoliteEnd().Replace(PoliteStart().Replace(said, ""), "");
    }

    [GeneratedRegex(@"^(?:(?:please|hey|ok|okay|can you|could you|would you|will you) )+")]
    private static partial Regex PoliteStart();

    [GeneratedRegex(@"(?: (?:please|for me|now|thanks|thank you))+$")]
    private static partial Regex PoliteEnd();

    [GeneratedRegex(@"^(?:pause|stop)(?: (?:the|that|this|it|my|all|everything|playing|music|song|songs|video|videos|youtube|radio|tv|telly|film|movie|show))*$")]
    private static partial Regex PausePattern();

    [GeneratedRegex(@"^\W*(?:please\W+)?(?:announce|broadcast|tell (?:every(?:one|body)|the (?:whole )?house))(?:\s+(?:in|to|on)\s+(?<where>the [\w' ]+?|[\w']+(?:'s)? (?:room|dot)))?[\s,:]+(?:that\s+)?(?<what>\S.*)$", RegexOptions.IgnoreCase)]
    private static partial Regex AnnouncePattern();

    private const int AudioPort = 10600;

    [GeneratedRegex(@"^[\w-]{11}$")]
    private static partial Regex SongId();

    // ---- the screen ------------------------------------------------------------------------------

    private void ShowOnScreen(AiShow show, string text, string dot)
    {
        _shows.Add(show, text, dot);
    }

    /// <summary>For the screen: waits for something a Dot wants shown, after the one it last saw.</summary>
    public Task<DotShow?> WaitShowAsync(long after, TimeSpan timeout, CancellationToken ct) => _shows.WaitAsync(after, timeout, ct);

    public long Shows => _shows.Count;

    private static string Normalise(string s) => SpacePattern().Replace(s.ToLowerInvariant().Replace('’', '\'').Trim().TrimEnd('.', '!', '?'), " ");

    private static string? Clip(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    private static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true };

    [GeneratedRegex("^#[0-9A-Fa-f]{6}$")]
    private static partial Regex ColourPattern();

    [GeneratedRegex(@"[\p{L}\p{N}']+")]
    private static partial Regex WordPattern();

    [GeneratedRegex(@"\s+")]
    private static partial Regex SpacePattern();
}
