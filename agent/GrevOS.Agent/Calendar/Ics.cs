using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Calendar;

/// <summary>A date or date-time from a calendar: wall-clock time in a zone, or a whole day.</summary>
public readonly record struct CalTime(DateTime Wall, TimeZoneInfo Zone, bool DateOnly)
{
    /// <summary>The instant this time starts. Whole days start at midnight in the device's own time zone.</summary>
    public DateTime ToUtc() => DateOnly
        ? TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(Wall.Date, DateTimeKind.Unspecified), TimeZoneInfo.Local)
        : Zone == TimeZoneInfo.Utc
            ? DateTime.SpecifyKind(Wall, DateTimeKind.Utc)
            : TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(Wall, DateTimeKind.Unspecified), Zone);

    public CalTime WithWall(DateTime wall) => this with { Wall = DateTime.SpecifyKind(wall, DateTimeKind.Unspecified) };

    public static CalTime Day(DateTime date) => new(DateTime.SpecifyKind(date.Date, DateTimeKind.Unspecified), TimeZoneInfo.Local, true);

    public static CalTime FromUtc(DateTime utc, TimeZoneInfo zone) =>
        new(DateTime.SpecifyKind(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone), DateTimeKind.Unspecified), zone, false);
}

public enum Frequency { Daily, Weekly, Monthly, Yearly }

