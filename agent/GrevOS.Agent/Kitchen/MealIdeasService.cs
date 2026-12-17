using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Organiser;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Kitchen;

/// <summary>When the screen works out tomorrow's dinner by itself, and whether the Dots say it.</summary>
public sealed record MealIdeasTime(bool On = true, string Time = "19:00", bool Announce = false)
{
    private const string Key = "mealIdeasTime";

    public static MealIdeasTime Read(HomeStore store)
    {
        try { return store.GetSetting(Key) is { } json ? JsonSerializer.Deserialize<MealIdeasTime>(json, JsonOptions.Default) ?? new() : new(); }
        catch (JsonException) { return new(); }
    }

    public static void Save(HomeStore store, MealIdeasTime time) => store.SetSetting(Key, JsonSerializer.Serialize(time, JsonOptions.Default));
}

/// <param name="RecipeId">One of the family's own; otherwise <paramref name="Link"/> is the page it's on.</param>
/// <param name="Uses">Food near its date that it uses up.</param>
/// <param name="Prep">What to do the evening before, if anything.</param>
public sealed record SuggestedMeal(string Title, string? RecipeId, string? Link, string? Site, string? Photo, string? Emoji, string? Time, int Have, int Of,
    IReadOnlyList<string> Missing, IReadOnlyList<string> Uses, IReadOnlyList<string> Defrost, string? Why, string? Prep);

/// <param name="State">"none", "working", "ready" or "failed".</param>
/// <param name="Planned">Tomorrow's dinner, when it's chosen already.</param>
/// <param name="ByAi">Local AI chose them; otherwise they're in order of what's in the house.</param>
public sealed record MealIdeasState(string State, string Day, string? Step = null, DateTimeOffset? Made = null, string? Like = null, PlannedMeal? Planned = null,
    IReadOnlyList<SuggestedMeal>? Ideas = null, string? Note = null, bool ByAi = false);

