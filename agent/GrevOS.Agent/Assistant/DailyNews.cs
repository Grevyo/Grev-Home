using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Assistant;

/// <summary>Someone's daily news: whether they want it, when it's put together, and the words they follow.</summary>
public sealed record NewsSettings(bool On = false, string Time = "07:00", IReadOnlyList<string>? Topics = null);

public sealed record NewsSource(string Title, string Url, string From);
public sealed record NewsStory(string Title, string Summary, IReadOnlyList<NewsSource> Sources);

/// <summary>One word they follow. Trouble: it couldn't be looked up, which isn't the same as nothing new.</summary>
public sealed record NewsTopic(string Topic, string Headline, IReadOnlyList<NewsStory> Stories, bool Trouble = false);
public sealed record NewsEdition(string Id, DateTimeOffset At, string? By, IReadOnlyList<NewsTopic> Topics);

/// <summary>One page of an edition: the front page (Topic null), or up to two stories about a topic. First: the number of its first story in that topic.</summary>
public sealed record NewsPage(int Number, string Title, string? Topic, string Headline, IReadOnlyList<NewsStory> Stories, int First, string Spoken);

/// <summary>
/// Everyone's own daily news. At their time, GrevMind searches for each of their words and sums up what it finds. It's
/// private: only they see it or have it read to them. The last week's are kept.
/// </summary>
public sealed class DailyNews
{
    public const int MostTopics = 100, Kept = 7, OnAPage = 2;
    private const int Tries = 3;
    private static readonly TimeSpan Again = TimeSpan.FromMinutes(15), GiveUp = TimeSpan.FromHours(6);
    private static readonly CultureInfo En = CultureInfo.InvariantCulture;
    private readonly string _connectionString;
    private readonly HomeStore _store;
    private readonly GrevMindLink _link;
    private readonly TimeProvider _time;
    private readonly ConcurrentDictionary<string, Job> _jobs = new();
    private readonly ConcurrentDictionary<string, string> _trouble = new();

    private sealed record Job(string Id, DateTimeOffset Began, bool Daily, int Done, int Of);
    /// <summary>What's been done about today's: kept, so a restart neither forgets it nor does it twice.</summary>
    private sealed record Today(string Day, int Tries, DateTimeOffset Last, bool Done);

