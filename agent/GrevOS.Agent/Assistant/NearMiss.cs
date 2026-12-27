using System.Collections.Concurrent;
using System.Text;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Assistant;

/// <summary>Something that was probably misheard: it matches nothing here, but sounds like one thing that is.</summary>
/// <param name="Heard">The words as they were heard, as they are in the request.</param>
/// <param name="Meant">What to put in their place.</param>
/// <param name="Ask">What to call it in the question.</param>
/// <param name="Adding">It would be something new: a "no" means what was heard was right.</param>
public sealed record Misheard(string Heard, string Meant, string Ask, bool Adding = false);

/// <summary>
/// "Did you mean eggs?": finds the one thing a misheard name sounds like, and understands the answer. Nothing is ever
/// changed on a guess: it's asked first, and only a yes does it.
/// </summary>
public sealed partial class NearMiss
{
    private static readonly TimeSpan AnswerWithin = TimeSpan.FromMinutes(5);
    private readonly ConcurrentDictionary<(string Said, string Question), (IReadOnlyList<Misheard> Near, DateTimeOffset Until)> _asked = new();

    /// <summary>The question to ask, kept until it's answered. Null when the misheard words aren't in the request, so a yes couldn't put them right.</summary>
    public string? Question(string said, IReadOnlyList<Misheard> near)
    {
        if (near.Count == 0 || near.Any(n => !In(n.Heard).IsMatch(Plain(said)))) return null;
        var names = near.Select(n => n.Ask).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        var question = $"Did you mean {(names.Count == 1 ? names[0] : string.Join(", ", names.Take(names.Count - 1)) + " and " + names[^1])}?";
        var now = DateTimeOffset.UtcNow;
        foreach (var old in _asked.Where(a => a.Value.Until < now)) _asked.TryRemove(old.Key, out _);
        _asked[(said.Trim(), question)] = (near, now + AnswerWithin);
        return question;
    }

    /// <summary>What an answer to the question asks for. Null when there was no question, or this doesn't answer it.</summary>
    /// <returns>The request put right (Sure: don't ask about it again), or no request when it's to be left alone.</returns>
    public (string? Request, bool Sure)? Answer(string answer, IReadOnlyList<AiMessage> history)
    {
        if (history.Count < 2 || history[^1].Role != "assistant" || history[^2].Role != "user") return null;
        var key = (history[^2].Content.Trim(), history[^1].Content.Trim());
        if (!_asked.TryGetValue(key, out var asked) || asked.Until < DateTimeOffset.UtcNow) return null;
        var said = Plain(answer).Trim().TrimEnd('.', '!', '?').ToLowerInvariant();
        var bare = YesPattern().Replace(said, "").Trim();
        var yes = said.Length > 0 && (bare.Length == 0 || asked.Near.Count == 1 && new[] { asked.Near[0].Ask, asked.Near[0].Meant, TakePattern().Replace(asked.Near[0].Meant, "") }.Any(name => Same(bare, name)));
        var instead = InsteadPattern().Match(said);
        if (!yes && !instead.Success && !NoPattern().IsMatch(said)) return null;
        _asked.TryRemove(key, out _);
        if (yes) return (asked.Near.Aggregate(Plain(key.Item1), (text, n) => In(n.Heard).Replace(text, _ => n.Meant, 1)), true);
        if (instead.Success && asked.Near.Count == 1)
        {
            // "No, I said bacon": bacon, in place of what was heard. "Tea cakes" heard for "take eggs" keeps its "take".
            var (near, right) = (asked.Near[0], instead.Groups["what"].Value);
            var meant = TakePattern().IsMatch(near.Meant) && !TakePattern().IsMatch(near.Heard) ? "take " + right : right;
            return (In(near.Heard).Replace(Plain(key.Item1), _ => meant, 1), false);
        }
        return asked.Near.All(n => n.Adding) && !instead.Success ? (key.Item1, true) : (null, true);
    }

    private static bool Same(string a, string b) => Kitchen.InventoryService.Normalise(a) == Kitchen.InventoryService.Normalise(b);
    private static string Plain(string s) => s.Replace('’', '\'');
    private static Regex In(string heard) => new($@"(?<!\w){Regex.Escape(Plain(heard))}(?!\w)", RegexOptions.IgnoreCase);

