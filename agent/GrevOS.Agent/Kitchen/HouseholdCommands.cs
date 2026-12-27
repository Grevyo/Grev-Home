using System.Globalization;
using System.Text.RegularExpressions;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Kitchen;

/// <summary>What a household command did.</summary>
/// <param name="Handled">False when the words weren't understood (then the AI agent, if connected, gets them).</param>
public sealed record CommandResult(bool Handled, string Reply, IReadOnlyList<string> Changes)
{
    /// <summary>It matched nothing, but sounds like something that is here: ask before anything is done.</summary>
    public IReadOnlyList<GrevOS.Agent.Assistant.Misheard> Near { get; init; } = [];
}

/// <summary>
/// Everyday household commands, understood on the device without the internet or an AI:
/// "we've run out of milk", "we need bread and eggs", "add batteries to the shopping list", "I used two eggs",
/// "we bought 6 yoghurts for the fridge". The same actions are the tools the AI agent can use.
/// </summary>
public sealed partial class HouseholdCommands(InventoryService inventory, OrganiserService organiser, GrevOS.Agent.Family.RecordsService records,
    GrevOS.Agent.Family.MoneyService money, GrevOS.Agent.Family.SchoolService school, GrevOS.Agent.Data.HomeStore store, MealShopping meals)
{
    /// <param name="viewer">Who is unlocked, for adding to their private lists.</param>
    /// <param name="look">Nothing may change: a command that would is Handled, with no reply.</param>
    /// <param name="ask">A name that sounds like one that's here comes back in Near, with nothing done, to be asked about.</param>
    /// <param name="outside">Asked on another device, whose words may leave the house: not the Wi-Fi password or anyone's money.</param>
    public CommandResult Run(string text, string? memberId, string? viewer = null, bool look = false, bool outside = false, bool ask = false)
    {
        var said = Clean(text);
        if (said.Length == 0) return new CommandResult(false, "", []);

        if (outside && (WifiPattern().IsMatch(said) || MoneyPattern().IsMatch(said))) return new CommandResult(true, OnlyHere, []);
        if (BinsPattern().IsMatch(said)) return Bins(DateOnly.FromDateTime(DateTime.Now));
        if (MealPattern().Match(said) is { Success: true } meal) return Meal(meal.Groups["meal"].Value, meal.Groups["tomorrow"].Success);
        if (CookPattern().IsMatch(said) && Cook() is { } ideas) return ideas;
        if (TurnPattern().Match(said) is { Success: true } turn) return WhoseTurn(turn.Groups["chore"].Value, DateOnly.FromDateTime(DateTime.Now));
        if (ask && new[] { MoneyPattern(), HomeworkPattern(), BirthdayPattern() }.Select(p => p.Match(said)).FirstOrDefault(m => m.Success) is { } person && MisheardName(person.Groups["name"].Value) is { } who) return who;
        if (MoneyPattern().Match(said) is { Success: true } cash) return Money(cash.Groups["name"].Value, memberId);
        if (WifiPattern().IsMatch(said)) return GuestWifi();
        if (HomeworkPattern().Match(said) is { Success: true } hw) return Homework(hw.Groups["name"].Value, memberId);
        if (BirthdayPattern().Match(said) is { Success: true } bd) return Birthday(bd.Groups["name"].Value, bd.Groups["old"].Success, memberId);

        // Two different jobs in one sentence, or "put it on the list" (whatever "it" was), are for the AI, which has the conversation.
        if (TwoJobsPattern().IsMatch(said) || PointingPattern().IsMatch(said)) return new CommandResult(false, "", []);
        if (VaguePattern().IsMatch(said)) return new CommandResult(true, "What should I add to the list?", []);

        if (look && (RunOutPattern().IsMatch(said) || AddToListPattern().IsMatch(said) || NeedPattern().IsMatch(said) || UsedPattern().IsMatch(said) || BoughtPattern().IsMatch(said)))
            return new CommandResult(true, "", []);

        if (RunOutPattern().Match(said) is { Success: true } runOut)
        {
            var gone = Items(runOut.Groups["items"].Value);
            return (ask ? Misheard(gone, adding: true) : null) ?? RanOut(gone, memberId);
        }

        if (AddToListPattern().Match(said) is { Success: true } add)
        {
            var list = add.Groups["list"].Value.Trim();
            var shopping = list is "shopping" or "";
            var wanted = Items(add.Groups["items"].Value);
            return (ask && shopping ? Misheard(wanted, adding: true) : null) ?? AddToList(wanted, shopping ? null : list, memberId, viewer);
        }
        // "Remind me to buy a card on Friday" is a reminder, not something called "a card on Friday".
        if (NeedPattern().Match(said) is { Success: true } need && !(said.StartsWith("remind", StringComparison.Ordinal) && Assistant.SpokenWhen.Parse(said, DateTime.Now) is { } at && (at.Day is not null || at.Time is not null)))
        {
            var wanted = Items(need.Groups["items"].Value);
            return (ask ? Misheard(wanted, adding: true) : null) ?? AddToList(wanted, null, memberId);
        }

        if (UsedPattern().Match(said) is { Success: true } used)
        {
            var items = Items(used.Groups["items"].Value);
            // "I've taken the bins out" isn't about beans: only what's plainly food or drink, or from the fridge.
            return (ask && EatenPattern().IsMatch(said) ? Misheard(items, adding: false) : null) ?? Used(items, Amount(used.Groups["n"].Value), memberId);
        }
        if (BoughtPattern().Match(said) is { Success: true } bought)
        {
            var place = bought.Groups["place"].Success ? bought.Groups["place"].Value : null;
            var items = Items(bought.Groups["items"].Value);
            return (ask ? Misheard(items, adding: true) : null) ?? Bought(items, Amount(bought.Groups["n"].Value), place, memberId);
        }
        return new CommandResult(false, "", []);
    }

    /// <summary>"Which bins go out?" / "When is bin day?"</summary>
    public CommandResult Bins(DateOnly today)
    {
        if (records.NextBins(today) is not { } next)
            return new CommandResult(true, "I don't know your bin days yet. Add them in the Family hub under Bin days.", []);
        var names = Join(next.Bins.Select(b => b.Title));
        var away = next.Day.DayNumber - today.DayNumber;
        var when = away switch
        {
            0 => "today",
            1 => "tomorrow, so they go out tonight",
            _ => $"on {next.Day.ToString("dddd d MMMM", CultureInfo.InvariantCulture)}",
        };
        return new CommandResult(true, $"{names} {(next.Bins.Count == 1 ? "is" : "are")} collected {when}.", []);
    }

    /// <summary>"What's for tea?" / "What are we having for lunch tomorrow?"</summary>
    private CommandResult Meal(string asked, bool tomorrow)
    {
        var slot = asked is "breakfast" or "lunch" ? asked : "dinner";
        var today = DateOnly.FromDateTime(DateTime.Now);
        var when = tomorrow ? "tomorrow" : slot == "dinner" ? "tonight" : "today";
        if (meals.Plan(today.AddDays(tomorrow ? 1 : 0), 1, today).FirstOrDefault(m => m.Slot == slot) is not { } planned)
            return new CommandResult(true, $"Nothing's planned for {asked} {when} yet. Choose something on the Meals page.", []);
        var missing = planned.Needs.Where(n => n.State is "out" or "short").Select(n => Lower(n.Name)).Distinct().ToList();
        return new CommandResult(true, $"It's {planned.Text} for {asked} {when}.{(missing.Count > 0 ? $" You still need {Join(missing)}." : "")}", []);
    }

    /// <summary>"What can I cook?": the family's own meals, by how much of them is in the house. Null without any.</summary>
    private CommandResult? Cook()
    {
        var ideas = meals.Ideas(DateOnly.FromDateTime(DateTime.Now)).Where(i => i.Have > 0).Take(3).ToList();
        return ideas.Count == 0 ? null : new CommandResult(true, string.Join(" ", ideas.Select(i => i.Missing.Count == 0 ? $"{i.Title}: you have everything."
            : $"{i.Title}: you need {Join(i.Missing.Take(3).Select(Lower))}{(i.Missing.Count > 3 ? " and more" : "")}.")), []);
    }

    /// <summary>"Whose turn is it to empty the dishwasher?"</summary>
    public CommandResult WhoseTurn(string chore, DateOnly today)
    {
        var words = Clean(chore).Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => w.Length > 2 && w is not ("the" or "and" or "out")).ToList();
        var chores = organiser.GetChoresFor(today);
        var match = chores.Select(c => (Chore: c, Score: words.Count(w => c.Title.Contains(w, StringComparison.OrdinalIgnoreCase))))
            .Where(x => x.Score > 0).OrderByDescending(x => x.Score).Select(x => x.Chore).FirstOrDefault();
        if (match is null) return new CommandResult(true, $"I can't find that chore today. Today's chores: {(chores.Count == 0 ? "none" : Join(chores.Select(c => c.Title)))}.", []);
        var who = match.MemberId is null ? null : store.GetMember(match.MemberId)?.Name;
        var reply = match.People is { } people ? $"{match.Title} is for {Join(people.Select(p => store.GetMember(p)?.Name ?? "someone"))} today."
            : who is null ? $"{match.Title} is anyone's job today." : $"It's {who}'s turn to {Lower(match.Title)} today.";
        if (match.Done) reply += " It's already done! ✅";
        return new CommandResult(true, reply, []);
    }

    /// <summary>"How much money has Ava got?" / "How much pocket money have I got?"</summary>
    public CommandResult Money(string name, string? memberId)
    {
        var members = store.GetMembers();
        var person = name is "i" or "me" or "" ? members.FirstOrDefault(m => m.GrevId == memberId)
            : members.FirstOrDefault(m => string.Equals(m.Name, name, StringComparison.OrdinalIgnoreCase));
        if (person is null) return new CommandResult(true, name is "i" or "me" or "" ? "Tap your picture first, so I know who you are." : $"I don't know anyone called {Title(name)}.", []);
        var account = money.Accounts([person.GrevId])[0];
        var you = person.GrevId == memberId && name is "i" or "me";
        var reply = $"{(you ? "You have" : $"{person.Name} has")} {GrevOS.Agent.Family.MoneyService.Pounds(account.Balance)} to spend";
        reply += account.SavedInGoals > 0 ? $", and {GrevOS.Agent.Family.MoneyService.Pounds(account.SavedInGoals)} saved up." : ".";
        return new CommandResult(true, reply, []);
    }

    /// <summary>"What's the Wi-Fi password?": the guest Wi-Fi from the Guests page.</summary>
    public CommandResult GuestWifi()
    {
        if (store.GetSetting("guest.wifi.name") is not { } name)
            return new CommandResult(true, "There's no guest Wi-Fi saved yet. A grown-up can add it on the Guests page.", []);
        var password = store.GetSetting("guest.wifi.password");
        var reply = string.IsNullOrEmpty(password)
            ? $"The guest Wi-Fi is {name}, and it doesn't need a password."
            : $"The guest Wi-Fi is {name}, and the password is {password}. The Guests page has a code your phone camera can scan.";
        return new CommandResult(true, reply, []);
    }

    /// <summary>"What homework has Ava got?" / "Have I got any homework?"</summary>
    public CommandResult Homework(string name, string? memberId)
    {
        var members = store.GetMembers();
        var me = name is "i" or "me" or "";
        var person = me ? members.FirstOrDefault(m => m.GrevId == memberId)
            : members.FirstOrDefault(m => string.Equals(m.Name, name, StringComparison.OrdinalIgnoreCase));
        if (person is null) return new CommandResult(true, me ? "Tap your picture first, so I know who you are." : $"I don't know anyone called {Title(name)}.", []);
        var todo = school.ListHomework(person.GrevId).Where(h => !h.Done).ToList();
        var who = me ? "You have" : $"{person.Name} has";
        if (todo.Count == 0) return new CommandResult(true, $"{who} no homework to do.", []);
        var today = DateOnly.FromDateTime(DateTime.Now);
        string When(string due)
        {
            var d = DateOnly.ParseExact(due, "yyyy-MM-dd", CultureInfo.InvariantCulture);
            var n = d.DayNumber - today.DayNumber;
            return n < 0 ? "late" : n == 0 ? "due today" : n == 1 ? "due tomorrow" : n < 7 ? $"due {d.DayOfWeek}" : $"due {d.ToString("d MMMM", CultureInfo.InvariantCulture)}";
        }
        var list = string.Join("; ", todo.Take(5).Select(h => $"{h.Title} ({When(h.Due)})"));
        return new CommandResult(true, $"{who} {todo.Count} piece{(todo.Count == 1 ? "" : "s")} of homework: {list}.", []);
    }

    /// <summary>"When is Ava's birthday?" / "How old is Leo?"</summary>
    public CommandResult Birthday(string name, bool howOld, string? memberId)
    {
        var members = store.GetMembers();
        var me = name is "my" or "i" or "me";
        var person = me ? members.FirstOrDefault(m => m.GrevId == memberId)
            : members.FirstOrDefault(m => string.Equals(m.Name, name, StringComparison.OrdinalIgnoreCase));
        if (person is null) return new CommandResult(true, me ? "Tap your picture first, so I know who you are." : $"I don't know anyone called {Title(name)}.", []);
        var today = DateOnly.FromDateTime(DateTime.Now);
        if (GrevOS.Agent.Data.HomeStore.NextBirthday(person.Birthday, today) is not { } next)
            return new CommandResult(true, $"I don't know {(me ? "your" : $"{person.Name}'s")} birthday yet. Add it in Settings → Family.", []);
        var away = next.Day.DayNumber - today.DayNumber;
        var when = away == 0 ? "today" : away == 1 ? "tomorrow" : $"on {next.Day.ToString("dddd d MMMM", CultureInfo.InvariantCulture)}, in {away} days";
        if (howOld)
        {
            if (next.Age is not { } age) return new CommandResult(true, $"I know {person.Name}'s birthday but not the year they were born.", []);
            var now = away == 0 ? age : age - 1;
            return new CommandResult(true, away == 0 ? $"{person.Name} is {now} today. Happy birthday!" : $"{person.Name} is {now}, and turns {age} {when}.", []);
        }
        var reply = away == 0 ? $"It's {(me ? "your" : $"{person.Name}'s")} birthday today! Happy birthday!" : $"{(me ? "Your" : $"{person.Name}'s")} birthday is {when}{(next.Age is { } turns ? $", turning {turns}" : "")}.";
        return new CommandResult(true, reply, []);
    }

    /// <summary>Things that aren't in the home supplies but sound like ones that are, to ask about. Null when there are none.</summary>
    /// <param name="adding">They'd be added as something new, so only when it sounds the same and isn't an everyday thing to buy.</param>
    public CommandResult? Misheard(IReadOnlyList<string> items, bool adding)
    {
        List<string>? names = null, listed = null;
        var near = new List<GrevOS.Agent.Assistant.Misheard>();
        foreach (var item in items)
        {
            if (inventory.Find(item) is not null || adding && GrevOS.Agent.Assistant.NearMiss.Everyday(item)) continue;
            names ??= inventory.List().Select(i => i.Name).ToList();
            if (adding && (listed ??= organiser.ShoppingList().Select(InventoryService.Normalise).ToList()).Contains(InventoryService.Normalise(item))) continue;
            if (GrevOS.Agent.Assistant.NearMiss.Closest(item, names, parts: !adding, strict: adding) is { } name) near.Add(new(item, Lower(name), Lower(name), adding));
        }
        return near.Count == 0 ? null : new CommandResult(true, "", []) { Near = near };
    }

    private CommandResult? MisheardName(string name)
    {
        if (name is "i" or "me" or "my" or "") return null;
        var names = store.GetMembers().Select(m => m.Name).ToList();
        if (names.Contains(name, StringComparer.OrdinalIgnoreCase) || GrevOS.Agent.Assistant.NearMiss.Closest(name, names) is not { } meant) return null;
        return new CommandResult(true, "", []) { Near = [new(name, meant, meant)] };
    }

    public CommandResult RanOut(IReadOnlyList<string> items, string? memberId)
    {
        var changes = new List<string>();
        foreach (var name in items)
        {
            var (item, _) = inventory.RunOut(name, memberId);
            changes.Add(item is null ? $"{Title(name)} added to the shopping list" : $"{item.Name}: none left, on the shopping list");
        }
        return new CommandResult(true, items.Count == 1
            ? $"OK, {Title(items[0])} is on the shopping list."
            : $"OK, {Join(items.Select(Title))} are on the shopping list.", changes);
    }

    public CommandResult AddToList(IReadOnlyList<string> items, string? list, string? memberId, string? viewer = null)
    {
        var changes = new List<string>();
        var added = new List<string>();
        var already = new List<string>();
        string listName = "shopping list";
        foreach (var name in items)
        {
            var (target, isNew) = organiser.AddToListByName(list, Title(name), memberId, viewer);
            listName = (target.Name.EndsWith("list", StringComparison.OrdinalIgnoreCase) ? target.Name : $"{target.Name} list").ToLowerInvariant();
            (isNew ? added : already).Add(Title(name));
            changes.Add(isNew ? $"{Title(name)} added to the {listName}" : $"{Title(name)} was already on the {listName}");
        }
        var reply = added.Count > 0 ? $"Added {Join(added)} to the {listName}." : "";
        if (already.Count > 0) reply += $"{(reply.Length > 0 ? " " : "")}{Join(already)} {(already.Count == 1 ? "was" : "were")} already on it.";
        return new CommandResult(true, reply, changes);
    }

    public CommandResult Used(IReadOnlyList<string> items, double amount, string? memberId)
    {
        var changes = new List<string>();
        var unknown = new List<string>();
        foreach (var name in items)
        {
            if (inventory.Find(name) is not { } item) { unknown.Add(name); continue; }
            var result = inventory.Adjust(item.Id, -item.WhenUsed(amount), "used", memberId);
            changes.Add($"{item.Name}: {Amount(result.Item)} left{(result.AddedToShopping ? ", on the shopping list" : "")}");
        }
        // Not home supplies ("I had a shower"): leave it for the AI agent.
        if (changes.Count == 0) return new CommandResult(false, $"I couldn't find {Join(unknown)} in the home supplies.", []);
        var reply = string.Join(". ", changes) + ".";
        if (unknown.Count > 0) reply += $" (I couldn't find {Join(unknown)}.)";
        return new CommandResult(true, reply, changes);
    }

    public CommandResult Bought(IReadOnlyList<string> items, double amount, string? place, string? memberId)
    {
        var changes = items.Select(name => inventory.Bought(name, amount, place, memberId))
            .Select(item => $"{item.Name}: {Amount(item)} in the {item.Location}").ToList();
        return new CommandResult(true, string.Join(". ", changes) + ".", changes);
    }

    /// <summary>
    /// How much there is, as the screen shows it: whole packs and what's left in the open one ("2 packs + 7 cans"), or
    /// just the number for things without a pack size.
    /// </summary>
    internal static string Amount(StockItem item)
    {
        if (item.PackSize is not { } size || size <= 0) return Format(item.Quantity) + (item.Unit is { Length: > 0 } unit ? $" {unit}" : "");
        var packs = Math.Floor(item.Quantity / size + 1e-9);
        var loose = Math.Max(0, item.Quantity - packs * size);
        string Count(double n, string unit) => $"{Format(n)}{(unit.Length == 0 ? "" : " " + (n == 1 ? One(unit) : unit))}";
        var parts = new List<string>();
        if (packs > 0) parts.Add(Count(packs, item.Pack is { Length: > 0 } pack ? pack : "packs"));
        if (loose > 1e-6 || packs == 0) parts.Add(Count(loose, item.Unit ?? ""));
        return string.Join(" + ", parts);
    }

    private static string One(string unit) => unit == "boxes" ? "box" : unit.Length > 2 && unit.EndsWith('s') ? unit[..^1] : unit;

    /// <summary>Splits "milk, bread and eggs" into three items.</summary>
    public static IReadOnlyList<string> Items(string text) =>
        SplitPattern().Split(text).Select(s => s.Trim().Trim('.', '!', '?')).Select(StripArticle)
            .Where(s => s.Length > 0 && s.Length <= 60).Distinct(StringComparer.OrdinalIgnoreCase).Take(10).ToList();

    private static string StripArticle(string s) => ArticlePattern().Replace(s, "").Trim();

    private static double Amount(string word) => word switch
    {
        "" or "a" or "an" or "one" or "some" => 1,
        "two" or "a couple of" => 2,
        "three" => 3, "four" => 4, "five" => 5, "six" => 6, "seven" => 7, "eight" => 8, "nine" => 9, "ten" => 10,
        "half a" => 0.5,
        _ => double.TryParse(word, NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && n > 0 && n < 1000 ? n : 1,
    };

    private static string Clean(string text)
    {
        var s = text.Trim().ToLowerInvariant().Replace('’', '\'');
        s = WakePattern().Replace(s, "");
        return s.Trim().TrimEnd('.', '!', '?').Trim();
    }

    private static string Lower(string s) => s.Length == 0 ? s : char.ToLowerInvariant(s[0]) + s[1..];
    private static string Title(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];
    private static string Format(double q) => q.ToString("0.##", CultureInfo.InvariantCulture);

    private static string Join(IEnumerable<string> items)
    {
        var list = items.ToList();
        return list.Count <= 1 ? string.Concat(list) : string.Join(", ", list.Take(list.Count - 1)) + " and " + list[^1];
    }

    [GeneratedRegex(@"^(?:(?:hey|hi|ok|okay|oi|oy|yo)[,!]?\s+)?(?:grev\s*mind|grev|jarvis|alexa|mycroft|rhasspy)[,!]?\s*|^please\s+")]
    private static partial Regex WakePattern();

    [GeneratedRegex(@"^(?:we(?:'ve| have)?|i(?:'ve| have)?)?\s*(?:just\s+)?(?:(?:completely|totally)\s+)?(?:run|ran)\s+(?:completely\s+)?out\s+of\s+(?<items>.+?)(?:\s+(?:now|again))?$|^(?:we(?:'re| are)\s+|i(?:'m| am)\s+)?(?:(?:all|completely|totally|right)\s+)?out\s+of\s+(?<items>.+?)(?:\s+(?:now|again))?$|^there(?:'s| is| are)\s+no\s+(?:more\s+)?(?<items>.+?)(?:\s+left)?$|^(?:we(?:'ve| have)\s+|i(?:'ve| have)\s+)?(?:finished|used up)\s+(?:all\s+)?(?:the\s+)?(?<items>.+)$|^no\s+more\s+(?<items>.+)$")]
    private static partial Regex RunOutPattern();

    [GeneratedRegex(@"^(?:can you\s+)?(?:add|put|stick|pop|chuck|bung|whack|get)\s+(?<items>.+?)\s+(?:to|on|onto)\s+(?:the\s+|my\s+|our\s+)?(?<list>.*?)\s*list(?:\s+for\s+(?:when\b.*|next\s+time\b.*|the\s+next\s+shop|later))?$")]
    private static partial Regex AddToListPattern();

    [GeneratedRegex(@"^(?:we\s+|i\s+)?(?:need|want)\s+(?:to\s+buy\s+|to\s+get\s+)?(?!to\s)(?:some\s+|more\s+)?(?<items>.+)$|^(?:remind\s+me\s+to\s+)?buy\s+(?:some\s+|more\s+)?(?<items>.+)$")]
    private static partial Regex NeedPattern();

    [GeneratedRegex(@"\b(?:used|ate|eaten|drank|drunk)\b|\b(?:fridge|freezer|cupboards?|pantry)$")]
    private static partial Regex EatenPattern();

    // "I've taken a Pepsi out the fridge", "we just used two eggs", "someone drank the last of the milk".
    [GeneratedRegex(@"^(?:(?:i|we|someone)(?:'ve|\s+have|\s+has)?)?\s*(?:just\s+)?(?:used|ate|eaten|drank|drunk|had|opened|took|taken|grabbed|removed)\s+(?:(?<n>\d+(?:\.\d+)?|a couple of|half a|an?|one|two|three|four|five|six|seven|eight|nine|ten|some)\s+)?(?:of\s+)?(?:the\s+)?(?<items>.+?)(?:\s+(?:out\s+of|out|from)\s+(?:the\s+|my\s+|our\s+)?(?:fridge|freezer|cupboards?|drinks(?:\s+fridge)?|pantry))?$")]
    private static partial Regex UsedPattern();

    [GeneratedRegex(@"^(?:i|we)?\s*(?:just\s+)?(?:bought|got|picked\s+up)\s+(?:(?<n>\d+(?:\.\d+)?|a couple of|an?|one|two|three|four|five|six|seven|eight|nine|ten|some)\s+)?(?<items>.+?)(?:\s+(?:for|in|into)\s+the\s+(?<place>fridge|freezer|cupboard|drinks|cleaning|toiletries))?$")]
    private static partial Regex BoughtPattern();

    [GeneratedRegex(@"\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*")]
    private static partial Regex SplitPattern();

    [GeneratedRegex(@"(?:,|\band\b|\bthen\b|\balso\b)\s+(?:then\s+|also\s+|please\s+)*(?:add|take|remove|delete|cross|move|tell|remind|show|play|mark|tick|turn|what|when|who)\b\s+\w")]
    private static partial Regex TwoJobsPattern();

    internal const string OnlyHere = "I only say that on the tablet or a GrevDot.";

    [GeneratedRegex(@"^(?:can you\s+)?(?:add|put|stick|pop|chuck|bung|whack|get)\s+(?:it|that|this|them|those|these|both)\s+(?:to|on|onto)\b")]
    private static partial Regex PointingPattern();

    [GeneratedRegex(@"^(?:can you\s+)?(?:add|put|stick|pop|chuck|bung|whack|get)\s+(?:(?:the|a|that)\s+)?(?:things?|stuff|something|thingy|whatsit)\s+(?:to|on|onto)\s+(?:the\s+|my\s+|our\s+)?(?:shopping\s+)?list$")]
    private static partial Regex VaguePattern();

    [GeneratedRegex(@"^(?:the|some|more|a|an|any)\s+")]
    private static partial Regex ArticlePattern();

    [GeneratedRegex(@"^(?:what(?:'s| is|s)|what are we having) for (?<meal>breakfast|lunch|dinner|tea|supper)(?: today| tonight|(?<tomorrow> tomorrow(?: night)?))?$")]
    private static partial Regex MealPattern();

    [GeneratedRegex(@"^what (?:can|could) (?:i|we) (?:cook|make)(?: for (?:dinner|tea|lunch|supper))?(?: tonight| today)?(?: with what (?:we|i)(?: have|'ve got| have got))?$")]
    private static partial Regex CookPattern();

    [GeneratedRegex(@"^whose\s+(?:turn|job)\s+is\s+it\s+(?:to\s+)?(?:do\s+)?(?:the\s+)?(?<chore>.+)$|^who(?:'s|\s+is)\s+(?:doing|on)\s+(?:the\s+)?(?<chore>.+?)(?:\s+today)?$")]
    private static partial Regex TurnPattern();

    [GeneratedRegex(@"^how\s+much\s+(?:pocket\s+)?money\s+(?:has|have|does|do)\s+(?<name>[a-z]+)\s+(?:got|have|saved)$")]
    private static partial Regex MoneyPattern();

    [GeneratedRegex(@"\bwi-?fi\b.*\b(password|code|key|details)\b|\b(password|code|key|details)\b.*\bwi-?fi\b|\b(get|go)\s+on(to)?\s+the\s+(wi-?fi|internet)\b")]
    private static partial Regex WifiPattern();

    [GeneratedRegex(@"^(?:what|which|any)\s+homework\s+(?:has|have|does|do)\s+(?<name>[a-z]+)\s+(?:got|have|to\s+do)$|^(?:has|have|does|do)\s+(?<name>[a-z]+)\s+(?:got|have)\s+(?:any\s+)?homework$")]
    private static partial Regex HomeworkPattern();

    [GeneratedRegex(@"^when(?:'s|\s+is)\s+(?<name>[a-z]+?)(?:'s)?\s+birthday$|^how\s+old\s+(?:is|am)\s+(?<old>)(?<name>[a-z]+)$")]
    private static partial Regex BirthdayPattern();

    [GeneratedRegex(@"\b(bins?|bin day|rubbish|recycling) (day|go(es)? out|collect\w*)|\b(which|what|when).*\b(bins?|bin day|recycling)\b", RegexOptions.IgnoreCase)]
    private static partial Regex BinsPattern();
}
