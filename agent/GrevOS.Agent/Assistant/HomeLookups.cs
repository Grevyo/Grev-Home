using System.Globalization;
using System.Text.RegularExpressions;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Assistant;

/// <summary>
/// The questions the screen answers straight away, with no AI: the shopping list, what's running low and what's on
/// this week. The same answers are the AI's tools, so it reads the same facts and has nothing to make up.
/// </summary>
public sealed partial class HomeLookups(HomeStore store, OrganiserService organiser, InventoryService inventory, CalendarService calendar,
    MealShopping meals, GrevOS.Agent.Family.RecordsService records)
{
    /// <summary>The answer, or null when it isn't one of these questions.</summary>
    public string? Run(string text, string? memberId, string? viewer, DateTime now)
    {
        var said = SpacePattern().Replace(WakePattern().Replace(text.Trim().ToLowerInvariant().Replace('’', '\''), ""), " ").Trim().TrimEnd('.', '!', '?').Trim();
        if (ShoppingPattern().IsMatch(said)) return ShoppingList();
        if (LowPattern().IsMatch(said)) return Supplies(now);
        if (WeekPattern().Match(said) is { Success: true } week)
        {
            var today = now.Date;
            var (from, to) = week.Groups["when"].Value switch
            {
                "this weekend" or "the weekend" => Weekend(today),
                "next week" => (Monday(today).AddDays(7), Monday(today).AddDays(14)),
                _ => (today, Monday(today).AddDays(7)),
            };
            var mine = week.Groups["who"].Value is "i" or "my" ? memberId : null;
            return Calendar(from, to, viewer, mine, now);
        }
        return null;
    }

    public string ShoppingList()
    {
        var items = organiser.ShoppingList().ToList();
        return items.Count == 0 ? "The shopping list is empty." : $"On the shopping list: {Join(items.Take(40))}{(items.Count > 40 ? $" and {items.Count - 40} more" : "")}.";
    }

    /// <summary>What's run out, what's low and what to use up soon.</summary>
    public string Supplies(DateTime now)
    {
        var all = inventory.List();
        var gone = all.Where(i => i.Quantity <= 0).Select(i => i.Name).Take(25).ToList();
        var low = all.Where(i => i.Quantity > 0 && i.Min is { } m && i.Quantity <= m).Select(i => i.Name).Take(25).ToList();
        var soon = inventory.Expiring(3, DateOnly.FromDateTime(now)).Select(i => i.Name).Take(15).ToList();
        if (all.Count == 0) return "Nothing's in the home supplies yet.";
        var parts = new List<string>();
        if (gone.Count > 0) parts.Add($"Run out of {Join(gone.Select(Lower))}.");
        if (low.Count > 0) parts.Add($"Running low on {Join(low.Select(Lower))}.");
        if (soon.Count > 0) parts.Add($"Use soon: {Join(soon.Select(Lower))}.");
        return parts.Count == 0 ? "Nothing's running low." : string.Join(" ", parts);
    }

    /// <summary>
    /// For the AI: everything in the home supplies (what the house has, and how much), then what's run out, low or to use
    /// soon. Labelled so it's never taken for the shopping list, which is what to buy.
    /// </summary>
    public string HomeSupplies(DateTime now)
    {
        var all = inventory.List();
        if (all.Count == 0) return "Home supplies (what's in the house): nothing's been added yet.";
        var have = all.Where(i => i.Quantity > 0).OrderBy(i => i.Name, StringComparer.OrdinalIgnoreCase)
            .Select(i => $"{i.Name} ({Amount(i.Quantity)}{(i.Unit is "" or "item" or "items" ? "" : " " + i.Unit)})").ToList();
        var text = new List<string>
        {
            have.Count == 0 ? "Home supplies (what's in the house, not the shopping list): nothing left in."
                : $"Home supplies (what's in the house, not the shopping list): {Join(have.Take(60))}{(have.Count > 60 ? $" and {have.Count - 60} more" : "")}.",
        };
        var details = Supplies(now);
        if (details != "Nothing's running low.") text.Add(details);
        return string.Join(" ", text);
    }

    private static string Amount(double n) => n.ToString(n % 1 == 0 ? "0" : "0.##", CultureInfo.InvariantCulture);

    /// <summary>What's on from one day up to (not including) another, a day at a time. With a member, theirs and the whole family's.</summary>
    public string Calendar(DateTime from, DateTime to, string? viewer, string? memberId, DateTime now)
    {
        var members = store.GetMembers();
        string? Who(CalendarEvent e) => e.MemberId is { } id ? members.FirstOrDefault(m => m.GrevId == id)?.Name : null;
        var events = calendar.GetEvents(from.ToUniversalTime(), to.ToUniversalTime(), viewer)
            .Where(e => !e.Missed && (memberId is null || e.MemberId is null || e.MemberId == memberId || (e.People?.Contains(memberId) ?? false)))
            .Select(e => (Event: e, Start: Start(e)))
            .Where(x => x.Start < to && (x.Event.AllDay ? x.Start >= from.Date : End(x.Event) > now || x.Start >= from))
            .OrderBy(x => x.Start).ThenBy(x => !x.Event.AllDay)
            .ToList();
        if (events.Count == 0) return memberId is null ? "Nothing's on the calendar then." : "You've nothing on the calendar then.";
        var days = events.Take(30).GroupBy(x => x.Start.Date).Select(day =>
        {
            var name = day.Key == now.Date ? "Today" : day.Key == now.Date.AddDays(1) ? "Tomorrow" : day.Key.ToString("dddd d", CultureInfo.InvariantCulture);
            var what = day.Select(x =>
            {
                var who = memberId is null && Who(x.Event) is { } n && !x.Event.Title.Contains(n, StringComparison.OrdinalIgnoreCase) ? $" ({n})" : "";
                return x.Event.AllDay ? $"{x.Event.Title}{who}" : $"{x.Event.Title} at {Spoken(x.Start)}{who}";
            });
            return $"{name}: {Join(what)}.";
        });
        return string.Join(" ", days);
    }

    /// <summary>Our saved meals we could cook now, best first.</summary>
    public string MealIdeas(DateTime now)
    {
        var ideas = meals.Ideas(DateOnly.FromDateTime(now)).Where(i => i.Have > 0).Take(5).ToList();
        if (ideas.Count == 0) return "None of our saved meals can be made with what's in the house.";
        return string.Join(" ", ideas.Select(i => i.Missing.Count == 0 ? $"{i.Title}: you have everything."
            : $"{i.Title}: you need {Join(i.Missing.Take(3).Select(Lower))}{(i.Missing.Count > 3 ? " and more" : "")}."));
    }

    /// <summary>Our saved meals whose name or ingredients mention the words.</summary>
    public string FindOurRecipes(string words, DateTime now)
    {
        var terms = words.ToLowerInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => w.Length > 2 && w is not ("the" or "and" or "with" or "recipe" or "recipes" or "dishes" or "meals")).Select(InventoryService.Normalise).ToList();
        var have = meals.Ideas(DateOnly.FromDateTime(now)).ToDictionary(i => i.Id);
        var found = records.List("recipe")
            .Where(r => terms.Count == 0 || terms.Any(t => (r.Title + " " + r.Body).Contains(t, StringComparison.OrdinalIgnoreCase)))
            .OrderByDescending(r => have.TryGetValue(r.Id, out var i) && i.Missing.Count == 0).ThenBy(r => have.TryGetValue(r.Id, out var i) ? i.Missing.Count : 99)
            .Take(8).ToList();
        if (found.Count == 0) return "None of our saved meals match.";
        return "Our meals: " + Join(found.Select(r => have.TryGetValue(r.Id, out var i) ? $"{r.Title} ({(i.Missing.Count == 0 ? "have everything" : $"need {i.Missing.Count}")})" : r.Title)) + ".";
    }

    private static DateTime Start(CalendarEvent e) => e.AllDay
        ? DateTime.ParseExact(e.Start, "yyyy-MM-dd", CultureInfo.InvariantCulture)
        : DateTime.Parse(e.Start, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal).ToLocalTime();

    private static DateTime End(CalendarEvent e) => e.AllDay
        ? DateTime.ParseExact(e.End, "yyyy-MM-dd", CultureInfo.InvariantCulture)
        : DateTime.Parse(e.End, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal).ToLocalTime();

    private static DateTime Monday(DateTime day) => day.AddDays(-(((int)day.DayOfWeek + 6) % 7));

    /// <summary>The coming Saturday and Sunday (or the rest of it, at the weekend).</summary>
    private static (DateTime, DateTime) Weekend(DateTime today)
    {
        var saturday = Monday(today).AddDays(5);
        return (today > saturday ? today : saturday, saturday.AddDays(2));
    }

    /// <summary>"9:30am", "2pm".</summary>
    private static string Spoken(DateTime t) =>
        $"{(t.Hour % 12 == 0 ? 12 : t.Hour % 12)}{(t.Minute == 0 ? "" : $":{t.Minute:00}")}{(t.Hour < 12 ? "am" : "pm")}";

    private static string Lower(string s) => s.Length > 1 && char.IsUpper(s[0]) && !char.IsUpper(s[1]) ? char.ToLowerInvariant(s[0]) + s[1..] : s;

    private static string Join(IEnumerable<string> items)
    {
        var list = items.ToList();
        return list.Count <= 1 ? string.Concat(list) : string.Join(", ", list.Take(list.Count - 1)) + " and " + list[^1];
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex SpacePattern();

    [GeneratedRegex(@"^(?:(?:hey|hi|ok|okay|oi|oy|yo)[,!]?\s+)?(?:grev\s*mind|grev|gm)[,!]?\s*")]
    private static partial Regex WakePattern();

    [GeneratedRegex(@"^(?:what(?:'s|s| is)\s+on\s+(?:the|our)\s+shopping\s+list|(?:read|show|tell)\s+(?:me\s+)?(?:the|our)\s+shopping\s+list|(?:the\s+)?shopping\s+list|what(?:'s|s| is)\s+the\s+shopping\s+list|what\s+do\s+(?:we|i)\s+need\s+to\s+(?:buy|get)(?:\s+from\s+the\s+shops?)?)$")]
    private static partial Regex ShoppingPattern();

    [GeneratedRegex(@"^(?:what\s+(?:are|is)\s+we\s+(?:low|short|running\s+low|running\s+out)\s+(?:on|of)|what(?:'s|s| is)\s+(?:running\s+)?(?:low|out)|what\s+have\s+we\s+(?:run|ran)\s+out\s+of|what\s+needs\s+using\s+up|what(?:'s|s| is)\s+going\s+off)$")]
    private static partial Regex LowPattern();

    [GeneratedRegex(@"^(?:what\s+(?:have|has|'ve)\s+(?<who>i|we)\s+got\s+(?:on\s+)?|what(?:'s|s| is)\s+(?:on\s+)?(?:(?<who>my|our|the)\s+calendar\s+)?(?:on\s+)?|what\s+(?:am\s+(?<who>i)|are\s+(?<who>we))\s+doing\s+|what\s+do\s+(?<who>i|we)\s+have\s+on\s+)(?<when>this\s+week|next\s+week|this\s+weekend|the\s+weekend)$")]
    private static partial Regex WeekPattern();
}
