using System.Globalization;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;

namespace GrevOS.Agent.Calendar;

/// <summary>
/// Dates the family keeps in other apps, for the calendar: birthdays, countdowns, reminders and days off school.
/// They're changed where they're kept.
/// </summary>
public sealed class HomeDates(HomeStore store, RecordsService records, SchoolService school)
{
    /// <summary>What's on those days (the last one included), leaving out what the calendar has already.</summary>
    public IReadOnlyList<CalendarEvent> Between(DateOnly first, DateOnly last, IReadOnlyList<CalendarEvent> calendar)
    {
        var found = new List<CalendarEvent>();
        bool Has(string day, Func<CalendarEvent, bool> same) => calendar.Concat(found).Any(e => e.AllDay && e.Start == day && same(e));
        void Add(string kind, string id, string title, DateOnly day, DateOnly until, string? memberId, string? eventKind = null) => found.Add(new CalendarEvent(
            $"home:{kind}:{id}:{Key(day)}", $"home:{kind}:{id}", title, Key(day), Key(until.AddDays(1)), true, memberId, null, null, null, null, null, false, Kind: eventKind));

        foreach (var record in records.List("countdown").Where(r => !r.Done))
            foreach (var day in Days(record, first, last))
            {
                if (Has(Key(day), e => string.Equals(e.Title.Trim(), record.Title.Trim(), StringComparison.OrdinalIgnoreCase))) continue;
                Add("countdown", record.Id, $"{record.Extra.GetValueOrDefault("emoji") ?? "🎉"} {record.Title}", day, day, record.MemberId);
            }

        foreach (var member in store.GetMembers())
            for (var next = HomeStore.NextBirthday(member.Birthday, first); next is { } birthday && birthday.Day <= last; next = HomeStore.NextBirthday(member.Birthday, birthday.Day.AddDays(1)))
            {
                if (Has(Key(birthday.Day), e => e.Title.Contains(member.Name, StringComparison.OrdinalIgnoreCase)
                    && (e.Kind == "birthday" || e.Title.Contains("birthday", StringComparison.OrdinalIgnoreCase)))) continue;
                Add("birthday", member.GrevId, $"{member.Name}'s birthday{(birthday.Age is > 0 and var age ? $" ({age})" : "")}", birthday.Day, birthday.Day, member.GrevId, "birthday");
            }

        foreach (var off in school.Breaks(first))
            if (RecordsService.Parse(off.From) is { } from && RecordsService.Parse(off.To) is { } to && from <= last)
                Add("break", off.Id, off.Title, from, to, null, "school");

        foreach (var record in records.List("reminder").Where(r => !r.Done))
            foreach (var day in Days(record, first, last))
            {
                var title = $"{record.Extra.GetValueOrDefault("emoji") ?? "🔔"} {record.Title}";
                if (!TimeOnly.TryParseExact(record.Extra.GetValueOrDefault("time"), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var time)) { Add("reminder", record.Id, title, day, day, record.MemberId); continue; }
                var start = day.ToDateTime(time, DateTimeKind.Local).ToUniversalTime();
                found.Add(new CalendarEvent($"home:reminder:{record.Id}:{Key(day)}", $"home:reminder:{record.Id}", title, Instant(start), Instant(start.AddMinutes(15)), false, record.MemberId, null, record.Body, null, null, null, false));
            }
        return found;
    }

    private static IEnumerable<DateOnly> Days(FamilyRecord record, DateOnly first, DateOnly last)
    {
        if (RecordsService.Parse(record.Date) is not { } date) yield break;
        for (var day = RecordsService.NextOccurrence(date, record.Repeat, first); day >= first && day <= last;)
        {
            yield return day;
            var next = RecordsService.NextOccurrence(date, record.Repeat, day.AddDays(1));
            if (next <= day) yield break;
            day = next;
        }
    }

    private static string Key(DateOnly day) => RecordsService.Day(day);
    private static string Instant(DateTime utc) => utc.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
}
