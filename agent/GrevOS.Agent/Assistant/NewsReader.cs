using System.Collections.Concurrent;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Assistant;

/// <summary>What to read out, and the page it's on.</summary>
public sealed record NewsReading(string Say, int? Page, string? Edition = null);

/// <summary>"Read me my news", "read the Arsenal section", "read page two", "the second story", "next": reads someone's own daily news to them.</summary>
public sealed partial class NewsReader(DailyNews news, TimeProvider? time = null)
{
    private const int Most = 4000; // letters in one go: about four minutes
    private static readonly TimeSpan Remember = TimeSpan.FromMinutes(5);
    private readonly TimeProvider _time = time ?? TimeProvider.System;
    /// <summary>What each of them last had read, so "next" and "the second story" mean something.</summary>
    private readonly ConcurrentDictionary<string, (string Edition, int Page, DateTimeOffset At)> _last = new();

    /// <summary>What to read, or null when it isn't about their news: then it's for the AI, as before.</summary>
    /// <param name="who">Who's really asking: their unlocked screen or their voice. Nobody else's news is ever read.</param>
    public NewsReading? Answer(string text, string? who)
    {
        if (who is null || text.Length > 200) return null;
        var settings = news.Settings(who);
        var said = Tidy(text);
        var now = _time.GetLocalNow();
        // "This week's news", "my monthly round-up"; otherwise what they're in the middle of, or today's.
        var kind = About().IsMatch(said) && Period().Match(said) is { Success: true } p ? p.Groups["month"].Success ? "month" : "week" : null;
        if (kind is not null)
        {
            said = Gaps().Replace(RoundUp().Replace(Period().Replace(said, " "), "news"), " ").Trim();
            if (news.Latest(who, kind) is null) return Whole().IsMatch(said) && news.Latest(who) is not null ? new($"There isn't one for the {kind} yet. It's made from each day's news.", null) : null;
        }
        else said = RoundUp().Replace(said, "news");
        var reading = kind is null && !Whole().IsMatch(said) && !Everything().IsMatch(said) && _last.TryGetValue(who, out var was) && now - was.At < Remember ? news.Editions(who).FirstOrDefault(e => e.Id == was.Edition) : null;
        var edition = reading ?? news.Latest(who, kind ?? "day");
        if (edition is null)
        {
            if (!settings.On || !Whole().IsMatch(said)) return null;
            return new(news.Working(who) is not null ? "I'm still putting your news together. Ask me again in a few minutes."
                : news.Trouble(who) is { } why ? $"Your news isn't ready. {why}" : $"Your first news is due at {settings.Time}.", null);
        }
        var pages = DailyNews.Pages(edition, now.DateTime);
        var last = _last.TryGetValue(who, out var l) && l.Edition == edition.Id && now - l.At < Remember ? l.Page : (int?)null;
        var read = Choose(said, pages, last);
        if (read?.Page is { } page) _last[who] = (edition.Id, page, now);
        return read is null ? null : read with { Edition = edition.Id };
    }

    /// <summary>Remembers the page someone has read out on the screen, so they can carry on by voice.</summary>
    public void Heard(string who, string edition, int page) => _last[who] = (edition, page, _time.GetLocalNow());