/// <summary>The parts of an iCalendar RRULE that family calendars use.</summary>
public sealed record RecurrenceRule(
    Frequency Freq,
    int Interval,
    int? Count,
    CalTime? Until,
    IReadOnlyList<(int Ordinal, DayOfWeek Day)> ByDay,
    IReadOnlyList<int> ByMonthDay,
    IReadOnlyList<int> ByMonth)
{
    public static RecurrenceRule Simple(Frequency freq) => new(freq, 1, null, null, [], [], []);

    public static RecurrenceRule? Parse(string value)
    {
        Frequency? freq = null;
        int interval = 1;
        int? count = null;
        CalTime? until = null;
        var byDay = new List<(int, DayOfWeek)>();
        var byMonthDay = new List<int>();
        var byMonth = new List<int>();
        foreach (var part in value.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var eq = part.IndexOf('=');
            if (eq < 0) continue;
            var key = part[..eq].ToUpperInvariant();
            var v = part[(eq + 1)..];
            switch (key)
            {
                case "FREQ":
                    freq = v.ToUpperInvariant() switch
                    {
                        "DAILY" => Frequency.Daily, "WEEKLY" => Frequency.Weekly,
                        "MONTHLY" => Frequency.Monthly, "YEARLY" => Frequency.Yearly, _ => null,
                    };
                    if (freq is null) return null; // hourly etc.: not supported, show the first occurrence only
                    break;
                case "INTERVAL" when int.TryParse(v, out var i) && i > 0: interval = i; break;
                case "COUNT" when int.TryParse(v, out var c) && c > 0: count = c; break;
                case "UNTIL": until = Ics.ParseTime(v, null); break;
                case "BYDAY":
                    foreach (var d in v.Split(','))
                    {
                        var text = d.Trim().ToUpperInvariant();
                        if (text.Length < 2 || Ics.Weekday(text[^2..]) is not { } day) continue;
                        var ordinal = text.Length > 2 && int.TryParse(text[..^2], out var n) ? n : 0;
                        byDay.Add((ordinal, day));
                    }
                    break;
                case "BYMONTHDAY":
                    byMonthDay.AddRange(v.Split(',').Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n is >= -31 and <= 31 and not 0));
                    break;
                case "BYMONTH":
                    byMonth.AddRange(v.Split(',').Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n is >= 1 and <= 12));
                    break;
            }
        }
        return freq is null ? null : new RecurrenceRule(freq.Value, interval, count, until, byDay, byMonthDay, byMonth);
    }

    /// <summary>Occurrence start times (wall clock), in order, beginning with <paramref name="first"/>.</summary>
    public IEnumerable<DateTime> Expand(CalTime first)
    {
        var start = first.Wall;
        var produced = 0;
        var untilWall = Until is { DateOnly: true } u ? u.Wall.Date.AddDays(1).AddTicks(-1) : (DateTime?)null;
        var untilUtc = Until is { DateOnly: false } ut ? ut.ToUtc() : (DateTime?)null;
        const int MaxPeriods = 20_000;
        for (var k = 0; k < MaxPeriods; k++)
        {
            foreach (var candidate in Candidates(start, k))
            {
                if (candidate < start) continue;
                if (untilWall is { } uw && candidate > uw) yield break;
                if (untilUtc is { } uu && first.WithWall(candidate).ToUtc() > uu) yield break;
                yield return candidate;
                if (Count is { } c && ++produced >= c) yield break;
            }
        }
    }

    private IEnumerable<DateTime> Candidates(DateTime start, int k)
    {
        var time = start.TimeOfDay;
        switch (Freq)
        {
            case Frequency.Daily:
            {
                var day = start.Date.AddDays((double)k * Interval);
                if (ByDay.Count == 0 || ByDay.Any(b => b.Day == day.DayOfWeek)) yield return day + time;
                break;
            }
            case Frequency.Weekly:
            {
                var weekStart = start.Date.AddDays(-(((int)start.DayOfWeek + 6) % 7)).AddDays(7.0 * k * Interval);
                var days = ByDay.Count == 0 ? [start.DayOfWeek] : ByDay.Select(b => b.Day).Distinct().ToList();
                foreach (var offset in days.Select(d => ((int)d + 6) % 7).Order())
                {
                    yield return weekStart.AddDays(offset) + time;
                }
                break;
            }
            case Frequency.Monthly:
            {
                var month = new DateTime(start.Year, start.Month, 1).AddMonths(k * Interval);
                foreach (var day in DaysInMonth(month, start.Day)) yield return day + time;
                break;
            }
            case Frequency.Yearly:
            {
                var year = start.Year + k * Interval;
                if (year > 9000) yield break;
                var months = ByMonth.Count > 0 ? ByMonth.Order().ToList() : [start.Month];
                foreach (var m in months)
                {
                    var month = new DateTime(year, m, 1);
                    if (ByDay.Count == 0 && ByMonthDay.Count == 0)
                    {
                        if (start.Day <= DateTime.DaysInMonth(year, m)) yield return month.AddDays(start.Day - 1) + time;
                    }
                    else
                    {
                        foreach (var day in DaysInMonth(month, start.Day)) yield return day + time;
                    }
                }
                break;
            }
        }
    }

    private List<DateTime> DaysInMonth(DateTime month, int defaultDay)
    {
        var length = DateTime.DaysInMonth(month.Year, month.Month);
        var days = new List<DateTime>();
        if (ByDay.Count > 0)
        {
            foreach (var (ordinal, weekday) in ByDay)
            {
                var matches = Enumerable.Range(0, length).Select(i => month.AddDays(i)).Where(d => d.DayOfWeek == weekday).ToList();
                if (ordinal == 0) days.AddRange(matches);
                else if (ordinal > 0 && ordinal <= matches.Count) days.Add(matches[ordinal - 1]);
                else if (ordinal < 0 && -ordinal <= matches.Count) days.Add(matches[matches.Count + ordinal]);
            }
            if (ByMonthDay.Count > 0) days = days.Where(d => ByMonthDay.Any(md => (md > 0 ? md : length + md + 1) == d.Day)).ToList();
        }
        else if (ByMonthDay.Count > 0)
        {
            foreach (var md in ByMonthDay)
            {
                var day = md > 0 ? md : length + md + 1;
                if (day >= 1 && day <= length) days.Add(month.AddDays(day - 1));
            }
        }
        else if (defaultDay <= length)
        {
            days.Add(month.AddDays(defaultDay - 1));
        }
        return days.Distinct().Order().ToList();
    }
}

