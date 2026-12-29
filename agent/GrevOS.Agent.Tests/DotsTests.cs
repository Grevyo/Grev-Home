using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Dots;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

public sealed class DotsTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private string adminId = "";

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
            status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    /// <summary>A Dot asks for a code, the screen adds it, and the Dot collects its key.</summary>
    private async Task<(string Id, HttpClient Dot)> AddDot(string name)
    {
        var hello = await (await Client.PostAsJsonAsync("/dots/pair", new { model = "Echo Dot (2nd gen)", version = "0.1" })).Content.ReadFromJsonAsync<JsonElement>();
        var pairing = hello.GetProperty("pairing").GetString();
        var code = hello.GetProperty("code").GetString()!;
        Assert.Matches("^[0-9]{4}$", code);
        var waiting = await (await Client.PostAsJsonAsync("/dots/pair/check", new { pairing })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(waiting.GetProperty("added").GetBoolean());

        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/dots/pair", new { code, name, room = "Kitchen", adminGrevId = adminId, adminPin = "0000" })).StatusCode);
        var added = await Client.PostAsJsonAsync("/api/dots/pair", new { code, name, room = "Kitchen", adminGrevId = adminId, adminPin = "4321" });
        added.EnsureSuccessStatusCode();
        var id = (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var done = await (await Client.PostAsJsonAsync("/dots/pair/check", new { pairing })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(id, done.GetProperty("dot").GetString());
        var key = done.GetProperty("key").GetString()!;
        // The key is given once.
        Assert.Equal(HttpStatusCode.NotFound, (await Client.PostAsJsonAsync("/dots/pair/check", new { pairing })).StatusCode);

        var dot = new HttpClient { BaseAddress = Client.BaseAddress };
        dot.DefaultRequestHeaders.Add(AgentHost.DotTokenHeader, key);
        return (id, dot);
    }

    [Fact]
    public async Task A_dot_is_added_with_its_code_and_gets_its_settings_as_soon_as_they_change()
    {
        var (id, dot) = await AddDot("Kitchen Dot");
        var me = await dot.GetFromJsonAsync<JsonElement>("/dots/me");
        Assert.Equal("Kitchen Dot", me.GetProperty("settings").GetProperty("name").GetString());
        Assert.Equal("listen", me.GetProperty("settings").GetProperty("buttons").GetProperty("action.press").GetProperty("kind").GetString());
        var revision = me.GetProperty("revision").GetInt64();

        // The Dot waits; a change on the screen answers it straight away.
        var waiting = dot.GetFromJsonAsync<JsonElement>($"/dots/me?revision={revision}&wait=20");
        await Task.Delay(200);
        Assert.False(waiting.IsCompleted);
        var settings = JsonNode.Parse(me.GetProperty("settings").GetRawText())!;
        settings["name"] = "Big kitchen Dot";
        settings["ring"]!["colour"] = "not a colour";
        settings["sound"]!["volume"] = 99;
        (await Client.PutAsJsonAsync($"/api/dots/{id}", settings)).EnsureSuccessStatusCode();
        var changed = await waiting.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("Big kitchen Dot", changed.GetProperty("settings").GetProperty("name").GetString());
        Assert.Equal("#2FC7FF", changed.GetProperty("settings").GetProperty("ring").GetProperty("colour").GetString());
        Assert.Equal(10, changed.GetProperty("settings").GetProperty("sound").GetProperty("volume").GetInt32());

        // "Find it" reaches the Dot too.
        (await Client.PostAsJsonAsync($"/api/dots/{id}/test", new { kind = "flash" })).EnsureSuccessStatusCode();
        var told = await dot.GetFromJsonAsync<JsonElement>($"/dots/me?revision={changed.GetProperty("revision").GetInt64()}&wait=5");
        Assert.Equal("flash", told.GetProperty("commands")[0].GetProperty("kind").GetString());

        (await dot.PostAsJsonAsync("/dots/me/state", new { volume = 4, muted = false, version = "0.1.1" })).EnsureSuccessStatusCode();
        var listed = (await Client.GetFromJsonAsync<JsonElement>("/api/dots")).GetProperty("dots").EnumerateArray().First(d => d.GetProperty("id").GetString() == id);
        Assert.True(listed.GetProperty("online").GetBoolean());
        Assert.Equal(4, listed.GetProperty("state").GetProperty("volume").GetInt32());
    }

    [Fact]
    public async Task Buttons_and_shortcuts_do_what_they_are_set_to()
    {
        var (id, dot) = await AddDot("Hall Dot");
        var press = await (await dot.PostAsJsonAsync("/dots/me/press", new { button = "action", hold = false })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(press.GetProperty("listen").GetBoolean());
        var volume = await (await dot.PostAsJsonAsync("/dots/me/press", new { button = "up", hold = false })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(volume.GetProperty("own").GetBoolean());

        var settings = JsonNode.Parse((await dot.GetFromJsonAsync<JsonElement>("/dots/me")).GetProperty("settings").GetRawText())!;
        settings["buttons"]!["action.hold"] = new JsonObject { ["kind"] = "run", ["text"] = "we need pineapple" };
        settings["shortcuts"] = new JsonArray(new JsonObject { ["phrase"] = "Goodnight", ["run"] = "we need custard\nwe need jelly" });
        (await Client.PutAsJsonAsync($"/api/dots/{id}", settings)).EnsureSuccessStatusCode();

        var held = await (await dot.PostAsJsonAsync("/dots/me/press", new { button = "action", hold = true })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("Pineapple", held.GetProperty("say").GetString());
        var night = await (await dot.PostAsJsonAsync("/dots/me/ask", new { text = "goodnight." })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("Custard", night.GetProperty("say").GetString());
        Assert.Contains("Jelly", night.GetProperty("say").GetString());
        // Nobody's on the screen and it doesn't know the voice: it asks, and listens for the answer.
        var asked = await Ask(dot, "what's the shopping list");
        Assert.Equal("Who's asking?", asked.GetProperty("say").GetString());
        Assert.True(asked.GetProperty("listen").GetBoolean());
        var list = await Ask(dot, "it's admin");
        Assert.Contains("Jelly", list.GetProperty("say").GetString());
        // And remembers for a while.
        Assert.Contains("Jelly", (await Ask(dot, "what's on the shopping list")).GetProperty("say").GetString());

        // The screen shows what it heard and why it answered, newest first, including a wake with no words after it.
        await dot.PostAsJsonAsync("/dots/me/ask", new { text = "", wake = "grevmind", score = 0.62 });
        var heard = await Client.GetFromJsonAsync<JsonElement>($"/api/dots/heard?dot={id}");
        Assert.Equal("Woke, but heard no words after it", heard[0].GetProperty("why").GetString());
        Assert.Equal("grevmind", heard[0].GetProperty("wake").GetString());
        Assert.Equal(0.62, heard[0].GetProperty("score").GetDouble(), 3);
        Assert.StartsWith("Answered as", heard[1].GetProperty("why").GetString());
        Assert.Contains("last few minutes", heard[1].GetProperty("why").GetString());
        // Answered as admin, so with nobody unlocked the answer itself isn't shown.
        Assert.True(heard[1].GetProperty("private").GetBoolean());
        Assert.Equal(JsonValueKind.Null, heard[1].GetProperty("said").ValueKind);
        Assert.Contains(heard.EnumerateArray(), h => h.GetProperty("why").GetString() == "Didn't know whose voice it was, so it asked");
        Assert.Contains(heard.EnumerateArray(), h => h.GetProperty("why").GetString() == "Matched the shortcut \"Goodnight\"");
        (await Client.PostAsJsonAsync("/api/dots/heard/clear", new { dot = id })).EnsureSuccessStatusCode();
        Assert.Equal(0, (await Client.GetFromJsonAsync<JsonElement>($"/api/dots/heard?dot={id}")).GetArrayLength());
    }

    [Fact]
    public async Task A_song_plays_on_the_dot_that_was_asked_unless_it_is_set_to_the_screen()
    {
        var (id, dot) = await AddDot("Lounge Dot");
        const string gm = "http://gm-home-dot-music.test:8090/v1";
        (await Client.PutAsJsonAsync("/api/ai", new
        {
            connection = new { type = "openai", url = gm, model = "gm-home-1", name = "GM", shareHousehold = true, allowActions = true },
            adminGrevId = adminId, adminPin = "4321",
        })).EnsureSuccessStatusCode();
        var settings = JsonNode.Parse((await dot.GetFromJsonAsync<JsonElement>("/dots/me")).GetProperty("settings").GetRawText())!;
        Assert.Equal("dot", settings["sound"]!["musicOn"]!.GetValue<string>());
        settings["voice"]!["memberId"] = "family";
        (await Client.PutAsJsonAsync($"/api/dots/{id}", settings)).EnsureSuccessStatusCode();

        void Song() => QueueSong(gm);

        var dots = agent.Services.GetRequiredService<DotsService>();
        var sessions = agent.Services.GetRequiredService<GrevOS.Agent.Data.MemberSessions>();
        sessions.OnScreen(null);
        var shows = dots.Shows;

        // A Dot whose program can't play songs yet: it plays on the screen, and says so.
        Song();
        var cant = await Ask(dot, "play starry eyed on YouTube Music");
        Assert.Equal("Playing Starry Eyed · Ellie Goulding on the screen.", cant.GetProperty("say").GetString());
        Assert.Equal(JsonValueKind.Null, cant.GetProperty("play").ValueKind);
        Assert.Equal(++shows, dots.Shows);

        // The screen's locked: nothing opens over it, but the song's sound plays on the tablet behind it, from the
        // audio service on the AI's server, and "stop" stops it.
        sessions.OnScreen(null, locked: true);
        Song();
        var locked = await Ask(dot, "play starry eyed on YouTube Music");
        Assert.Equal("Playing Starry Eyed · Ellie Goulding on the tablet.", locked.GetProperty("say").GetString());
        Assert.Equal(++shows, dots.Shows);
        var sound = (await dots.WaitShowAsync(shows - 1, TimeSpan.Zero, CancellationToken.None))!.Show;
        Assert.Equal("sound", sound.Screen);
        Assert.Equal("http://gm-home-dot-music.test:10600/audio/U7bcxUC18Jg", JsonNode.Parse(sound.Part)!["url"]!.GetValue<string>());
        Assert.True((await Ask(dot, "stop the music")).GetProperty("stop").GetBoolean());
        Assert.Equal(++shows, dots.Shows);
        Assert.Equal("pause", (await dots.WaitShowAsync(shows - 1, TimeSpan.Zero, CancellationToken.None))!.Show.Screen);
        // The Dot's stop button stops it too.
        Song();
        await Ask(dot, "play starry eyed on YouTube Music");
        shows++;
        Assert.True((await dots.PressAsync(id, "action", true, CancellationToken.None)).Stop);
        Assert.Equal(++shows, dots.Shows);
        sessions.OnScreen(null);

        (await dot.PostAsJsonAsync("/dots/me/state", new { volume = 5, can = new[] { "play", "fly" } })).EnsureSuccessStatusCode();
        Song();
        var here = await Ask(dot, "play starry eyed on YouTube Music");
        Assert.Equal("Playing Starry Eyed · Ellie Goulding.", here.GetProperty("say").GetString());
        Assert.Equal("U7bcxUC18Jg", here.GetProperty("play").GetProperty("youtube")[0].GetString());
        Assert.Equal("Starry Eyed · Ellie Goulding", here.GetProperty("play").GetProperty("title").GetString());
        Assert.Equal(shows, dots.Shows); // nothing opened on the screen

        Assert.True((await Ask(dot, "Stop the music.")).GetProperty("stop").GetBoolean());
        Assert.Equal(++shows, dots.Shows); // the screen pauses whatever it's playing too

        settings["sound"]!["musicOn"] = "screen";
        (await Client.PutAsJsonAsync($"/api/dots/{id}", settings)).EnsureSuccessStatusCode();
        Song();
        var there = await Ask(dot, "play starry eyed on YouTube Music");
        Assert.Equal(JsonValueKind.Null, there.GetProperty("play").ValueKind);
        Assert.Equal("music", there.GetProperty("show").GetProperty("screen").GetString());
        Assert.Equal(shows + 1, dots.Shows);
        Assert.Equal(["play"], dots.Get(id)!.State.Can);
    }

    [Fact]
    public async Task Pause_and_close_said_to_a_dot_pause_and_close_what_plays_on_the_tablet()
    {
        var (_, dot) = await AddDot("Lounge Dot");
        var dots = agent.Services.GetRequiredService<DotsService>();
        var kiosk = Path.Combine(agent.SysRoot, "run", "grevos-kiosk");
        var request = Path.Combine(agent.SysRoot, "run", "grevos-apps", "request.json");
        JsonElement Request() => JsonDocument.Parse(File.ReadAllText(request)).RootElement;
        Directory.CreateDirectory(kiosk);
        var catalogue = Path.Combine(agent.SysRoot, "usr", "share", "grevos", "store", "catalogue.json");
        Directory.CreateDirectory(Path.GetDirectoryName(catalogue)!);
        if (!File.Exists(catalogue)) File.Copy(StoreApiTests.ShippedCatalogue(), catalogue);
        // YouTube is minimised, and YouTube Music is on the screen.
        File.WriteAllText(Path.Combine(kiosk, "apps.json"), """
            {"state":"running","app":"youtube-music","open":[{"app":"youtube","profile":"family"},{"app":"youtube-music","profile":"family"}]}
            """);
        try
        {
            var shows = dots.Shows;
            string? last = null;
            foreach (var said in new[] { "Pause.", "Pause the music, please.", "Can you pause YouTube?", "stop the video", "Stop." })
            {
                Assert.True((await Ask(dot, said)).GetProperty("stop").GetBoolean());
                Assert.Equal("pause", Request().GetProperty("action").GetString());
                Assert.Equal(++shows, dots.Shows);
                Assert.Equal("pause", (await dots.WaitShowAsync(shows - 1, TimeSpan.Zero, CancellationToken.None))!.Show.Screen);
            }

            // The launcher: an app it's asked to close goes from its report.
            void Opened(string state, string? app, params string[] open) => File.WriteAllText(Path.Combine(kiosk, "apps.json"),
                JsonSerializer.Serialize(new { state, app, open = open.Select(a => new { app = a, profile = "family" }) }));
            async Task Closes(string said, string app, string say)
            {
                Opened("running", "youtube-music", "youtube", "youtube-music");
                var asking = Ask(dot, said);
                for (var i = 0; i < 100 && !(Request().GetProperty("action").GetString() == "close" && Request().GetProperty("id").GetString() != last); i++) await Task.Delay(20);
                Assert.False(asking.IsCompleted); // it's still open, so it doesn't say it has closed
                last = Request().GetProperty("id").GetString();
                Opened("idle", null, app == "youtube" ? "youtube-music" : "youtube");
                var reply = await asking;
                Assert.Equal(say, reply.GetProperty("say").GetString());
                Assert.True(reply.GetProperty("stop").GetBoolean());
                Assert.Equal("close", Request().GetProperty("action").GetString());
                Assert.Equal(app, Request().GetProperty("app").GetString());
                Assert.Equal(++shows, dots.Shows);
                Assert.Equal("close", (await dots.WaitShowAsync(shows - 1, TimeSpan.Zero, CancellationToken.None))!.Show.Screen);
            }
            await Closes("Close the app.", "youtube-music", "Closed YouTube Music.");
            await Closes("close it please", "youtube-music", "Closed YouTube Music.");
            await Closes("Close YouTube.", "youtube", "Closed YouTube.");
            await Closes("Could you close YouTube Music?", "youtube-music", "Closed YouTube Music.");

            await Closes("Close that down, stop the song.", "youtube-music", "Closed YouTube Music.");
            await Closes("YouTube music is still open close it", "youtube-music", "Closed YouTube Music.");
            await Closes("I want you to close YouTube music.", "youtube-music", "Closed YouTube Music.");
            await Closes("Why have you done that? I've asked you to close the app YouTube news.", "youtube-music", "Closed YouTube Music.");

            // It won't close: it says so.
            GrevOS.Agent.Store.AppSessionService.CloseWithin = TimeSpan.FromMilliseconds(300);
            Opened("running", "youtube", "youtube");
            Assert.Equal("I asked YouTube to close, but it's still open.", (await Ask(dot, "close YouTube")).GetProperty("say").GetString());
            shows++;

            // A named app that isn't open closes no other app: only Grev Home's own player.
            File.WriteAllText(Path.Combine(kiosk, "apps.json"), """{"state":"running","app":"netflix","open":[{"app":"netflix","profile":"family"}]}""");
            var unrelated = Request().GetProperty("id").GetString();
            var notOpen = await Ask(dot, "close YouTube");
            Assert.Equal("YouTube isn't open.", notOpen.GetProperty("say").GetString());
            Assert.Equal(unrelated, Request().GetProperty("id").GetString());
            Assert.Equal(++shows, dots.Shows);

            // Not about an app or anything playing: it isn't taken as closing anything.
            var before = Request().GetProperty("id").GetString();
            var blinds = await Ask(dot, "close the blinds");
            Assert.DoesNotContain("losed", blinds.GetProperty("say").GetString());
            Assert.Equal(before, Request().GetProperty("id").GetString());
        }
        finally
        {
            File.Delete(Path.Combine(kiosk, "apps.json"));
            GrevOS.Agent.Store.AppSessionService.CloseWithin = TimeSpan.FromSeconds(8);
        }
    }

    [Theory]
    [InlineData("Close everything YouTube.", "YouTube,YouTube Music")]
    [InlineData("Close YouTube close the app YouTube", "YouTube")]
    [InlineData("close Prime", "Prime Video")]
    [InlineData("can you just shut Netflix down please", "Netflix")]
    [InlineData("close the app", "")]
    [InlineData("close everything", "all")]
    [InlineData("close Spotify", null)]
    [InlineData("Close the engine.", null)]
    [InlineData("close the blinds", null)]
    [InlineData("don't close YouTube", null)]
    [InlineData("remind me to close YouTube at nine", null)]
    [InlineData("add close the shed to the list", null)]
    [InlineData("what time does the shop close", null)]
    [InlineData("the shops are close", null)]
    public void What_close_is_about(string said, string? closes)
    {
        var found = GrevOS.Agent.Dots.DotsService.ToClose(said, ["YouTube", "YouTube Music", "Netflix", "Prime Video"]);
        Assert.Equal(closes, found is null ? null : found.All ? "all" : string.Join(',', found.Names));
        Assert.Null(found?.NotOpen);
    }

    [Fact]
    public async Task A_song_asked_for_on_a_dot_plays_through_it_until_it_is_switched_back_or_goes_quiet()
    {
        var (id, dot) = await AddDot("Kitchen Speaker");
        const string gm = "http://gm-home-dot-speaker.test:8090/v1";
        (await Client.PutAsJsonAsync("/api/ai", new
        {
            connection = new { type = "openai", url = gm, model = "gm-home-1", name = "GM", shareHousehold = true, allowActions = true },
            adminGrevId = adminId, adminPin = "4321",
        })).EnsureSuccessStatusCode();
        var settings = JsonNode.Parse((await dot.GetFromJsonAsync<JsonElement>("/dots/me")).GetProperty("settings").GetRawText())!;
        settings["voice"]!["memberId"] = "family";
        settings["sound"]!["musicOn"] = "screen";
        (await Client.PutAsJsonAsync($"/api/dots/{id}", settings)).EnsureSuccessStatusCode();
        agent.Services.GetRequiredService<GrevOS.Agent.Data.MemberSessions>().OnScreen(null);
        var dots = agent.Services.GetRequiredService<DotsService>();
        var request = Path.Combine(agent.SysRoot, "run/grevos-apps/speaker.json");
        var status = Path.Combine(agent.SysRoot, "run/grevos-kiosk/speaker.json");
        async Task<JsonElement> Out() => await Client.GetFromJsonAsync<JsonElement>("/api/sound/out");

        // Until its program says it can be a speaker, it isn't offered.
        Assert.DoesNotContain((await Out()).GetProperty("dots").EnumerateArray(), d => d.GetProperty("id").GetString() == id);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/sound/out", new { dot = id })).StatusCode);
        (await dot.PostAsJsonAsync("/dots/me/state", new { volume = 5, address = "192.168.1.70", can = new[] { "speaker" } })).EnsureSuccessStatusCode();
        Assert.Contains((await Out()).GetProperty("dots").EnumerateArray(), d => d.GetProperty("id").GetString() == id);

        // A song asked for on it opens on the screen, and its sound comes out of the Dot, with a key only it hears.
        QueueSong(gm);
        Assert.Equal("music", (await Ask(dot, "play starry eyed on YouTube Music")).GetProperty("show").GetProperty("screen").GetString());
        var now = await Out();
        Assert.Equal(id, now.GetProperty("dot").GetString());
        Assert.True(now.GetProperty("auto").GetBoolean());
        var sent = JsonNode.Parse(File.ReadAllText(request))!;
        Assert.Equal("192.168.1.70", sent["address"]!.GetValue<string>());
        Assert.Equal(DotsService.SpeakerPort, sent["port"]!.GetValue<int>());
        var me = await dot.GetFromJsonAsync<JsonElement>("/dots/me");
        Assert.Equal(sent["token"]!.GetValue<string>(), me.GetProperty("speaker").GetProperty("token").GetString());

        // If the Dot comes back on another address, the sound follows it, with the same key.
        (await dot.PostAsJsonAsync("/dots/me/state", new { volume = 5, address = "192.168.1.71", can = new[] { "speaker" } })).EnsureSuccessStatusCode();
        var moved = JsonNode.Parse(File.ReadAllText(request))!;
        Assert.Equal("192.168.1.71", moved["address"]!.GetValue<string>());
        Assert.Equal(sent["token"]!.GetValue<string>(), moved["token"]!.GetValue<string>());

        // It stays while something plays, and comes back to the tablet once nothing has for a while.
        var later = DateTimeOffset.UtcNow + DotsService.SoundOutQuiet + TimeSpan.FromMinutes(1);
        Directory.CreateDirectory(Path.GetDirectoryName(status)!);
        File.WriteAllText(status, $$"""{"dot": "{{id}}", "sending": true, "playing": true}""");
        dots.CheckSoundOut(later);
        Assert.Equal(id, (await Out()).GetProperty("dot").GetString());
        File.WriteAllText(status, $$"""{"dot": "{{id}}", "sending": true, "playing": false}""");
        dots.CheckSoundOut(later + DotsService.SoundOutQuiet);
        Assert.Equal(JsonValueKind.Null, (await Out()).GetProperty("dot").ValueKind);
        Assert.Null(JsonNode.Parse(File.ReadAllText(request))!["dot"]);
        Assert.Equal(JsonValueKind.Null, (await dot.GetFromJsonAsync<JsonElement>("/dots/me")).GetProperty("speaker").ValueKind);

        // Chosen on the screen, it stays until it's switched back.
        (await Client.PutAsJsonAsync("/api/sound/out", new { dot = id })).EnsureSuccessStatusCode();
        Assert.False((await Out()).GetProperty("auto").GetBoolean());
        dots.CheckSoundOut(DateTimeOffset.UtcNow + DotsService.SoundOutQuiet * 3);
        Assert.Equal(id, (await Out()).GetProperty("dot").GetString());
        (await Client.PutAsJsonAsync("/api/sound/out", new { dot = (string?)null })).EnsureSuccessStatusCode();
        Assert.Equal(JsonValueKind.Null, (await Out()).GetProperty("dot").ValueKind);
    }

    [Fact]
    public async Task A_dot_listens_for_the_answer_to_its_question_and_waits_when_cut_off()
    {
        var (id, dot) = await AddDot("Kitchen Dot");
        const string gm = "http://gm-home-dot-talk.test:8090/v1";
        (await Client.PutAsJsonAsync("/api/ai", new
        {
            connection = new { type = "openai", url = gm, model = "gm-home-1", name = "GM", shareHousehold = true, allowActions = true },
            adminGrevId = adminId, adminPin = "4321",
        })).EnsureSuccessStatusCode();
        var settings = JsonNode.Parse((await dot.GetFromJsonAsync<JsonElement>("/dots/me")).GetProperty("settings").GetRawText())!;
        settings["voice"]!["memberId"] = "family";
        (await Client.PutAsJsonAsync($"/api/dots/{id}", settings)).EnsureSuccessStatusCode();
        var queue = agent.Feeds.Queued.GetOrAdd(gm + "/chat/completions", _ => new());
        string Last() => JsonNode.Parse(agent.Feeds.Seen.Last(x => x.Url == gm + "/chat/completions").Body)!["messages"]!.AsArray()[^1]!["content"]!.GetValue<string>();

        // Cut off part way: it asks them to go on, and puts the two parts together.
        var cut = await Ask(dot, "Add to the calendar");
        Assert.Equal("Go on.", cut.GetProperty("say").GetString());
        Assert.True(cut.GetProperty("listen").GetBoolean());
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "What time is it at?" } } } }));
        var asked = await Ask(dot, "Santa Claus");
        Assert.Contains("]\nAdd to the calendar Santa Claus\n[", Last());
        // It asked something back: the Dot listens for the answer, which goes with what was said before.
        Assert.True(asked.GetProperty("listen").GetBoolean());
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Done." } } } }));
        var done = await Ask(dot, "3pm");
        Assert.False(done.GetProperty("listen").GetBoolean());
        var sent = JsonNode.Parse(agent.Feeds.Seen.Last(x => x.Url == gm + "/chat/completions").Body)!["messages"]!.AsArray();
        Assert.Contains(sent, m => m!["content"]?.GetValue<string>() == "What time is it at?");
        Assert.False(GrevOS.Agent.Dots.DotsService.LooksCutOff("turn the lights on"));
        Assert.True(GrevOS.Agent.Dots.DotsService.LooksCutOff("remind me to"));
        Assert.False(GrevOS.Agent.Dots.DotsService.LooksCutOff("What can you play?"));
        Assert.False(GrevOS.Agent.Dots.DotsService.LooksCutOff("what are you called"));

        // "Stop" drops a request it was waiting to hear the rest of.
        Assert.Equal("Go on.", (await Ask(dot, "Remind me to")).GetProperty("say").GetString());
        Assert.True((await Ask(dot, "stop")).GetProperty("stop").GetBoolean());
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Sunny." } } } }));
        await Ask(dot, "Tell me the weather");
        Assert.DoesNotContain("Remind me", Last());
    }

    [Fact]
    public async Task A_misheard_name_is_asked_about_and_the_dot_listens_for_the_answer()
    {
        var (_, dot) = await AddDot("Pantry Dot");
        await Ask(dot, "add marshmallows to the shopping list");
        await Ask(dot, "family");
        var asked = await Ask(dot, "take the marshmellos off the shopping list");
        Assert.Equal("Did you mean marshmallows?", asked.GetProperty("say").GetString());
        Assert.True(asked.GetProperty("listen").GetBoolean());
        Assert.Equal("Took marshmallows off the shopping list.", (await Ask(dot, "Yes.")).GetProperty("say").GetString());
    }

    /// <summary>The AI and YouTube Music answer the next "play starry eyed" with Starry Eyed.</summary>
    private void QueueSong(string gm)
    {
        var queue = agent.Feeds.Queued.GetOrAdd(gm + "/chat/completions", _ => new());
        queue.Enqueue(JsonSerializer.Serialize(new
        {
            choices = new[] { new { message = new { role = "assistant", content = (string?)null, tool_calls = new[] { new { id = "c1", type = "function", function = new { name = "play_youtube", arguments = "{\"search\":\"starry eyed\",\"what\":\"song\"}" } } } } } },
        }));
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Playing Starry Eyed." } } } }));
        agent.Feeds.Queued.GetOrAdd(GrevOS.Agent.Kitchen.VideoService.MusicSearchUrl, _ => new()).Enqueue(JsonSerializer.Serialize(new
        {
            contents = new { tabbedSearchResultsRenderer = new { tabs = new[] { new { content = new { sections = new[] { new { musicShelfRenderer = new { contents = new[] { new
            {
                musicResponsiveListItemRenderer = new
                {
                    playlistItemData = new { videoId = "U7bcxUC18Jg" },
                    flexColumns = new object[]
                    {
                        new { musicResponsiveListItemFlexColumnRenderer = new { text = new { runs = new[] { new { text = "Starry Eyed" } } } } },
                        new { musicResponsiveListItemFlexColumnRenderer = new { text = new { runs = new[] { new { text = "Ellie Goulding" } } } } },
                    },
                },
            } } } } } } } } } },
        }));
    }

    private static async Task<JsonElement> Ask(HttpClient dot, string text, float[]? voice = null) =>
        await (await dot.PostAsJsonAsync("/dots/me/ask", new { text, voice })).Content.ReadFromJsonAsync<JsonElement>();

    private static float[] Voice(int seed, double wobble = 0)
    {
        var random = new Random(seed);
        var v = Enumerable.Range(0, VoiceService.Size).Select(_ => (float)(random.NextDouble() - 0.5)).ToArray();
        if (wobble > 0)
        {
            var noise = new Random(seed + 1000);
            for (var i = 0; i < v.Length; i++) v[i] += (float)((noise.NextDouble() - 0.5) * wobble);
        }
        return v;
    }

    [Fact]
    public async Task A_guest_gets_no_family_lists_and_a_muddled_answer_is_asked_again()
    {
        var (_, dot) = await AddDot("Porch Dot");
        Assert.Equal("Who's asking?", (await Ask(dot, "what's the shopping list")).GetProperty("say").GetString());
        // "Stop" while it waits for a name stops, and it forgets the question.
        Assert.True((await Ask(dot, "stop")).GetProperty("stop").GetBoolean());
        Assert.Equal("Who's asking?", (await Ask(dot, "what's the shopping list")).GetProperty("say").GetString());
        var again = await Ask(dot, "erm");
        Assert.Contains("didn't catch", again.GetProperty("say").GetString());
        Assert.True(again.GetProperty("listen").GetBoolean());
        var guest = await Ask(dot, "I'm a guest");
        // "Everyone" is the household, even with an Eve in the family.
        (await Client.PostAsJsonAsync("/api/members", new { name = "Eve", colour = "#FF8800", adminGrevId = adminId, adminPin = "4321" })).EnsureSuccessStatusCode();
        var dots = agent.Services.GetRequiredService<DotsService>();
        Assert.Equal("family", dots.SpeakerIn("everyone")!.Kind);
        Assert.Equal("Eve", dots.SpeakerIn("it's eve")!.Name);
        // Names heard a little wrong.
        (await Client.PostAsJsonAsync("/api/members", new { name = "Grev", colour = "#FF8800", adminGrevId = adminId, adminPin = "4321" })).EnsureSuccessStatusCode();
        Assert.Equal("Grev", dots.SpeakerIn("Grave.")!.Name);
        Assert.Equal("Grev", dots.SpeakerIn("Brev!")!.Name);
        Assert.Equal("Admin", dots.SpeakerIn("Admen")!.Name);
        (await Client.PostAsJsonAsync("/api/members", new { name = "Nate", colour = "#FF8800", adminGrevId = adminId, adminPin = "4321" })).EnsureSuccessStatusCode();
        Assert.Equal("Grev", dots.SpeakerIn("my name is Grave")!.Name);
        Assert.Equal("Grev", dots.SpeakerIn("it's Brev speaking")!.Name);
        Assert.Null(dots.SpeakerIn("hmm"));
        Assert.Null(dots.SpeakerIn("banana"));
        Assert.DoesNotContain("Who's asking", guest.GetProperty("say").GetString());
        Assert.DoesNotContain("Jelly", guest.GetProperty("say").GetString());
    }

    [Fact]
    public async Task A_dot_knows_a_voice_it_has_learned_and_who_is_unlocked_on_the_screen()
    {
        var (id, dot) = await AddDot("Study Dot");
        // Only the person themselves (unlocked) or an admin can start it, and only for this Dot.
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync($"/api/dots/{id}/learn-voice", new { grevId = adminId })).StatusCode);
        Assert.False((await dot.PostAsJsonAsync("/dots/me/voice", new { member = adminId, voice = Voice(1) })).IsSuccessStatusCode);
        (await Client.PostAsJsonAsync($"/api/dots/{id}/learn-voice", new { grevId = adminId, adminGrevId = adminId, adminPin = "4321" })).EnsureSuccessStatusCode();
        var told = await dot.GetFromJsonAsync<JsonElement>("/dots/me");
        var learn = told.GetProperty("commands").EnumerateArray().Last();
        Assert.Equal("learn-voice", learn.GetProperty("kind").GetString());
        Assert.Equal(adminId, learn.GetProperty("member").GetString());
        for (var n = 0; n < 3; n++) (await dot.PostAsJsonAsync("/dots/me/voice", new { member = adminId, voice = Voice(1, 0.2) })).EnsureSuccessStatusCode();
        var voices = await Client.GetFromJsonAsync<JsonElement>("/api/voices");
        Assert.Equal(3, voices.GetProperty("voices").GetProperty(adminId).GetInt32());
        Assert.Equal(3, voices.GetProperty("heard").GetProperty(adminId).GetInt32());
        // Teaching on another Dot starts counting again.
        var (moreId, _) = await AddDot("Loft Dot");
        (await Client.PostAsJsonAsync($"/api/dots/{moreId}/learn-voice", new { grevId = adminId, adminGrevId = adminId, adminPin = "4321" })).EnsureSuccessStatusCode();
        Assert.Equal(0, (await Client.GetFromJsonAsync<JsonElement>("/api/voices")).GetProperty("heard").GetProperty(adminId).GetInt32());
        Assert.False((await dot.PostAsJsonAsync("/dots/me/voice", new { member = adminId, voice = Voice(1, 0.2) })).IsSuccessStatusCode);

        // A stranger's voice is asked who they are; the admin's is answered straight away.
        Assert.Equal("Who's asking?", (await Ask(dot, "what's the shopping list", Voice(2))).GetProperty("say").GetString());
        Assert.Contains("didn't catch", (await Ask(dot, "hmm")).GetProperty("say").GetString());
        await Ask(dot, "hmm"); // a guest, then
        var (_, other) = await AddDot("Landing Dot");
        Assert.NotEqual("Who's asking?", (await Ask(other, "what's the shopping list", Voice(1, 0.3))).GetProperty("say").GetString());

        // Whoever's unlocked on the screen is who's asking.
        var (_, third) = await AddDot("Utility Dot");
        var session = (await (await Client.PostAsJsonAsync($"/api/members/{adminId}/unlock", new { pin = "4321" })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString()!;
        using (var screen = new HttpRequestMessage(HttpMethod.Post, "/api/screen"))
        {
            screen.Headers.Add("X-GrevOS-Member", session);
            (await Client.SendAsync(screen)).EnsureSuccessStatusCode();
        }
        Assert.NotEqual("Who's asking?", (await Ask(third, "what's the shopping list")).GetProperty("say").GetString());
        // Their own daily news is read to them, a part at a time, and to nobody else.
        agent.Services.GetRequiredService<GrevOS.Agent.Assistant.DailyNews>().Keep(adminId, new("dot-news", DateTimeOffset.Now, "m", [new("Arsenal", "They won", [new("Late winner", "They won 2-1.", [])])]));
        Assert.StartsWith("Here's today's news. Arsenal: They won.", (await Ask(third, "read me my news")).GetProperty("say").GetString());
        Assert.Equal("Arsenal. Late winner. They won 2-1.", (await Ask(third, "next")).GetProperty("say").GetString());
        (await Client.PostAsync("/api/screen", null)).EnsureSuccessStatusCode(); // locked again
        var (_, guests) = await AddDot("Porch Dot");
        Assert.Equal("Who's asking?", (await Ask(guests, "read the arsenal section")).GetProperty("say").GetString());
        Assert.DoesNotContain("2-1", (await Ask(guests, "guest")).GetProperty("say").GetString());
        var (_, fourth) = await AddDot("Garage Dot");
        Assert.Equal("Who's asking?", (await Ask(fourth, "what's the shopping list")).GetProperty("say").GetString());

        (await Client.PostAsJsonAsync("/api/voices/forget", new { grevId = adminId, adminGrevId = adminId, adminPin = "4321" })).EnsureSuccessStatusCode();
        Assert.False((await Client.GetFromJsonAsync<JsonElement>("/api/voices")).GetProperty("voices").TryGetProperty(adminId, out _));
    }

    [Fact]
    public async Task Only_its_own_key_works_and_a_removed_dot_is_shut_out()
    {
        using var stranger = new HttpClient { BaseAddress = Client.BaseAddress };
        stranger.DefaultRequestHeaders.Add(AgentHost.DotTokenHeader, "nope");
        Assert.Equal(HttpStatusCode.Unauthorized, (await stranger.GetAsync("/dots/me")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.PostAsJsonAsync("/api/dots/pair", new { code = "0000", adminGrevId = adminId, adminPin = "4321" })).StatusCode);

        var (id, dot) = await AddDot("Spare Dot");
        Assert.Equal(HttpStatusCode.OK, (await dot.GetAsync("/dots/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync($"/api/dots/{id}/remove", new { adminGrevId = adminId, adminPin = "0000" })).StatusCode);
        (await Client.PostAsJsonAsync($"/api/dots/{id}/remove", new { adminGrevId = adminId, adminPin = "4321" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, (await dot.GetAsync("/dots/me")).StatusCode);
    }

    [Fact]
    public void Settings_are_made_safe()
    {
        var bad = DotsService.Defaults("", "") with
        {
            Name = new string('x', 100),
            Voice = new DotVoice("ok_google", 50, "", true),
            Buttons = new Dictionary<string, DotAction> { ["action.press"] = new("explode"), ["up.press"] = new("run", "  ") },
        };
        var safe = DotsService.Tidy(bad);
        Assert.Equal(40, safe.Name.Length);
        Assert.Equal("alexa", safe.Voice.WakeWord);
        Assert.Equal(10, safe.Voice.Sensitivity);
        Assert.Null(safe.Voice.MemberId);
        Assert.Equal("listen", safe.Buttons["action.press"].Kind);
        Assert.Equal("none", safe.Buttons["up.press"].Kind);
        Assert.Equal(8, safe.Buttons.Count);
        Assert.Equal("family", DotsService.Tidy(bad with { Voice = new DotVoice("alexa", 5, "family", true) }).Voice.MemberId);
    }
}