    internal static NewsReading? Choose(string said, IReadOnlyList<NewsPage> pages, int? last)
    {
        var body = pages.Skip(1).ToList();
        var topics = body.Select(p => p.Topic!).Distinct().ToList();
        if (Everything().IsMatch(said)) return From(pages, 0);
        if (Whole().IsMatch(said)) return Read(pages[0]);
        if (last is { } at)
        {
            if (Next().IsMatch(said)) return at < pages.Count ? Read(pages[at]) : new("That's the end of your news.", at);
            if (Back().IsMatch(said)) return Read(pages[Math.Max(0, at - 2)]);
            if (Repeat().IsMatch(said)) return Read(pages[at - 1]);
        }
        var asks = Asks().IsMatch(said);
        var aboutNews = About().IsMatch(said);
        if (!asks && !aboutNews) return null;

        if (PageNumber().Match(said) is { Success: true } p && (asks || last is not null))
        {
            var n = p.Groups["n"].Value == "last" ? pages.Count : p.Groups["n"].Value == "front" ? 1 : NumberOf(p.Groups["n"].Value);
            return n is null ? null : n >= 1 && n <= pages.Count ? Read(pages[n.Value - 1]) : new($"There {(pages.Count == 1 ? "is only 1 page" : $"are only {pages.Count} pages")}.", null);
        }

        var topic = Named(said, topics, aboutNews);
        if (StoryNumber().Match(said) is { Success: true } s && (topic is not null || last is not null || said.Contains("news", StringComparison.Ordinal)))
        {
            // The second story on Arsenal; or of the topic just read; or, on the front page, the second thing there.
            topic ??= last is > 1 ? pages[last.Value - 1].Topic : null;
            var stories = topic is not null ? body.Where(b => b.Topic == topic).SelectMany(b => b.Stories.Select(x => (Page: b, Story: x))).ToList()
                : [.. topics.Select(t => body.First(b => b.Topic == t)).Select(b => (Page: b, Story: b.Stories[0]))];
            if (stories.Count == 0) return null;
            var word = s.Groups["n"].Value;
            var n = word is "last" ? stories.Count : word is "top" or "main" ? 1 : NumberOf(word);
            if (n is null) return null;
            return n >= 1 && n <= stories.Count ? new(DailyNews.Spoken(stories[n.Value - 1].Story), stories[n.Value - 1].Page.Number)
                : new($"There {(stories.Count == 1 ? "is only 1 story" : $"are only {stories.Count} stories")}{(topic is null ? "" : $" about {topic}")}.", null);
        }
        if (topic is not null) return From([.. body.Where(b => b.Topic == topic)], 0);
        // "Read the cricket section", and there isn't one.
        return asks && Section().IsMatch(said) && (last is not null || said.Contains("news", StringComparison.Ordinal)) && topics.Count > 0 ? new($"There's nothing on that in your news. There's {DailyNews.Join(topics)}.", null) : null;
    }

    private static NewsReading Read(NewsPage page) => new(page.Spoken, page.Number);

    /// <summary>Several pages, as far as fits in one go; "next" carries on from there.</summary>
    private static NewsReading From(IReadOnlyList<NewsPage> pages, int start)
    {
        var text = new StringBuilder(pages[start].Spoken);
        var i = start + 1;
        for (; i < pages.Count && text.Length + pages[i].Spoken.Length < Most; i++) text.Append(' ').Append(pages[i].Spoken);
        var spoken = text.ToString().Replace("Say which one you'd like to hear. ", "");
        return new(i < pages.Count ? spoken + " There's more: say next to carry on." : spoken, pages[i - 1].Number);
    }

    /// <summary>The topic they named: its own words, or, said about the news, one that sounds like it.</summary>
    private static string? Named(string said, IReadOnlyList<string> topics, bool near)
    {
        var padded = $" {said} ";
        if (topics.Where(t => padded.Contains($" {Tidy(t)} ", StringComparison.Ordinal)).MaxBy(t => t.Length) is { } exact) return exact;
        // "The Pokemon section" for "Pokemon cards".
        var words = said.Split(' ').Where(w => w.Length > 3 && !Plainly.Contains(w)).ToList();
        var part = topics.Where(t => Tidy(t).Split(' ').Any(w => w.Length > 3 && words.Contains(w))).ToList();
        if (part.Count == 1) return part[0];
        if (!near) return null;
        return topics.Select(t => (Topic: t, Far: words.SelectMany(w => Tidy(t).Split(' ').Where(x => x.Length > 4 && Math.Abs(x.Length - w.Length) < 3).Select(x => NearMiss.Distance(w, x))).DefaultIfEmpty(99).Min()))
            .Where(x => x.Far <= 2).OrderBy(x => x.Far).Select(x => x.Topic).FirstOrDefault();
    }

    private static readonly HashSet<string> Plainly = ["read", "tell", "give", "section", "page", "story", "stories", "news", "article", "about", "what", "whats", "from", "please", "part", "bit", "more", "open", "show", "daily", "latest", "today", "todays", "second", "third", "first", "fourth", "last", "that", "this", "have", "there", "with"];

