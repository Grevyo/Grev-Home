using System.Globalization;
using System.Text;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Assistant;

/// <param name="Group">What sort of thing it is: the heading it's under.</param>
/// <param name="Go">The screen to open, and which part of it ("records/note").</param>
public sealed record SearchHit(string Group, string Icon, string Title, string? Detail, string Go, string? MemberId = null);

/// <summary>
/// Finds anything kept in Grev Home by the words in it, as whoever's signed in may see it: plans, lists, food, meals and
/// recipes, notes, contacts, school, chores, votes and videos. Bills and medicines stay behind the admin's PIN, and someone
/// else's message is never shown. (Pages, settings and apps are found on the screen: search.js.)
/// </summary>
public sealed class SearchService(CalendarService calendar, OrganiserService organiser, InventoryService inventory, RecordsService records, SchoolService school, PollService polls, VideoService videos, HomeStore store)
{
    private const int Each = 8;
    private const string Accented = "àáâãäåāçćčèéêëēęìíîïīñńòóôõöøōùúûüūýÿžźżšśł";
    private const string Bare =     "aaaaaaaccceeeeeeiiiiinnooooooouuuuuyyzzzssl";
    private static readonly CultureInfo En = CultureInfo.InvariantCulture;
    private static readonly Dictionary<string, (string Group, string Icon)> Kinds = new()
    {
        ["note"] = ("Notes", "📌"), ["countdown"] = ("Countdowns", "🎂"), ["contact"] = ("Contacts", "📇"), ["info"] = ("Household info", "🏠"), ["reward"] = ("Rewards", "🎁"),
        ["plant"] = ("Garden & plants", "🪴"), ["parcel"] = ("Parcels", "📦"), ["bin"] = ("Bin days", "🗑️"), ["reminder"] = ("Reminders", "🔔"), ["bag"] = ("School bags", "🎒"),
        ["alarm"] = ("Alarms", "⏰"), ["wish"] = ("Wishlists", "🎁"),
    };

    /// <summary>Small letters with no accents, as it's compared: "café" is found by "cafe".</summary>
    internal static string Plain(string? text)
    {
        if (string.IsNullOrEmpty(text)) return "";
        var plain = new StringBuilder(text.Length);
        foreach (var letter in text)
        {
            var c = char.ToLowerInvariant(letter);
            if (c is '\'' or '’' || CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark) continue;
            // By hand: the agent runs without the system's language data, where Normalize leaves accents on.
            var at = Accented.IndexOf(c, StringComparison.Ordinal);
            plain.Append(at < 0 ? c : Bare[at]);
        }
        return plain.ToString();
    }

    /// <summary>How well it fits: every word has to be somewhere; best when the title starts with it, then at the start of a word. 0 for not at all.</summary>
    internal static int Fit(IReadOnlyList<string> words, string title, params string?[] more)
    {
        var (name, rest) = (" " + Plain(title), " " + Plain(string.Join(" ", more)));
        var fit = 0;
        foreach (var word in words)
        {
            var part = name.StartsWith(" " + word, StringComparison.Ordinal) ? 8 : name.Contains(" " + word, StringComparison.Ordinal) ? 6 : word.Length > 2 && name.Contains(word, StringComparison.Ordinal) ? 3 : rest.Contains(" " + word, StringComparison.Ordinal) ? 2 : 0;
            if (part == 0) return 0;
            fit += part;
        }
        return fit;
    }

