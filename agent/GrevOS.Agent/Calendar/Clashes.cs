using System.Globalization;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Calendar;

/// <summary>Two things that can't both happen: someone in two places, or nobody free to take a child.</summary>
/// <param name="EventId">The event (one day of it) it's about.</param>
/// <param name="Kind">"two" (someone's in two places) or "taking" (nobody's free, or whoever's taking them isn't).</param>
public sealed record Clash(string EventId, string Kind, string Text);

/// <summary>
/// Looks for clashes on the calendar. Only events with somebody chosen are looked at, as a family event is often just a
/// note for the day; a child's event in school time is school's own business.
/// </summary>
public sealed class Clashes(CalendarService calendar, HomeStore store)
{
    private sealed record Timed(CalendarEvent Event, DateTime Start, DateTime End, IReadOnlyList<string> People);

    public IReadOnlyList<Clash> Between(DateTime fromUtc, DateTime toUtc, string? viewer)
    {
        var members = store.GetMembers();
        var adults = members.Where(m => m.Role != "child").ToList();
        var fine = calendar.SaidFine();
        // Anything still going from the day before counts too.
        var all = calendar.GetEvents(fromUtc.AddDays(-1), toUtc, viewer).Where(e => !e.AllDay && !e.Missed && !e.Tentative)
            .Select(e => new Timed(e, Instant(e.Start), Instant(e.End), Going(e))).Where(t => t.People.Count > 0).ToList();
        var events = all.Where(t => !t.Event.Shift && t.Event.Kind is not ("chore" or "birthday")).ToList();
        string Name(string id) => members.First(m => m.GrevId == id).Name;
        static bool Overlap(Timed a, Timed b) => a.Start < b.End && b.Start < a.End;
        static bool School(Timed t) => t.Event.Kind == CalendarService.SchoolDay || t.Event.EventId.StartsWith("school:", StringComparison.Ordinal);

        var clashes = new List<Clash>();
        foreach (var t in events.Where(t => t.End > fromUtc && !fine.Contains(t.Event.Id)))
        {
            // Somebody in two places: another event (said once, about the later one), or their own shift.
            foreach (var who in t.People.Where(p => members.Any(m => m.GrevId == p)))
            {
                var other = all.FirstOrDefault(o => o != t && o.People.Contains(who) && Overlap(o, t) && !School(o)
                    && (o.Event.Shift || o.Start < t.Start || (o.Start == t.Start && string.CompareOrdinal(o.Event.Id, t.Event.Id) < 0)));
                if (other is null) continue;
                clashes.Add(new(t.Event.Id, "two", other.Event.Shift ? $"{Name(who)} is working then ({Clock(other.Start)} to {Clock(other.End)})" : $"{Name(who)} also has {other.Event.Title} at {Clock(other.Start)}"));
                break;
            }

            // A child going somewhere, with no grown-up free to take them.
            var children = t.People.Where(p => members.Any(m => m.GrevId == p && m.Role == "child")).ToList();
            if (children.Count == 0 || adults.Count == 0 || t.Event.Kind == "school" || t.People.Any(p => adults.Any(a => a.GrevId == p))) continue;
            if (all.Any(o => School(o) && o.People.Intersect(children).Any() && o.Start <= t.Start && o.End > t.Start)) continue;
            bool Busy(string id) => all.Any(o => o != t && o.People.Contains(id) && o.Start <= t.Start && o.End > t.Start);
            var names = Join(children.Select(Name));
            if (t.Event.Taking is { } taking)
            {
                if (members.Any(m => m.GrevId == taking) && Busy(taking)) clashes.Add(new(t.Event.Id, "taking", $"{Name(taking)} is taking {names}, but isn't free then"));
            }
            else if (adults.All(a => Busy(a.GrevId)))
                clashes.Add(new(t.Event.Id, "taking", adults.Count == 1 ? $"{adults[0].Name} isn't free to take {names}" : $"Nobody's free to take {names}: {Join(adults.Select(a => a.Name))} are {(adults.Count == 2 ? "both" : "all")} busy"));
        }
        return clashes;
    }

    /// <summary>Who in the family it's for and is going; nobody for a whole-family event.</summary>
    private static List<string> Going(CalendarEvent e)
    {
        IEnumerable<string> people = e.People is { Count: > 0 } several ? several : e.MemberId is { } one ? [one] : [];
        return [.. people.Where(p => e.Absences?.Any(a => a.MemberId == p) != true)];
    }

    private static DateTime Instant(string s) => DateTime.Parse(s, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal);
    private static string Clock(DateTime utc) => utc.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture);
    private static string Join(IEnumerable<string> names) => names.ToList() is var list && list.Count <= 1 ? string.Concat(list) : $"{string.Join(", ", list.Take(list.Count - 1))} and {list[^1]}";
}