/// <summary>One event as written in a calendar (a repeating event is one item with a rule).</summary>
public sealed record CalendarItem(
    string Uid,
    string Title,
    CalTime Start,
    CalTime End,
    string? Location,
    string? Notes,
    RecurrenceRule? Rule,
    IReadOnlyList<CalTime> ExDates,
    CalTime? RecurrenceId,
    bool Cancelled)
{
    public bool AllDay => Start.DateOnly;

    /// <summary>Happens more than once.</summary>
    public bool Repeats => Rule is not null || ExtraDates.Count > 0;

    /// <summary>Times it happens on top of its rule (RDATE).</summary>
    public IReadOnlyList<CalTime> ExtraDates { get; init; } = [];

    /// <summary>A colour of its own (#rrggbb), or null for its calendar's.</summary>
    public string? Colour { get; init; }

    /// <summary>A web page or video call for it.</summary>
    public string? Url { get; init; }

    public string? Organiser { get; init; }
    public IReadOnlyList<EventGuest> Guests { get; init; } = [];
    public IReadOnlyList<string> Categories { get; init; } = [];

    /// <summary>How many minutes before it starts its reminders are.</summary>
    public IReadOnlyList<int> Alerts { get; init; } = [];

    /// <summary>Not certain to happen.</summary>
    public bool Tentative { get; init; }
}

/// <param name="Answer">yes, no, maybe, or null without one.</param>
public sealed record EventGuest(string Name, string? Answer, string? Colour = null);

/// <summary>One occurrence on the calendar, with the item it came from.</summary>
public sealed record Occurrence(CalendarItem Item, CalTime Start, CalTime End)
{
    public DateTime StartUtc => Start.ToUtc();
    public DateTime EndUtc => End.ToUtc();
}

public static partial class Ics
{
    /// <summary>Parses the VEVENTs of an iCalendar (.ics) file. Unknown parts are ignored.</summary>
    public static List<CalendarItem> Parse(string text)
    {
        var items = new List<CalendarItem>();
        Dictionary<string, List<(Dictionary<string, string> Params, string Value)>>? ev = null;
        var nested = 0;
        foreach (var line in Unfold(text))
        {
            var (name, parameters, value) = SplitLine(line);
            if (name == "BEGIN")
            {
                if (value.Equals("VEVENT", StringComparison.OrdinalIgnoreCase) && ev is null) ev = [];
                else if (ev is not null) nested++;
                continue;
            }
            if (name == "END")
            {
                if (ev is not null && nested > 0) { nested--; continue; }
                if (ev is not null && value.Equals("VEVENT", StringComparison.OrdinalIgnoreCase))
                {
                    if (ToItem(ev) is { } item) items.Add(item);
                    ev = null;
                }
                continue;
            }
            // Reminders are a part of their own (VALARM); all that's needed of them is when they go off.
            if (ev is null || (nested > 0 && name != "TRIGGER") || name.Length == 0) continue;
            if (!ev.TryGetValue(name, out var list)) ev[name] = list = [];
            list.Add((parameters, value));
        }
        return items;
    }

