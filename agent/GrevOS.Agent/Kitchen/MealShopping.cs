using System.Globalization;
using System.Text.RegularExpressions;
using GrevOS.Agent.Family;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Kitchen
{
    /// <summary>
    /// Joins up meals, recipes, the shopping list and home supplies: the week's planned meals put their recipes'
    /// ingredients on the shopping list (leaving out what is already in the house), and ticked shopping is put away
    /// into home supplies.
    /// </summary>
    public sealed partial class MealShopping(OrganiserService organiser, RecordsService records, InventoryService inventory)
    {
        /// <summary>The recipe a planned meal names ("Spag bol" finds the recipe "Spag bol"), or null.</summary>
        public FamilyRecord? RecipeFor(string meal)
        {
            var wanted = InventoryService.Normalise(meal);
            if (wanted.Length == 0) return null;
            var recipes = records.List("recipe");
            return recipes.FirstOrDefault(r => InventoryService.Normalise(r.Title) == wanted)
                   ?? recipes.FirstOrDefault(r => wanted.Contains(InventoryService.Normalise(r.Title), StringComparison.Ordinal) && r.Title.Length >= 4);
        }

        /// <summary>One ingredient line without the amount: "2 tins of chopped tomatoes" → "chopped tomatoes".</summary>
        public static string IngredientName(string line)
        {
            var text = line.Trim().TrimStart('-', '•', '*', ' ');
            text = AmountPattern().Replace(text, "");
            text = text.Split(',', '(')[0].Trim();
            return text.Length == 0 ? line.Trim() : char.ToUpperInvariant(text[0]) + text[1..];
        }

        public static IEnumerable<string> Ingredients(FamilyRecord recipe) =>
            (recipe.Body ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(l => l.Length > 0 && !l.EndsWith(':'));

        /// <summary>
        /// What needs to come out of the freezer for a meal: its recipe's ingredients that are in the freezer, or the
        /// meal itself when it's a frozen one ("Lasagne" in the freezer).
        /// </summary>
        public IReadOnlyList<StockItem> ToDefrost(string meal)
        {
            var names = RecipeFor(meal) is { } recipe ? Ingredients(recipe).Select(IngredientName) : [meal];
            return names.Select(inventory.Find)
                .OfType<StockItem>()
                .Where(i => i.Location == "freezer" && i.Quantity > 0)
                .DistinctBy(i => i.Id).ToList();
        }

        /// <summary>
        /// Adds the ingredients of the planned meals' recipes to the shopping list. Things in home supplies (with some
        /// left) are left off. Returns what was added, what the house already has, and meals that have no recipe.
        /// </summary>
        public MealShoppingResult AddWeek(DateOnly from, int days, string? memberId)
        {
            var added = new List<string>();
            var have = new List<string>();
            var noRecipe = new List<string>();
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var meal in organiser.GetMeals(from, days))
            {
                if (RecipeFor(meal.Text) is not { } recipe)
                {
                    if (!noRecipe.Contains(meal.Text, StringComparer.OrdinalIgnoreCase)) noRecipe.Add(meal.Text);
                    continue;
                }
                foreach (var line in Ingredients(recipe))
                {
                    var name = IngredientName(line);
                    if (!seen.Add(InventoryService.Normalise(name))) continue;
                    if (inventory.Find(name) is { Quantity: > 0 } item && !(item.Min is { } min && item.Quantity <= min))
                    {
                        have.Add(item.Name);
                        continue;
                    }
                    if (organiser.AddToListByName(null, name, memberId).Added) added.Add(name);
                }
            }
            return new MealShoppingResult(added, have, noRecipe);
        }

        /// <summary>
        /// "What can we make?": recipes ranked by how much of them is in the house, with ones that use up food near
        /// its date first.
        /// </summary>
        public IReadOnlyList<MealIdea> Ideas(DateOnly today)
        {
            var soon = inventory.Expiring(3, today).Select(i => InventoryService.Normalise(i.Name)).ToHashSet();
            var ideas = new List<MealIdea>();
            foreach (var recipe in records.List("recipe"))
            {
                var names = Ingredients(recipe).Select(IngredientName).ToList();
                if (names.Count == 0) continue;
                var have = new List<string>();
                var missing = new List<string>();
                var usesUp = new List<string>();
                foreach (var name in names)
                {
                    if (inventory.Find(name) is { Quantity: > 0 } item)
                    {
                        have.Add(name);
                        if (soon.Contains(InventoryService.Normalise(item.Name))) usesUp.Add(item.Name);
                    }
                    else missing.Add(name);
                }
                ideas.Add(new MealIdea(recipe.Id, recipe.Title, recipe.Extra.GetValueOrDefault("emoji"), have.Count, names.Count, missing, usesUp));
            }
            return ideas.OrderByDescending(i => i.UsesUp.Count > 0).ThenByDescending(i => (double)i.Have / i.Of).ThenBy(i => i.Missing.Count).ToList();
        }

        /// <summary>Fills the empty dinners in a week with family recipes, without repeating one if it can help it.</summary>
        public IReadOnlyList<MealEntry> FillWeek(DateOnly from, string slot)
        {
            var recipes = records.List("recipe").Select(r => r.Title).ToList();
            if (recipes.Count == 0) return [];
            var planned = organiser.GetMeals(from, 7);
            var used = planned.Select(m => m.Text).ToHashSet(StringComparer.OrdinalIgnoreCase);
            // Leave out what was eaten last week, too.
            foreach (var m in organiser.GetMeals(from.AddDays(-7), 7)) used.Add(m.Text);
            var pool = recipes.Where(r => !used.Contains(r)).OrderBy(_ => Random.Shared.Next()).ToList();
            var added = new List<MealEntry>();
            for (var i = 0; i < 7; i++)
            {
                var day = from.AddDays(i);
                if (planned.Any(m => m.Day == day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) && m.Slot == slot)) continue;
                if (pool.Count == 0) pool = recipes.OrderBy(_ => Random.Shared.Next()).ToList();
                var pick = pool[0];
                pool.RemoveAt(0);
                organiser.SetMeal(day, slot, pick);
                added.Add(new MealEntry(day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), slot, pick));
            }
            return added;
        }

        /// <summary>A recipe's ingredients, with what's in the house and how much is probably left after making it.</summary>
        public IReadOnlyList<MadeIngredient> Making(FamilyRecord recipe) => Ingredients(recipe)
            .Select(line => (Line: line, Name: IngredientName(line), Item: inventory.Find(IngredientName(line))))
            .GroupBy(i => i.Item?.Id ?? i.Name) // a recipe can use the same thing twice
            .Select(same => same.First() is { Item: { } item }
                ? new MadeIngredient(item.Name, item.Id, item.Quantity, item.Unit, Math.Max(0, Math.Round(item.Quantity - same.Sum(i => Amount(i.Line, item.Unit)), 3)))
                : new MadeIngredient(same.First().Name, null, 0, "", 0)).ToList();

        /// <summary>After making a meal: saves what's left, and puts what's used up on the shopping list. Returns what went on it.</summary>
        public IReadOnlyList<string> Made(IEnumerable<MadeLeft> left, IEnumerable<string> gone, string? memberId)
        {
            var added = new List<string>();
            foreach (var (id, quantity) in left)
            {
                if (id is null || inventory.Get(id) is not { } item) continue;
                var change = quantity - item.Quantity;
                if (quantity > 0 && Math.Abs(change) < 1e-9) continue;
                if (inventory.Adjust(item.Id, change, quantity <= 0 ? "out" : change < 0 ? "used" : "counted", memberId).AddedToShopping) added.Add(item.Name);
            }
            added.AddRange(gone.Where(name => organiser.AddToListByName(null, name, memberId).Added));
            return added;
        }

        /// <summary>Puts several things away at once: "Milk, 6 eggs, bread".</summary>
        public IReadOnlyList<string> AddSeveral(IEnumerable<string> things, string? location, string? memberId) =>
            things.Select(t => inventory.Bought(IngredientName(t), Counted(t), location, memberId).Name).ToList();

        /// <summary>Ticked items on the shopping list go into home supplies (one each) and off the list.</summary>
        public IReadOnlyList<string> PutAway(string listId, string? memberId)
        {
            var put = new List<string>();
            foreach (var item in organiser.GetItems(listId).Where(i => i.Done))
            {
                var name = IngredientName(item.Text);
                inventory.Bought(name, Counted(item.Text), null, memberId);
                organiser.RemoveItem(listId, item.Id);
                put.Add(name);
            }
            return put;
        }

        private static double Counted(string text) => Amount(text, "") is > 0 and var n ? n : 1;

        /// <summary>How much a line says, counted as the item is: "2 tins of tomatoes" is 2, and "500g mince" is 500 of something kept in g. 0 when they don't match.</summary>
        public static double Amount(string line, string unit)
        {
            if (NumberPattern().Match(line) is not { Success: true } m || !double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var n)) return 0;
            static string Short(string u) => u.ToLowerInvariant() switch { "gram" or "grams" => "g", "litre" or "litres" or "liter" or "liters" => "l", var other => other };
            var (said, kept) = (Short(m.Groups[2].Value), Short(unit.Trim()));
            if (said.Length > 0) return said == kept ? n : 0;
            return kept is "g" or "kg" or "ml" or "l" || n > 100 ? 0 : n;
        }

        [GeneratedRegex(@"^\s*(?:[\d½¼¾⅓⅔]+(?:[./]\d+)?\s*(?:-|to)?\s*[\d./]*\s*)?(?:(?:x|g|kg|grams?|ml|l|litres?|liters?|tbsp|tsp|tablespoons?|teaspoons?|cups?|tins?|cans?|packs?|packets?|jars?|bags?|bunch(?:es)?|cloves?|handfuls?|pinch(?:es)?|slices?|large|medium|small)\b\.?\s*)*(?:of\s+)?", RegexOptions.IgnoreCase)]
        private static partial Regex AmountPattern();

        [GeneratedRegex(@"^[\s•*-]*(\d+(?:\.\d+)?)(?![\d/.])\s*(?:(g|kg|grams?|ml|l|litres?|liters?|tbsp|tsp|tablespoons?|teaspoons?|cups?|cloves?|handfuls?|pinch(?:es)?|slices?)\b)?", RegexOptions.IgnoreCase)]
        private static partial Regex NumberPattern();
    }

    /// <param name="ItemId">Null when it isn't in home supplies.</param>
    public sealed record MadeIngredient(string Name, string? ItemId, double Quantity, string Unit, double Left);

    public sealed record MadeLeft(string? ItemId, double Left);

    public sealed record MealIdea(string Id, string Title, string? Emoji, int Have, int Of, IReadOnlyList<string> Missing, IReadOnlyList<string> UsesUp);

    public sealed record MealShoppingResult(IReadOnlyList<string> Added, IReadOnlyList<string> Have, IReadOnlyList<string> NoRecipe);
}