    public IReadOnlyList<SearchHit> Find(string text, string? viewer, DateTime now)
    {
        var words = Plain(text).Split([' ', ',', '.', '?', '!'], StringSplitOptions.RemoveEmptyEntries).Distinct().Take(6).ToList();
        if (words.Count == 0) return [];
        var today = DateOnly.FromDateTime(now);
        var members = store.GetMembers();
        string? Name(string? id) => members.FirstOrDefault(m => m.GrevId == id)?.Name;
        string Day(string day) => DateOnly.TryParseExact(day, "yyyy-MM-dd", out var d) ? Say(d) : day;
        string Say(DateOnly d) => d == today ? "Today" : d == today.AddDays(1) ? "Tomorrow" : d.ToString(Math.Abs(d.DayNumber - today.DayNumber) < 300 ? "ddd d MMM" : "d MMM yyyy", En);
        var hits = new List<(int Fit, SearchHit Hit)>();
        // The best few of each sort.
        void Add<T>(IEnumerable<T> things, Func<T, int> fit, Func<T, SearchHit> hit) =>
            hits.AddRange(things.Select(t => (Fit: fit(t), t)).Where(x => x.Fit > 0).OrderByDescending(x => x.Fit).Take(Each).Select(x => (x.Fit, hit(x.t))));

        // Each event once: its next day, or the last if it's over.
        var midnight = now.Date.ToUniversalTime();
        var events = calendar.GetEvents(midnight, midnight.AddDays(400), viewer).Concat(calendar.GetEvents(midnight.AddDays(-60), midnight, viewer).Reverse())
            .Where(e => e.Kind != CalendarService.SchoolDay && !e.Shift).DistinctBy(e => e.EventId);
        Add(events, e => Fit(words, e.Title, e.Location, e.Notes, Name(e.MemberId)), e =>
        {
            var start = e.AllDay ? DateTime.ParseExact(e.Start[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture) : DateTime.Parse(e.Start, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal).ToLocalTime();
            return new("Calendar", "📅", e.Title, $"{Say(DateOnly.FromDateTime(start))}{(e.AllDay ? "" : $" at {start:HH:mm}")}{(e.Location is { Length: > 0 } at ? $", {at}" : "")}", $"calendar/{start:yyyy-MM-dd}", e.MemberId);
        });

        foreach (var list in organiser.GetLists(viewer))
        {
            Add([list], l => Fit(words, l.Name), l => new("Lists", l.Icon, l.Name, $"{l.Open} left", "organiser/lists:" + l.Id));
            Add(organiser.GetItems(list.Id), i => Fit(words, i.Text), i => new("Lists", list.Icon, i.Text, $"{list.Name}{(i.Done ? ", ticked off" : "")}", "organiser/lists:" + list.Id));
        }
        Add(inventory.List(), i => Fit(words, i.Name, i.Notes, i.Location), i => new("Home supplies", i.Emoji ?? "🥫", i.Name, i.Quantity <= 0 ? "Run out" : $"{i.Quantity:0.##}{(i.Unit.Length > 0 ? " " + i.Unit : "")} left, {i.Location}", "stock/" + i.Name));
        Add(records.List("recipe"), r => Fit(words, r.Title, r.Body), r => new("Our meals", r.Extra.GetValueOrDefault("emoji") ?? "🍽️", r.Title, r.Extra.GetValueOrDefault("time"), "meals/recipe:" + r.Id));
        Add(organiser.GetMeals(today.AddDays(-30), 90), m => Fit(words, m.Text), m => new("Meals planned", "🍽️", m.Text, $"{Day(m.Day)}, {m.Slot}", "meals/plan"));

        foreach (var (kind, (group, icon)) in Kinds)
            Add(records.List(kind).Where(r => RecordsService.VisibleTo(r, viewer) && !(kind == "note" && r.Extra.GetValueOrDefault("to") is { } to && to != viewer && r.MemberId != viewer)),
                r => Fit(words, r.Title, [r.Body, Name(r.MemberId), .. r.Extra.Where(x => x.Key is "role" or "phone" or "email" or "address" or "carrier" or "tracking" or "where").Select(x => x.Value)]),
                r => new(group, r.Extra.GetValueOrDefault("emoji") ?? icon, r.Title, kind == "contact" ? r.Extra.GetValueOrDefault("phone") ?? r.Extra.GetValueOrDefault("email") : r.Date is { } date && RecordsService.Parse(date) is { } d ? Say(d) : r.Body is { Length: > 80 } body ? body[..80] + "…" : r.Body, "records/" + kind, r.MemberId));

        Add(organiser.ChoresMade(), c => Fit(words, c.Title, c.Category), c => new("Chores", "🧹", c.Title, Name(c.MemberId), "organiser/chores", c.MemberId));
        Add(organiser.GetRoutines(), r => Fit(words, r.Title, [.. r.Routine!.Steps]), r => new("Routines", r.Routine!.Emoji ?? "🌅", r.Title, r.Routine.Time, "routines"));
        Add(school.ListHomework().Where(h => !h.Done), h => Fit(words, h.Title, h.Subject, Name(h.MemberId)), h => new("School", "📚", h.Title, $"{h.Subject}, due {Day(h.Due)}", "school", h.MemberId));
        Add(school.Breaks(today), b => Fit(words, b.Title), b => new("School", "🏖️", b.Title, $"{Day(b.From)} to {Day(b.To)}", "school"));
        Add(school.Menu(), m => Fit(words, m.Food ?? ""), m => new("School", "🍽️", m.Food!, $"School lunch, {Day(m.Date)}", "school"));
        Add(polls.List(), p => Fit(words, p.Question, [.. p.Options]), p => new("Family votes", p.Emoji, p.Question, p.Closed is null ? "Open" : "Closed", "votes"));
        Add(videos.GetVideos(), v => Fit(words, v.Title, v.Channel), v => new("Videos", "▶️", v.Title, v.Channel, "videos/" + v.Id));

        // Groups in the order of their best.
        return [.. hits.GroupBy(h => h.Hit.Group).OrderByDescending(g => g.Max(h => h.Fit)).SelectMany(g => g.OrderByDescending(h => h.Fit).Take(Each).Select(h => h.Hit))];
    }
}