    /// <summary>Lower case, no accents or punctuation, and without "hey GrevMind, can you" and "please".</summary>
    internal static string Tidy(string text)
    {
        var plain = new string([.. text.Normalize(NormalizationForm.FormD).Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)]).ToLowerInvariant();
        plain = Gaps().Replace(Marks().Replace(plain, ""), " ").Trim();
        return Politely().Replace(plain, "").Trim();
    }

    private static int? NumberOf(string w) => int.TryParse(w, NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : Array.FindIndex(Numbers, x => x.Split(' ').Contains(w)) is var i and >= 0 ? i + 1 : null;
    private static readonly string[] Numbers = ["one first 1st", "two second 2nd to too", "three third 3rd", "four fourth 4th for", "five fifth 5th", "six sixth 6th", "seven seventh 7th", "eight eighth 8th", "nine ninth 9th", "ten tenth 10th", "eleven eleventh 11th", "twelve twelfth 12th"];

    [GeneratedRegex(@"['’]")] private static partial Regex Marks();
    [GeneratedRegex(@"\b(?:(?:for|from|of|in|over|about)\s+)?(?:(?:the|this|last|past|my)\s+)*(?:(?<month>monthly|months?)|(?<week>weekly|weeks?))\b")] private static partial Regex Period();
    [GeneratedRegex(@"\b(?:news\s+)?round\s?up\b")] private static partial Regex RoundUp();
    [GeneratedRegex(@"[^\p{L}\p{N}]+")] private static partial Regex Gaps();
    [GeneratedRegex(@"^(?:(?:hey|ok|okay|hi)\s+)?(?:grev(?:\s?mind)?\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?|\s+(?:please|thanks|thank you)$")] private static partial Regex Politely();
    [GeneratedRegex(@"^(?:(?:read|tell|give|show|open|play)(?:\s+(?:me|us|out|through))*\s+|whats\s+(?:in|on)\s+|what\s+is\s+in\s+|whats\s+|have\s+you\s+got\s+)?(?:(?:my|the|todays|this\s+mornings)\s+)?(?:(?:daily|morning)\s+)?news(?:\s+(?:summary|update|headlines|briefing|front\s+page))?(?:\s+(?:out|to\s+me|for\s+me|out\s+loud|today|out\s+to\s+me))?$|^(?:read|tell|give)(?:\s+(?:me|out))*\s+(?:my|the)\s+headlines$")] private static partial Regex Whole();
    [GeneratedRegex(@"^read(?:\s+(?:me|us|out))*\s+(?:all(?:\s+of)?|everything\s+in|the\s+whole(?:\s+of)?)\s+(?:my|the|todays)\s+(?:daily\s+)?news$|^read\s+(?:me\s+)?(?:my|the)\s+whole\s+news$")] private static partial Regex Everything();
    [GeneratedRegex(@"^(?:read\s+(?:me\s+)?)?(?:the\s+)?next(?:\s+(?:page|section|one|bit|story|topic))?$|^(?:carry\s+on|keep\s+going|continue|go\s+on)(?:\s+reading)?$")] private static partial Regex Next();
    [GeneratedRegex(@"^(?:go\s+)?(?:back|previous)(?:\s+(?:page|section|one|a\s+page))?$|^read\s+(?:me\s+)?the\s+(?:previous|last)\s+(?:page|section)\s+again$")] private static partial Regex Back();
    [GeneratedRegex(@"^(?:read|say)\s+(?:that|it)(?:\s+\w+)?\s+again$|^(?:repeat\s+that|again|repeat\s+it)$")] private static partial Regex Repeat();
    [GeneratedRegex(@"^(?:read|tell\s+me|give\s+me|say|hear|i\s+want\s+to\s+hear|lets\s+hear|open|show\s+me|whats|what\s+is|what\s+does|any|is\s+there)\b")] private static partial Regex Asks();
    [GeneratedRegex(@"\b(?:news|section|page|story|stories|article|articles|headline|headlines|round ?up)\b")] private static partial Regex About();
    [GeneratedRegex(@"\b(?:section|page|story|stories|article|bit|part)\b")] private static partial Regex Section();
    [GeneratedRegex(@"\bpage\s+(?:number\s+)?(?<n>\w+)\b|\b(?<n>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|front|\d+(?:st|nd|rd|th))\s+page\b")] private static partial Regex PageNumber();
    [GeneratedRegex(@"\b(?:story|article)\s+(?:number\s+)?(?<n>one|two|three|four|five|six|\d+)\b|\b(?<n>first|second|third|fourth|fifth|sixth|last|top|main|\d+(?:st|nd|rd|th))\s+(?:\w+\s+)?(?:story|article|one)\b")] private static partial Regex StoryNumber();
}