public static partial class AgentHost
{
    private static void MapMealShoppingApi(RouteGroupBuilder api)
    {
        api.MapPost("/meals/shopping", (MealShoppingRequest request, MealShopping meals) =>
        {
            if (!DateOnly.TryParseExact(request.From, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var from)) return Problem("Choose the week.");
            return Results.Ok(meals.AddWeek(from, Math.Clamp(request.Days ?? 7, 1, 14), request.MemberId));
        });

        api.MapGet("/meals/ideas", (MealShopping meals) => Results.Ok(meals.Ideas(DateOnly.FromDateTime(DateTime.Now))));

        api.MapPost("/meals/fill", (MealFillRequest request, MealShopping meals) =>
        {
            if (!DateOnly.TryParseExact(request.From, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var from)) return Problem("Choose the week.");
            var slot = request.Slot ?? "dinner";
            if (!OrganiserService.MealSlots.Contains(slot)) return Problem("Choose breakfast, lunch or dinner.");
            return Results.Ok(new { added = meals.FillWeek(from, slot) });
        });

        // Made a recipe: what's left of everything in it, and what's used up.
        api.MapGet("/meals/made/{recipeId}", (string recipeId, MealShopping meals, RecordsService records) =>
            records.List("recipe").FirstOrDefault(r => r.Id == recipeId) is { } recipe ? Results.Ok(meals.Making(recipe)) : Results.NotFound());

        api.MapPost("/meals/made", (MadeRequest request, MealShopping meals) =>
        {
            var (left, gone) = (request.Left ?? [], request.Gone ?? []);
            if (left.Length + gone.Length > 100 || left.Any(l => l is null || l.Left is not (>= 0 and <= 100000)) || gone.Any(g => string.IsNullOrWhiteSpace(g) || g.Length > 120))
                return Problem("The amounts aren't right.");
            return Results.Ok(new { added = meals.Made(left, gone, request.MemberId) });
        });

        api.MapPost("/inventory/several", (SeveralRequest request, MealShopping meals) =>
        {
            var things = (request.Text ?? "").Split([',', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (things.Length is 0 or > 40 || things.Any(t => t.Length > 60)) return Problem("Type what you have, with commas in between.");
            if (request.Location is { Length: > 30 }) return Problem("Choose where it is kept.");
            return Results.Ok(new { added = meals.AddSeveral(things, EmptyToNull(request.Location?.Trim().ToLowerInvariant()), request.MemberId) });
        });

        api.MapGet("/meals/recipe", (string? meal, MealShopping meals) =>
            meal is not null && meals.RecipeFor(meal) is { } recipe ? Results.Ok(recipe) : Results.NoContent());
    }
}

public sealed record MadeRequest(MadeLeft[]? Left, string[]? Gone, string? MemberId);
public sealed record SeveralRequest(string? Text, string? Location, string? MemberId);
public sealed record MealFillRequest(string? From, string? Slot);
public sealed record MealShoppingRequest(string? From, int? Days, string? MemberId);
