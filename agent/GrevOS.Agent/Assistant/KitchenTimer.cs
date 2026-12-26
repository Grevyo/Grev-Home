using System.Globalization;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Assistant;

/// <summary>
/// "Set a timer for 10 minutes", asked on a Dot: timers run on the tablet's screen, so this sends it one. (Typed on the
/// tablet, the screen sets it itself: see timer-words.js.)
/// </summary>
public static partial class KitchenTimer
{
    /// <summary>The page name that means "start this timer" rather than a page to open. Its part is the seconds.</summary>
    public const string Screen = "timer";

    /// <summary>The timer asked for, or null when it isn't a plain request for one.</summary>
    public static (string Reply, AiShow Show)? Asked(string said)
    {
        if (Pattern().Match(said.Trim().ToLowerInvariant()) is not { Success: true } m) return null;
        var n = m.Groups["n"].Value switch
        {
            "half an" or "half a" => 0.5, "a" or "an" => 1,
            var w when Array.IndexOf(Words, w) is >= 0 and var i => i,
            var w => double.Parse(w, CultureInfo.InvariantCulture),
        };
        if (m.Groups["half"].Success) n += 0.5;
        return Start(n * (m.Groups["unit"].Value[0] switch { 'h' => 60, 's' => 1 / 60.0, _ => 1 }), m.Groups["label"].Value);
    }

    public static (string Reply, AiShow Show)? Start(double minutes, string? label)
    {
        var seconds = Math.Round(minutes * 60);
        if (double.IsNaN(seconds) || seconds is < 1 or > 24 * 3600) return null;
        label = label?.Trim() ?? "";
        if (label.Length > 40) label = label[..40];
        var length = Length((int)seconds);
        var title = label.Length == 0 ? length : $"{char.ToUpperInvariant(label[0])}{label[1..]} timer";
        return ($"{(label.Length == 0 ? "Timer" : title)} set on the tablet for {length}.", new AiShow(Screen, ((int)seconds).ToString(CultureInfo.InvariantCulture), title));
    }

    private static string Length(int seconds)
    {
        static string Part(int n, string word) => n == 0 ? "" : $"{n} {word}{(n == 1 ? "" : "s")}";
        return string.Join(' ', new[] { Part(seconds / 3600, "hour"), Part(seconds % 3600 / 60, "minute"), Part(seconds % 60, "second") }.Where(p => p.Length > 0));
    }

    private static readonly string[] Words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen"];
    private const string N = @"(?<n>\d{1,4}(?:\.\d+)?|half an?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)\s+(?:and\s+a\s+(?<half>half)\s+)?(?<unit>hours?|minutes?|mins?|seconds?|secs?)";

    [GeneratedRegex(@"^(?:(?:hey|ok|okay)\s+)?(?:grev\s*mind|grev)?[,!]?\s*(?:(?:can|could)\s+you\s+)?(?:please\s+)?(?:set|start|put\s+on)?\s*(?:me\s+)?(?:an?\s+|the\s+)?(?:(?<label>[a-z]+)\s+)?timer\s+(?:for\s+|on\s+for\s+)?" + N
        + @"(?:\s+for\s+(?:the\s+|my\s+)?(?<label>[a-z ]+?))?(?:\s+please)?[.!?]*$|^(?:set|start)\s+an?\s+(?:(?<n>\d{1,4})[\s-]+(?<unit>minute|hour|second))\s+timer(?:\s+for\s+(?:the\s+|my\s+)?(?<label>[a-z ]+?))?[.!?]*$")]
    private static partial Regex Pattern();
}
