using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Assistant;

/// <summary>When the screen offers the week ahead (Sunday at 6pm until it's changed), and whether the Dots read it out.</summary>
public sealed record WeekSummaryTime(bool On = true, int Day = 0, string Time = "18:00", bool Announce = false)
{
    private const string Key = "weekSummary";

    public static WeekSummaryTime Read(HomeStore store)
    {
        try { return store.GetSetting(Key) is { } json ? JsonSerializer.Deserialize<WeekSummaryTime>(json, JsonOptions.Default) ?? new() : new(); }
        catch (JsonException) { return new(); }
    }

    public static void Save(HomeStore store, WeekSummaryTime time) => store.SetSetting(Key, JsonSerializer.Serialize(time, JsonOptions.Default));
}

/// <summary>The week ahead in a few lines: who's working and who's off, dinners, bins, birthdays and supplies.</summary>
public sealed record WeekSummary(string From, string To, IReadOnlyList<BriefingItem> Items, string Spoken);

public sealed partial class WeekSummaryService(HomeStore store, CalendarService calendar, OrganiserService organiser, RecordsService records,
    InventoryService inventory, SchoolService school)
{
    private static readonly CultureInfo En = CultureInfo.InvariantCulture;
    private static readonly Dictionary<string, string> Reasons = new() { ["leave"] = "annual leave", ["bank"] = "bank holiday", ["sick"] = "sick", ["cant"] = "can't make it", ["missed"] = "not going" };

    /// <summary>"What's the week looking like", "the week ahead", "how's our week".</summary>
    public static bool IsAsk(string text) => AskPattern().IsMatch(text.Trim().Replace('’', '\''));

    /// <summary>Seven days from today, or from tomorrow after midday.</summary>
    public WeekSummary Build(DateTime now)
    {
        var from = DateOnly.FromDateTime(now).AddDays(now.Hour >= 12 ? 1 : 0);
        var to = from.AddDays(6);
        var week = Enumerable.Range(0, 7).Select(from.AddDays).ToList();
        var members = store.GetMembers();
        var items = new List<BriefingItem>();
        var said = new List<string>();

        var midnight = (DateOnly d) => d.ToDateTime(TimeOnly.MinValue, DateTimeKind.Local).ToUniversalTime();
        var events = calendar.GetEvents(midnight(from), midnight(to.AddDays(1)))
            .Select(e => (Event: e, Start: Start(e))).Where(x => x.Event.AllDay || DateOnly.FromDateTime(x.Start) >= from).ToList();

        // Who's working, at school and off
        foreach (var member in members)
        {
            var shifts = events.Where(x => x.Event.Shift && x.Event.MemberId == member.GrevId).ToList();
            foreach (var (atSchool, icon, doing) in new[] { (false, "💼", "working"), (true, "🏫", "at school") })
            {
                var mine = shifts.Where(x => IsSchool(x.Event) == atSchool).ToList();
                var days = mine.Where(x => !x.Event.Missed).Select(x => DateOnly.FromDateTime(x.Start)).Distinct().Order().ToList();
                if (days.Count > 0)
                {
                    items.Add(new("work", icon, $"{member.Name} {doing} {Days(days, "ddd")}", MemberId: member.GrevId, Go: "calendar"));
                    said.Add($"{member.Name} is {doing} {Days(days, "dddd")}.");
                }
                foreach (var off in mine.Where(x => x.Event.Missed).GroupBy(x => x.Event.Absences!.First(a => a.MemberId == "" || a.MemberId == member.GrevId).Why))
                {
                    var why = atSchool && off.Key == "leave" ? "booked holiday" : Reasons[off.Key];
                    var offDays = off.Select(x => DateOnly.FromDateTime(x.Start)).Distinct().Order().ToList();
                    items.Add(new("off", "🏖️", $"{member.Name} off {(atSchool ? "school" : "work")} {Days(offDays, "ddd")}: {why}", MemberId: member.GrevId, Go: "calendar"));
                    said.Add($"{member.Name} is off {(atSchool ? "school" : "work")} {Days(offDays, "dddd")}, {why}.");
                }
            }
        }

        // What's on
        var plans = events.Where(x => !x.Event.Shift && !x.Event.Missed && !x.Event.EventId.StartsWith("off:", StringComparison.Ordinal)).OrderBy(x => x.Start).ToList();
        if (plans.Count == 0) said.Add("There's nothing else on the calendar.");
        else
        {
            items.Add(new("event", "📅", $"{plans.Count} {(plans.Count == 1 ? "thing" : "things")} on the calendar", Go: "calendar"));
            var first = plans.Take(5).Select(x =>
            {
                var day = DateOnly.FromDateTime(x.Start);
                return $"{x.Event.Title}{(day < from ? "" : $" on {day.ToString("dddd", En)}")}{(x.Event.AllDay ? "" : $" at {Spoken(x.Start)}")}";
            });
            said.Add($"On the calendar: {string.Join("; ", first)}{(plans.Count > 5 ? $"; and {plans.Count - 5} more" : "")}.");
        }

        // Birthdays and countdowns
        foreach (var (member, next) in members.Select(m => (m, HomeStore.NextBirthday(m.Birthday, from))))
        {
            if (next is not { } b || b.Day > to) continue;
            items.Add(new("birthday", "🎂", $"{member.Name}'s birthday on {b.Day.ToString("dddd", En)}", MemberId: member.GrevId, Go: "calendar"));
            said.Add($"It's {member.Name}'s birthday on {b.Day.ToString("dddd", En)}.");
        }
        foreach (var (record, due) in records.ComingUp(from, 6, includeProtected: false).Where(x => x.Record.Kind == "countdown"))
        {
            items.Add(new("coming", record.Extra.GetValueOrDefault("emoji") ?? "🎉", $"{record.Title} on {due.ToString("dddd", En)}", MemberId: record.MemberId, Go: "records/countdown"));
            said.Add($"{record.Title} is on {due.ToString("dddd", En)}.");
        }

        // Dinners: the days with none
        var planned = organiser.GetMeals(from, 7).Where(m => m.Slot == "dinner").Select(m => m.Day).ToHashSet();
        var bare = week.Where(d => !planned.Contains(d.ToString("yyyy-MM-dd", En))).ToList();
        var dinners = bare.Count == 0 ? "Every dinner is planned" : bare.Count == 7 ? "No dinners planned yet" : $"No dinner planned {Days(bare, "ddd")}";
        items.Add(new("dinner", "🍽️", dinners, Go: "meals"));
        said.Add(bare.Count is 0 or 7 ? dinners + "." : $"There's no dinner planned {Days(bare, "dddd")}.");

        // Bins
        foreach (var day in week)
        {
            if (records.NextBins(day) is not { } bins || bins.Day != day) continue;
            var names = Join(bins.Bins.Select(b => b.Title));
            items.Add(new("bins", "🗑️", $"{names}: {day.ToString("dddd", En)}", Go: "records/bin"));
            said.Add($"{names} {(bins.Bins.Count == 1 ? "is" : "are")} collected on {day.ToString("dddd", En)}.");
        }

        // School
        var homework = school.ListHomework().Count(h => !h.Done && string.CompareOrdinal(h.Due, to.ToString("yyyy-MM-dd", En)) <= 0);
        if (homework > 0)
        {
            items.Add(new("school", "📚", $"{homework} {(homework == 1 ? "piece" : "pieces")} of homework due", Go: "school"));
            said.Add($"{homework} {(homework == 1 ? "piece" : "pieces")} of homework {(homework == 1 ? "is" : "are")} due.");
        }

        // Supplies: what's low, and what usually runs out about now
        var low = inventory.List().Where(i => i.Quantity <= 0 || (i.Min is { } m && i.Quantity <= m)).Select(i => i.Name).ToList();
        if (low.Count > 0)
        {
            items.Add(new("supplies", "🛒", $"Running low: {Join(low.Take(4))}{(low.Count > 4 ? $" and {low.Count - 4} more" : "")}", Go: "stock"));
            said.Add($"Running low on {Join(low.Take(4).Select(n => n.ToLower(En)))}{(low.Count > 4 ? $" and {low.Count - 4} more" : "")}.");
        }
        var likely = inventory.Habits(from).Where(h => h.Due is { } due && due <= to).Take(3).Select(h => h.Name).ToList();
        if (likely.Count > 0)
        {
            items.Add(new("supplies", "💡", $"You'll probably need: {Join(likely)}", Go: "stock"));
            said.Add($"You'll probably need {Join(likely.Select(n => n.ToLower(En)))}.");
        }

        return new WeekSummary(from.ToString("yyyy-MM-dd", En), to.ToString("yyyy-MM-dd", En), items, "Here's the week ahead. " + string.Join(" ", said));
    }

    private static bool IsSchool(CalendarEvent e) => e.Kind == CalendarService.SchoolDay || e.EventId.StartsWith("school:", StringComparison.Ordinal);

    private static DateTime Start(CalendarEvent e) => e.AllDay
        ? DateTime.ParseExact(e.Start, "yyyy-MM-dd", En)
        : DateTime.Parse(e.Start, En, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal).ToLocalTime();

    /// <summary>"Monday to Friday", or "Monday, Tuesday and Thursday".</summary>
    internal static string Days(IReadOnlyList<DateOnly> days, string format)
    {
        var runs = new List<(DateOnly From, DateOnly To)>();
        foreach (var day in days)
            if (runs.Count > 0 && runs[^1].To.AddDays(1) == day) runs[^1] = (runs[^1].From, day);
            else runs.Add((day, day));
        return Join(runs.SelectMany(r => r.To.DayNumber - r.From.DayNumber >= 2 ? [$"{r.From.ToString(format, En)} to {r.To.ToString(format, En)}"]
            : Enumerable.Range(0, r.To.DayNumber - r.From.DayNumber + 1).Select(n => r.From.AddDays(n).ToString(format, En))));
    }

    /// <summary>"9:30am", "2pm".</summary>
    private static string Spoken(DateTime t) =>
        $"{(t.Hour % 12 == 0 ? 12 : t.Hour % 12)}{(t.Minute == 0 ? "" : $":{t.Minute:00}")}{(t.Hour < 12 ? "am" : "pm")}";

    private static string Join(IEnumerable<string> items)
    {
        var list = items.ToList();
        return list.Count <= 1 ? string.Concat(list) : string.Join(", ", list.Take(list.Count - 1)) + " and " + list[^1];
    }

    [GeneratedRegex(@"^(?:(?:hey|ok|okay)\s+)?(?:grev(?:mind)?[,!]?\s*)?(?:(?:what(?:'s|s| is| does)|how(?:'s|s| is| does))\s+(?:the|our|my)\s+week(?:\s+ahead)?(?:\s+(?:look|looking)(?:\s+like)?)?|(?:(?:give|tell)\s+(?:me|us)\s+|read\s+(?:out\s+)?)?(?:the\s+|our\s+)?(?:week\s+ahead|week(?:ly)?\s+summary|sunday\s+summary))[\s.!?]*$", RegexOptions.IgnoreCase)]
    private static partial Regex AskPattern();
}
