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

        /// <summary>Ticked items on the shopping list go into home supplies (one each) and off the list.</summary>
        public IReadOnlyList<string> PutAway(string listId, string? memberId)
        {
            var put = new List<string>();
            foreach (var item in organiser.GetItems(listId).Where(i => i.Done))
            {
                var name = IngredientName(item.Text);
                var quantity = LeadingNumber(item.Text) ?? 1;
                inventory.Bought(name, quantity, null, memberId);
                organiser.RemoveItem(listId, item.Id);
                put.Add(name);
            }
            return put;
        }

        private static double? LeadingNumber(string text)
        {
            var m = NumberPattern().Match(text);
            return m.Success && double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && n is > 0 and <= 100 ? n : null;
        }

        [GeneratedRegex(@"^\s*(?:[\d½¼¾⅓⅔]+(?:[./]\d+)?\s*(?:-|to)?\s*[\d./]*\s*)?(?:(?:x|g|kg|grams?|ml|l|litres?|liters?|tbsp|tsp|tablespoons?|teaspoons?|cups?|tins?|cans?|packs?|packets?|jars?|bags?|bunch(?:es)?|cloves?|handfuls?|pinch(?:es)?|slices?|large|medium|small)\b\.?\s*)*(?:of\s+)?", RegexOptions.IgnoreCase)]
        private static partial Regex AmountPattern();

        [GeneratedRegex(@"^\s*(\d+(?:\.\d+)?)\s*(?:x\s+)?[A-Za-z]")]
        private static partial Regex NumberPattern();
    }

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

        api.MapGet("/meals/recipe", (string? meal, MealShopping meals) =>
            meal is not null && meals.RecipeFor(meal) is { } recipe ? Results.Ok(recipe) : Results.NoContent());

        api.MapPost("/lists/{id}/put-away", (string id, MemberAction request, OrganiserService organiser, MealShopping meals) =>
            organiser.ListExists(id) ? Results.Ok(new { put = meals.PutAway(id, request.MemberId) }) : Results.NotFound());
    }
}

public sealed record MealShoppingRequest(string? From, int? Days, string? MemberId);
