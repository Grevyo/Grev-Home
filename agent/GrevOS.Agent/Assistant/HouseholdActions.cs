using System.Globalization;
using System.Text.RegularExpressions;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.Online;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Assistant;

/// <param name="Reply">What happened, from what was really saved, ready to say.</param>
/// <param name="Changes">What changed; empty when nothing did.</param>
public sealed record ActionResult(string Reply, params IReadOnlyList<string> Changes)
{
    /// <summary>It matched nothing, but sounds like something that is here: ask before anything is done.</summary>
    public Misheard? Near { get; init; }
}

/// <summary>
/// Everyday jobs with exact answers: what's in, what's going off, the calendar, chores and the weather. Said plainly
/// they're done here, with no AI; the same methods are the AI's tools for anything said less plainly. Every reply is
/// made from what was saved or read, so it can't say a different day from the one on the calendar.
/// </summary>
public sealed partial class HouseholdActions(HomeStore store, OrganiserService organiser, InventoryService inventory, CalendarService calendar,
    WeatherService weather, HomeLookups lookups)
{
    /// <summary>Does it, or null when it isn't one of these (nothing has been touched). Only looking, one that would change something comes back with no reply.</summary>
    public async Task<ActionResult?> RunAsync(string text, string? memberId, string? viewer, DateTime now, CancellationToken ct, bool look = false, bool ask = false)
    {
        var said = SpacePattern().Replace(WakePattern().Replace(text.Trim().ToLowerInvariant().Replace('’', '\''), ""), " ").Trim().TrimEnd('.', '!', '?').Trim();
        if (said.Length is 0 or > 200) return null;

        if (ExpiryPattern().IsMatch(said)) return Expiring(now);
        if (StockPattern().Match(said) is { Success: true } stock) return Known(stock.Groups["item"].Value) is { } item ? Stock(item, now) : ask ? MisheardStock(LeftPattern().Replace(stock.Groups["item"].Value, "").Trim()) : null;
        if (WeatherPattern().IsMatch(said))
        {
            var when = SpokenWhen.Parse(said, now);
            return when.Problem is null ? await WeatherAsync(when.Day ?? DateOnly.FromDateTime(now), now, ct) : null;
        }
        if (look && !TwoJobsPattern().IsMatch(said) && (OffListPattern().IsMatch(said) || DonePattern().IsMatch(said) || MovePattern().IsMatch(said) || RemindPattern().IsMatch(said)
            || EventPattern().Match(said) is { Success: true } e && (e.Groups["calendar"].Success || AppointmentPattern().IsMatch(e.Groups["what"].Value)))) return new("");
        if (OffListPattern().Match(said) is { Success: true } off)
        {
            var items = HouseholdCommands.Items(off.Groups["items"].Value);
            return (ask ? items.Select(MisheardOnList).FirstOrDefault(m => m is not null) : null) ?? OffList(items);
        }
        // "Take eggs off the shopping list" can be heard as "tea cakes off the shopping list".
        if (ask && !look && OffPattern().Match(said) is { Success: true } bare && MisheardTake(bare.Groups["heard"].Value) is { } take) return take;
        if (DonePattern().Match(said) is { Success: true } done) return FinishChore(done.Groups["chore"].Value, memberId, now, sure: false) ?? (ask ? MisheardChore(done.Groups["chore"].Value, now) : null);

        // Two jobs in one sentence are the AI's to take apart.
        if (TwoJobsPattern().IsMatch(said)) return null;
        if (MovePattern().Match(said) is { Success: true } move)
        {
            var to = SpokenWhen.Parse(move.Groups["to"].Value, now);
            var from = SpokenWhen.Parse(move.Groups["what"].Value, now);
            if (to.Problem is { } wrong) return new($"{wrong} Nothing was moved.");
            return to.Rest.Length > 0 || (to.Day is null && to.Time is null) ? null : (ask ? MisheardEvent(from.Rest, viewer, now) : null) ?? MoveEvent(from.Rest, from.Day, to.Day, to.Time, viewer, now);
        }
        if (RemindPattern().Match(said) is { Success: true } remind) return AddSaid(remind.Groups["what"].Value, now, needsTime: false);
        if (EventPattern().Match(said) is { Success: true } add && (add.Groups["calendar"].Success || AppointmentPattern().IsMatch(add.Groups["what"].Value)))
            return AddSaid(add.Groups["what"].Value + " " + add.Groups["after"].Value, now, needsTime: true);
        if (ChoresPattern().IsMatch(said)) return new(Chores(now));
        if (WhenPattern().Match(said) is { Success: true } asked && (FindEvent(asked.Groups["what"].Value, viewer, now, sure: false) ?? (ask ? MisheardEvent(asked.Groups["what"].Value, viewer, now) : null)) is { } events) return events;
        if (OnDayPattern().Match(said) is { Success: true } on)
        {
            var when = SpokenWhen.Parse(on.Groups["when"].Value, now);
            if (when.Day is not { } day || when.Rest.Length > 0) return null;
            var mine = on.Groups["who"].Value is "i" or "my" ? memberId : null;
            var from = day.ToDateTime(TimeOnly.MinValue);
            return new(lookups.Calendar(from, from.AddDays(1), viewer, mine, now));
        }
        return null;
    }

    // ---- misheard: matches nothing here, but sounds like one thing that is ---------------------

    private static ActionResult? Ask(string heard, string? meant) => meant is null ? null : new("") { Near = new(heard, Lower(meant), Lower(meant)) };

    public ActionResult? MisheardStock(string item) => item.Length == 0 || NearMiss.Everyday(item) || inventory.Find(item) is not null ? null : Ask(item, NearMiss.Closest(item, inventory.List().Select(i => i.Name)));

    public ActionResult? MisheardOnList(string item)
    {
        var open = organiser.ShoppingList().ToList();
        return open.Any(i => InventoryService.Normalise(i) == InventoryService.Normalise(item)) ? null : Ask(item, NearMiss.Closest(item, open, parts: true));
    }

    private ActionResult? MisheardTake(string heard)
    {
        var open = organiser.ShoppingList().ToList();
        if (open.Any(i => InventoryService.Normalise(i) == InventoryService.Normalise(heard))) return null;
        return NearMiss.Closest(heard, open.Select(i => "take " + Lower(i)), parts: false) is { } take ? new("") { Near = new(heard, take, take + " off the shopping list") } : null;
    }

    /// <summary>One word of a chore ("the beans" for "Empty the bins").</summary>
    public ActionResult? MisheardChore(string words, DateTime now)
    {
        var chores = organiser.GetChoresFor(DateOnly.FromDateTime(now)).Where(c => !c.Done).ToList();
        var said = Words(words);
        if (chores.Count == 0 || chores.Any(c => Words(c.Title).Overlaps(said))) return null;
        var near = WordPattern().Matches(words.ToLowerInvariant()).Select(m => m.Value).Where(w => w.Length > 3)
            .SelectMany(w => chores.SelectMany(c => WordPattern().Matches(c.Title.ToLowerInvariant()).Select(m => m.Value).Where(t => t.Length > 3 && NearMiss.Closest(w, [t], parts: false) is not null)
                .Select(t => (Heard: w, Meant: t, c.Title)))).DistinctBy(x => x.Title).ToList();
        return near.Count == 1 ? new("") { Near = new(near[0].Heard, near[0].Meant, $"\u201c{near[0].Title}\u201d") } : null;
    }

    /// <summary>An event in the next year, by a name that sounds like it.</summary>
    public ActionResult? MisheardEvent(string title, string? viewer, DateTime now)
    {
        var words = TitlePattern().Replace(title.Trim().ToLowerInvariant(), "").Trim();
        if (words.Length < 4) return null;
        var titles = calendar.GetEvents(now.Date.ToUniversalTime(), now.Date.AddDays(366).ToUniversalTime(), viewer).Where(e => !e.Missed && !e.Shift).Select(e => e.Title).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return titles.Any(t => Named(t, words)) ? null : Ask(words, NearMiss.Closest(words, titles));
    }

    // ---- what's in the house --------------------------------------------------------------------

    /// <summary>How much of something there is, where, and when to use it by.</summary>
    public ActionResult Stock(string name, DateTime now)
    {
        if (inventory.Find(name) is not { } item) return new($"{Capital(name)} isn't in the home supplies, so I can't say if there's any.");
        if (item.Quantity <= 0) return new($"No, there's no {Lower(item.Name)} left.{(OnList(item.Name) ? " It's on the shopping list." : " It isn't on the shopping list.")}");
        var use = Expires(item) is { } day ? $" {(day < DateOnly.FromDateTime(now) ? "It was dated" : "Use it by")} {SpokenWhen.Say(day, null, now)}." : "";
        return new($"{item.Name}: {HouseholdCommands.Amount(item)} in the {item.Location}.{use}");
    }

    /// <summary>What to use up in the next few days, soonest first, and anything past its date.</summary>
    public ActionResult Expiring(DateTime now, int days = 4)
    {
        var today = DateOnly.FromDateTime(now);
        var dated = inventory.List().Where(i => i.Quantity > 0).Select(i => (Item: i, Day: Expires(i))).Where(x => x.Day is { } d && d <= today.AddDays(days))
            .OrderBy(x => x.Day).Take(12).ToList();
        if (dated.Count == 0) return new($"Nothing with a date on it is going off in the next {days} days.");
        var groups = dated.GroupBy(x => x.Day!.Value).Select(g => $"{(g.Key < today ? "past its date, " : "")}{SpokenWhen.Say(g.Key, null, now)}: {Join(g.Select(x => Lower(x.Item.Name)))}");
        return new($"To use up: {string.Join("; ", groups)}.");
    }

    public ActionResult OffList(IReadOnlyList<string> items)
    {
        if (organiser.ShoppingListId() is not { } list) return new("There's no shopping list yet. Nothing was removed.");
        var open = organiser.GetItems(list).Where(i => !i.Done).ToList();
        List<string> gone = [], missing = [];
        foreach (var name in items)
        {
            var key = InventoryService.Normalise(name);
            if (open.FirstOrDefault(i => InventoryService.Normalise(i.Text) == key) is { } found && organiser.RemoveItem(list, found.Id)) { gone.Add(found.Text); open.Remove(found); }
            else missing.Add(name);
        }
        var reply = gone.Count > 0 ? $"Took {Join(gone.Select(Lower))} off the shopping list." : "Nothing was removed.";
        if (missing.Count > 0) reply += $" {Capital(Join(missing))} {(missing.Count == 1 ? "isn't" : "aren't")} on it.";
        return new(reply, [.. gone.Select(g => $"{g} taken off the shopping list")]);
    }

    // ---- the calendar ---------------------------------------------------------------------------

    private ActionResult? AddSaid(string words, DateTime now, bool needsTime)
    {
        var when = SpokenWhen.Parse(words, now);
        var title = TitlePattern().Replace(when.Rest, "").Trim();
        if (when.Problem is { } wrong) return new($"{wrong} Nothing was added.");
        if (title.Length is 0 or > 80) return null;
        if (when.Day is null && when.Time is null) return new($"When is {(needsTime ? $"the {title}" : "that for")}?");
        // Only a time: today, or tomorrow if it's gone.
        var day = when.Day ?? DateOnly.FromDateTime(when.Time > TimeOnly.FromDateTime(now) ? now : now.AddDays(1));
        return AddEvent(Capital(title), day, when.Time, null, null, now);
    }

    /// <summary>Adds an event and says what was saved. The same one twice is only added once.</summary>
    public ActionResult AddEvent(string title, DateOnly day, TimeOnly? start, DateTime? end, string? location, DateTime now)
    {
        if (title.Length is 0 or > 80) return new("The event needs a title. Nothing was added.");
        DateTime from, to;
        if (start is { } time)
        {
            var local = day.ToDateTime(time);
            if (TimeZoneInfo.Local.IsInvalidTime(local)) return new($"The clocks go forward then, so there's no {SpokenWhen.SayTime(time)} that day. Nothing was added.");
            if (local < now.AddMinutes(-5)) return new($"{Capital(SpokenWhen.Say(day, time, now))} has already gone. Nothing was added.");
            from = DateTime.SpecifyKind(local, DateTimeKind.Local).ToUniversalTime();
            to = end is { } e && e > local ? DateTime.SpecifyKind(e, DateTimeKind.Local).ToUniversalTime() : from.AddHours(1);
        }
        else
        {
            if (day < DateOnly.FromDateTime(now)) return new($"{Capital(SpokenWhen.Say(day, null, now))} has already gone. Nothing was added.");
            from = DateTime.SpecifyKind(day.ToDateTime(TimeOnly.MinValue), DateTimeKind.Utc);
            to = end is { } e && e.Date >= day.ToDateTime(TimeOnly.MinValue) ? DateTime.SpecifyKind(e.Date.AddDays(1), DateTimeKind.Utc) : from.AddDays(1);
        }
        if (calendar.GetLocalEvents().Any(e => e.Repeat is null && e.AllDay == start is null && e.Start == from && e.Title.Equals(title, StringComparison.OrdinalIgnoreCase)))
            return new($"{title} is already on the calendar for {SpokenWhen.Say(day, start, now)}. Nothing was added.");
        var saved = calendar.SaveLocalEvent(new LocalEvent("", title, start is null, from, to, null, string.IsNullOrWhiteSpace(location) ? null : location, null, null));
        var spoken = Say(calendar.GetLocalEvent(saved.Id) ?? saved, now);
        return new($"Added {title} to the calendar for {spoken}.", $"Calendar: {title}, {spoken}");
    }

    /// <summary>Whether those words name that event, whatever the capitals and apostrophes ("parents evening").</summary>
    public static bool Named(string title, string words)
    {
        string a = Plain(title), b = Plain(words);
        return a.Length > 0 && b.Length > 0 && (a.Contains(b, StringComparison.Ordinal) || b.Contains(a, StringComparison.Ordinal));
        static string Plain(string s) => s.Trim().ToLowerInvariant().Replace("'", "").Replace("’", "");
    }

    /// <summary>When something is, by its name: the next few on the calendar. Not sure it's an event: null when there's none.</summary>
    public ActionResult? FindEvent(string title, string? viewer, DateTime now, bool sure = true)
    {
        var words = TitlePattern().Replace(title.Trim().ToLowerInvariant(), "").Trim();
        if (words.Length < 3) return sure ? new("Which event?") : null;
        var found = calendar.GetEvents(now.Date.ToUniversalTime(), now.Date.AddDays(366).ToUniversalTime(), viewer)
            .Where(e => !e.Missed && Named(e.Title, words))
            .OrderBy(e => e.Start, StringComparer.Ordinal).Take(3).ToList();
        if (found.Count == 0) return sure ? new($"There's no '{words}' on the calendar in the next year.") : null;
        return new(string.Join(" ", found.Select(e => $"{e.Title} is {Said(e, now)}.")));
    }

    /// <summary>Moves one event to another day, time or both; what isn't said stays as it was.</summary>
    public ActionResult MoveEvent(string title, DateOnly? on, DateOnly? toDay, TimeOnly? toTime, string? viewer, DateTime now)
    {
        var words = TitlePattern().Replace(title.Trim().ToLowerInvariant(), "").Trim();
        if (words.Length == 0) return new("Which event? Nothing was moved.");
        var start = on?.ToDateTime(TimeOnly.MinValue) ?? now.Date;
        var found = calendar.GetEvents(start.ToUniversalTime(), (on is null ? start.AddDays(120) : start.AddDays(1)).ToUniversalTime(), viewer)
            .Where(e => !e.Shift && Named(e.Title, words))
            .DistinctBy(e => (e.SourceId, e.EventId)).OrderBy(e => e.Start, StringComparer.Ordinal).ToList();
        if (found.Count == 0) return new($"There's no '{words}' on the calendar{(on is { } d ? $" {SpokenWhen.Say(d, null, now)}" : "")}. Nothing was moved.");
        if (found.Count > 1) return new($"Which one: {string.Join(", or ", found.Take(4).Select(e => $"{e.Title} {Said(e, now)}"))}?");
        var ev = found[0];
        if (ev.SourceId is not null) return new($"{ev.Title} comes from {ev.SourceName ?? "another calendar"}, so it has to be moved there. Nothing was moved.");
        if (ev.Repeat is not null) return new($"{ev.Title} repeats, so move it on the calendar, where you can choose which days. Nothing was moved.");
        if (calendar.GetLocalEvent(ev.EventId, viewer) is not { } local) return new($"{ev.Title} couldn't be found. Nothing was moved.");
        var length = local.End - local.Start;
        LocalEvent moved;
        if (local.AllDay && toTime is null)
        {
            var day = DateTime.SpecifyKind(toDay!.Value.ToDateTime(TimeOnly.MinValue), DateTimeKind.Utc);
            moved = local with { Start = day, End = day + length };
        }
        else
        {
            var was = local.AllDay ? local.Start : local.Start.ToLocalTime();
            var to = (toDay ?? DateOnly.FromDateTime(was)).ToDateTime(toTime ?? TimeOnly.FromDateTime(was));
            if (TimeZoneInfo.Local.IsInvalidTime(to)) return new("The clocks go forward then, so there's no such time that day. Nothing was moved.");
            if (to < now) return new($"{Capital(SpokenWhen.Say(DateOnly.FromDateTime(to), TimeOnly.FromDateTime(to), now))} has already gone. Nothing was moved.");
            var utc = DateTime.SpecifyKind(to, DateTimeKind.Local).ToUniversalTime();
            moved = local with { AllDay = false, Start = utc, End = utc + (local.AllDay ? TimeSpan.FromHours(1) : length) };
        }
        var before = Say(local, now);
        calendar.SaveLocalEvent(moved);
        var after = Say(calendar.GetLocalEvent(local.Id, viewer) ?? moved, now);
        return new($"Moved {local.Title} from {before} to {after}.", $"Calendar: {local.Title} moved to {after}");
    }

    private static string Say(LocalEvent e, DateTime now)
    {
        var start = e.AllDay ? e.Start : e.Start.ToLocalTime();
        return SpokenWhen.Say(DateOnly.FromDateTime(start), e.AllDay ? null : TimeOnly.FromDateTime(start), now);
    }

    private static string Said(CalendarEvent e, DateTime now)
    {
        if (e.AllDay) return SpokenWhen.Say(DateOnly.ParseExact(e.Start, "yyyy-MM-dd", CultureInfo.InvariantCulture), null, now);
        var start = DateTime.Parse(e.Start, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal).ToLocalTime();
        return SpokenWhen.Say(DateOnly.FromDateTime(start), TimeOnly.FromDateTime(start), now);
    }

    // ---- chores and the weather -----------------------------------------------------------------

    /// <summary>Marks one of today's chores as done. Unsure words ("I've done the shopping") that match none are left alone: null.</summary>
    /// <summary>Today's chores: what's left, and what's been done.</summary>
    public string Chores(DateTime now)
    {
        var chores = organiser.GetChoresFor(DateOnly.FromDateTime(now));
        if (chores.Count == 0) return "There are no chores today.";
        string Named(ChoreToday c) => c.MemberId is { } who && store.GetMember(who)?.Name is { } name ? $"{c.Title} ({name})" : c.Title;
        var left = chores.Where(c => !c.Done).Select(Named).ToList();
        var done = chores.Where(c => c.Done).Select(c => c.Title).ToList();
        return (left.Count == 0 ? "Every chore is done today." : $"Still to do today: {Join(left)}.") + (left.Count > 0 && done.Count > 0 ? $" Done: {Join(done)}." : "");
    }

    public ActionResult? FinishChore(string words, string? memberId, DateTime now, bool sure = true)
    {
        var today = DateOnly.FromDateTime(now);
        var wanted = Words(words);
        var chores = organiser.GetChoresFor(today);
        var ranked = chores.Select(c => (Chore: c, Score: Words(c.Title).Intersect(wanted).Count())).Where(x => x.Score > 0).OrderByDescending(x => x.Score).ToList();
        var best = ranked.TakeWhile(x => x.Score == ranked[0].Score).Select(x => x.Chore).ToList();
        if (best.Count == 0) return sure ? new($"No chore today matches that. Today's chores: {(chores.Count == 0 ? "none" : Join(chores.Select(c => c.Title)))}. Nothing was marked.") : null;
        if (best.Count > 1) return new($"Which one: {string.Join(", or ", best.Select(c => c.Title))}?");
        var chore = best[0];
        if (chore.Done) return new($"{chore.Title} is already marked as done today.");
        if (chore.Routine is not null || chore.Share is not null || chore.For is not null || chore.People is { Count: > 1 })
            return new($"{chore.Title} needs ticking on the Chores page, to choose who did it. Nothing was marked.");
        if ((memberId ?? chore.MemberId) is not { } who) return new($"Who did it: {string.Join(", or ", store.GetMembers().Select(m => m.Name))}?");
        organiser.ToggleChore(chore.Id, today, [who]);
        if (organiser.GetChoresFor(today).FirstOrDefault(c => c.Id == chore.Id) is not { Done: true }) return new($"{chore.Title} couldn't be marked as done.");
        var name = store.GetMember(who)?.Name;
        return new($"Marked {Lower(chore.Title)} as done{(name is null ? "" : $" by {name}")}.", $"Chore done: {chore.Title}");
    }

    public async Task<ActionResult> WeatherAsync(DateOnly day, DateTime now, CancellationToken ct)
    {
        WeatherReport? report;
        try { report = await weather.GetAsync(ct); }
        catch (Exception e) when (e is HttpRequestException || e is TaskCanceledException && !ct.IsCancellationRequested) { report = null; }
        if (report is null) return new("I can't get the forecast: there's no internet, or no place is set in Settings.");
        var key = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (report.Days.FirstOrDefault(d => d.Date == key) is not { } f) return new($"The forecast doesn't go as far as {SpokenWhen.Say(day, null, now)}.");
        var old = report.Stale ? $" That's from {report.Fetched.ToLocalTime():HH:mm}, as the forecast can't be reached now." : "";
        return new($"{report.Place}, {SpokenWhen.Say(day, null, now)}: {Lower(f.Summary)}, {Math.Round(f.Min)} to {Math.Round(f.Max)} degrees, {f.RainChance}% chance of rain.{old}");
    }

    // ---- words ----------------------------------------------------------------------------------

    /// <summary>The words asked about, if they're something the house keeps ("have we got any plans" isn't).</summary>
    private string? Known(string words)
    {
        words = LeftPattern().Replace(words, "").Trim();
        return words.Length > 0 && inventory.Find(words) is not null ? words : null;
    }

    private bool OnList(string name) => organiser.ShoppingList().Any(i => InventoryService.Normalise(i) == InventoryService.Normalise(name));
    private static DateOnly? Expires(StockItem i) => DateOnly.TryParseExact(i.Expires, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
    private static HashSet<string> Words(string s) => [.. WordPattern().Matches(s.ToLowerInvariant()).Select(m => InventoryService.Normalise(m.Value)).Where(w => w.Length > 2 && w is not ("the" or "and" or "out" or "done" or "chore"))];
    private static string Lower(string s) => s.Length > 1 && char.IsUpper(s[0]) && !char.IsUpper(s[1]) ? char.ToLowerInvariant(s[0]) + s[1..] : s;
    private static string Capital(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];
    private static string Join(IEnumerable<string> items)
    {
        var list = items.ToList();
        return list.Count <= 1 ? string.Concat(list) : string.Join(", ", list.Take(list.Count - 1)) + " and " + list[^1];
    }

    [GeneratedRegex(@"\s+")] private static partial Regex SpacePattern();
    [GeneratedRegex(@"[a-z']+")] private static partial Regex WordPattern();
    [GeneratedRegex(@"^(?:(?:hey|hi|ok|okay|oi|oy|yo)[,!]?\s+)?(?:grev\s*mind|grev|gm|jarvis|alexa)?[,!]?\s*(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?|\s+please\W*$")] private static partial Regex WakePattern();
    [GeneratedRegex(@"^(?:is\s+(?:anything|any\s+food)|what(?:'s|s|\s+is|\s+food\s+is)?|does\s+anything)\s+(?:is\s+)?(?:(?:going|about\s+to\s+go)\s+(?:off|out\s+of\s+date)|(?:expiring|expires?)|(?:need|needs|to)\s+(?:to\s+be\s+)?(?:used?|using|eating|eaten)(?:\s+up)?|(?:near|past)\s+its\s+date|out\s+of\s+date)(?:\s+(?:soon|first|today|this\s+week|next|in\s+the\s+fridge))*$")] private static partial Regex ExpiryPattern();
    [GeneratedRegex(@"^(?:have\s+(?:we|i)\s+(?:still\s+)?(?:got\s+)?(?:any|some|enough|a)|(?:do|did)\s+(?:we|i)\s+(?:still\s+)?have\s+(?:any|some|enough|a)|(?:is|are)\s+there\s+(?:still\s+)?(?:any|some|enough)|how\s+(?:much|many)|(?:got|any))\s+(?<item>.+)$")] private static partial Regex StockPattern();
    [GeneratedRegex(@"\s+(?:(?:have|do|did|has)\s+(?:we|i)(?:\s+still)?(?:\s+(?:got|have))?|(?:is|are)\s+(?:there|we\s+on))?(?:\s*\b(?:left|in|over|remaining|in\s+the\s+(?:house|fridge|freezer|cupboard)))*$")] private static partial Regex LeftPattern();
    [GeneratedRegex(@"\b(?:weather|forecast)\b|^(?:will|is)\s+it\s+(?:going\s+to\s+)?(?:be\s+)?(?:rain(?:ing|y)?|snow(?:ing|y)?|sunny|cold|hot|warm|dry|wet|windy)\b|^do\s+i\s+need\s+(?:a|an|my)\s+(?:coat|umbrella)\b")] private static partial Regex WeatherPattern();
    [GeneratedRegex(@"^(?:take|remove|delete|cross|get|scrub|knock)\s+(?:off\s+)?(?:the\s+)?(?<items>.+?)\s+(?:off|from|out\s+of)\s+(?:of\s+)?(?:the|my|our)\s+shopping(?:\s+list)?$")] private static partial Regex OffListPattern();
    [GeneratedRegex(@"^(?<heard>[a-z' -]{4,40}?)\s+(?:off|from)\s+(?:of\s+)?(?:the|my|our)\s+shopping(?:\s+list)?$")] private static partial Regex OffPattern();
    [GeneratedRegex(@"^(?:what|which)\s+(?:chores|jobs)\b(?!.*\b(?:tomorrow|yesterday|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b)(?=.*\b(?:left|still|today|need|to do|doing|done|are there)\b)|^(?:have we|are there|is there)\s+(?:got\s+)?any\s+(?:chores|jobs)\s+(?:left|to do|today)\b")] private static partial Regex ChoresPattern();
    [GeneratedRegex(@"^(?:when(?:'s|\s+is|\s+are)|what\s+(?:day|time|date)(?:'s|\s+is|\s+are))\s+(?<what>.+)$")] private static partial Regex WhenPattern();
    [GeneratedRegex(@"^(?:mark|tick|set|check)\s+(?:off\s+)?(?:the\s+)?(?<chore>.+?)(?:\s+(?:off|as\s+(?:done|finished|complete)|done|complete))$|^(?:i(?:'ve|\s+have)?|we(?:'ve|\s+have)?)\s+(?:just\s+)?(?:done|finished|emptied|cleaned|hoovered|washed|taken\s+out|tidied|fed|made)\s+(?:the\s+)?(?<chore>.+)$|^(?:the\s+)?(?<chore>.+?)(?:'s|\s+is|\s+are|\s+has\s+been)\s+(?:done|finished)$|^that's\s+(?:the\s+)?(?<chore>.+?)\s+(?:done|finished|sorted|emptied|cleaned|hoovered|washed|watered|fed)$")] private static partial Regex DonePattern();
    [GeneratedRegex(@"\b(?:and|then|also)\s+(?:then\s+|also\s+)?(?:please\s+)?(?:add|put|stick|tell|remind|remove|take|delete|move|play|show|set|mark|what|who|when|how|book|turn|open|find|check|let)\b")] private static partial Regex TwoJobsPattern();
    [GeneratedRegex(@"^(?:move|change|push|shift|reschedule|put)\s+(?:back\s+)?(?<what>.+?)\s+(?:back\s+)?to\s+(?<to>(?!the\s+(?:calendar|list|shopping)).+)$")] private static partial Regex MovePattern();
    [GeneratedRegex(@"^(?:set\s+(?:a|me\s+a)\s+reminder|remind\s+(?:me|us))\s+(?:(?:to|about|for)\s+)?(?<what>.+)$")] private static partial Regex RemindPattern();
    [GeneratedRegex(@"^(?:add|put|stick|book|schedule|create|make|pop)\s+(?:in\s+)?(?<what>.+?)(?<calendar>\s+(?:to|on|onto|in|into)\s+(?:the\s+|my\s+|our\s+)?calendar)?(?<after>(?<=calendar)\s+.+)?$")] private static partial Regex EventPattern();
    [GeneratedRegex(@"\b(?:appointments?|meeting|party|dentist|doctors?|optician'?s?|hairdressers?|haircut|vets?|interview|mot|parents'?\s+evening|check-?up)\b(?!.*\blist\b)")] private static partial Regex AppointmentPattern();
    [GeneratedRegex(@"^(?:(?:an?|the|my|our)\s+)+|\s+(?:called|event)$")] private static partial Regex TitlePattern();
    [GeneratedRegex(@"^(?:what(?:'s|s|\s+is)\s+(?:(?:on|happening|going\s+on|planned)\s+)?(?:(?:on\s+)?(?<who>my|our|the)\s+calendar\s+)?(?:for\s+)?|what\s+(?:have|do)\s+(?<who>i|we)\s+(?:got|have)\s+(?:on\s+|planned\s+)?(?:for\s+)?|(?:have|do)\s+(?<who>i|we)\s+(?:got|have)\s+(?:anything|something|any\s+plans)\s+(?:on\s+|planned\s+)?(?:for\s+)?|(?:is|are)\s+(?:there\s+)?(?:anything|any\s+plans)\s+(?:on\s+|happening\s+)?(?:for\s+)?|(?:am|are)\s+(?<who>i|we)\s+(?:busy|free|doing\s+anything)\s+)(?<when>.+)$")] private static partial Regex OnDayPattern();
}
