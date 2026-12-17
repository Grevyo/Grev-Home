using System.Globalization;
using System.Text.RegularExpressions;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.Online;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Assistant;

/// <summary>One line of the day's briefing.</summary>
/// <param name="Kind">weather, event, dinner, bins, chores, reminder, coming, supplies: the screen picks a look from it.</param>
/// <param name="Time">"09:30" for timed things, null otherwise.</param>
/// <param name="Go">Where tapping it goes in Grev Home (a route name).</param>
public sealed record BriefingItem(string Kind, string Icon, string Text, string? Time = null, string? MemberId = null, string? Go = null);

/// <summary>The day at a glance: what Grev says for "good morning" and what the Today screen shows.</summary>
public sealed record Briefing(string Greeting, string Date, IReadOnlyList<BriefingItem> Items, string Spoken, bool Tomorrow);

/// <summary>
/// Puts the household's day together from what Grev Home already knows: weather, calendar events, tonight's
/// dinner, bin day, chores, reminders, birthdays and countdowns, plants, parcels and supplies running low.
/// After 7pm it looks at tomorrow instead.
/// </summary>
public sealed partial class BriefingService(WeatherService weather, CalendarService calendar, OrganiserService organiser,
    RecordsService records, InventoryService inventory, MoneyService money, PollService polls, MealShopping meals, SchoolService school, HomeStore store, Clashes clashes)
{
    private static readonly CultureInfo En = CultureInfo.InvariantCulture; // the agent runs without culture data; its names are English

    /// <summary>"Good morning", "what's on today", "brief me", "what's happening tomorrow".</summary>
    public static bool IsAsk(string text) => AskPattern().IsMatch(text.Trim());

    /// <param name="tomorrow">True or false to choose the day; null: today, or tomorrow after 7pm.</param>
    /// <param name="viewer">Adds this member's private events (only for their own Today screen).</param>
    public async Task<Briefing> GetAsync(string? memberId, bool? tomorrow, CancellationToken ct, string? viewer = null)
    {
        WeatherReport? report = null;
        try { report = await weather.GetAsync(ct); } catch (Exception ex) when (ex is not OperationCanceledException) { }
        return Build(DateTime.Now, report, memberId, tomorrow, viewer);
    }

    public Briefing Build(DateTime now, WeatherReport? report, string? memberId, bool? forTomorrow = null, string? viewer = null)
    {
        var tomorrow = forTomorrow ?? now.Hour >= 19;
        var day = DateOnly.FromDateTime(now).AddDays(tomorrow ? 1 : 0);
        var members = store.GetMembers();
        var name = memberId is null ? null : members.FirstOrDefault(m => m.GrevId == memberId)?.Name;
        var items = new List<BriefingItem>();
        var said = new List<string>();
        var dayWord = tomorrow ? "tomorrow" : "today";

        // Weather
        if (report?.Days.FirstOrDefault(d => d.Date == day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)) is { } w)
        {
            var rain = w.RainChance >= 40 ? $", {w.RainChance}% chance of rain" : "";
            var text = $"{w.Summary}, {Math.Round(w.Max)}° (low {Math.Round(w.Min)}°){rain}";
            var tip = (tomorrow ? report.TomorrowTips : report.Tips)?.FirstOrDefault();
            items.Add(new BriefingItem("weather", w.Icon, tip is null ? text : $"{text}. {tip}", Go: "weather"));
            said.Add($"{(tomorrow ? "Tomorrow" : "Today")} it's {w.Summary.ToLower(En)}, up to {Math.Round(w.Max)} degrees{(w.RainChance >= 40 ? $", with a {w.RainChance} percent chance of rain" : "")}.");
            // The tip without its picture, said as advice: "Frost tonight: cover the windscreen..." → "Frost tonight, cover the windscreen..."
            if (tip is not null && tip.IndexOf(' ') is var space and > 0) said.Add(tip[(space + 1)..].Replace(": ", ", "));
        }

        // Calendar
        var from = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Local).ToUniversalTime();
        var events = calendar.GetEvents(from, from.AddDays(1), viewer)
            .Where(e => !e.Missed)
            .Where(e => !tomorrow || e.AllDay || Instant(e.Start) > now.ToUniversalTime())
            .Where(e => !e.AllDay || e.Start == day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) || string.CompareOrdinal(e.End, day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)) > 0)
            .Where(e => tomorrow || e.AllDay || Instant(e.End) > now.ToUniversalTime())
            .ToList();
        foreach (var e in events.Take(8))
        {
            var time = e.AllDay ? null : Instant(e.Start).ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture);
            items.Add(new BriefingItem("event", "📅", e.Location is { Length: > 0 } where ? $"{e.Title} · {where}" : e.Title, time, e.MemberId, "calendar"));
        }
        if (events.Count == 0) said.Add($"Nothing's on the calendar {dayWord}.");
        else
        {
            var first = events.FirstOrDefault(e => !e.AllDay);
            var firstText = first is null ? "" : $" The first is {first.Title} at {Spoken(Instant(first.Start).ToLocalTime())}.";
            said.Add($"There {(events.Count == 1 ? "is 1 thing" : $"are {events.Count} things")} on the calendar {dayWord}.{firstText}");
        }

        foreach (var clash in clashes.Between(tomorrow ? from : now.ToUniversalTime(), from.AddDays(1), viewer).Take(3))
        {
            var title = events.FirstOrDefault(e => e.Id == clash.EventId)?.Title;
            if (title is null) continue;
            items.Add(new BriefingItem("clash", "⚠️", $"{title}: {clash.Text}", Go: "calendar"));
            said.Add($"There's a clash with {title}: {clash.Text}.");
        }

        // Reminders the family set for a time of day
        foreach (var r in records.List("reminder").Where(r => !r.Done && RecordsService.DueOn(r, day) == day))
        {
            var time = r.Extra.GetValueOrDefault("time");
            items.Add(new BriefingItem("reminder", r.Extra.GetValueOrDefault("emoji") ?? "⏰", r.Title, time, r.MemberId, "records/reminder"));
            said.Add($"Reminder{(time is null ? "" : $" at {time}")}: {r.Title}.");
        }

        // Bins: on the day itself, and the evening before (when they go out)
        if (records.NextBins(day) is { } bins && (bins.Day == day || (!tomorrow && bins.Day == day.AddDays(1))))
        {
            var names = Join(bins.Bins.Select(b => b.Title));
            var isIs = bins.Bins.Count == 1 ? "is" : "are";
            if (bins.Day == day && tomorrow)
            {
                items.Add(new BriefingItem("bins", "🗑️", $"{names} collected tomorrow: put out tonight", Go: "records/bin"));
                said.Add($"{names} {isIs} collected tomorrow, so put {(bins.Bins.Count == 1 ? "it" : "them")} out tonight.");
            }
            else if (bins.Day == day)
            {
                items.Add(new BriefingItem("bins", "🗑️", $"{names} collected today", Go: "records/bin"));
                said.Add($"{names} {isIs} collected today.");
            }
            else
            {
                items.Add(new BriefingItem("bins", "🗑️", $"{names} collected tomorrow: put out tonight", Go: "records/bin"));
                said.Add($"{names} {isIs} collected tomorrow, so {(bins.Bins.Count == 1 ? "it goes" : "they go")} out tonight.");
            }
        }

        // School: a holiday, packed lunches, and homework that's due
        var holiday = day.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday ? null : school.BreakOn(day);
        if (holiday is not null)
        {
            items.Add(new BriefingItem("school", "🏖️", $"No school {dayWord}: {holiday.Title}", Go: "school"));
            said.Add($"There's no school {dayWord}, it's {holiday.Title}.");
        }
        var offSchool = calendar.OffSchool(day);
        var packed = school.PackedLunchesOn(day).Except(offSchool).Select(id => members.FirstOrDefault(m => m.GrevId == id)?.Name).OfType<string>().ToList();
        if (packed.Count > 0)
        {
            var whose = Join(packed);
            items.Add(new BriefingItem("school", "🥪", tomorrow ? $"Packed lunch tomorrow: {whose}" : $"Packed lunch today: {whose}", Go: "school"));
            said.Add($"{whose} {(packed.Count == 1 ? "needs a packed lunch" : "need packed lunches")} {dayWord}.");
        }
        if (school.MenuOn(day) is { } menu)
        {
            items.Add(new BriefingItem("school", "🍽️", $"School lunch: {menu}", Go: "school"));
            said.Add($"School lunch is {menu}.");
        }
        var homework = (tomorrow ? school.ListHomework().Where(h => !h.Done && h.Due == day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)) : school.DueBy(day)).ToList();
        foreach (var group in homework.GroupBy(h => h.MemberId))
        {
            var who = members.FirstOrDefault(m => m.GrevId == group.Key)?.Name;
            if (who is null) continue;
            var late = group.Where(h => string.CompareOrdinal(h.Due, day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)) < 0).ToList();
            var titles = Join(group.Select(h => h.Title));
            var text = late.Count == group.Count() ? $"Homework late: {titles}" : $"Homework due {dayWord}: {titles}";
            items.Add(new BriefingItem("school", "📚", text, MemberId: group.Key, Go: "school"));
            said.Add($"{who} has homework {(late.Count == group.Count() ? "that's late" : $"due {dayWord}")}: {titles}.");
        }

        // School bags: what to pack (the evening before) or take (on the day); not in the holidays
        var bag = holiday is null ? records.BagFor(day).Where(b => b.MemberId is null || !offSchool.Contains(b.MemberId)).ToList() : [];
        foreach (var group in bag.GroupBy(b => b.MemberId))
        {
            var who = group.Key is null ? null : members.FirstOrDefault(m => m.GrevId == group.Key)?.Name;
            var things = Join(group.Select(b => b.Title));
            var lead = tomorrow ? "Pack for tomorrow" : "Take today";
            items.Add(new BriefingItem("bag", group.First().Extra.GetValueOrDefault("emoji") ?? "🎒", $"{lead}: {things}", MemberId: group.Key, Go: "records/bag"));
            said.Add(tomorrow ? $"{(who is null ? "Pack" : $"{who} needs")} {things} {(who is null ? "for tomorrow" : "tomorrow")}." : $"{(who is null ? "Remember" : $"{who} needs")} {things} today.");
        }

        // Dinner
        var meal = organiser.GetMeals(day, 1).FirstOrDefault(m => m.Slot == "dinner");
        if (meal is not null)
        {
            items.Add(new BriefingItem("dinner", "🍽️", $"Dinner: {meal.Text}", Go: "meals"));
            said.Add($"Dinner {(tomorrow ? "tomorrow" : "tonight")} is {meal.Text}.");
            var missing = meals.Plan(day, 1, DateOnly.FromDateTime(now)).First(m => m.Slot == "dinner").Needs.Where(n => n.State is "out" or "short").Select(n => n.Name).Distinct().ToList();
            if (missing.Count > 0)
            {
                items.Add(new BriefingItem("dinner", "🛒", $"Dinner still needs: {Join(missing)}", Go: "meals"));
                said.Add($"You still need {Join(missing.Select(n => n.ToLower(En)))} for it.");
            }
            // Frozen food needs a night in the fridge: say so the evening before, or first thing on the day.
            var frozen = tomorrow || now.Hour < 10 ? meals.ToDefrost(meal.Text) : [];
            if (frozen.Count > 0)
            {
                var what = Join(frozen.Select(i => i.Name.ToLower(En)));
                items.Add(new BriefingItem("dinner", "🧊", $"Take out of the freezer {(tomorrow ? "tonight" : "now")}: {Join(frozen.Select(i => i.Name))}", Go: "meals"));
                said.Add($"Take the {what} out of the freezer {(tomorrow ? "tonight" : "this morning")}.");
            }
        }

        // Chores
        var chores = organiser.GetChoresFor(day).Where(c => !c.Done && !c.Anytime && (memberId is null || (c.People?.Contains(memberId) ?? (c.MemberId is null || c.MemberId == memberId)))).ToList();
        if (chores.Count > 0)
        {
            var mine = memberId is null ? "" : " for you";
            var names = chores.Select(c => c.Title).Distinct().ToList();
            items.Add(new BriefingItem("chores", "🧹", $"{chores.Count} {(chores.Count == 1 ? "chore" : "chores")} to do{mine}: {Join(names.Take(3))}{(names.Count > 3 ? "…" : "")}", Go: "organiser"));
            said.Add($"{chores.Count} {(chores.Count == 1 ? "chore" : "chores")} to do{mine}.");
        }

        // Family birthdays: the day itself, and the fortnight before
        var birthdaysToday = new List<string>();
        foreach (var (member, next) in members.Select(m => (m, HomeStore.NextBirthday(m.Birthday, day))).Where(x => x.Item2 is not null).OrderBy(x => x.Item2!.Value.Day))
        {
            var (when, age) = next!.Value;
            var away = when.DayNumber - day.DayNumber;
            if (away > 14) continue;
            var turns = age is { } a ? $" ({member.Name} turns {a})" : "";
            if (away == 0)
            {
                birthdaysToday.Add(member.Name);
                items.Add(new BriefingItem("birthday", "🎂", age is { } a0 ? $"{member.Name} is {a0} {dayWord}! Happy birthday!" : $"It's {member.Name}'s birthday {dayWord}! Happy birthday!", MemberId: member.GrevId, Go: "calendar"));
                said.Add(age is { } a1 ? $"It's {member.Name}'s birthday {dayWord}, turning {a1}!" : $"It's {member.Name}'s birthday {dayWord}!");
            }
            else
            {
                var whenText = away == 1 ? (tomorrow ? "the day after" : "tomorrow") : $"in {away} days";
                items.Add(new BriefingItem("coming", "🎂", $"{member.Name}'s birthday {whenText}{turns}", MemberId: member.GrevId, Go: "calendar"));
                if (away == 1) said.Add($"{member.Name}'s birthday is {whenText}.");
            }
        }

        // Countdowns, plants and parcels
        foreach (var (record, due) in records.ComingUp(day, 7, includeProtected: false).Where(x => x.Record.Kind is "countdown" or "plant" or "parcel"))
        {
            var away = due.DayNumber - day.DayNumber;
            switch (record.Kind)
            {
                case "countdown":
                    var when = away == 0 ? dayWord : away == 1 ? (tomorrow ? "the day after" : "tomorrow") : $"in {away} days";
                    items.Add(new BriefingItem("coming", record.Extra.GetValueOrDefault("emoji") ?? "🎉", $"{record.Title} {when}", MemberId: record.MemberId, Go: "records/countdown"));
                    if (away <= 1) said.Add($"{record.Title} is {when}!");
                    break;
                case "plant" when away <= 0:
                    items.Add(new BriefingItem("coming", "🪴", $"Water the {record.Title}", Go: "records/plant"));
                    break;
                case "parcel" when away == 0:
                    items.Add(new BriefingItem("coming", "📦", $"Parcel due: {record.Title}", Go: "records/parcel"));
                    said.Add($"A parcel is due {dayWord}: {record.Title}.");
                    break;
            }
        }

        // Pocket money day
        var paid = money.Accounts(members.Where(m => m.Role == "child").Select(m => m.GrevId)).Where(a => a.Weekly > 0 && a.PayDay == (int)day.DayOfWeek).ToList();
        if (paid.Count > 0)
        {
            var who = Join(paid.Select(a => $"{members.First(m => m.GrevId == a.MemberId).Name} {MoneyService.Pounds(a.Weekly)}"));
            items.Add(new BriefingItem("coming", "🐷", $"Pocket money day: {who}", Go: "money"));
            said.Add($"It's pocket money day{(tomorrow ? " tomorrow" : "")}.");
        }

        // Family votes still open
        foreach (var poll in polls.List().Where(p => p.Closed is null).Take(3))
        {
            var waiting = members.Count(m => poll.Votes.All(v => v.MemberId != m.GrevId));
            items.Add(new BriefingItem("coming", poll.Emoji, $"Vote: {poll.Question}{(waiting > 0 ? $" ({waiting} still to vote)" : "")}", Go: "votes"));
        }

        // Supplies
        var useSoon = inventory.Expiring(1, day).Where(i => RecordsService.Parse(i.Expires!) is { } d && d >= day)
            .DistinctBy(i => i.Name, StringComparer.OrdinalIgnoreCase).ToList();
        if (useSoon.Count > 0)
        {
            items.Add(new BriefingItem("supplies", "⏳", $"Use soon: {Join(useSoon.Take(4).Select(i => i.Name))}{(useSoon.Count > 4 ? "…" : "")}", Go: "stock"));
            said.Add($"Use up the {Join(useSoon.Take(3).Select(i => i.Name.ToLower(En)))} soon.");
        }
        var low = inventory.List().Count(i => i.Quantity <= 0 || (i.Min is { } m && i.Quantity <= m));
        if (low > 0) items.Add(new BriefingItem("supplies", "🛒", $"{low} {(low == 1 ? "thing is" : "things are")} running low at home", Go: "stock"));

        var greeting = !tomorrow && birthdaysToday.Count > 0 ? $"Happy birthday, {Join(birthdaysToday)}!"
            : (now.Hour < 12 ? "Good morning" : now.Hour < 17 ? "Good afternoon" : "Good evening") + (name is null ? "" : $", {name}");
        var date = (tomorrow ? "Tomorrow, " : "") + day.ToString("dddd d MMMM", En);
        var intro = tomorrow ? $"{greeting}. Here's tomorrow, {day.ToString("dddd d MMMM", En)}." : $"{greeting.TrimEnd('!')}! It's {day.ToString("dddd d MMMM", En)}.";
        return new Briefing(greeting, date, items, string.Join(" ", new[] { intro }.Concat(said)), tomorrow);
    }

    private static DateTime Instant(string s) => DateTime.Parse(s, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal);

    /// <summary>"9:30am", "2pm".</summary>
    private static string Spoken(DateTime t) =>
        $"{(t.Hour % 12 == 0 ? 12 : t.Hour % 12)}{(t.Minute == 0 ? "" : $":{t.Minute:00}")}{(t.Hour < 12 ? "am" : "pm")}";

    private static string Join(IEnumerable<string> items)
    {
        var list = items.ToList();
        return list.Count <= 1 ? string.Concat(list) : string.Join(", ", list.Take(list.Count - 1)) + " and " + list[^1];
    }

    [GeneratedRegex(@"^(?:(?:hey|ok|okay)\s+)?(?:grev[,!]?\s*)?(?:good\s+(?:morning|afternoon|evening)|(?:what(?:'s| is)|whats)\s+(?:on|happening|going on)\s+(?:today|tomorrow|this\s+morning)|what\s+have\s+we\s+got\s+(?:on\s+)?(?:today|tomorrow)|(?:give\s+me\s+(?:the|my|a)\s+|daily\s+|morning\s+)?brief(?:ing)?(?:\s+me)?|plan\s+for\s+(?:today|tomorrow)|today|my\s+day)[\s.!?]*$", RegexOptions.IgnoreCase)]
    private static partial Regex AskPattern();
}
