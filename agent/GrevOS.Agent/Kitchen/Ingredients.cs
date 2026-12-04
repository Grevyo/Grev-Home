using System.Globalization;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Kitchen;

/// <summary>Reads recipes' ingredient lines ("2 x 400g tins chopped tomatoes"), and finds them in home supplies.</summary>
public static partial class Ingredients
{
    /// <summary>One line without its amount or how it's prepared: "1 large onion, finely chopped" → "Onion".</summary>
    public static string Name(string line)
    {
        var text = AmountPattern().Replace(Brackets().Replace(line.Trim().TrimStart('-', '•', '*', ' '), " "), "");
        text = EndPattern().Split(text.Trim())[0];
        text = Spaces().Replace(PreparedPattern().Replace(text, ""), " ").Trim(' ', '.', ':', '-', '/');
        return text.Length == 0 ? line.Trim() : char.ToUpperInvariant(text[0]) + text[1..];
    }

    /// <summary>How much a line says, counted as the item is: "2 tins of tomatoes" is 2, and "0.5kg mince" is 500 of something kept in g. 0 when they don't match.</summary>
    public static double Amount(string line, string unit)
    {
        if (NumberPattern().Match(line) is not { Success: true } m || !double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var n)) return 0;
        var (said, kept) = (m.Groups[2].Value.ToLowerInvariant(), unit.Trim().ToLowerInvariant());
        if (Measure(said) is { } from) return Measure(kept) is { } to && from.Kind == to.Kind ? Math.Round(n * from.Size / to.Size, 3) : 0;
        if (said.Length > 0) return said == kept ? n : 0;
        return Measure(kept) is not null || n > 100 || PartPattern().IsMatch(line) ? 0 : n;
    }

    /// <summary>The unit something new is kept in: what the line weighs or measures it in.</summary>
    public static string Unit(string line) =>
        NumberPattern().Match(line) is { Success: true } m && Measure(m.Groups[2].Value.ToLowerInvariant()) is { Kind: var kind } && !m.Groups[2].Value.StartsWith('t') ? kind : "";

    private static (string Kind, double Size)? Measure(string unit) => unit switch
    {
        "g" or "gram" or "grams" => ("g", 1),
        "kg" => ("g", 1000),
        "ml" => ("ml", 1),
        "l" or "litre" or "litres" or "liter" or "liters" => ("ml", 1000),
        "tbsp" or "tablespoon" or "tablespoons" => ("ml", 15),
        "tsp" or "teaspoon" or "teaspoons" => ("ml", 5),
        _ => null,
    };

    /// <summary>Always there, so never missing.</summary>
    public static bool Always(string name) => Words(name) is var words && words.Count > 0 && words.All(w => w is "water" or "salt" or "pepper" or "black" or "white" or "sea" or "table" or "and" or "&" or "boiling" or "hot" or "cold" or "ground" or "seasoning")
        && words.Any(w => w is "water" or "salt" or "seasoning" || (w == "pepper" && !words.Contains("red")));

    public static readonly string[] NotFood = ["toiletries", "baby", "cleaning", "laundry", "medicine", "pets"];
    public static bool IsFood(StockItem item) => !NotFood.Contains(item.Location);

    /// <summary>Words that say how it comes, not what it is.</summary>
    private static readonly HashSet<string> HowItComes = ["tinned", "tin", "can", "canned", "jar", "pack", "chopped", "diced", "sliced", "grated", "fresh", "dried", "frozen", "large", "small", "medium", "big", "organic", "free", "range", "free-range", "ripe", "whole", "good", "quality", "raw", "cooked", "unsalted", "salted", "and"];
    /// <summary>Words that make it something else: coconut milk isn't milk, and chicken stock isn't chicken.</summary>
    private static readonly HashSet<string> SomethingElse = ["coconut", "almond", "soya", "soy", "oat", "peanut", "condensed", "evaporated", "stock", "gravy", "sauce", "powder", "powdered", "paste", "puree", "purée", "ketchup", "vinegar", "oil", "juice", "zest", "cube", "seed",
        "bean", "noodle", "soup", "nugget", "finger", "pie", "cake", "pizza", "crumble", "curry", "bread", "crisp", "waffle", "ice", "spring", "sweet", "cottage", "cream", "butter", "biscuit", "flake", "syrup", "wrap", "cereal", "essence", "extract", "spray"];

    private static List<string> Words(string name) => InventoryService.Normalise(name).Split([' ', ','], StringSplitOptions.RemoveEmptyEntries)
        .Select(w => InventoryService.Normalise(w) switch { "" => w, "minced" => "mince", "zucchini" => "courgette", "eggplant" => "aubergine", "cilantro" => "coriander", "yogurt" => "yoghurt", var other => other }).ToList();

    /// <summary>The food in home supplies that an ingredient is, as "Milk" is for "semi-skimmed milk".</summary>
    public static StockItem? Find(string name, IEnumerable<StockItem> stock)
    {
        var wanted = Words(name).Where(w => !HowItComes.Contains(w)).ToHashSet();
        if (wanted.Count == 0) return null;
        return stock.Where(IsFood)
            .Select(item => (Item: item, Words: Words(item.Name).Where(w => !HowItComes.Contains(w)).ToHashSet()))
            .Where(i => i.Words.Count > 0 && (i.Words.IsSubsetOf(wanted) || wanted.IsSubsetOf(i.Words)))
            .Select(i => (i.Item, Apart: i.Words.Count > wanted.Count ? i.Words.Except(wanted).ToList() : wanted.Except(i.Words).ToList()))
            .Where(i => !i.Apart.Any(SomethingElse.Contains))
            .OrderBy(i => i.Item.Quantity <= 0).ThenBy(i => i.Apart.Count).Select(i => i.Item).FirstOrDefault();
    }

    private const string Units = "g|kg|grams?|ml|l|litres?|liters?|tbsps?|tsps?|tablespoons?|teaspoons?|cups?|cloves?|handfuls?|pinch(?:es)?|slices?";

    [GeneratedRegex(@"\([^()]*\)|[()]")]
    private static partial Regex Brackets();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"^(?:[\s/+–-]*(?:[\d½¼¾⅓⅔⅛⅜⅝⅞]+(?:[.,]\d+)?|(?:x|" + Units + @"|oz|ounces?|lbs?|pounds?|pints?|fl|cm|inch|tins?|cans?|cartons?|tubs?|packs?|packets?|jars?|bags?|bottles?|bunch(?:es)?|sticks?|stalks?|ribs?|sprigs?|rashers?|knobs?|drizzles?|splash(?:es)?|each|heaped|level|generous|about|around|approx|to|an?|large|medium|small|of)\b\.?))+\s*", RegexOptions.IgnoreCase)]
    private static partial Regex AmountPattern();

    [GeneratedRegex(@",|;|\s(?:or|plus|to taste|to serve|for (?:the|frying|dusting|greasing|brushing|serving|drizzling|garnish|cooking)|cut into)\b", RegexOptions.IgnoreCase)]
    private static partial Regex EndPattern();

    [GeneratedRegex(@"\b(?:(?:finely|roughly|freshly|thinly|coarsely|thickly|lightly)[\s-]+\w+|diced|grated|crushed|peeled|boneless|skinless|melted|softened|lean)\b", RegexOptions.IgnoreCase)]
    private static partial Regex PreparedPattern();

    [GeneratedRegex(@"^[\s•*-]*(\d+(?:\.\d+)?)(?![\d/.½¼¾⅓⅔])\s*(?:(" + Units + @")\b)?", RegexOptions.IgnoreCase)]
    private static partial Regex NumberPattern();

    /// <summary>"2 garlic cloves" isn't two garlics.</summary>
    [GeneratedRegex(@"\b(?:cloves?|sticks?|slices?|sprigs?|leaves|leaf|stalks?|rashers?)\b", RegexOptions.IgnoreCase)]
    private static partial Regex PartPattern();
}
