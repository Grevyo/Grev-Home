using System.Globalization;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Assistant;

/// <summary>
/// The day and time in something said, worked out here so the AI never does sums with dates: "next Friday at 3pm",
/// "tomorrow at half 6", "on the 5th of January", "05/01/2027" (day first, as in the UK).
/// </summary>
/// <param name="Day">The day, or null when none was said.</param>
/// <param name="Time">The time, or null when none was said.</param>
/// <param name="Guessed">No am or pm was said, so the likelier one was chosen: say it back, so a wrong one is heard.</param>
/// <param name="Problem">Why it can't be a real day or time ("31 February"), or null.</param>
/// <param name="Rest">What was said without the day and time.</param>
public sealed partial record SpokenWhen(DateOnly? Day, TimeOnly? Time, bool Guessed, string? Problem, string Rest)
{
    private static readonly string[] Days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    private static readonly string[] Months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    private static readonly string[] Numbers = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

    public static SpokenWhen Parse(string said, DateTime now)
    {
        var text = SpacePattern().Replace(said.Trim().ToLowerInvariant().Replace('’', '\''), " ");
        var today = DateOnly.FromDateTime(now);
        DateOnly? day = null;
        TimeOnly? time = null;
        string? problem = null, part = null;
        var guessed = false;

        // Takes the first match out of the text, so "the 5th at 5" isn't read twice.
        bool Take(Regex pattern, out Match match)
        {
            match = pattern.Match(text);
            if (!match.Success) return false;
            text = text.Remove(match.Index, match.Length).Insert(match.Index, " ");
            return true;
        }

        void Date(int year, int month, int date, bool yearSaid)
        {
            if (month is < 1 or > 12 || date < 1 || date > DateTime.DaysInMonth(year, month)
                && (yearSaid || date > DateTime.DaysInMonth(year + 1, month))) { problem = "There's no such date."; return; }
            if (date > DateTime.DaysInMonth(year, month)) year++; // 29 February, said in a year without one
            var found = new DateOnly(year, month, date);
            if (!yearSaid && found < today)
            {
                if (date > DateTime.DaysInMonth(year + 1, month)) { problem = "There's no such date."; return; }
                found = new DateOnly(year + 1, month, date);
            }
            day = found;
        }

        // ---- the day, most exact first ----
        if (Take(IsoPattern(), out var m)) Date(Int(m, "y"), Int(m, "m"), Int(m, "d"), true);
        else if (Take(SlashPattern(), out m))
        {
            var said4 = m.Groups["y"].Success;
            var year = said4 ? Int(m, "y") : today.Year;
            Date(year < 100 ? 2000 + year : year, Int(m, "m"), Int(m, "d"), said4);
        }
        else if (Take(DayMonthPattern(), out m) || Take(MonthDayPattern(), out m))
        {
            var said4 = m.Groups["y"].Success;
            Date(said4 ? Int(m, "y") : today.Year, Array.IndexOf(Months, m.Groups["month"].Value[..3]) + 1, Int(m, "d"), said4);
        }
        else if (Take(InDaysPattern(), out m))
        {
            var n = Number(m.Groups["n"].Value);
            var unit = m.Groups["unit"].Value;
            day = unit == "month" ? today.AddMonths(n) : today.AddDays(n * (unit == "week" ? 7 : unit == "fortnight" ? 14 : 1));
        }
        else if (Take(AfterTomorrowPattern(), out _)) day = today.AddDays(2);
        else if (Take(TomorrowPattern(), out m)) { day = today.AddDays(1); part = Part(m); }
        else if (Take(TodayPattern(), out m)) { day = today; part = m.Value.Trim() == "tonight" ? "evening" : Part(m); }
        else if (Take(WeekdayPattern(), out m))
        {
            var wanted = Array.FindIndex(Days, d => d.StartsWith(m.Groups["day"].Value[..3], StringComparison.Ordinal));
            var away = (wanted - (int)today.DayOfWeek + 7) % 7;
            var which = m.Groups["which"].Value;
            // "Next Friday" is the one in next week (weeks start on Monday), "Friday" the first to come, "this Friday" may be today.
            if (which == "next") day = today.AddDays(7 - ((int)today.DayOfWeek + 6) % 7 + (wanted + 6) % 7);
            else day = today.AddDays(away == 0 && which != "this" ? 7 : away);
            if (m.Groups["week"].Success || m.Groups["weekon"].Success) day = day.Value.AddDays(7);
            part = Part(m);
        }
        else if (Take(OrdinalPattern(), out m))
        {
            var date = Int(m, "d");
            var month = new DateOnly(today.Year, today.Month, 1);
            if (date < today.Day) month = month.AddMonths(1);
            while (date is >= 1 and <= 31 && date > DateTime.DaysInMonth(month.Year, month.Month)) month = month.AddMonths(1);
            if (date is < 1 or > 31) problem = "There's no such date."; else day = month.AddDays(date - 1);
        }

        // ---- the time ----
        if (Take(PartPattern(), out m)) part ??= m.Groups["part"].Value;
        if (Take(NoonPattern(), out m)) time = m.Groups["mid"].Value == "night" ? new TimeOnly(0, 0) : new TimeOnly(12, 0);
        else if (Take(PastPattern(), out m))
        {
            var hour = Number(m.Groups["h"].Value);
            var minutes = m.Groups["part"].Value switch { "half" => 30, "quarter" => 15, var n => Number(n) };
            var to = m.Groups["dir"].Value == "to"; // "half 3" is half past, as said in the UK
            SetTime(to ? hour - 1 : hour, to ? 60 - minutes : minutes, m.Groups["ap"].Value, hour);
        }
        else if (Take(ClockPattern(), out m)) SetTime(Int(m, "h"), m.Groups["min"].Success ? Int(m, "min") : 0, m.Groups["ap"].Value, Int(m, "h"));
        else if (Take(AtPattern(), out m)) SetTime(Number(m.Groups["h"].Value), 0, "", Number(m.Groups["h"].Value));

        void SetTime(int hour, int minute, string ap, int saidHour)
        {
            if (hour is < 0 or > 23 || minute is < 0 or > 59 || (ap.Length > 0 && saidHour is < 1 or > 12)) { problem ??= "That isn't a time."; return; }
            if (ap.Length > 0)
            {
                // The hour said carries the am or pm: "quarter to 12pm" is 11:45 in the morning.
                var on24 = saidHour % 12 + (ap[0] == 'p' ? 12 : 0);
                hour = saidHour == hour ? on24 : (on24 + 23) % 24;
            }
            else if (saidHour is >= 1 and <= 12)
            {
                var pm = part switch { "morning" => false, "afternoon" or "evening" or "night" => true, _ => saidHour is < 8 or 12 };
                guessed = part is null && saidHour != 12;
                var on24 = saidHour % 12 + (pm ? 12 : 0);
                if (part == "night" && saidHour == 12) on24 = 0;
                hour = saidHour == hour ? on24 : (on24 + 23) % 24;
            }
            time = new TimeOnly(hour, minute);
        }

        text = LooseEnds().Replace(SpacePattern().Replace(text, " ").Trim(' ', ',', '.', '!', '?'), "").Trim(' ', ',');
        return new SpokenWhen(day, time, guessed, problem, text);
    }

