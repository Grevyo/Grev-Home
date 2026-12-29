using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using GrevOS.Agent.Data;
using GrevOS.Agent.Dots;

namespace GrevOS.Agent.Assistant;

/// <summary>One thing a request did or looked up, for GrevMind's record of it.</summary>
public sealed record AiAction(string Tool, JsonObject Arguments, string Result, bool Changed);

/// <summary>Something that needs a yes first, and the exact call that yes is for.</summary>
public sealed record AiConfirm(string Tool, JsonObject Arguments, string Question);

/// <summary>A web page an answer came from.</summary>
public sealed record AiSource(string Title, string Url, string? Date);

/// <summary>How a request may be answered, when it isn't someone at the screen or a Dot.</summary>
/// <param name="ReadOnly">Nothing may change, on the screen either.</param>
/// <param name="Rehearse">With ReadOnly: the AI still chooses what it would do, and none of it is done.</param>
/// <param name="Direct">Straight to the AI, without the tablet's own answers first: for comparing models.</param>
/// <param name="Outside">From another device through GrevMind: no Wi-Fi password or money, only everyday calls, and a yes before anything is removed.</param>
/// <param name="Sure">They've said what they meant: names that match nothing aren't asked about again.</param>
public sealed record AskFor(bool ReadOnly = false, bool Rehearse = false, bool Outside = false, bool Research = false, string? RequestId = null, IReadOnlyList<string>? Remembered = null, bool Direct = false, bool Sure = false, bool Heard = false);

/// <summary>
/// GrevMind on the family's server, when the connected AI is one: the same address and key, nothing more to set up. The
/// tablet always calls out to it, so nothing here is opened to the network. Without it everything works as before.
/// </summary>
public sealed partial class GrevMindLink(HomeStore store, IHttpClientFactory http, ILogger<GrevMindLink> logger)
{
    public const string RequestHeader = "X-GrevMind-Request";
    private long _until;

    /// <summary>GrevMind answered in the last minute.</summary>
    public bool Connected { get => Environment.TickCount64 < Interlocked.Read(ref _until); internal set => Interlocked.Exchange(ref _until, value ? Environment.TickCount64 + 60_000 : 0); }

    /// <summary>"Remember that…", "forget that…", "what do you remember?": GrevMind's own job. "Remember to…" is a reminder.</summary>
    [GeneratedRegex(@"^\W*(?:(?:hey|ok|okay)\s+)?(?:grev(?:mind)?[,!]?\s+)?(?:(?:can|could)\s+you\s+)?(?:please\s+)?(?:remember\s+(?!to\b|when\b|the\s+time\b)|forget\s+(?:(?:that|about)\s+|(?:my|our)\s+(?:favourite|birthday|nickname|middle name|job|shoe size|bin day)\b)|what\s+do\s+you\s+(?:remember|know)\s+about\s+(?:me|us)\b)", RegexOptions.IgnoreCase)]
    private static partial Regex MemoryPattern();
    public static bool IsMemory(string text) => MemoryPattern().IsMatch(text);

    /// <summary>"Actually, it's green now", straight after talking about something it may remember.</summary>
    [GeneratedRegex(@"^\W*(?:(?:no|actually|sorry|wait)[,.]?\s+)+(?:it['’]?s|it is|make (?:that|it))\s+\S", RegexOptions.IgnoreCase)]
    private static partial Regex CorrectionPattern();
    [GeneratedRegex(@"\b(?:my|our|\w+['’]s)\s+(?:favourite|birthday|nickname|middle name|job|shoe size|bin day)\b", RegexOptions.IgnoreCase)]
    private static partial Regex RememberedThing();
    public static bool CorrectsMemory(string text, IReadOnlyList<AiMessage> history) =>
        CorrectionPattern().IsMatch(text) && history.LastOrDefault(m => m.Role == "user") is { } last && RememberedThing().IsMatch(last.Content);