    /// <summary>
    /// The one name that sounds like what was heard. Null when none does, or two are as close: it isn't a guessing game.
    /// </summary>
    /// <param name="parts">A few words of a longer name will do ("melk" for "Semi-skimmed milk").</param>
    /// <param name="strict">Only when it sounds the same ("pastor" for "pasta"), not just a letter or two different.</param>
    public static string? Closest(string heard, IEnumerable<string> names, bool parts = true, bool strict = false)
    {
        var wanted = Kitchen.InventoryService.Normalise(heard);
        if (Letters(wanted).Length < 3) return null;
        var ranked = names.Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(name => (Name: name, Score: Phrases(name, wanted, parts).Select(p => Score(wanted, p, strict)).Append(Score(heard, name, strict)).Min())) // as said too: "egs" and "eggs" aren't alike once they're singular
            .Where(x => x.Score is not null).OrderBy(x => x.Score).ToList();
        return ranked.Count > 0 && (ranked.Count == 1 || ranked[1].Score > ranked[0].Score) ? ranked[0].Name : null;
    }

    private static IEnumerable<string> Phrases(string name, string wanted, bool parts)
    {
        var plain = Kitchen.InventoryService.Normalise(name);
        yield return plain;
        if (!parts) yield break;
        var words = plain.Split([' ', '-'], StringSplitOptions.RemoveEmptyEntries);
        var n = wanted.Count(c => c == ' ') + 1;
        for (var i = 0; n < words.Length && i + n <= words.Length; i++)
        {
            var phrase = string.Join(' ', words.Skip(i).Take(n));
            if (phrase != wanted && Letters(phrase).Length >= 4) yield return phrase; // the very same word was looked for already
        }
    }

    /// <summary>How far apart two names are, or null when they don't sound alike.</summary>
    private static int? Score(string a, string b, bool strict)
    {
        string x = Letters(a), y = Letters(b), sx = Sound(a), sy = Sound(b);
        if (x.Length < 3 || y.Length < 3) return null;
        var letters = Distance(x, y);
        string cx = sx.Replace("a", ""), cy = sy.Replace("a", "");
        // The same sounds in the same order, whatever the spelling; or all but a vowel. Short names have to look alike as well.
        var half = Math.Max(x.Length, y.Length) / 2;
        if (cx.Length >= 2 && cx == cy && (sx == sy ? cx.Length > 2 || letters <= half : Distance(sx, sy) == 1 && letters <= (cx.Length > 2 ? half : 2))) return letters;
        var allowed = Math.Min(x.Length, y.Length) switch { < 4 => 0, < 6 => 1, < 9 => 2, _ => 3 };
        return !strict && letters <= allowed ? letters + 1 : null;
    }

    private static string Letters(string s) => new([.. s.ToLowerInvariant().Where(char.IsLetterOrDigit)]);

    /// <summary>
    /// Roughly how a name sounds here, so what's easily confused is the same: "take eggs" and "tea cakes", "pasta" and
    /// "pastor". Any vowels are "a"; b/p, d/t, g/k, f/v and s/z are one sound each; an r is only heard before a vowel.
    /// </summary>
    internal static string Sound(string s)
    {
        var t = Letters(s).Replace("ph", "f").Replace("ck", "k").Replace("sh", "s").Replace("ch", "s").Replace("th", "t").Replace("wh", "w").Replace("gh", "").Replace("x", "ks").Replace("qu", "kw");
        var sound = new StringBuilder();
        for (var i = 0; i < t.Length; i++)
        {
            var next = i + 1 < t.Length ? t[i + 1] : ' ';
            if (i > 0 && t[i] == t[i - 1]) continue;
            var vowelNext = "aeiouy".Contains(next);
            char? c = t[i] switch
            {
                'e' when next == ' ' && i > 1 => null,
                'a' or 'e' or 'i' or 'o' or 'u' => 'a',
                'y' => i == 0 ? 'y' : 'a',
                'w' => i == 0 || !"aeiou".Contains(t[i - 1]) ? 'w' : null,
                'h' => null,
                'r' => vowelNext ? 'r' : null,
                'b' => 'p', 'd' => 't', 'g' or 'q' => 'k', 'v' => 'f', 'z' or 'j' => 's',
                'c' => next is 'e' or 'i' or 'y' ? 's' : 'k',
                var other => other,
            };
            if (c is { } heard && !(heard == 'a' && sound.Length > 0 && sound[^1] == 'a')) sound.Append(heard);
        }
        return sound.ToString();
    }