    private static CalendarItem? ToItem(Dictionary<string, List<(Dictionary<string, string> Params, string Value)>> ev)
    {
        (Dictionary<string, string> Params, string Value)? First(string key) => ev.TryGetValue(key, out var l) && l.Count > 0 ? l[0] : null;

        if (First("DTSTART") is not { } dtStart) return null;
        var start = ParseTime(dtStart.Value, dtStart.Params);
        if (start is null) return null;

        CalTime end;
        if (First("DTEND") is { } dtEnd && ParseTime(dtEnd.Value, dtEnd.Params) is { } parsedEnd)
        {
            end = parsedEnd.DateOnly == start.Value.DateOnly ? parsedEnd : start.Value;
            if (!end.DateOnly && end.Zone != start.Value.Zone) end = CalTime.FromUtc(end.ToUtc(), start.Value.Zone);
        }
        else if (First("DURATION") is { } duration && ParseDuration(duration.Value) is { } span)
        {
            end = start.Value.WithWall(start.Value.Wall + span);
        }
        else
        {
            end = start.Value.DateOnly ? start.Value.WithWall(start.Value.Wall.AddDays(1)) : start.Value;
        }
        if (end.Wall < start.Value.Wall) end = start.Value;

        var exDates = new List<CalTime>();
        if (ev.TryGetValue("EXDATE", out var exLines))
        {
            foreach (var (p, v) in exLines)
            {
                foreach (var part in v.Split(','))
                {
                    if (ParseTime(part.Trim(), p) is { } ex) exDates.Add(ex);
                }
            }
        }

        List<(Dictionary<string, string> Params, string Value)> Every(string key) => ev.GetValueOrDefault(key) ?? [];
        var extraDates = Every("RDATE").SelectMany(l => l.Value.Split(',').Select(v => ParseTime(v, l.Params))).OfType<CalTime>()
            .Where(t => t.DateOnly == start.Value.DateOnly)
            .Select(t => t.DateOnly || t.Zone == start.Value.Zone ? t : CalTime.FromUtc(t.ToUtc(), start.Value.Zone)).ToList();
        var alerts = Every("TRIGGER").Where(l => !l.Params.GetValueOrDefault("RELATED", "START").Equals("END", StringComparison.OrdinalIgnoreCase))
            .Select(l => ParseDuration(l.Value)).OfType<TimeSpan>().Where(t => t <= TimeSpan.Zero).Select(t => (int)-t.TotalMinutes).Distinct().Order().ToList();

        var uid = First("UID")?.Value;
        var title = Unescape(First("SUMMARY")?.Value ?? "").Trim();
        return new CalendarItem(
            string.IsNullOrWhiteSpace(uid) ? Guid.NewGuid().ToString("N") : uid.Trim(),
            title.Length == 0 ? "(No title)" : title,
            start.Value,
            end,
            First("LOCATION") is { } loc ? NullIfEmpty(Unescape(loc.Value)) : null,
            First("DESCRIPTION") is { } desc ? NullIfEmpty(Unescape(desc.Value)) : null,
            First("RRULE") is { } rrule ? RecurrenceRule.Parse(rrule.Value) : null,
            exDates,
            First("RECURRENCE-ID") is { } rid ? ParseTime(rid.Value, rid.Params) : null,
            string.Equals(First("STATUS")?.Value, "CANCELLED", StringComparison.OrdinalIgnoreCase))
        {
            ExtraDates = extraDates,
            Colour = Colour(First("COLOR")?.Value),
            Url = WebAddress(First("URL")?.Value) ?? WebAddress(First("X-GOOGLE-CONFERENCE")?.Value),
            Organiser = First("ORGANIZER") is { } organiser ? Person(organiser.Params, organiser.Value) : null,
            Guests = Every("ATTENDEE").Take(MaxGuests).Select(a => new EventGuest(Person(a.Params, a.Value), a.Params.GetValueOrDefault("PARTSTAT", "").ToUpperInvariant() switch
            {
                "ACCEPTED" => "yes", "DECLINED" => "no", "TENTATIVE" => "maybe", _ => null,
            })).Where(g => g.Name.Length > 0).ToList(),
            Categories = Every("CATEGORIES").SelectMany(c => CommaPattern().Split(c.Value)).Select(c => Unescape(c).Trim()).Where(c => c.Length > 0).Distinct().ToList(),
            Alerts = alerts,
            Tentative = string.Equals(First("STATUS")?.Value, "TENTATIVE", StringComparison.OrdinalIgnoreCase),
        };
    }

    private const int MaxGuests = 50;

    [GeneratedRegex(@"(?<!\\),")]
    private static partial Regex CommaPattern();