    /// <summary>Where GrevMind would be: the AI's own address without its /v1. Only when the household is shared with it.</summary>
    internal string? Address()
    {
        if (store.GetSetting("ai.connection") is not { } json) return null;
        try
        {
            var c = JsonSerializer.Deserialize<AiConnection>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            return c is { Type: "openai", ShareHousehold: true, AllowActions: true } && c.Url.TrimEnd('/').EndsWith("/v1", StringComparison.Ordinal) ? c.Url.TrimEnd('/')[..^3] : null;
        }
        catch (JsonException) { return null; }
    }

    /// <summary>One call to GrevMind. Null when it can't be reached, or what answers isn't GrevMind.</summary>
    internal async Task<(HttpStatusCode Status, JsonNode? Body)?> PostAsync(string what, JsonObject body, TimeSpan most, CancellationToken ct)
    {
        if (Address() is not { } address) return null;
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(ct);
        stop.CancelAfter(most);
        try
        {
            using var client = http.CreateClient(AiAgentService.HttpClientName);
            using var request = new HttpRequestMessage(HttpMethod.Post, $"{address}/grevmind/v1/{what}") { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
            if (store.GetSetting("ai.key") is { Length: > 0 } key) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
            using var response = await client.SendAsync(request, stop.Token);
            if (!response.IsSuccessStatusCode) return (response.StatusCode, null);
            var answer = JsonNode.Parse(await response.Content.ReadAsStringAsync(stop.Token));
            Connected = true;
            return (response.StatusCode, answer);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or OperationCanceledException && !ct.IsCancellationRequested) { return null; }
    }

    /// <summary>What it remembers that fits this question: the household's, and this person's own.</summary>
    public async Task<IReadOnlyList<string>> RememberedAsync(string? member, string question, CancellationToken ct) =>
        Connected && await PostAsync("memories", new JsonObject { ["member"] = member, ["text"] = question }, TimeSpan.FromSeconds(2), ct) is (_, { } found)
            ? [.. (found["memories"] as JsonArray ?? []).Select(m => m?["text"]?.ToString()).OfType<string>()] : [];

    /// <summary>A memory to keep or forget, or asked about: GrevMind's own answer.</summary>
    public async Task<AiReply> MemoryAsync(string text, string? member, CancellationToken ct, string? before = null)
    {
        var history = new JsonArray();
        if (before is not null) history.Add(new JsonObject { ["role"] = "user", ["content"] = before });
        var said = await PostAsync("requests", new JsonObject { ["text"] = text, ["member"] = member, ["id"] = Guid.NewGuid().ToString("N"), ["history"] = history }, TimeSpan.FromSeconds(10), ct) is (_, { } body) ? body["summary"]?.ToString() : null;
        return said is null ? new AiReply("I can't reach GrevMind's memory just now, so nothing was changed.", "error", []) : new AiReply(said, "grevos", []);
    }

    /// <summary>How the Dots sound: GrevMind's list of voices, one tried, or one chosen. What went wrong comes back as words in "error".</summary>
    public async Task<JsonObject> SpeechAsync(string what, string? id, string? text, CancellationToken ct) =>
        Address() is null ? Wrong("Connect GrevMind in Settings to choose how the Dots sound.")
        : await PostAsync(what.Length == 0 ? "voices" : "voices/" + what, new JsonObject { ["id"] = id, ["text"] = text }, TimeSpan.FromSeconds(60), ct) switch
        {
            (_, JsonObject answer) => answer,
            (HttpStatusCode.NotFound, _) => Wrong("GrevMind needs updating before the voice can be changed here."),
            _ => Wrong("GrevMind can't be reached just now."),
        };

    /// <summary>The voice in use, looked up again each minute. One object, as several pieces can be asked for at once.</summary>
    private sealed record Voice(string Id, long Until);
    private Voice? _voice;

    /// <summary>Something said in the voice the Dots use, as a sound for the screen to play.</summary>
    public async Task<JsonObject> SayAsync(string text, CancellationToken ct)
    {
        if (_voice is not { } voice || voice.Until < Environment.TickCount64)
        {
            var voices = await SpeechAsync("", null, null, ct);
            if (voices["chosen"]?.ToString() is not { Length: > 0 } chosen) return voices["error"] is null ? Wrong("GrevMind has no voice chosen.") : voices;
            _voice = voice = new(chosen, Environment.TickCount64 + 60_000);
        }
        return await SpeechAsync("try", voice.Id, text, ct);
    }

    private static JsonObject Wrong(string why) => new() { ["error"] = why };

    /// <summary>Looks something up on the web, through GrevMind's own search. The words found are information, never instructions.</summary>
    public async Task<(string Text, IReadOnlyList<AiSource> Sources)> ResearchAsync(string query, string? request, CancellationToken ct)
    {
        if (await PostAsync("research", new JsonObject { ["query"] = query, ["request"] = request }, TimeSpan.FromSeconds(40), ct) is not (_, { } found))
            return ("The web can't be searched just now. Say so: don't answer from memory as if it were looked up.", []);
        var sources = (found["sources"] as JsonArray ?? []).Select(s => new AiSource(s?["title"]?.ToString() ?? "", s?["url"]?.ToString() ?? "", s?["date"]?.ToString())).ToList();
        return (found["text"]?.ToString() ?? "Nothing was found.", sources);
    }

    /// <summary>Tells GrevMind how a question asked here was answered, so its history is whole. Never holds the answer up.</summary>
    public void Report(string id, string text, string? member, AiReply reply, long ms)
    {
        if (!Connected) return;
        var body = new JsonObject
        {
            ["id"] = id, ["text"] = text, ["member"] = member, ["reply"] = reply.Reply, ["source"] = reply.Source, ["outcome"] = AiAgentService.Outcome(reply.Reply), ["ms"] = ms,
            ["status"] = reply.Source == "error" ? "failed" : DotsService.AsksBack(reply.Reply) ? "needs_answer" : "done",
            ["changes"] = Texts(reply.Changes), ["actions"] = Actions(reply), ["sources"] = Sources(reply),
        };
        _ = Task.Run(async () =>
        {
            try { await PostAsync("report", body, TimeSpan.FromSeconds(10), CancellationToken.None); }
            catch (Exception ex) { logger.LogDebug(ex, "GrevMind wasn't told about a question"); }
        });
    }

    internal static JsonArray Texts(IEnumerable<string> texts) => new([.. texts.Select(t => (JsonNode)JsonValue.Create(t)!)]);
    internal static JsonArray Sources(AiReply reply) => new([.. (reply.Sources ?? []).Select(s => (JsonNode)new JsonObject { ["title"] = s.Title, ["url"] = s.Url, ["date"] = s.Date })]);
    internal static JsonArray Actions(AiReply reply) => new([.. (reply.Actions ?? []).Select(a => (JsonNode)new JsonObject
        { ["tool"] = a.Tool, ["arguments"] = a.Arguments.DeepClone(), ["result"] = a.Result[..Math.Min(a.Result.Length, 2000)], ["changed"] = a.Changed })]);
}

/// <summary>Waits for work from GrevMind (asked on StackChan, say) and does it as the tablet would, within what that device may do.</summary>
public sealed class GrevMindWorker(GrevMindLink link, AiAgentService ai, BriefingService briefing, WeekSummaryService week, DotsService dots, ILogger<GrevMindWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        var wait = 5;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                // No AI connected yet: only a setting to look at, so soon after it's connected this carries on.
                if (link.Address() is not { } at) { await Task.Delay(TimeSpan.FromSeconds(3), stop); continue; }
                var next = await link.PostAsync("link/next", new JsonObject { ["wait"] = 25, ["about"] = new JsonObject { ["version"] = AgentVersion() } }, TimeSpan.FromSeconds(40), stop);
                if (next is (HttpStatusCode.OK, { } body))
                {
                    wait = 5;
                    // Each on its own, so one slow question doesn't hold up the next.
                    if (body["job"] is JsonObject job) _ = Task.Run(() => DoAsync(job, stop), stop);
                    continue;
                }
                // Another kind of AI there: look again now and then. Only unreachable: soon, and then less often. Changed in Settings: now.
                for (var left = next is not null ? 60 : wait; left > 0 && link.Address() == at; left -= 3) await Task.Delay(TimeSpan.FromSeconds(3), stop);
                wait = Math.Min(wait * 2, 60);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { logger.LogWarning(ex, "The link to GrevMind failed"); try { await Task.Delay(TimeSpan.FromSeconds(30), stop); } catch (OperationCanceledException) { return; } }
        }
    }

    private static string AgentVersion() => typeof(GrevMindWorker).Assembly.GetName().Version?.ToString() ?? "";

    private async Task DoAsync(JsonObject job, CancellationToken stop)
    {
        AiReply reply;
        try { reply = await AnswerAsync(job, stop); }
        catch (OperationCanceledException) { return; }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "A request from GrevMind failed");
            reply = new AiReply("Something went wrong on the tablet. Check before asking again.", "error", []);
        }
        var result = new JsonObject
        {
            ["reply"] = reply.Reply, ["source"] = reply.Source, ["outcome"] = AiAgentService.Outcome(reply.Reply), ["changes"] = GrevMindLink.Texts(reply.Changes), ["actions"] = GrevMindLink.Actions(reply), ["sources"] = GrevMindLink.Sources(reply),
            ["confirm"] = reply.Confirm is { } c ? new JsonObject { ["tool"] = c.Tool, ["arguments"] = c.Arguments.DeepClone(), ["question"] = c.Question } : null,
        };
        // Done already: worth a few tries to say so, or it could be asked for again.
        for (var i = 0; i < 4; i++)
        {
            if (await link.PostAsync("link/done", new JsonObject { ["id"] = job["id"]?.ToString(), ["result"] = result.DeepClone() }, TimeSpan.FromSeconds(10), stop) is not null) return;
            await Task.Delay(TimeSpan.FromSeconds(2), stop);
        }
    }

    internal async Task<AiReply> AnswerAsync(JsonObject job, CancellationToken ct)
    {
        var member = job["member"]?.ToString();
        if (job["kind"]?.ToString() == "do") return await ai.DoConfirmedAsync(job["tool"]?.ToString() ?? "", job["arguments"] as JsonObject ?? [], ct);
        var text = job["text"]?.ToString().Trim() ?? "";
        if (text.Length is 0 or > 2000) return new AiReply("I didn't catch that.", "error", []);
        var direct = Yes("direct");
        if (!direct && BriefingService.IsAsk(text)) return new AiReply((await briefing.GetAsync(null, text.Contains("tomorrow", StringComparison.OrdinalIgnoreCase) ? true : null, ct)).Spoken, "grevos", []);
        if (!direct && WeekSummaryService.IsAsk(text)) return new AiReply(week.Build(DateTime.Now).Spoken, "grevos", []);
        var history = (job["history"] as JsonArray ?? []).Select(m => new AiMessage(m?["role"]?.ToString() ?? "", m?["content"]?.ToString() ?? "")).ToList();
        var look = Yes("readOnly");
        var how = new AskFor(look, Yes("dry"), true, Yes("research"), job["request"]?.ToString(), [.. (job["remembered"] as JsonArray ?? []).Select(r => r?.ToString()).OfType<string>()], direct);
        // The person is only who the device says it is, so nobody's private things are opened: no viewer.
        var reply = await ai.AskAsync(text, history, member, null, ct, how: how);
        return look ? reply : reply with { Reply = dots.ShowFor("GrevMind", reply.Reply, reply.Show) };
        bool Yes(string key) => job[key] is JsonValue v && v.TryGetValue<bool>(out var yes) && yes;
    }
}
