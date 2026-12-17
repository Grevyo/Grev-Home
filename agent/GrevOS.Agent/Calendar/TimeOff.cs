using System.Globalization;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Calendar;

/// <summary>How much annual leave someone gets.</summary>
/// <param name="Days">Days a year, in halves.</param>
/// <param name="Month">The month their leave year starts in (on the 1st).</param>
/// <param name="Bank">Whether bank holidays off come out of it.</param>
public sealed record LeaveAllowance(double Days, int Month = 1, bool Bank = false);

/// <summary>Where someone's leave stands: days already had, days booked, and what's left of this leave year.</summary>
public sealed record LeaveLeft(string MemberId, double Days, int Month, bool Bank, int Taken, int Booked, double Left, string Until);

/// <summary>
/// Annual leave: what each person gets and has left, counted from the work days marked on the calendar, and marking
/// several days or people at once.
/// </summary>
public sealed class TimeOff(HomeStore store, CalendarService calendar)
{
    private static string Key(string memberId) => "leave." + memberId;

    public LeaveAllowance? Allowance(string memberId)
    {
        try { return store.GetSetting(Key(memberId)) is { } json ? JsonSerializer.Deserialize<LeaveAllowance>(json) : null; }
        catch (JsonException) { return null; }
    }

    public void SetAllowance(string memberId, LeaveAllowance? allowance) =>
        store.SetSetting(Key(memberId), allowance is null ? null : JsonSerializer.Serialize(allowance));

    /// <summary>Everyone with an allowance, for the leave year a day is in.</summary>
    public IReadOnlyList<LeaveLeft> Left(DateOnly today)
    {
        var all = new List<LeaveLeft>();
        IReadOnlyList<(string Event, string MemberId, string Why, DateOnly Day)>? past = null;
        foreach (var member in store.GetMembers())
        {
            if (Allowance(member.GrevId) is not { } gets) continue;
            var start = new DateOnly(today.Month >= gets.Month ? today.Year : today.Year - 1, gets.Month, 1);
            var next = start.AddYears(1);
            bool Counts(string why) => why == "leave" || (gets.Bank && why == "bank");
            // Days gone by are counted from what was marked, so changing someone's hours doesn't give them back.
            past ??= calendar.WorkAbsences();
            var taken = past.Where(p => p.MemberId == member.GrevId && Counts(p.Why) && p.Day >= start && p.Day <= today).Select(p => p.Day).Distinct().Count();
            var booked = Shifts(today.AddDays(1), next.AddDays(-1), null)
                .Where(x => x.Event.MemberId == member.GrevId && !IsSchool(x.Event) && Why(x.Event, member.GrevId) is { } why && Counts(why))
                .Select(x => x.Day).Distinct().Count();
            all.Add(new LeaveLeft(member.GrevId, gets.Days, gets.Month, gets.Bank, taken, booked, gets.Days - taken - booked, next.AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)));
        }
        return all;
    }

    /// <summary>
    /// Marks every work and school day of some people from one day to another, or with no reason puts back the ones
    /// marked as leave or a bank holiday. Days already marked as something else (off sick) are left as they are.
    /// </summary>
    /// <param name="bankDays">Days to mark as a bank holiday instead.</param>
    /// <returns>How many days changed, counting each person's.</returns>
    public int Mark(DateOnly from, DateOnly to, IReadOnlyCollection<string> people, string? why, IReadOnlyCollection<string> bankDays, string? viewer)
    {
        if (why is not null)
        {
            // Days taken off without saying why: the shift comes back, with the reason.
            foreach (var id in people)
            {
                if (store.GetMember(id)?.Work is not { } work) continue;
                var changed = work;
                for (var day = from; day <= to; day = day.AddDays(1))
                    if (changed.IsOff(day) && changed.WorksOn(day)) changed = changed.WithDayOff(day, false);
                if (changed != work) store.SetWork(id, changed);
            }
        }
        var days = new HashSet<(string, DateOnly)>();
        foreach (var (shift, day) in Shifts(from, to, viewer))
        {
            if (shift.MemberId is not { } id || !people.Contains(id)) continue;
            var now = Why(shift, id);
            if (why is null ? now is not ("leave" or "bank") : now is not null) continue;
            if (why is null) calendar.SetAbsence(shift.Id, "", null);
            calendar.SetAbsence(shift.Id, id, why is null ? null : bankDays.Contains(day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)) ? "bank" : why);
            days.Add((id, day));
        }
        if (why is null)
        {
            // Leave taken before someone's hours changed isn't on a shift any more, but it still counts until it's cleared.
            foreach (var old in calendar.WorkAbsences().Where(a => a.Why is "leave" or "bank" && people.Contains(a.MemberId) && a.Day >= from && a.Day <= to))
            {
                calendar.SetAbsence(old.Event, "", null);
                calendar.SetAbsence(old.Event, old.MemberId, null);
                days.Add((old.MemberId, old.Day));
            }
        }
        return days.Count;
    }

    private static bool IsSchool(CalendarEvent e) => e.Kind == CalendarService.SchoolDay || e.EventId.StartsWith("school:", StringComparison.Ordinal);

    private static string? Why(CalendarEvent e, string memberId) => e.Absences?.FirstOrDefault(a => a.MemberId == "" || a.MemberId == memberId)?.Why;

    /// <summary>The shifts and school days that start from one day to another.</summary>
    private IEnumerable<(CalendarEvent Event, DateOnly Day)> Shifts(DateOnly from, DateOnly to, string? viewer)
    {
        if (to < from) return [];
        static DateTime Midnight(DateOnly day) => day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Local).ToUniversalTime();
        return calendar.GetEvents(Midnight(from), Midnight(to.AddDays(1)), viewer).Where(e => e.Shift && !e.AllDay)
            .Select(e => (e, DateOnly.FromDateTime(DateTime.Parse(e.Start, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal).ToLocalTime())))
            .Where(x => x.Item2 >= from && x.Item2 <= to);
    }
}