    private static string Person(Dictionary<string, string> parameters, string value) =>
        parameters.TryGetValue("CN", out var name) && name.Trim().Length > 0 ? name.Trim()
        : value.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase) ? value[7..].Trim() : "";

    private static string? WebAddress(string? value) =>
        Uri.TryCreate(value?.Trim(), UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp) ? uri.ToString() : null;

    /// <summary>#rrggbb from a calendar's colour: "#FF2968FF" (Apple) or a name like "tomato". Null when it isn't one.</summary>
    public static string? Colour(string? value)
    {
        var text = value?.Trim() ?? "";
        if (HexPattern().IsMatch(text)) return text[..7].ToLowerInvariant();
        if (text.Length == 0 || !text.All(char.IsAsciiLetter)) return null;
        var named = System.Drawing.Color.FromName(text);
        return named is { IsKnownColor: true, IsSystemColor: false } ? $"#{named.R:x2}{named.G:x2}{named.B:x2}" : null;
    }

    [GeneratedRegex("^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$")]
    private static partial Regex HexPattern();

    /// <summary>Something said about the whole calendar, before its first event: its name or colour.</summary>
    public static string? About(string text, params string[] names)
    {
        foreach (var (name, _, value) in Unfold(text).Select(SplitLine))
        {
            if (name == "BEGIN" && value.Equals("VEVENT", StringComparison.OrdinalIgnoreCase)) return null;
            if (names.Contains(name)) return NullIfEmpty(Unescape(value));
        }
        return null;
    }

    /// <summary>All occurrences overlapping [fromUtc, toUtc), with moved/cancelled single occurrences applied.</summary>
    public static IEnumerable<Occurrence> Occurrences(IReadOnlyList<CalendarItem> items, DateTime fromUtc, DateTime toUtc)
    {
        var overrides = items.Where(i => i.RecurrenceId is not null)
            .GroupBy(i => i.Uid)
            .ToDictionary(g => g.Key, g => g.Select(i => Key(i.RecurrenceId!.Value)).ToHashSet());

        foreach (var item in items)
        {
            if (item.Cancelled) continue;
            if (item.RecurrenceId is not null || !item.Repeats)
            {
                var single = new Occurrence(item, item.Start, item.End);
                if (Overlaps(single, fromUtc, toUtc)) yield return single;
                continue;
            }

            var length = item.End.Wall - item.Start.Wall;
            var excluded = item.ExDates.Select(Key).ToHashSet();
            if (overrides.TryGetValue(item.Uid, out var moved)) excluded.UnionWith(moved);

            var ruled = (item.Rule?.Expand(item.Start) ?? [item.Start.Wall]).TakeWhile(wall => item.Start.WithWall(wall).ToUtc() < toUtc);
            foreach (var wall in ruled.Concat(item.ExtraDates.Select(d => d.Wall)))
            {
                var start = item.Start.WithWall(wall);
                if (!excluded.Add(Key(start))) continue; // taken out, moved, or there already
                var occurrence = new Occurrence(item, start, item.End.WithWall(wall + length));
                if (Overlaps(occurrence, fromUtc, toUtc)) yield return occurrence;
            }
        }
    }

    private static bool Overlaps(Occurrence o, DateTime fromUtc, DateTime toUtc)
    {
        var start = o.StartUtc;
        var end = o.EndUtc;
        return start < toUtc && (end > fromUtc || (end == start && start >= fromUtc));
    }

    /// <summary>Identifies an occurrence: the day for whole-day events, the instant otherwise.</summary>
    private static string Key(CalTime t) => t.DateOnly
        ? t.Wall.ToString("yyyyMMdd", CultureInfo.InvariantCulture)
        : t.ToUtc().ToString("yyyyMMdd'T'HHmmss", CultureInfo.InvariantCulture);

    public static CalTime? ParseTime(string value, Dictionary<string, string>? parameters)
    {
        value = value.Trim();
        var isDate = value.Length == 8 || (parameters?.TryGetValue("VALUE", out var kind) == true && kind.Equals("DATE", StringComparison.OrdinalIgnoreCase));
        if (isDate)
        {
            return DateTime.TryParseExact(value[..Math.Min(8, value.Length)], "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
                ? CalTime.Day(d) : null;
        }
        var utc = value.EndsWith('Z');
        var core = utc ? value[..^1] : value;
        if (!DateTime.TryParseExact(core, "yyyyMMdd'T'HHmmss", CultureInfo.InvariantCulture, DateTimeStyles.None, out var wall)) return null;
        wall = DateTime.SpecifyKind(wall, DateTimeKind.Unspecified);
        if (utc) return new CalTime(wall, TimeZoneInfo.Utc, false);
        var zone = parameters?.TryGetValue("TZID", out var tzid) == true ? FindZone(tzid) : TimeZoneInfo.Local;
        return new CalTime(wall, zone, false);
    }

    private static readonly Dictionary<string, string> WindowsZones = new(StringComparer.OrdinalIgnoreCase)
    {
        ["GMT Standard Time"] = "Europe/London",
        ["Greenwich Standard Time"] = "Atlantic/Reykjavik",
        ["W. Europe Standard Time"] = "Europe/Berlin",
        ["Romance Standard Time"] = "Europe/Paris",
        ["Central Europe Standard Time"] = "Europe/Budapest",
        ["Central European Standard Time"] = "Europe/Warsaw",
        ["E. Europe Standard Time"] = "Europe/Bucharest",
        ["FLE Standard Time"] = "Europe/Kiev",
        ["GTB Standard Time"] = "Europe/Athens",
        ["Eastern Standard Time"] = "America/New_York",
        ["Central Standard Time"] = "America/Chicago",
        ["Mountain Standard Time"] = "America/Denver",
        ["Pacific Standard Time"] = "America/Los_Angeles",
        ["AUS Eastern Standard Time"] = "Australia/Sydney",
        ["India Standard Time"] = "Asia/Kolkata",
        ["UTC"] = "Etc/UTC",
        ["Coordinated Universal Time"] = "Etc/UTC",
    };

    public static TimeZoneInfo FindZone(string tzid)
    {
        var id = tzid.Trim().Trim('"').TrimStart('/');
        if (TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone)) return zone;
        if (WindowsZones.TryGetValue(id, out var iana) && TimeZoneInfo.TryFindSystemTimeZoneById(iana, out zone)) return zone;
        return TimeZoneInfo.Local; // unknown zone: assume the household's own
    }

    public static TimeSpan? ParseDuration(string value)
    {
        var text = value.Trim().ToUpperInvariant();
        var negative = text.StartsWith('-');
        text = text.TrimStart('+', '-');
        if (!text.StartsWith('P')) return null;
        var total = TimeSpan.Zero;
        var number = new StringBuilder();
        var inTime = false;
        foreach (var ch in text[1..])
        {
            if (char.IsDigit(ch)) { number.Append(ch); continue; }
            if (ch == 'T') { inTime = true; continue; }
            if (!int.TryParse(number.ToString(), out var n) || n > 1_000_000) return null;
            number.Clear();
            total += ch switch
            {
                'W' => TimeSpan.FromDays(7 * n),
                'D' => TimeSpan.FromDays(n),
                'H' when inTime => TimeSpan.FromHours(n),
                'M' when inTime => TimeSpan.FromMinutes(n),
                'S' when inTime => TimeSpan.FromSeconds(n),
                _ => TimeSpan.Zero,
            };
        }
        return negative ? -total : total;
    }

    internal static DayOfWeek? Weekday(string code) => code switch
    {
        "MO" => DayOfWeek.Monday, "TU" => DayOfWeek.Tuesday, "WE" => DayOfWeek.Wednesday, "TH" => DayOfWeek.Thursday,
        "FR" => DayOfWeek.Friday, "SA" => DayOfWeek.Saturday, "SU" => DayOfWeek.Sunday, _ => null,
    };

    private static IEnumerable<string> Unfold(string text)
    {
        var current = new StringBuilder();
        foreach (var raw in text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n'))
        {
            if (raw.Length > 0 && (raw[0] == ' ' || raw[0] == '\t'))
            {
                current.Append(raw, 1, raw.Length - 1);
                continue;
            }
            if (current.Length > 0) yield return current.ToString();
            current.Clear().Append(raw);
        }
        if (current.Length > 0) yield return current.ToString();
    }

    private static (string Name, Dictionary<string, string> Params, string Value) SplitLine(string line)
    {
        var inQuotes = false;
        var (colon, from) = (-1, 0);
        var head = new List<string>();
        for (var i = 0; i < line.Length && colon < 0; i++)
        {
            if (line[i] == '"') inQuotes = !inQuotes;
            if (inQuotes || line[i] is not (':' or ';')) continue;
            head.Add(line[from..i]);
            from = i + 1;
            if (line[i] == ':') colon = i;
        }
        if (colon < 0) return ("", [], "");
        var parameters = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var p in head.Skip(1))
        {
            var eq = p.IndexOf('=');
            if (eq > 0) parameters[p[..eq]] = p[(eq + 1)..].Trim('"');
        }
        return (head[0].Trim().ToUpperInvariant(), parameters, line[(colon + 1)..]);
    }

    /// <summary>Text as it is written in an iCalendar file.</summary>
    public static string Escape(string value) => value
        .Replace("\\", "\\\\").Replace(";", "\\;").Replace(",", "\\,").Replace("\r", "").Replace("\n", "\\n");

    private static string Unescape(string value) => value
        .Replace("\\n", "\n").Replace("\\N", "\n").Replace("\\,", ",").Replace("\\;", ";").Replace("\\\\", "\\");

    private static string? NullIfEmpty(string value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
