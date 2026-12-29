using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Assistant;

/// <summary>Someone's news: whether they want it, when it's put together, and the words they follow.</summary>
/// <param name="Daily">They're told about each day's. It's still put together without this, as the week's and month's are made from it.</param>
/// <param name="WeekDay">The day the week's is ready: 0 is Sunday. The month's is ready on the 1st.</param>
public sealed record NewsSettings(bool On = false, string Time = "07:00", IReadOnlyList<string>? Topics = null, bool Daily = true, bool Weekly = true, int WeekDay = 0, bool Monthly = true, IReadOnlyList<NewsGroup>? Groups = null)
{
    /// <summary>How many sections their news has: each group is one, and so is each thing followed by itself.</summary>
    internal int Sections => (Groups?.Count ?? 0) + (Topics?.Count ?? 0);
}

/// <summary>Things followed together, like Gaming: one section, with only the best of what's found for any of them.</summary>
public sealed record NewsGroup(string Name, IReadOnlyList<string>? Topics);

/// <param name="At">When it came out: a time ("2026-12-28T18:35Z"), or only the day when that's all that's known.</param>
/// <param name="Link">Where it really is, when it was found on a page that shows other people's, like a YouTube video on MSN.</param>
public sealed record NewsSource(string Title, string Url, string From, string? At = null, string? Link = null);
/// <summary>Who, Where, When or Why, in a few words.</summary>
public sealed record NewsFact(string Label, string Text);
/// <param name="Summary">The short of it: what's read out and what a look back is made from.</param>
/// <param name="Full">The whole story, a paragraph to a line. Empty when there's no more to tell.</param>
/// <param name="Picture">The id of the picture its article shows, or the video's still, kept here. PictureFrom says whose it is.</param>
/// <param name="Brief">Only a line or two could be found, as with a video: there was no article to read.</param>
public sealed record NewsStory(string Title, string Summary, IReadOnlyList<NewsSource> Sources, string? Full = null, IReadOnlyList<NewsFact>? Facts = null, bool Brief = false, string? Picture = null, string? PictureFrom = null);

/// <summary>One word they follow. Trouble: it couldn't be looked up, which isn't the same as nothing new.</summary>
public sealed record NewsTopic(string Topic, string Headline, IReadOnlyList<NewsStory> Stories, bool Trouble = false);
/// <param name="Kind">day, or a look back over the days' own stories: week or month.</param>
/// <param name="About">For a look back, what it covers: "21 to 27 December", or "December".</param>
public sealed record NewsEdition(string Id, DateTimeOffset At, string? By, IReadOnlyList<NewsTopic> Topics, string Kind = "day", string? About = null);

/// <summary>One page of an edition: the front page (Topic null), or up to two stories about a topic. First: the number of its first story in that topic.</summary>
public sealed record NewsPage(int Number, string Title, string? Topic, string Headline, IReadOnlyList<NewsStory> Stories, int First, string Spoken);

/// <summary>
/// Everyone's own daily news. At their time, GrevMind searches for each of their words and sums up what it finds. It's
/// private: only they see it or have it read to them. Each week and month can be looked back on, from the days that were kept.
/// </summary>
public sealed class DailyNews
{
    public const int MostTopics = 100, MostInGroup = 40, OnAPage = 2;
    public static readonly IReadOnlyList<string> Kinds = ["day", "week", "month"];
    /// <summary>How many of each kind are kept: enough days for a whole month's look back.</summary>
    private static int KeptOf(string kind) => kind switch { "week" => 8, "month" => 12, _ => 62 };
    /// <summary>Pictures are kept long enough for a month's look back. After that, a story shows its topic's colour.</summary>
    private static readonly TimeSpan PicturesFor = TimeSpan.FromDays(35);
    private const int LargestPicture = 1_200_000;
    private const int Tries = 3;
    private static readonly TimeSpan Again = TimeSpan.FromMinutes(15), GiveUp = TimeSpan.FromHours(6);
    private static readonly CultureInfo En = CultureInfo.InvariantCulture;
    private readonly string _connectionString;
    private readonly HomeStore _store;
    private readonly GrevMindLink _link;
    private readonly TimeProvider _time;
    private readonly ConcurrentDictionary<string, Job> _jobs = new();
    private readonly ConcurrentDictionary<string, string> _trouble = new();