    /// <summary>How many letters to change, add or take away to turn one word into the other.</summary>
    internal static int Distance(string a, string b)
    {
        var row = Enumerable.Range(0, b.Length + 1).ToArray();
        for (var i = 1; i <= a.Length; i++)
        {
            var previous = row[0];
            row[0] = i;
            for (var j = 1; j <= b.Length; j++)
            {
                var kept = row[j];
                row[j] = Math.Min(Math.Min(row[j] + 1, row[j - 1] + 1), previous + (a[i - 1] == b[j - 1] ? 0 : 1));
                previous = kept;
            }
        }
        return row[b.Length];
    }

    /// <summary>Things people really do buy or ask about that can sound like something else they keep: these are never queried.</summary>
    public static bool Everyday(string item) => Kitchen.InventoryService.Normalise(item).Split([' ', '-'], StringSplitOptions.RemoveEmptyEntries).Any(Bought.Contains);

    private static readonly HashSet<string> Bought = [.. """
        apple avocado bacon bagel baguette banana basil batter battery bean beef beer beetroot berry bin biscuit bleach bread broccoli bulb bun burger butter
        cabbage cake candle carrot cat cauliflower celery cereal cheese cherry chicken chilli chip chocolate cider cloth coconut cod coffee coke cola coriander corn
        cottage courgette couscous cracker cream crisp crumpet cucumber curry custard dog duck egg fish flour flower foil fruit garlic gin ginger glue grape gravy ham honey hummus
        ice jam jelly juice kale ketchup kiwi lager lamb leek lemon lemonade lettuce lime mango margarine marmalade marmite mayo mayonnaise mayonaise meat milk mince mint muffin
        mushroom mustard naan nappy noodle nut oat oil olive onion orange pancake paper parsley parsnip pasta paste pastry pea peach peanut pear pepper pesto pickle pie
        pineapple pitta pizza plaster plum popcorn pork porridge potato prawn quiche raisin rasher rice roll rum salad salami salmon salsa salt sauce sausage scone shampoo soap soup spaghetti
        spinach sponge spray squash steak strawberry stuffing sugar sweet sweetcorn syrup tablet tea teacake tin tissue toast tofu tomato toothbrush toothpaste tuna turkey vinegar vodka waffle
        washing water wine wipe wrap yeast yoghurt yogurt
        chickpea duster letter message plan post visitor
        """.Split([' ', '\n', '\r'], StringSplitOptions.RemoveEmptyEntries)];

    [GeneratedRegex(@"^(?:(?:yes|yeah|yep|yup|yea|aye|ok|okay|sure|correct|right|exactly|please|i\s+did|i\s+do|i\s+meant|(?:that's|thats)\s+(?:right|it|the\s+one)|it\s+is|do\s+(?:it|that))(?:\W+|$))+")]
    private static partial Regex YesPattern();
    [GeneratedRegex(@"^take\s+")]
    private static partial Regex TakePattern();
    [GeneratedRegex(@"^(?:no|nope|nah|never\s*mind|forget\s+(?:it|that)|leave\s+it|don't|cancel)(?:\W+(?:thanks|thank\s+you|no|i\s+didn't|i\s+don't|it's\s+(?:fine|ok|okay)|leave\s+it|never\s*mind|forget\s+(?:it|that)|don't|not\s+that))*$")]
    private static partial Regex NoPattern();
    [GeneratedRegex(@"^(?:(?:no|nope|nah)\W+)?i\s+(?:said|meant)\s+(?:the\s+)?(?<what>\w[\w' -]{1,40})$|^(?:no|nope|nah)\W+(?:it's|it\s+was)\s+(?!fine|ok|not\b|nothing)(?<what>\w[\w' -]{1,40})$")]
    private static partial Regex InsteadPattern();
}
