using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Data;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>Everyone's own daily news: when it's put together, whose it is, its pages, and which part is read out.</summary>
public sealed class DailyNewsTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private const string Mind = "http://news-mind.test:1234/grevmind/v1/";
    private readonly Clock _clock = new(new DateTimeOffset(2026, 12, 28, 6, 0, 0, TimeSpan.Zero));
    private HomeStore Store => agent.Services.GetRequiredService<HomeStore>();
    private string _admin = "", _sam = "";

    private sealed class Clock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    public async Task InitializeAsync()
    {
        var status = await agent.Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
            (await agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
        _admin = (await agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString()!;
        Store.SetSetting($"news.{_admin}", null);
        _sam = Store.AddMember("Sam", "#FF8800", null, "child").GrevId;
        (await agent.Client.PutAsJsonAsync("/api/ai", new { connection = new { type = "openai", url = "http://news-mind.test:1234/v1", model = "gm-home-1", name = "GrevMind", shareHousehold = true, allowActions = true }, key = "k", adminGrevId = _admin, adminPin = "4321" })).EnsureSuccessStatusCode();
        agent.Feeds.Queued.Clear();
        agent.Feeds.Seen.Clear();
    }

    public Task DisposeAsync() { Store.SetSetting($"news.{_sam}", null); return Task.CompletedTask; }

    private DailyNews Make() => new(agent.Services.GetRequiredService<AgentOptions>(), Store, agent.Services.GetRequiredService<GrevMindLink>(), _clock);
    private void Answers(string what, object body) => agent.Feeds.Queued.GetOrAdd(Mind + what, _ => new()).Enqueue(JsonSerializer.Serialize(body));
    private List<JsonNode> Sent(string what) => [.. agent.Feeds.Seen.Where(s => s.Url == Mind + what).Select(s => JsonNode.Parse(s.Body)!)];
    private static object Done(string title = "Arsenal win", string url = "https://bbc.example/1") => new
    {
        state = "done", done = 2, of = 2, model = "Test model",
        topics = new object[]
        {
            new { topic = "Arsenal", headline = "Arsenal win again", stories = new[] { new { title, summary = "They won 2-1.", sources = new[] { new { title = "Match report", url, from = "BBC" } } } } },
            new { topic = "space", headline = "", stories = Array.Empty<object>(), trouble = "search" },
        },
    };

    private static NewsStory Story(string title) => new(title, title + " in full.", [new("t", "https://a.example/" + title.Replace(' ', '-'), "A")]);
    private static readonly NewsEdition Edition = new("e1", new DateTimeOffset(DateTime.Today.AddHours(7)), "m",
    [
        new("Arsenal", "Arsenal win again", [Story("One"), Story("Two"), Story("Three")]),
        new("Pokémon cards", "Cards sell out", [Story("Cards")]),
        new("Formula 1", "New season", [Story("Cars")]),
        new("NHS", "", []),
        new("space", "", [], true),
    ]);

    [Fact]
    public async Task It_starts_at_their_time_once_a_day_and_is_kept()
    {
        var news = Make();
        Assert.Null(news.Save(_sam, new(true, "07:00", [" Arsenal ", "arsenal", "space"])));
        Assert.Equal(["Arsenal", "space"], news.Settings(_sam).Topics!);
        await news.TickAsync(default);
        Assert.Empty(Sent("news/start"));

        _clock.Now = _clock.Now.AddHours(1).AddMinutes(1);
        Answers("news/start", new { id = "n-1" });
        await news.TickAsync(default);
        var asked = Assert.Single(Sent("news/start"));
        Assert.Equal("Arsenal,space", string.Join(',', asked["topics"]!.AsArray().Select(t => t!.ToString())));
        Assert.True((bool)asked["careful"]!); // Sam's a child
        Assert.DoesNotContain(_sam, asked.ToJsonString()); // GrevMind isn't told whose it is
        Assert.Equal((0, 2), news.Working(_sam));

        Answers("news/state", new { state = "working", done = 1, of = 2 });
        await news.TickAsync(default);
        Assert.Equal((1, 2), news.Working(_sam));
        await news.TickAsync(default); // nothing came back that time: it carries on
        Assert.NotNull(news.Working(_sam));

        Answers("news/state", Done());
        await news.TickAsync(default);
        Assert.Null(news.Working(_sam));
        var edition = Assert.Single(news.Editions(_sam));
        Assert.Equal("Arsenal win", edition.Topics[0].Stories[0].Title);
        Assert.True(edition.Topics[1].Trouble);

        // Not again today, even after a restart; tomorrow it is, without what they've had already.
        news = Make();
        _clock.Now = _clock.Now.AddHours(5);
        await news.TickAsync(default);
        Assert.Single(Sent("news/start"));
        _clock.Now = _clock.Now.AddDays(1);
        Answers("news/start", new { id = "n-2" });
        await news.TickAsync(default);
        Assert.Equal("https://bbc.example/1", Assert.Single(Sent("news/start")[1]["skip"]!.AsArray())!.ToString());
    }

    [Fact]
    public async Task It_tries_three_times_then_waits_for_tomorrow()
    {
        var news = Make();
        news.Save(_sam, new(true, "05:00", ["space"]));
        for (var i = 0; i < 12; i++) { await news.TickAsync(default); _clock.Now = _clock.Now.AddMinutes(10); }
        Assert.Equal(3, Sent("news/start").Count);
        Assert.Contains("GrevMind", news.Trouble(_sam)!);
        _clock.Now = _clock.Now.AddDays(1);
        Answers("news/start", new { id = "n-3" });
        await news.TickAsync(default);
        Assert.Equal(4, Sent("news/start").Count);
        Assert.Null(news.Trouble(_sam));
    }

    [Fact]
    public async Task Each_week_and_month_is_looked_back_on_from_the_days()
    {
        var news = Make();
        // Friday 1 January 2027, with a fortnight of days behind it.
        _clock.Now = new(2027, 1, 1, 8, 0, 0, TimeSpan.Zero);
        NewsEdition Day(int d) => new($"{_sam}-{d}", new(2026, 12, d, 7, 0, 0, TimeSpan.Zero), "m", [new("Arsenal", "h", [new("Day " + d, "It was day " + d + ".", [new("t", "https://a.example/" + d, "BBC")])])]);
        foreach (var d in new[] { 20, 26, 27, 30 }) news.Keep(_sam, Day(d));
        news.Save(_sam, new(true, "07:00", ["Arsenal"], WeekDay: 5));
        Answers("news/start", new { id = "d" });
        Answers("news/state", Done());
        Answers("news/roundup", new { id = "w" });
        Answers("news/state", new { state = "done", topics = new[] { new { topic = "Arsenal", headline = "A good week", stories = new[] { new { title = "Up and down", summary = "It went well.", of = new[] { 0, 2, 9 } } } } } });
        Answers("news/roundup", new { id = "m" });
        Answers("news/state", new { state = "done", topics = new[] { new { topic = "Arsenal", headline = "A good month", stories = new[] { new { title = "All of it", summary = "It went well.", of = new[] { 0 } } } } } });
        for (var i = 0; i < 8; i++) await news.TickAsync(default);

        Assert.Single(Sent("news/start"));
        var (week, month) = (Sent("news/roundup")[0], Sent("news/roundup")[1]);
        Assert.Equal(2, Sent("news/roundup").Count);
        Assert.Equal("week", week["period"]!.ToString());
        Assert.Equal(["Saturday 26 December", "Sunday 27 December", "Wednesday 30 December", "Friday 1 January"], week["topics"]![0]!["stories"]!.AsArray().Select(s => s!["day"]!.ToString()));
        Assert.Equal(["Day 20", "Day 26", "Day 27", "Day 30"], month["topics"]![0]!["stories"]!.AsArray().Select(s => s!["title"]!.ToString())); // December, not the 1st itself
        var made = news.Latest(_sam, "week")!;
        Assert.Equal("26 December to 1 January", made.About);
        Assert.Equal(["https://a.example/26", "https://a.example/30"], made.Topics[0].Stories[0].Sources.Select(s => s.Url));
        Assert.Equal("December", news.Latest(_sam, "month")!.About);

        // Asked for by voice, and "next" stays with it; plain "my news" is still today's.
        var reader = new NewsReader(news, _clock);
        Assert.StartsWith("Here's your news for December. Arsenal: A good month.", reader.Answer("read my monthly news", _sam)!.Say);
        Assert.StartsWith("Here's your news for 26 December to 1 January.", reader.Answer("read me this week's news", _sam)!.Say);
        Assert.Contains("Up and down", reader.Answer("next", _sam)!.Say);
        Assert.Equal(made.Id, reader.Answer("read me the weekly round-up", _sam)!.Edition);
        Assert.Contains("All of it", reader.Answer("read the Arsenal section of this month's news", _sam)!.Say);
        Assert.Contains("Arsenal win", reader.Answer("read me my news", _sam)!.Say);
        Assert.Null(reader.Answer("what does our week look like", _sam));
    }

    [Theory]
    [InlineData("week", "2026-12-27 06:00", null)] // Sunday, before the time
    [InlineData("week", "2026-12-27 07:00", "2026-12-27")]
    [InlineData("week", "2026-12-29 06:00", "2026-12-27")] // the tablet was off
    [InlineData("week", "2026-12-30 09:00", null)]
    [InlineData("month", "2027-01-01 07:00", "2027-01-01")]
    [InlineData("month", "2027-01-05 09:00", "2027-01-01")]
    [InlineData("month", "2027-01-06 09:00", null)]
    [InlineData("day", "2026-12-29 06:59", null)]
    public void A_look_back_is_due_on_its_day_or_soon_after(string kind, string now, string? due) =>
        Assert.Equal(due, DailyNews.Due(new(true), kind, new DateTimeOffset(DateTime.Parse(now, System.Globalization.CultureInfo.InvariantCulture), TimeSpan.Zero)));

    [Fact]
    public async Task A_group_is_sent_as_one_and_nothing_is_followed_twice()
    {
        var news = Make();
        Assert.Null(news.Save(_sam, new(false, "07:00", ["Norfolk", "cs2"], Groups: [new(" Gaming ", ["CS2", "Palworld", "cs2"]), new("AI", ["Qwen", "palworld"]), new("Empty", [])])));
        var kept = news.Settings(_sam);
        Assert.Equal(["Norfolk"], kept.Topics!);
        Assert.Equal(["Gaming: CS2, Palworld", "AI: Qwen"], kept.Groups!.Select(g => $"{g.Name}: {string.Join(", ", g.Topics!)}"));
        Answers("news/start", new { id = "g" });
        Assert.Null(await news.StartAsync(_sam, default));
        var sent = Sent("news/start")[0];
        Assert.Equal("""["Norfolk"]""", sent["topics"]!.ToJsonString());
        Assert.Equal("""[{"name":"Gaming","words":["CS2","Palworld"]},{"name":"AI","words":["Qwen"]}]""", sent["groups"]!.ToJsonString());
        Assert.Equal((0, 3), news.Working(_sam));

        Assert.Contains("already something called AI", news.Save(_sam, new(Topics: ["ai"], Groups: [new("AI", ["Qwen"])])));
        Assert.Contains("2 to 40", news.Save(_sam, new(Groups: [new("", ["Qwen"])])));
        Assert.Contains("most in one group", news.Save(_sam, new(Groups: [new("Big", [.. Enumerable.Range(0, 41).Select(i => $"thing {i}")])])));
    }

    [Fact]
    public async Task A_whole_story_and_its_facts_are_kept_and_read_out_in_full()
    {
        var news = Make();
        news.Save(_sam, new(false, "07:00", ["CS2"]));
        Answers("news/start", new { id = "f" });
        Answers("news/state", new { state = "done", topics = new[] { new { topic = "CS2", headline = "h", stories = new object[] {
            new { title = "A player talks", summary = "He talked.", full = "He talked to a site.\nHe said why.", facts = new[] { new { label = "Who", text = "A player" }, new { label = "Where", text = "" } }, brief = false, sources = Array.Empty<object>() },
            new { title = "A video", summary = "It was short.", brief = true } } } } });
        await news.StartAsync(_sam, default);
        await news.TickAsync(default);
        var stories = news.Latest(_sam)!.Topics[0].Stories;
        Assert.Equal("Who: A player", string.Join(", ", stories[0].Facts!.Select(f => $"{f.Label}: {f.Text}")));
        Assert.Equal("A player talks. He talked to a site. He said why.", DailyNews.SpokenInFull(stories[0]));
        Assert.Equal((false, true), (stories[0].Brief, stories[1].Brief));
        Assert.Equal("A video. It was short.", DailyNews.SpokenInFull(stories[1]));
    }

    [Fact]
    public async Task A_story_keeps_its_picture_its_dates_and_where_it_really_is()
    {
        var news = Make();
        news.Save(_sam, new(false, "07:00", ["CS2"]));
        object Told(string title, string picture) => new { title, summary = "He talked.", picture = new { id = picture, from = "A Channel" }, sources = new[] { new { title, url = "https://msn.example/" + picture, from = "A Channel", at = "2026-12-28T18:35Z", link = "https://www.youtube.com/shorts/abcdefghijk" } } };
        Answers("news/start", new { id = "p" });
        Answers("news/state", new { state = "done", topics = new[] { new { topic = "CS2", headline = "h", stories = new[] { Told("One", "p1"), Told("Two", "p2"), Told("Three", "p3") } } } });
        Answers("news/picture", new { mime = "image/jpeg", data = Convert.ToBase64String([0xFF, 0xD8, 0xFF, 1]) });
        Answers("news/picture", new { mime = "image/svg+xml", data = "PHN2Zz4=" });
        Answers("news/picture", new { });
        await news.StartAsync(_sam, default);
        await news.TickAsync(default);
        var stories = news.Latest(_sam)!.Topics[0].Stories;
        Assert.Equal(["p1", "p2", "p3"], Sent("news/picture").Select(s => s["picture"]!.ToString()));
        Assert.Equal((null, null, null), (stories[1].Picture, stories[1].PictureFrom, stories[2].Picture)); // not a kind that's safe, and none at all
        Assert.Equal(("2026-12-28T18:35Z", "https://www.youtube.com/shorts/abcdefghijk", "A Channel"), (stories[0].Sources[0].At, stories[0].Sources[0].Link, stories[0].PictureFrom));
        Assert.NotEqual("p1", stories[0].Picture);
        Assert.Equal("image/jpeg", news.Picture(stories[0].Picture!)!.Value.Mime);

        var token = agent.Client.DefaultRequestHeaders.GetValues("X-GrevOS-Token").Single();
        using var plain = new HttpRequestMessage(HttpMethod.Get, $"/api/news/picture/{stories[0].Picture}?t={token}");
        using var answer = await agent.Client.SendAsync(plain);
        Assert.Equal(("image/jpeg", 4), (answer.Content.Headers.ContentType!.MediaType, (await answer.Content.ReadAsByteArrayAsync()).Length));
        Assert.Equal(HttpStatusCode.NotFound, (await agent.Client.GetAsync("/api/news/picture/nothing")).StatusCode);

        news.ForgetMember(_sam);
        Assert.Null(news.Picture(stories[0].Picture!));
    }

    [Fact]
    public async Task Getting_it_again_the_same_day_adds_to_what_was_there()
    {
        var news = Make();
        news.Save(_sam, new(false, "07:00", ["CS2", "AI", "Norfolk"]));
        object Of(string topic, params string[] titles) => new { topic, headline = titles.FirstOrDefault() ?? "", stories = titles.Select(t => new { title = t, summary = "It happened.", sources = new[] { new { title = t, url = "https://a.example/" + t, from = "A" } } }) };
        async Task Get(params object[] topics)
        {
            Answers("news/start", new { id = "x" });
            Answers("news/state", new { state = "done", topics });
            await news.StartAsync(_sam, default);
            await news.TickAsync(default);
        }
        news.Keep(_sam, Edition with { Id = "before" + _sam, At = _clock.Now.AddDays(-1) });
        await Get(Of("CS2", "One", "Two"), Of("AI", "Three"), Of("Gone", "Four"));
        await Get(Of("CS2", "Five", "Two"), Of("AI"), Of("Norfolk"));
        var all = news.Editions(_sam);
        Assert.Equal(2, all.Count); // yesterday's is as it was
        Assert.Equal(["CS2: Five One Two", "AI: Three", "Norfolk: ", "Gone: Four"], all[0].Topics.Select(t => $"{t.Topic}: {string.Join(' ', t.Stories.Select(s => s.Title).Order())}"));
        Assert.Equal(("Five", "Three"), (all[0].Topics[0].Headline, all[0].Topics[1].Headline));
        Assert.Equal("Five", all[0].Topics[0].Stories[0].Title);
    }

    [Fact]
    public async Task One_that_was_lost_is_started_again_and_off_means_off()
    {
        var news = Make();
        news.Save(_sam, new(true, "05:00", ["space"]));
        Answers("news/start", new { id = "n-4" });
        Answers("news/state", new { state = "gone" });
        Answers("news/start", new { id = "n-5" });
        await news.TickAsync(default);
        await news.TickAsync(default);
        Assert.Contains("restarted", news.Trouble(_sam)!);
        _clock.Now = _clock.Now.AddMinutes(16);
        await news.TickAsync(default);
        Assert.Equal(2, Sent("news/start").Count);
        Answers("news/state", Done());
        await news.TickAsync(default);
        news.Save(_sam, news.Settings(_sam) with { On = false });
        _clock.Now = _clock.Now.AddDays(1);
        await news.TickAsync(default);
        Assert.Equal(2, Sent("news/start").Count);
    }

    [Fact]
    public void Two_months_are_kept_and_none_once_they_have_gone()
    {
        var news = Make();
        for (var i = 0; i < 70; i++) news.Keep(_sam, Edition with { Id = _sam + i, At = _clock.Now.AddDays(i) });
        for (var i = 0; i < 10; i++) news.Keep(_sam, Edition with { Id = _sam + "w" + i, At = _clock.Now.AddDays(i * 7), Kind = "week" });
        Assert.Equal((62, 8), (news.Editions(_sam).Count(e => e.Kind == "day"), news.Editions(_sam).Count(e => e.Kind == "week")));
        Assert.Equal(_sam + 69, news.Latest(_sam)!.Id);
        Assert.Equal(_sam + "w9", news.Latest(_sam, "week")!.Id);
        Assert.Empty(news.Editions(_admin));
        news.Save(_sam, new(true, "07:00", ["space"]));
        news.ForgetMember(_sam);
        Assert.Empty(news.Editions(_sam));
        Assert.False(news.Settings(_sam).On);
    }

    [Theory]
    [InlineData("7:00", "space")]
    [InlineData("25:00", "space")]
    [InlineData("07:00", "x")]
    public void Settings_that_make_no_sense_are_refused(string time, string topic) => Assert.NotNull(Make().Save(_sam, new(true, time, [topic])));

    [Fact]
    public async Task Only_the_person_themself_can_see_change_or_hear_it()
    {
        var news = agent.Services.GetRequiredService<DailyNews>();
        news.Keep(_sam, Edition with { Id = "sam-" + _sam });
        foreach (var (method, path, body) in new (HttpMethod, string, object?)[] { (HttpMethod.Get, "/api/news", null), (HttpMethod.Put, "/api/news/settings", new { on = true, time = "07:00", topics = new[] { "space" } }), (HttpMethod.Post, "/api/news/run", new { }), (HttpMethod.Post, "/api/news/speak", new { edition = "sam-" + _sam, page = 1 }), (HttpMethod.Post, "/api/news/open", new { edition = "sam-" + _sam, page = 2, story = 0, source = 0 }) })
            Assert.Equal(HttpStatusCode.Forbidden, (await Send(method, path, null, body)).Status);

        var admin = await Unlock(_admin, "4321");
        Assert.Equal(JsonValueKind.Null, JsonDocument.Parse((await Send(HttpMethod.Get, "/api/news?id=sam-" + _sam, admin)).Body).RootElement.GetProperty("edition").ValueKind);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "/api/news/speak", admin, new { edition = "sam-" + _sam, page = 1 })).Status);

        Assert.Contains("gone", (await Send(HttpMethod.Post, "/api/news/open", admin, new { edition = "sam-" + _sam, page = 2, story = 0, source = 0 })).Body);

        var sam = await Unlock(_sam, null);
        Assert.Contains("story has gone", (await Send(HttpMethod.Post, "/api/news/open", sam, new { edition = "sam-" + _sam, page = 2, story = 0, source = 9 })).Body);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(HttpMethod.Post, "/api/news/open", sam, new { edition = "sam-" + _sam, page = 2, story = 0, source = 0 })).Status); // their own, but there's no screen here to open it
        var mine = JsonDocument.Parse((await Send(HttpMethod.Get, "/api/news", sam)).Body).RootElement;
        Assert.Equal(5, mine.GetProperty("pages").GetArrayLength());
        Answers("voices", new { chosen = "amy", voices = Array.Empty<object>() });
        Answers("voices/try", new { wav = "UklGRg==" });
        var said = await Send(HttpMethod.Post, "/api/news/speak", sam, new { edition = "sam-" + _sam, page = 2, story = 1 });
        Assert.Equal("UklGRg==", JsonDocument.Parse(said.Body).RootElement.GetProperty("wav").GetString());
        Assert.Equal("Two. Two in full.", Sent("voices/try").Single()["text"]!.ToString());
        // Asked for on their own screen, it opens and reads itself out; to the Family account it's only a question for the AI.
        var reply = JsonDocument.Parse((await Send(HttpMethod.Post, "/api/ai/ask", sam, new { message = "read the Arsenal section", history = Array.Empty<object>() })).Body).RootElement;
        Assert.Equal(("news", "3:read:sam-" + _sam), (reply.GetProperty("show").GetProperty("screen").GetString(), reply.GetProperty("show").GetProperty("part").GetString()));
    }

    [Fact]
    public void Pages_hold_two_stories_each_after_a_front_page()
    {
        var pages = DailyNews.Pages(Edition, DateTime.Now);
        Assert.Equal(["Front page", "Arsenal", "Arsenal", "Pokémon cards", "Formula 1"], pages.Select(p => p.Title));
        Assert.Equal([0, 2, 1, 1, 1], pages.Select(p => p.Stories.Count));
        Assert.Equal(3, pages[2].First);
        Assert.Contains("Arsenal: Arsenal win again.", pages[0].Spoken);
        Assert.Contains("Nothing new on NHS.", pages[0].Spoken);
        Assert.Contains("I couldn't check space.", pages[0].Spoken);
        Assert.StartsWith("There's nothing new", DailyNews.Pages(Edition with { Topics = [new("NHS", "", [])] }, DateTime.Now)[0].Spoken);
    }

    [Theory]
    [InlineData("read me my news", null, "Here's today's news.", 1)]
    [InlineData("What's in the news today?", null, "Here's today's news.", 1)]
    [InlineData("hey GrevMind, can you read my daily news please", null, "Here's today's news.", 1)]
    [InlineData("read the Arsenal section", null, "Arsenal. One.", 3)]
    [InlineData("read me the news about pokemon cards", null, "Pokémon cards. Cards.", 4)]
    [InlineData("tell me the pokemon news", null, "Pokémon cards. Cards.", 4)]
    [InlineData("read the arsenel section", null, "Arsenal. One.", 3)]
    [InlineData("read page two", null, "Arsenal. One.", 2)]
    [InlineData("read page 5", null, "Formula 1. Cars.", 5)]
    [InlineData("read the last page", null, "Formula 1. Cars.", 5)]
    [InlineData("read page nine", null, "There are only 5 pages.", null)]
    [InlineData("read the second story about Arsenal", null, "Two. Two in full.", 2)]
    [InlineData("read the third story", 2, "Three. Three in full.", 3)]
    [InlineData("read the second story", 1, "Cards. Cards in full.", 4)]
    [InlineData("next", 2, "Arsenal, continued. Three.", 3)]
    [InlineData("carry on", 5, "That's the end of your news.", 5)]
    [InlineData("read that again", 4, "Pokémon cards. Cards.", 4)]
    [InlineData("read me all my news", null, "Here's today's news.", 5)]
    [InlineData("read the cricket section", 1, "There's nothing on that in your news. There's Arsenal, Pokémon cards and Formula 1.", null)]
    public void They_can_ask_for_any_part_of_it(string said, int? last, string starts, int? page)
    {
        var read = NewsReader.Choose(NewsReader.Tidy(said), DailyNews.Pages(Edition, DateTime.Now), last);
        Assert.NotNull(read);
        Assert.StartsWith(starts, read.Say);
        Assert.Equal(page, read.Page);
    }

    [Theory]
    [InlineData("next")]
    [InlineData("carry on")]
    [InlineData("read the second story")]
    [InlineData("add Arsenal tickets to the shopping list")]
    [InlineData("when do Arsenal play next?")]
    [InlineData("what's the news about cricket")]
    [InlineData("read the cricket section")]
    [InlineData("read me a story")]
    [InlineData("what's on the calendar today")]
    [InlineData("tell me the good news we got a puppy")]
    [InlineData("add newspaper to the shopping list")]
    [InlineData("play the next song")]
    public void Anything_else_is_for_the_ai(string said) => Assert.Null(NewsReader.Choose(NewsReader.Tidy(said), DailyNews.Pages(Edition, DateTime.Now), null));

    [Fact]
    public void It_is_only_ever_read_to_its_owner_and_next_wears_off()
    {
        var news = Make();
        var reader = new NewsReader(news, _clock);
        news.Keep(_sam, Edition with { Id = "r" + _sam });
        Assert.Null(reader.Answer("read me my news", null)); // a guest, or a voice nobody knows
        Assert.Null(reader.Answer("read the Arsenal section", _admin));
        Assert.NotNull(reader.Answer("read me my news", _sam));
        Assert.Equal(2, reader.Answer("next", _sam)!.Page);
        _clock.Now = _clock.Now.AddMinutes(6);
        Assert.Null(reader.Answer("next", _sam));

        news.ForgetMember(_sam);
        Assert.Null(reader.Answer("read me my news", _sam)); // it's off: the AI answers
        news.Save(_sam, new(true, "07:00", ["space"]));
        Assert.Equal("Your first news is due at 07:00.", reader.Answer("read me my news", _sam)!.Say);
    }

    [Fact]
    public void A_long_one_is_read_in_goes_and_said_in_pieces()
    {
        var words = string.Join(' ', Enumerable.Repeat("This is a sentence about it.", 60));
        var edition = Edition with { Topics = [.. Enumerable.Range(1, 6).Select(i => new NewsTopic("Topic" + i, "h", [new("T" + i, words, [])]))] };
        var pages = DailyNews.Pages(edition, DateTime.Now);
        var read = NewsReader.Choose("read all my news", pages, null)!;
        Assert.InRange(read.Say.Length, 1000, 4100);
        Assert.EndsWith("say next to carry on.", read.Say);
        Assert.InRange(read.Page!.Value, 2, 6);
        var parts = NewsVoice.Parts(words + " " + new string('a', 700));
        Assert.All(parts, p => Assert.InRange(p.Length, 1, 280));
        Assert.Equal((words + new string('a', 700)).Replace(" ", ""), string.Concat(parts).Replace(" ", ""));
    }

    private async Task<string> Unlock(string id, string? pin)
    {
        var response = await agent.Client.PostAsJsonAsync($"/api/members/{id}/unlock", new { pin });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString()!;
    }

    private async Task<(HttpStatusCode Status, string Body)> Send(HttpMethod method, string path, string? session, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (session is not null) request.Headers.Add("X-GrevOS-Member", session);
        if (body is not null) request.Content = JsonContent.Create(body);
        using var response = await agent.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }
}