    private sealed record Job(string Id, DateTimeOffset Began, string Kind, string? Due, string? About, IReadOnlyDictionary<string, List<NewsStory>>? From, int Done, int Of);
    /// <summary>What's been done about today's: kept, so a restart neither forgets it nor does it twice.</summary>
    private sealed record Today(string Day, int Tries, DateTimeOffset Last, bool Done);

    public DailyNews(AgentOptions options, HomeStore store, GrevMindLink link, TimeProvider? time = null)
    {
        (_store, _link, _time) = (store, link, time ?? TimeProvider.System);
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = true }.ToString();
        Execute("CREATE TABLE IF NOT EXISTS news_editions (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, at TEXT NOT NULL, edition TEXT NOT NULL)");
        Execute("CREATE TABLE IF NOT EXISTS news_pictures (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, at TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL)");
    }

    // ---- settings
    public NewsSettings Settings(string member) => Read<NewsSettings>($"news.{member}") ?? new();

    /// <summary>Saves them, or says what's wrong. Words are kept as typed, each once.</summary>
    public string? Save(string member, NewsSettings settings)
    {
        if (!Bedtime.IsTime(settings.Time)) return "Choose a time, like 07:00.";
        var had = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        List<string> Words(IReadOnlyList<string>? from) => [.. (from ?? []).Select(Neat).Where(t => t.Length > 0 && had.Add(t))];
        // Groups first: something in a group isn't followed by itself as well, nor in two of them.
        var groups = (settings.Groups ?? []).Select(g => new NewsGroup(Neat(g?.Name), Words(g?.Topics))).Where(g => g.Topics!.Count > 0).ToList();
        var topics = Words(settings.Topics);
        if (groups.Any(g => g.Name.Length is < 2 or > 40)) return "A group's name needs 2 to 40 letters.";
        if (groups.Select(g => g.Name).Concat(topics).GroupBy(n => n, StringComparer.OrdinalIgnoreCase).FirstOrDefault(n => n.Count() > 1) is { } twice) return $"There's already something called {twice.Key}.";
        if (groups.FirstOrDefault(g => g.Topics!.Count > MostInGroup) is { } big) return $"{MostInGroup} is the most in one group. {big.Name} has {big.Topics!.Count}.";
        if (had.Any(t => t.Length is < 2 or > 60)) return "Each one needs 2 to 60 letters.";
        if (settings.WeekDay is < 0 or > 6) return "Choose a day.";
        if (had.Count > MostTopics) return $"{MostTopics} is the most.";
        _store.SetSetting($"news.{member}", JsonSerializer.Serialize(settings with { Topics = topics, Groups = groups }, JsonOptions.Default));
        _trouble.TryRemove(member, out _);
        return null;
    }

    private static string Neat(string? s) => string.Join(' ', (s ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

    public void ForgetMember(string member)
    {
        _store.SetSetting($"news.{member}", null);
        _store.SetSetting($"news.{member}.today", null);
        foreach (var kind in Kinds) _store.SetSetting(DueKey(member, kind), null);
        _jobs.TryRemove(member, out _);
        _trouble.TryRemove(member, out _);
        Execute("DELETE FROM news_editions WHERE member_id = $m", ("$m", member));
        Execute("DELETE FROM news_pictures WHERE member_id = $m", ("$m", member));
    }

    // ---- editions
    /// <summary>All that are kept, newest first.</summary>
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

    public NewsEdition? Latest(string member, string kind = "day") => Editions(member).FirstOrDefault(e => e.Kind == kind);

    internal void Keep(string member, NewsEdition edition)
    {
        Execute("INSERT INTO news_editions(id, member_id, at, edition) VALUES ($id, $m, $at, $e)",
            ("$id", edition.Id), ("$m", member), ("$at", edition.At.UtcDateTime.ToString("O", En)), ("$e", JsonSerializer.Serialize(edition, JsonOptions.Default)));
        foreach (var old in Editions(member).Where(e => e.Kind == edition.Kind).Skip(KeptOf(edition.Kind))) Execute("DELETE FROM news_editions WHERE id = $id", ("$id", old.Id));
    }

    /// <summary>A story's picture, by an id that only its owner's news gives.</summary>
    public (string Mime, byte[] Data)? Picture(string id)
    {
        using var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT mime, data FROM news_pictures WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        using var reader = command.ExecuteReader();
        return reader.Read() ? (reader.GetString(0), (byte[])reader.GetValue(1)) : null;
    }

    /// <summary>Fetches a story's picture from GrevMind and keeps it. One that can't be had is only a story without a picture.</summary>
    private async Task<NewsStory> IllustrateAsync(string member, string job, NewsStory story, CancellationToken ct)
    {
        if (story.Picture is null) return story;
        var without = story with { Picture = null, PictureFrom = null };
        if (await _link.PostAsync("news/picture", new JsonObject { ["id"] = job, ["picture"] = story.Picture }, TimeSpan.FromSeconds(15), ct) is not (_, { } got)
            || got["mime"]?.ToString() is not ("image/jpeg" or "image/png" or "image/webp") || got["data"]?.ToString() is not { Length: > 0 and < LargestPicture * 4 / 3 } text) return without;
        byte[] data;
        try { data = Convert.FromBase64String(text); }
        catch (FormatException) { return without; }
        var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        Execute("INSERT INTO news_pictures(id, member_id, at, mime, data) VALUES ($id, $m, $at, $mime, $data)", ("$id", id), ("$m", member), ("$at", _time.GetUtcNow().UtcDateTime.ToString("O", En)), ("$mime", got["mime"]!.ToString()), ("$data", data));
        return story with { Picture = id };
    }

    /// <summary>An edition as pages, numbered as they're shown and asked for.</summary>
    public static IReadOnlyList<NewsPage> Pages(NewsEdition edition, DateTime now)
    {
        var with = edition.Topics.Where(t => t.Stories.Count > 0).ToList();
        var day = edition.At.ToLocalTime().Date;
        var when = edition.Kind != "day" ? $"your news for {edition.About ?? $"the {edition.Kind}"}" : day == now.Date ? "today's news" : day == now.Date.AddDays(-1) ? "yesterday's news" : $"{day.ToString("dddd", En)}'s news";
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
    /// <summary>All of a story, for someone who has opened it.</summary>
    public static string SpokenInFull(NewsStory s) => s.Full is { Length: > 0 } full ? $"{Sentence(s.Title)} {full.Replace('\n', ' ')}" : Spoken(s);
    private static string Sentence(string s) => s.Length > 0 && s[^1] is '.' or '!' or '?' ? s : s + ".";
    internal static string Join(IReadOnlyList<string> items) => items.Count <= 1 ? string.Concat(items) : string.Join(", ", items.Take(items.Count - 1)) + " and " + items[^1];

    // ---- putting it together
    /// <summary>How the one being put together is going, or null.</summary>
    public (int Done, int Of)? Working(string member) => _jobs.TryGetValue(member, out var j) ? (j.Done, j.Of) : null;
    public string? WorkingOn(string member) => _jobs.TryGetValue(member, out var j) ? j.Kind : null;

    /// <summary>Why the last try didn't work, until one does.</summary>
    public string? Trouble(string member) => _trouble.GetValueOrDefault(member);

    /// <summary>Starts one now. Says why not when it can't.</summary>
    /// <param name="due">The day it was due, when it wasn't asked for by hand.</param>
    public async Task<string?> StartAsync(string member, CancellationToken ct, string kind = "day", string? due = null)
    {
        if (_jobs.ContainsKey(member)) return null;
        if (kind != "day") return await LookBackAsync(member, kind, due, ct);
        var settings = Settings(member);
        if (settings.Sections == 0) return "Add something to follow first.";
        if (_store.GetMember(member) is not { } who) return "That person has gone.";
        // What they've had already isn't news again.
        var skip = Editions(member).Where(e => e.Kind == "day").Take(7).SelectMany(e => e.Topics).SelectMany(t => t.Stories).SelectMany(s => s.Sources).Select(s => s.Url).Distinct().Take(400);
        var body = new JsonObject { ["topics"] = GrevMindLink.Texts(settings.Topics ?? []), ["careful"] = who.Role == "child", ["skip"] = GrevMindLink.Texts(skip) };
        if (settings.Groups is { Count: > 0 } groups) body["groups"] = new JsonArray([.. groups.Select(g => (JsonNode)new JsonObject { ["name"] = g.Name, ["words"] = GrevMindLink.Texts(g.Topics ?? []) })]);
        return await BeginAsync(member, "news/start", body, id => new Job(id, _time.GetUtcNow(), kind, due, null, null, 0, settings.Sections), ct);
    }

    /// <summary>The days a look back covers, and what to call them. One that's due on the 1st is about the month before; asked for by hand, it's the last 30 days.</summary>
    private (DateTime From, DateTime Until, string About) Covers(string kind, string? due)
    {
        var until = due is null ? _time.GetLocalNow().Date.AddDays(1) : DateTime.ParseExact(due, "yyyy-MM-dd", En);
        if (kind == "month" && due is not null) return (until.AddMonths(-1), until, until.AddMonths(-1).ToString("MMMM", En));
        if (due is not null) until = until.AddDays(1);
        var from = until.AddDays(kind == "week" ? -7 : -30);
        var last = until.AddDays(-1);
        return (from, until, $"{from.ToString(from.Month == last.Month ? "%d" : "d MMMM", En)} to {last.ToString("d MMMM", En)}");
    }

    private List<NewsEdition> Days(string member, DateTime from, DateTime until) => [.. Editions(member).Where(e => e.Kind == "day" && Local(e.At) >= from && Local(e.At) < until && e.Topics.Any(t => t.Stories.Count > 0)).Reverse()];
    private DateTime Local(DateTimeOffset at) => TimeZoneInfo.ConvertTime(at, _time.LocalTimeZone).DateTime;

    /// <summary>Whether there's enough to look back on: two days' or more.</summary>
    public bool CanLookBack(string member, string kind) => Covers(kind, null) is var (from, until, _) && Days(member, from, until).Count > 1;

    /// <summary>The week's or month's, from the stories they've had each day: nothing is searched for again.</summary>
    private async Task<string?> LookBackAsync(string member, string kind, string? due, CancellationToken ct)
    {
        var (from, until, about) = Covers(kind, due);
        var days = Days(member, from, until);
        if (days.Count < 2) return "There needs to be at least two days of news to look back on.";
        var had = new Dictionary<string, List<NewsStory>>();
        var topics = new JsonArray();
        foreach (var group in days.SelectMany(d => d.Topics.SelectMany(t => t.Stories.Select(s => (t.Topic, Day: Local(d.At).ToString("dddd d MMMM", En), Story: s)))).GroupBy(x => x.Topic.ToLowerInvariant()))
        {
            var name = group.Last().Topic;
            var kept = group.TakeLast(200).ToList();
            had[name] = [.. kept.Select(x => x.Story)];
            topics.Add(new JsonObject { ["topic"] = name, ["stories"] = new JsonArray([.. kept.Select(x => (JsonNode)new JsonObject { ["title"] = x.Story.Title, ["summary"] = x.Story.Summary, ["day"] = x.Day })]) });
        }
        return await BeginAsync(member, "news/roundup", new JsonObject { ["period"] = kind, ["topics"] = topics }, id => new Job(id, _time.GetUtcNow(), kind, due, about, had, 0, had.Count), ct);
    }

    private async Task<string?> BeginAsync(string member, string what, JsonObject body, Func<string, Job> job, CancellationToken ct)
    {
        var id = await _link.PostAsync(what, body, TimeSpan.FromSeconds(15), ct) switch
        {
            (_, { } answer) => answer["id"]?.ToString(),
            (System.Net.HttpStatusCode.NotFound, _) => null,
            _ => "",
        };
        if (string.IsNullOrEmpty(id))
            return _trouble[member] = _link.Address() is null ? "Connect GrevMind in Settings first: it does the searching." : id is null ? "GrevMind needs updating before it can do this." : "GrevMind couldn't be reached.";
        _jobs[member] = job(id);
        _trouble.TryRemove(member, out _);
        return null;
    }

    /// <summary>Starts whatever's due, and collects whatever's ready. Every few seconds, from the worker.</summary>
    public async Task TickAsync(CancellationToken ct)
    {
        foreach (var (member, job) in _jobs.ToArray()) await CollectAsync(member, job, ct);
        var now = _time.GetLocalNow();
        foreach (var m in _store.GetMembers())
        {
            var settings = Settings(m.GrevId);
            if (!settings.On || settings.Sections == 0 || _jobs.ContainsKey(m.GrevId)) continue;
            // The day's comes first, as the week's and month's are made from it.
            foreach (var kind in Kinds)
            {
                if (Due(settings, kind, now) is not { } due) continue;
                var mark = Read<Today>(DueKey(m.GrevId, kind)) ?? (kind == "day" ? Read<Today>($"news.{m.GrevId}.today") : null);
                var today = mark is not null && mark.Day == due ? mark : new Today(due, 0, default, false);
                if (today.Done || today.Tries >= Tries) continue;
                // Waiting to try again: the look back waits for it too.
                if (now - today.Last < Again) break;
                if (kind != "day" && Covers(kind, due) is var (from, until, _) && Days(m.GrevId, from, until).Count < 2) continue;
                Mark(m.GrevId, kind, today with { Tries = today.Tries + 1, Last = now });
                await StartAsync(m.GrevId, ct, kind, due);
                break;
            }
        }
    }

    private static string DueKey(string member, string kind) => $"news.{member}.due.{kind}";

    /// <summary>The day one of these was last due, if that's now: later is fine when the tablet was off, up to a day or so for a week's or month's.</summary>
    internal static string? Due(NewsSettings settings, string kind, DateTimeOffset now)
    {
        if (kind == "week" && !settings.Weekly || kind == "month" && !settings.Monthly) return null;
        for (var back = 0; back <= (kind == "day" ? 0 : kind == "week" ? 2 : 4); back++)
        {
            var day = now.Date.AddDays(-back);
            if (kind == "week" && (int)day.DayOfWeek != settings.WeekDay || kind == "month" && day.Day != 1) continue;
            if (back > 0 || string.CompareOrdinal(now.ToString("HH:mm", En), settings.Time) >= 0) return day.ToString("yyyy-MM-dd", En);
        }
        return null;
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
        var topics = (got!["topics"] as JsonArray ?? []).Select(t => Topic(t, job.From)).OfType<NewsTopic>().ToList();
        if (job.From is null)
            for (var i = 0; i < topics.Count; i++)
            {
                var stories = new List<NewsStory>();
                foreach (var s in topics[i].Stories) stories.Add(await IllustrateAsync(member, job.Id, s, ct));
                topics[i] = topics[i] with { Stories = stories };
            }
        Execute("DELETE FROM news_pictures WHERE at < $old", ("$old", (_time.GetUtcNow() - PicturesFor).UtcDateTime.ToString("O", En)));
        // Removed while it was being put together: nothing of theirs is kept.
        if (_store.GetMember(member) is null || !_jobs.TryRemove(member, out _)) { Execute("DELETE FROM news_pictures WHERE member_id = $m AND NOT EXISTS (SELECT 1 FROM news_editions WHERE member_id = $m)", ("$m", member)); return; }
        // Got again the same day, it adds to what's there already rather than putting it out of sight.
        var today = Local(_time.GetUtcNow()).Date;
        var earlier = job.Kind == "day" ? Editions(member).Where(e => e.Kind == "day" && Local(e.At).Date == today).ToList() : [];
        topics = WithEarlier(earlier, topics);
        Keep(member, new NewsEdition(Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant(), _time.GetUtcNow(), got["model"]?.ToString(), topics, job.Kind, job.About));
        foreach (var e in earlier) Execute("DELETE FROM news_editions WHERE id = $id", ("$id", e.Id));
        _trouble.TryRemove(member, out _);
        if (job.Due is not null) Mark(member, job.Kind, new Today(job.Due, 0, _time.GetUtcNow(), true));
    }

    /// <summary>Most of a topic's stories in one day, however often it's asked for.</summary>
    private const int MostInADay = 40;

    /// <summary>What's new first, then what they've already had today, which becomes part of this one.</summary>
    private static List<NewsTopic> WithEarlier(List<NewsEdition> earlier, List<NewsTopic> topics)
    {
        foreach (var had in earlier.SelectMany(e => e.Topics))
        {
            var i = topics.FindIndex(t => t.Topic.Equals(had.Topic, StringComparison.OrdinalIgnoreCase));
            if (i < 0) { if (had.Stories.Count > 0) topics.Add(had); continue; }
            var now = topics[i];
            var known = now.Stories.SelectMany(s => s.Sources).Select(s => s.Url).ToHashSet();
            var stories = now.Stories.Concat(had.Stories.Where(s => !s.Sources.Any(x => known.Contains(x.Url)))).DistinctBy(s => s.Title).Take(MostInADay).ToList();
            topics[i] = now with { Stories = stories, Headline = now.Stories.Count > 0 ? now.Headline : had.Headline, Trouble = now.Trouble && stories.Count == 0 };
        }
        return topics;
    }

    private void Failed(string member, string why) { _jobs.TryRemove(member, out _); _trouble[member] = why; }
    private void Mark(string member, string kind, Today today) => _store.SetSetting(DueKey(member, kind), JsonSerializer.Serialize(today, JsonOptions.Default));
    private static int Number(JsonNode? n) => n is JsonValue v && v.TryGetValue<int>(out var i) ? i : 0;

    /// <param name="from">For a look back, the stories it was made from: their sources are its own.</param>
    private static NewsTopic? Topic(JsonNode? t, IReadOnlyDictionary<string, List<NewsStory>>? from)
    {
        if (t?["topic"]?.ToString() is not { Length: > 0 } name) return null;
        var stories = (t["stories"] as JsonArray ?? []).Select(s => new NewsStory(s?["title"]?.ToString() ?? "", s?["summary"]?.ToString() ?? "",
            from is not null ? SourcesOf(s, from.GetValueOrDefault(name)) : [.. (s?["sources"] as JsonArray ?? []).Select(x => new NewsSource(x?["title"]?.ToString() ?? "", x?["url"]?.ToString() ?? "", x?["from"]?.ToString() ?? "", Some(x?["at"]), Some(x?["link"])))],
            s?["full"]?.ToString(), [.. (s?["facts"] as JsonArray ?? []).Select(f => new NewsFact(f?["label"]?.ToString() ?? "", f?["text"]?.ToString() ?? "")).Where(f => f.Label.Length > 0 && f.Text.Length > 0)], s?["brief"] is JsonValue b && b.TryGetValue<bool>(out var brief) && brief,
            from is not null ? PictureOf(s, from.GetValueOrDefault(name))?.Picture : Some(s?["picture"]?["id"]), from is not null ? PictureOf(s, from.GetValueOrDefault(name))?.PictureFrom : Some(s?["picture"]?["from"]))).Where(s => s.Title.Length > 0 && s.Summary.Length > 0).ToList();
        return new NewsTopic(name, t["headline"]?.ToString() is { Length: > 0 } h ? h : stories.FirstOrDefault()?.Title ?? "", stories, t["trouble"] is not null);
    }

    private static IReadOnlyList<NewsSource> SourcesOf(JsonNode? story, List<NewsStory>? had) =>
        [.. (story?["of"] as JsonArray ?? []).Select(Number).Where(n => had is not null && n >= 0 && n < had.Count).SelectMany(n => had![n].Sources).DistinctBy(x => x.Url).TakeLast(6)];

    /// <summary>A look back's picture is the newest of the stories it was made from.</summary>
    private static NewsStory? PictureOf(JsonNode? story, List<NewsStory>? had) =>
        (story?["of"] as JsonArray ?? []).Select(Number).Where(n => had is not null && n >= 0 && n < had.Count).Select(n => had![n]).LastOrDefault(s => s.Picture is not null);
    private static string? Some(JsonNode? n) => n?.ToString() is { Length: > 0 } s ? s : null;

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