/// <summary>
/// Dinner for tomorrow from what's in the house: Local AI looks at the home supplies and what needs using up and says what to
/// look for, recipes are found (the family's own and other websites'), each is checked against what's really there, and the AI
/// picks three and says what to do tonight. Without Local AI it goes by what needs using up and what's there.
/// </summary>
public sealed partial class MealIdeasService(HomeStore store, MealShopping meals, InventoryService inventory, OrganiserService organiser, RecordsService records,
    RecipeFinder finder, AiAgentService ai, ChangeFeed feed, ILogger<MealIdeasService> logger)
{
    private const string Key = "mealIdeas";
    private const int MostSearches = 4, MostPages = 10, Choose = 3;
    private static readonly CultureInfo En = CultureInfo.InvariantCulture;
    private readonly Lock _gate = new();
    private MealIdeasState? _state;

    private static string Text(DateOnly day) => day.ToString("yyyy-MM-dd", En);

    /// <summary>What there is for tomorrow (the last answer, if it was for another day, has gone).</summary>
    public MealIdeasState Now(DateOnly today)
    {
        var day = today.AddDays(1);
        MealIdeasState? state;
        lock (_gate) state = _state ??= Saved();
        if (state is null || (state.Day != Text(day) && state.State != "working")) state = new MealIdeasState("none", Text(day));
        return state with { Planned = Planned(day, today) };
    }

    private PlannedMeal? Planned(DateOnly day, DateOnly today) => meals.Plan(day, 1, today).FirstOrDefault(m => m.Slot == "dinner");

    private MealIdeasState? Saved()
    {
        try { return store.GetSetting(Key) is { } json ? JsonSerializer.Deserialize<MealIdeasState>(json, JsonOptions.Default) : null; }
        catch (JsonException) { return null; }
    }

    private void Set(MealIdeasState state)
    {
        lock (_gate) _state = state;
        if (state.State is "ready") store.SetSetting(Key, JsonSerializer.Serialize(state with { Planned = null }, JsonOptions.Default));
        feed.Data.Add();
    }

    /// <summary>Starts looking, unless it is already. Like: anything they fancy ("something quick", "no fish").</summary>
    public void Start(DateOnly today, string? like)
    {
        var day = today.AddDays(1);
        lock (_gate)
        {
            if (_state?.State == "working") return;
            _state = new MealIdeasState("working", Text(day), "Looking at what’s in the house…", Like: like);
        }
        _ = Task.Run(async () =>
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(5));
            try { Set(await FindAsync(today, like, timeout.Token)); }
            catch (Exception ex)
            {
                logger.LogWarning("No meal ideas: {Message}", ex.Message);
                Set(new MealIdeasState("failed", Text(day), Like: like, Note: ex is OperationCanceledException ? "That took too long. Try again." : "Something went wrong. Try again."));
            }
        });
    }

    private void Step(DateOnly day, string? like, string step) { lock (_gate) _state = new MealIdeasState("working", Text(day), step, Like: like); }

    private sealed record Candidate(string Title, string? RecipeId, WebRecipe? Web, string? Photo, string? Emoji, string? Time, IReadOnlyList<MealNeed> Needs, IReadOnlyList<string> Uses, IReadOnlyList<string> Defrost)
    {
        public int Have => Needs.Count(n => n.State is "have" or "low");
        /// <summary>How good a choice it is by what's there: mostly how much of it there is, then what it uses up.</summary>
        public double Score => (double)Have / Needs.Count + 0.25 * Math.Min(2, Uses.Count) - (RecipeId is null ? 0.05 : 0);
    }

    internal async Task<MealIdeasState> FindAsync(DateOnly today, string? like, CancellationToken ct)
    {
        var day = today.AddDays(1);
        // Past its use-by date by then counts as run out, for the ideas and for what they say is in.
        var stock = inventory.List().Select(i => i.Expires is { } e && i.ExpiryKind == "use-by" && string.CompareOrdinal(e[..10], Text(day)) < 0 ? i with { Quantity = 0 } : i).ToList();
        var food = stock.Where(i => i.Quantity > 0 && Ingredients.IsFood(i)).ToList();
        if (food.Count == 0) return new MealIdeasState("ready", Text(day), Made: DateTimeOffset.UtcNow, Like: like, Ideas: [], Note: "There’s no food in Home supplies yet. Add what’s in the fridge, freezer and cupboards, and ideas will come from that.");
        var soon = inventory.Expiring(4, today).Where(i => food.Any(f => f.Id == i.Id)).ToList();
        var eaten = organiser.GetMeals(today.AddDays(-6), 9).Where(m => m.Day != Text(day)).Select(m => InventoryService.Normalise(m.Text)).ToHashSet();
        // The AI only sees what's in the house if it's allowed to.
        var asksAi = ai.Connection is { ShareHousehold: true, Type: "openai" or "ollama" };

        var searches = asksAi ? await SearchesAsync(food, soon, like, ct) : null;
        Step(day, like, "Looking for recipes…");
        searches ??= Plain(food, soon, like, today);
        var found = await Task.WhenAll(searches.Take(MostSearches).Select(s => finder.SearchAsync(s, ct)));
        // A few of each search, so one doesn't crowd the others out.
        var links = Enumerable.Range(0, 6).SelectMany(i => found.Select(f => f.Recipes.ElementAtOrDefault(i))).OfType<FoundRecipe>().Where(r => IsDinner(r.Title)).DistinctBy(r => r.Link).Take(MostPages).ToList();
        Step(day, like, "Checking them against what you have…");
        var read = (await Task.WhenAll(links.Select(l => finder.ReadAsync(l.Link, ct)))).Select(r => r.Recipe).OfType<WebRecipe>();

        Candidate Check(string title, string? id, WebRecipe? web, string? photo, string? emoji, string? time, IEnumerable<string> lines)
        {
            var needs = meals.Check(lines, stock);
            var items = needs.Where(n => n.State is not "unknown" and not "out").Select(n => Ingredients.Find(n.Name, food)).OfType<StockItem>().DistinctBy(i => i.Id).ToList();
            return new Candidate(title, id, web, photo, emoji, time, needs, [.. items.Where(i => soon.Any(s => s.Id == i.Id)).Select(i => i.Name)], [.. items.Where(i => i.Location == "freezer").Select(i => i.Name)]);
        }
        var candidates = records.List("recipe").Select(r => Check(r.Title, r.Id, null, r.Extra.GetValueOrDefault("photo"), r.Extra.GetValueOrDefault("emoji"), r.Extra.GetValueOrDefault("time"), MealShopping.Lines(r)))
            .Concat(read.Select(r => Check(r.Title, null, r, r.Photo, null, r.Time, r.Ingredients)))
            .Where(c => c.Needs.Count > 0 && c.Have > 0 && !eaten.Contains(InventoryService.Normalise(c.Title)))
            .DistinctBy(c => InventoryService.Normalise(c.Title)).OrderByDescending(c => c.Score).Take(12).ToList();
        if (candidates.Count == 0)
            return new MealIdeasState("ready", Text(day), Made: DateTimeOffset.UtcNow, Like: like, Ideas: [], Note: found.Any(f => f.Reached) ? "Nothing matched what’s in the house. Try again, or say what you fancy." : "The recipe websites didn’t answer. Check the internet and try again.");

        IReadOnlyList<(int Index, string? Why, string? Prep)>? chosen = null;
        if (asksAi)
        {
            Step(day, like, "Choosing the best ones…");
            chosen = await ChooseAsync(candidates, soon, like, ct);
        }
        var picks = chosen is { Count: > 0 } ? chosen : [.. candidates.Take(Choose).Select((_, i) => (i, (string?)null, (string?)null))];
        var ideas = picks.Select(p => (Pick: p, C: candidates[p.Index])).Select(x => new SuggestedMeal(x.C.Title, x.C.RecipeId, x.C.Web?.Link, x.C.Web?.Site, x.C.Photo, x.C.Emoji, x.C.Time, x.C.Have, x.C.Needs.Count,
            [.. x.C.Needs.Where(n => n.State is not "have" and not "low").Select(n => n.Name).Distinct()], x.C.Uses, x.C.Defrost, x.Pick.Why, x.Pick.Prep)).ToList();
        return new MealIdeasState("ready", Text(day), Made: DateTimeOffset.UtcNow, Like: like, Ideas: ideas, ByAi: chosen is { Count: > 0 });
    }

    /// <summary>Food websites have as many puddings, drinks and sides: those aren't dinner.</summary>
    internal static bool IsDinner(string title) => !NotDinner().IsMatch(title);

    [GeneratedRegex(@"\b(milkshakes?|smoothies?|cakes?|cupcakes?|cookies?|brownies?|muffins?|ice cream|puddings?|desserts?|dips?|mash(ed)?|cocktails?|drinks?|lemonade|jam|frosting|icing|fudge|scones?|trifle|cheesecake|biscuits?|flapjacks?|breakfast|overnight oats|porridge|dressing|seasoning|marinade|side dish)\b|^(?!.*\b(with|in)\b).*\b(sauce|gravy|bread)$", RegexOptions.IgnoreCase)]
    private static partial Regex NotDinner();

    /// <summary>What to search for without AI: what needs using up first, then the fridge and freezer, a different start each day.</summary>
    internal static List<string> Plain(IReadOnlyList<StockItem> food, IReadOnlyList<StockItem> soon, string? like, DateOnly today)
    {
        var rest = food.Where(i => i.Location is "fridge" or "freezer" && !Ingredients.Always(i.Name)).OrderBy(i => i.Name, StringComparer.OrdinalIgnoreCase).ToList();
        if (rest.Count == 0) rest = [.. food.OrderBy(i => i.Name, StringComparer.OrdinalIgnoreCase)];
        var from = rest.Count == 0 ? 0 : today.DayNumber * 3 % rest.Count;
        return [.. (string.IsNullOrWhiteSpace(like) ? Array.Empty<string>() : [like]).Concat(soon.Select(i => i.Name)).Concat(rest.Skip(from).Concat(rest.Take(from)).Select(i => i.Name)).Distinct(StringComparer.OrdinalIgnoreCase).Take(MostSearches)];
    }

    private async Task<string?> AskAsync(string instructions, string text, CancellationToken ct)
    {
        try { return await ai.ReadAsync(instructions, text, null, "", ct); }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidOperationException || ex is OperationCanceledException && !ct.IsCancellationRequested)
        {
            logger.LogInformation("Meal ideas without the AI: {Message}", ex.Message);
            return null;
        }
    }

    private async Task<List<string>?> SearchesAsync(IReadOnlyList<StockItem> food, IReadOnlyList<StockItem> soon, string? like, CancellationToken ct)
    {
        var text = new StringBuilder();
        text.Append("In the house: ").AppendLine(string.Join(", ", food.Take(120).Select(i => i.Location == "freezer" ? $"{i.Name} (frozen)" : i.Name)));
        if (soon.Count > 0) text.Append("Needs using up: ").AppendLine(string.Join(", ", soon.Take(12).Select(i => i.Name)));
        if (!string.IsNullOrWhiteSpace(like)) text.Append("They would like: ").AppendLine(like);
        return ParseSearches(await AskAsync("""
            You choose what to search for on recipe websites, to find a family's dinner for tomorrow from food they already have.
            Reply with only JSON: an array of exactly 4 strings. Each is a dinner of 2 to 4 words, such as "chicken fried rice" or "sausage pasta bake".
            Each must be mainly made of food on the "In the house" list. Use food that needs using up first. Make the 4 clearly different from each other.
            If they say what they would like, follow it. Never name a main ingredient that isn't on the list. No explanation.
            """, text.ToString(), ct));
    }

    internal static List<string>? ParseSearches(string? reply)
    {
        if (List(reply) is not { } doc) return null;
        using (doc)
        {
            var words = doc.RootElement.EnumerateArray().Where(e => e.ValueKind == JsonValueKind.String).Select(e => e.GetString()!.Trim()).Where(s => s.Length is >= 3 and <= 60).Distinct(StringComparer.OrdinalIgnoreCase).Take(MostSearches).ToList();
            return words.Count > 0 ? words : null;
        }
    }

    private async Task<IReadOnlyList<(int, string?, string?)>?> ChooseAsync(IReadOnlyList<Candidate> candidates, IReadOnlyList<StockItem> soon, string? like, CancellationToken ct)
    {
        var text = new StringBuilder();
        if (!string.IsNullOrWhiteSpace(like)) text.Append("They would like: ").AppendLine(like);
        if (soon.Count > 0) text.Append("Needs using up: ").AppendLine(string.Join(", ", soon.Take(12).Select(i => i.Name)));
        for (var i = 0; i < candidates.Count; i++)
        {
            var c = candidates[i];
            var missing = c.Needs.Where(n => n.State is not "have" and not "low").Select(n => n.Name).Distinct().Take(8).ToList();
            text.Append(En, $"{i + 1}. {c.Title}. Has {c.Have} of {c.Needs.Count} ingredients.");
            if (missing.Count > 0) text.Append(" Missing: ").Append(string.Join(", ", missing)).Append('.');
            if (c.Uses.Count > 0) text.Append(" Uses up: ").Append(string.Join(", ", c.Uses)).Append('.');
            if (c.Defrost.Count > 0) text.Append(" Frozen: ").Append(string.Join(", ", c.Defrost)).Append('.');
            if (c.Time is { } time) text.Append(" Takes ").Append(time).Append('.');
            text.AppendLine();
        }
        return ParseChoice(await AskAsync("""
            You choose a family's dinner for tomorrow from a numbered list of real recipes that were checked against what's in their house.
            Reply with only JSON: an array of exactly 3 objects with "n" (the recipe's number on the list), "why" (one reason, 12 words at most) and "prep"
            (one thing worth doing tonight to make tomorrow easier, 14 words at most, or "" if there's nothing).
            Choose proper main meals: never a pudding, cake, drink, sauce or side dish. Put the best first: most of it in the house, uses up food near its date, and what they would like.
            Choose 3 different kinds of meal. Say only things that are on the list about a recipe. Never mention an ingredient that isn't in it. British English. No explanation.
            """, text.ToString(), ct), candidates.Count);
    }

    /// <summary>The recipes it chose (from 0), with one that isn't on the list or is there twice left out.</summary>
    internal static List<(int Index, string? Why, string? Prep)>? ParseChoice(string? reply, int count)
    {
        if (List(reply) is not { } doc) return null;
        using (doc)
        {
            var chosen = new List<(int, string?, string?)>();
            foreach (var e in doc.RootElement.EnumerateArray())
            {
                if (e.ValueKind != JsonValueKind.Object || !e.TryGetProperty("n", out var n)) continue;
                if (!(n.ValueKind == JsonValueKind.Number ? n.TryGetInt32(out var number) : int.TryParse(n.ToString(), NumberStyles.Integer, En, out number))) continue;
                if (number < 1 || number > count || chosen.Any(c => c.Item1 == number - 1)) continue;
                string? Said(string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.GetString()!.Trim() is { Length: > 0 and <= 160 } s ? s : null;
                chosen.Add((number - 1, Said("why"), Said("prep")));
                if (chosen.Count == Choose) break;
            }
            return chosen;
        }
    }

    private static JsonDocument? List(string? reply)
    {
        if (reply is null) return null;
        var (from, to) = (reply.IndexOf('['), reply.LastIndexOf(']'));
        if (from < 0 || to <= from) return null;
        try { return JsonDocument.Parse(reply[from..(to + 1)]); } catch (JsonException) { return null; }
    }
}