    /// <summary>"Friday 1 January at 3pm", with the year when it isn't this one or the next few months.</summary>
    public static string Say(DateOnly day, TimeOnly? time, DateTime now)
    {
        var today = DateOnly.FromDateTime(now);
        var far = day.DayNumber - today.DayNumber > 300 || day < today;
        var spoken = day.ToString(far ? "dddd d MMMM yyyy" : "dddd d MMMM", CultureInfo.InvariantCulture);
        if (day == today) spoken = "today";
        else if (day == today.AddDays(1)) spoken = $"tomorrow, {spoken}";
        return time is { } t ? $"{spoken}{(day == today.AddDays(1) ? "," : "")} at {SayTime(t)}" : spoken;
    }

    /// <summary>"9:30am", "3pm", "midday".</summary>
    public static string SayTime(TimeOnly t) => t == new TimeOnly(12, 0) ? "midday" : t == new TimeOnly(0, 0) ? "midnight"
        : $"{(t.Hour % 12 == 0 ? 12 : t.Hour % 12)}{(t.Minute == 0 ? "" : $":{t.Minute:00}")}{(t.Hour < 12 ? "am" : "pm")}";

    private static string? Part(Match m) => m.Groups["part"].Success ? m.Groups["part"].Value : null;
    private static int Int(Match m, string group) => int.Parse(m.Groups[group].Value, CultureInfo.InvariantCulture);
    private static int Number(string word) => word is "a" or "an" ? 1 : word is "twenty" ? 20
        : int.TryParse(word, NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : Array.IndexOf(Numbers, word);

    private const string Count = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";
    private const string Month = "(?<month>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
    private const string PartOf = @"(?:\s+(?:in\s+the\s+)?(?<part>morning|afternoon|evening|night))?";
    private const string OnA = @"\b(?:on\s+)?(?:(?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?\s+)?(?:the\s+)?";

    [GeneratedRegex(@"\s+")] private static partial Regex SpacePattern();
    [GeneratedRegex(@"\b(?:on\s+)?(?<y>20\d\d)-(?<m>\d\d)-(?<d>\d\d)(?:t(?=\d)|\b)")] private static partial Regex IsoPattern();
    [GeneratedRegex(@"\b(?:on\s+)?(?:the\s+)?(?<d>\d{1,2})/(?<m>\d{1,2})(?:/(?<y>20\d\d|\d\d))?\b")] private static partial Regex SlashPattern();
    [GeneratedRegex(OnA + @"(?<d>\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?" + Month + @"\b(?:,?\s+(?<y>20\d\d))?")] private static partial Regex DayMonthPattern();
    [GeneratedRegex(OnA + Month + @"\s+(?:the\s+)?(?<d>\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(?<y>20\d\d))?")] private static partial Regex MonthDayPattern();
    [GeneratedRegex(@"\b(?:in\s+)(?<n>an?|\d{1,3}|" + Count + @")\s+(?<unit>day|week|fortnight|month)(?:'?s)?(?:\s+time)?\b")] private static partial Regex InDaysPattern();
    [GeneratedRegex(@"\b(?:the\s+)?day\s+after\s+tomorrow\b")] private static partial Regex AfterTomorrowPattern();
    [GeneratedRegex(@"\b(?:tomorrow|tomoz|tommorow|tomorow)\b" + PartOf)] private static partial Regex TomorrowPattern();
    [GeneratedRegex(@"\btonight\b|\btoday\b|\bthis\s+(?<part>morning|afternoon|evening)\b")] private static partial Regex TodayPattern();
    [GeneratedRegex(@"\b(?:on\s+)?(?<weekon>a\s+week\s+on\s+)?(?:(?<which>this|next)\s+)?(?:coming\s+)?(?<day>mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?\b(?<week>\s+week\b)?" + PartOf)] private static partial Regex WeekdayPattern();
    [GeneratedRegex(@"\b(?:on\s+)?the\s+(?<d>\d{1,2})(?:st|nd|rd|th)\b")] private static partial Regex OrdinalPattern();
    [GeneratedRegex(@"\bin\s+the\s+(?<part>morning|afternoon|evening)\b|\bat\s+(?<part>night)\b")] private static partial Regex PartPattern();
    [GeneratedRegex(@"\b(?:at\s+)?(?:12\s+)?(?:noon|mid(?<mid>day|night))\b")] private static partial Regex NoonPattern();
    [GeneratedRegex(@"\b(?:at\s+)?(?<part>half|quarter|five|ten|twenty|5|10|20|25)\s+(?:(?<dir>past|to)\s+)?(?<h>\d{1,2}|" + Count + @")\s*(?<ap>[ap])?\.?(?:m\b\.?)?(?<!\d\s)(?=\s|$|[,.!?])")] private static partial Regex PastPattern();
    [GeneratedRegex(@"\b(?:at\s+)?(?<h>\d{1,2})(?:[:.](?<min>\d\d))\s*(?:(?<ap>[ap])\.?m\b\.?)?|\b(?:at\s+)?(?<h>\d{1,2})\s*(?<ap>[ap])\.?m\b\.?")] private static partial Regex ClockPattern();
    [GeneratedRegex(@"\bat\s+(?<h>\d{1,2}|" + Count + @")(?:\s+o'?\s?clock)?\b(?!\s*(?:%|people|pounds))|\b(?<h>\d{1,2}|" + Count + @")\s+o'?\s?clock\b")] private static partial Regex AtPattern();
    [GeneratedRegex(@"^(?:(?:for|on|at|and)\s+)+|(?:\s+(?:for|on|at|and|the))+$")] private static partial Regex LooseEnds();
}