    public DailyNews(AgentOptions options, HomeStore store, GrevMindLink link, TimeProvider? time = null)
    {
        (_store, _link, _time) = (store, link, time ?? TimeProvider.System);
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = true }.ToString();
        Execute("CREATE TABLE IF NOT EXISTS news_editions (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, at TEXT NOT NULL, edition TEXT NOT NULL)");
    }

    // ---- settings
    public NewsSettings Settings(string member) => Read<NewsSettings>($"news.{member}") ?? new();

    /// <summary>Saves them, or says what's wrong. Words are kept as typed, each once.</summary>
    public string? Save(string member, NewsSettings settings)
    {
        if (!Bedtime.IsTime(settings.Time)) return "Choose a time, like 07:00.";
        var topics = (settings.Topics ?? []).Select(t => string.Join(' ', (t ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))).Where(t => t.Length > 0).DistinctBy(t => t.ToLowerInvariant()).ToList();
        if (topics.Any(t => t.Length is < 2 or > 60)) return "Each one needs 2 to 60 letters.";
        if (topics.Count > MostTopics) return $"{MostTopics} is the most.";
        _store.SetSetting($"news.{member}", JsonSerializer.Serialize(settings with { Topics = topics }, JsonOptions.Default));
        _trouble.TryRemove(member, out _);
        return null;
    }

    public void ForgetMember(string member)
    {
        _store.SetSetting($"news.{member}", null);
        _store.SetSetting($"news.{member}.today", null);
        _jobs.TryRemove(member, out _);
        _trouble.TryRemove(member, out _);
        Execute("DELETE FROM news_editions WHERE member_id = $m", ("$m", member));
    }

    // ---- editions
    /// <summary>The last week's, newest first.</summary>
    public IReadOnlyList<NewsEdition> Editions(string member)
    {
        using var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT edition FROM news_editions WHERE member_id = $m ORDER BY at DESC";
        command.Parameters.AddWithValue("$m", member);
        using var reader = command.ExecuteReader();
        var found = new List<NewsEdition>();
        while (reader.Read()) if (JsonSerializer.Deserialize<NewsEdition>(reader.GetString(0), JsonOptions.Default) is { } e) found.Add(e);
        return found;
    }

    public NewsEdition? Latest(string member) => Editions(member).FirstOrDefault();

    internal void Keep(string member, NewsEdition edition)
    {
        Execute("INSERT INTO news_editions(id, member_id, at, edition) VALUES ($id, $m, $at, $e)",
            ("$id", edition.Id), ("$m", member), ("$at", edition.At.UtcDateTime.ToString("O", En)), ("$e", JsonSerializer.Serialize(edition, JsonOptions.Default)));
        Execute("DELETE FROM news_editions WHERE member_id = $m AND id NOT IN (SELECT id FROM news_editions WHERE member_id = $m ORDER BY at DESC LIMIT $n)", ("$m", member), ("$n", Kept));
    }

    /// <summary>An edition as pages, numbered as they're shown and asked for.</summary>
    public static IReadOnlyList<NewsPage> Pages(NewsEdition edition, DateTime now)
    {
        var with = edition.Topics.Where(t => t.Stories.Count > 0).ToList();
        var day = edition.At.ToLocalTime().Date;
        var when = day == now.Date ? "today's news" : day == now.Date.AddDays(-1) ? "yesterday's news" : $"{day.ToString("dddd", En)}'s news";
        var nothing = edition.Topics.Where(t => t.Stories.Count == 0 && !t.Trouble).Select(t => t.Topic).ToList();
        var missed = edition.Topics.Where(t => t.Trouble).Select(t => t.Topic).ToList();
        var said = new List<string> { with.Count == 0 ? $"There's nothing new in {when}." : $"Here's {when}." };
        said.AddRange(with.Select(t => $"{t.Topic}: {Sentence(t.Headline)}"));
        if (nothing.Count > 0 && with.Count > 0) said.Add($"Nothing new on {Join(nothing)}.");
        if (missed.Count > 0) said.Add($"I couldn't check {Join(missed)}.");
        if (with.Count > 0) said.Add("Say which one you'd like to hear.");
        var pages = new List<NewsPage> { new(1, "Front page", null, "", [], 1, string.Join(' ', said)) };
        foreach (var t in with)
            for (var i = 0; i < t.Stories.Count; i += OnAPage)
            {
                var stories = t.Stories.Skip(i).Take(OnAPage).ToList();
                pages.Add(new(pages.Count + 1, t.Topic, t.Topic, t.Headline, stories, i + 1, $"{t.Topic}{(i > 0 ? ", continued" : "")}. {string.Join(' ', stories.Select(Spoken))}"));
            }
        return pages;
    }

    public static string Spoken(NewsStory s) => $"{Sentence(s.Title)} {s.Summary}";
    private static string Sentence(string s) => s.Length > 0 && s[^1] is '.' or '!' or '?' ? s : s + ".";
    internal static string Join(IReadOnlyList<string> items) => items.Count <= 1 ? string.Concat(items) : string.Join(", ", items.Take(items.Count - 1)) + " and " + items[^1];

    // ---- putting it together
    /// <summary>How the one being put together is going, or null.</summary>
    public (int Done, int Of)? Working(string member) => _jobs.TryGetValue(member, out var j) ? (j.Done, j.Of) : null;

    /// <summary>Why the last try didn't work, until one does.</summary>
    public string? Trouble(string member) => _trouble.GetValueOrDefault(member);

    /// <summary>Starts one now. Says why not when it can't.</summary>
    public async Task<string?> StartAsync(string member, CancellationToken ct, bool daily = false)
    {
        if (_jobs.ContainsKey(member)) return null;
        var settings = Settings(member);
        if (settings.Topics is not { Count: > 0 } topics) return "Add something to follow first.";
        if (_store.GetMember(member) is not { } who) return "That person has gone.";
        // What they've had already isn't news again.
        var skip = Editions(member).SelectMany(e => e.Topics).SelectMany(t => t.Stories).SelectMany(s => s.Sources).Select(s => s.Url).Distinct().Take(400);
        var body = new JsonObject { ["topics"] = GrevMindLink.Texts(topics), ["careful"] = who.Role == "child", ["skip"] = GrevMindLink.Texts(skip) };
        var id = await _link.PostAsync("news/start", body, TimeSpan.FromSeconds(15), ct) switch
        {
            (_, { } answer) => answer["id"]?.ToString(),
            (System.Net.HttpStatusCode.NotFound, _) => null,
            _ => "",
        };
        if (string.IsNullOrEmpty(id))
            return _trouble[member] = _link.Address() is null ? "Connect GrevMind in Settings first: it does the searching." : id is null ? "GrevMind needs updating before it can do this." : "GrevMind couldn't be reached.";
        _jobs[member] = new Job(id, _time.GetUtcNow(), daily, 0, topics.Count);
        _trouble.TryRemove(member, out _);
        return null;
    }

    /// <summary>Starts whatever's due, and collects whatever's ready. Every few seconds, from the worker.</summary>
    public async Task TickAsync(CancellationToken ct)
    {
        foreach (var (member, job) in _jobs.ToArray()) await CollectAsync(member, job, ct);
        var now = _time.GetLocalNow();
        var day = now.ToString("yyyy-MM-dd", En);
        foreach (var m in _store.GetMembers())
        {
            var settings = Settings(m.GrevId);
            if (!settings.On || settings.Topics is not { Count: > 0 } || _jobs.ContainsKey(m.GrevId)) continue;
            // Still today's when the tablet was off at the time.
            if (string.CompareOrdinal(now.ToString("HH:mm", En), settings.Time) < 0) continue;
            var today = Read<Today>($"news.{m.GrevId}.today") is { } t && t.Day == day ? t : new Today(day, 0, default, false);
            if (today.Done || today.Tries >= Tries || now - today.Last < Again) continue;
            Mark(m.GrevId, today with { Tries = today.Tries + 1, Last = now });
            await StartAsync(m.GrevId, ct, daily: true);
        }
    }

    private async Task CollectAsync(string member, Job job, CancellationToken ct)
    {
        var got = await _link.PostAsync("news/state", new JsonObject { ["id"] = job.Id }, TimeSpan.FromSeconds(15), ct) is (_, { } body) ? body : null;
        var state = got?["state"]?.ToString();
        if (state is "waiting" or "working" or null)
        {
            // Unreachable for a moment isn't the end of it: GrevMind keeps what it's done.
            if (_time.GetUtcNow() - job.Began > GiveUp) Failed(member, "GrevMind took too long.");
            else if (got is not null) _jobs.TryUpdate(member, job with { Done = Number(got["done"]), Of = Math.Max(1, Number(got["of"])) }, job);
            return;
        }
        if (state != "done") { Failed(member, state == "gone" ? "GrevMind was restarted part way through." : "The web couldn't be searched, or the AI model didn't answer."); return; }
        var topics = (got!["topics"] as JsonArray ?? []).Select(Topic).OfType<NewsTopic>().ToList();
        // Removed while it was being put together: nothing of theirs is kept.
        if (_store.GetMember(member) is null || !_jobs.TryRemove(member, out _)) return;
        Keep(member, new NewsEdition(Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant(), _time.GetUtcNow(), got["model"]?.ToString(), topics));
        _trouble.TryRemove(member, out _);
        if (job.Daily) Mark(member, new Today(job.Began.ToLocalTime().ToString("yyyy-MM-dd", En), 0, _time.GetUtcNow(), true));
    }

    private void Failed(string member, string why) { _jobs.TryRemove(member, out _); _trouble[member] = why; }
    private void Mark(string member, Today today) => _store.SetSetting($"news.{member}.today", JsonSerializer.Serialize(today, JsonOptions.Default));
    private static int Number(JsonNode? n) => n is JsonValue v && v.TryGetValue<int>(out var i) ? i : 0;

    private static NewsTopic? Topic(JsonNode? t)
    {
        if (t?["topic"]?.ToString() is not { Length: > 0 } name) return null;
        var stories = (t["stories"] as JsonArray ?? []).Select(s => new NewsStory(s?["title"]?.ToString() ?? "", s?["summary"]?.ToString() ?? "",
            [.. (s?["sources"] as JsonArray ?? []).Select(x => new NewsSource(x?["title"]?.ToString() ?? "", x?["url"]?.ToString() ?? "", x?["from"]?.ToString() ?? ""))])).Where(s => s.Title.Length > 0 && s.Summary.Length > 0).ToList();
        return new NewsTopic(name, t["headline"]?.ToString() is { Length: > 0 } h ? h : stories.FirstOrDefault()?.Title ?? "", stories, t["trouble"] is not null);
    }

    private T? Read<T>(string key) where T : class
    {
        try { return _store.GetSetting(key) is { } json ? JsonSerializer.Deserialize<T>(json, JsonOptions.Default) : null; }
        catch (JsonException) { return null; }
    }

    private void Execute(string sql, params (string Name, object Value)[] values)
    {
        using var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value);
        command.ExecuteNonQuery();
    }
}

public sealed class DailyNewsWorker(DailyNews news, ILogger<DailyNewsWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try { await Task.Delay(TimeSpan.FromSeconds(10), stop); await news.TickAsync(stop); }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { return; }
            catch (Exception ex) { logger.LogWarning(ex, "The daily news failed"); }
        }
    }
}
