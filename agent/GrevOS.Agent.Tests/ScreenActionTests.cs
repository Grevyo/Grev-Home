using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Dots;
using GrevOS.Agent.Store;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>What's asked of the screen by voice: the AI picks it apart, each thing is really done, and only what happened is said.</summary>
public sealed class ScreenActionTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private const string Url = "http://gm-screen.test:8090/v1/chat/completions";
    private string Kiosk => Path.Combine(agent.SysRoot, "run", "grevos-kiosk", "apps.json");
    private string Requests => Path.Combine(agent.SysRoot, "run", "grevos-apps", "request.json");
    private readonly CancellationTokenSource _stop = new();
    private readonly System.Collections.Concurrent.ConcurrentQueue<string> _asked = []; // the screen adds to it while a test looks
    private readonly List<string> _open = [];
    private string? _refuse;
    private Task _screen = Task.CompletedTask;

    private AiAgentService Ai => agent.Services.GetRequiredService<AiAgentService>();

    public Task InitializeAsync()
    {
        var catalogue = Path.Combine(agent.SysRoot, "usr", "share", "grevos", "store", "catalogue.json");
        Directory.CreateDirectory(Path.GetDirectoryName(catalogue)!);
        Directory.CreateDirectory(Path.GetDirectoryName(Kiosk)!);
        if (!File.Exists(catalogue)) File.Copy(StoreApiTests.ShippedCatalogue(), catalogue);
        Assert.Null(Ai.Save(new AiConnection("openai", "http://gm-screen.test:8090/v1", "gm", "GM", true, true), null));
        agent.Services.GetRequiredService<GrevOS.Agent.Data.MemberSessions>().OnScreen(null);
        agent.Feeds.Queued.GetOrAdd(Url, _ => new()).Clear();
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        _stop.Cancel();
        try { await _screen; } catch (OperationCanceledException) { }
        File.Delete(Kiosk);
        ScreenActions.OpenWithin = TimeSpan.FromSeconds(15);
        Ai.Save(null, null);
    }

    /// <summary>Stands in for the screen and its launcher: opens and closes what it's asked to, and reports it, as app-launcher does.</summary>
    private void Screen(params string[] open)
    {
        _open.AddRange(open);
        void Report(string? request, string message = "")
        {
            File.WriteAllText(Kiosk + ".tmp", JsonSerializer.Serialize(new { state = _open.Count > 0 ? "running" : "idle", app = _open.LastOrDefault(), message, request, open = _open.Select(a => new { app = a, profile = "family" }) }));
            File.Move(Kiosk + ".tmp", Kiosk, true);
        }
        Report("start");
        var shows = agent.Services.GetRequiredService<ScreenShows>();
        var apps = agent.Services.GetRequiredService<AppSessionService>();
        var after = shows.Count;
        string? handled = File.Exists(Requests) ? JsonNode.Parse(File.ReadAllText(Requests))!["id"]!.ToString() : null;
        _screen = Task.Run(async () =>
        {
            while (!_stop.IsCancellationRequested)
            {
                if (await shows.WaitAsync(after, TimeSpan.Zero, _stop.Token) is { } show)
                {
                    after = show.Id;
                    if (show.Show.Screen == "app") apps.Open(show.Show.Part, asked: true);
                    else _asked.Enqueue($"show {show.Show.Screen} {show.Show.Part}".Trim());
                }
                JsonNode? request = null;
                try { request = File.Exists(Requests) ? JsonNode.Parse(File.ReadAllText(Requests)) : null; } catch (IOException) { }
                if (request?["id"]?.ToString() is { } id && id != handled)
                {
                    handled = id;
                    var (action, app) = (request["action"]!.ToString(), request["app"]?.ToString());
                    _asked.Enqueue($"{action} {app}".Trim());
                    if (_refuse is not null) { Report(id, _refuse); continue; }
                    if (action == "open") { _open.Remove(app!); _open.Add(app!); }
                    if (action == "close") _open.Remove(app!);
                    Report(id);
                }
                await Task.Delay(10, _stop.Token);
            }
        });
    }

    private void AiSays(string? text, params (string Tool, object Args)[] calls) => agent.Feeds.Queued[Url].Enqueue(JsonSerializer.Serialize(new
    {
        choices = new[] { new { message = new { role = "assistant", content = text, tool_calls = calls.Length == 0 ? null : calls.Select((c, i) => new { id = $"c{i}", type = "function", function = new { name = c.Tool, arguments = JsonSerializer.Serialize(c.Args) } }).ToArray() } } },
    }));

    private Task<AiReply> Ask(string said) => Ai.AskAsync(said, [], null, null, CancellationToken.None);
    private int Trips() => agent.Feeds.Seen.Count(s => s.Url == Url);

    [Fact]
    public async Task Close_this_and_open_that_does_both_in_order()
    {
        Screen("youtube");
        AiSays(null, ("close_app", new { app = "YouTube" }), ("open_app", new { app = "YouTube Music" }));
        var before = Trips();
        Assert.Equal("Closed YouTube. YouTube Music is open.", (await Ask("Close YouTube and open YouTube Music.")).Reply);
        Assert.Equal(before + 1, Trips()); // it's done and said: the AI isn't asked to put it another way
        Assert.Equal(["show close", "close youtube", "open youtube-music"], _asked);
    }

    [Fact]
    public async Task One_at_a_time_is_fine_and_what_it_forgot_is_asked_for_once()
    {
        Screen("youtube");
        AiSays(null, ("open_app", new { app = "YouTube Music" }));
        AiSays("YouTube Music is now open on the screen.");
        AiSays(null, ("close_app", new { app = "YouTube" }));
        AiSays("All done.");
        Assert.Equal("YouTube Music is open. Closed YouTube.", (await Ask("I know. I want you to open YouTube Music and close YouTube app.")).Reply);
        var asked = agent.Feeds.Seen.Last(s => s.Url == Url).Body;
        Assert.Contains("I asked for more than one thing", asked);
    }

    [Fact]
    public async Task The_first_thing_isnt_done_twice()
    {
        Screen();
        AiSays(null, ("open_app", new { app = "Netflix" }));
        AiSays(null, ("open_app", new { app = "Netflix" }));
        AiSays(null, ("screen_control", new { action = "pause" }));
        AiSays("Done.");
        Assert.Equal("Netflix is open. Paused.", (await Ask("open Netflix and then pause it")).Reply);
        Assert.Single(_asked, a => a == "open netflix");
    }

    [Fact]
    public async Task It_never_says_open_when_it_isnt()
    {
        Screen();
        _refuse = "That app isn't installed yet.";
        AiSays(null, ("open_app", new { app = "YouTube Music" }));
        AiSays("YouTube Music is now open on the screen.");
        Assert.Equal("YouTube Music didn't open: That app isn't installed yet.", (await Ask("Now open YouTube Music.")).Reply);
    }

    [Fact]
    public async Task Nothing_happening_isnt_called_open_either()
    {
        ScreenActions.OpenWithin = TimeSpan.FromMilliseconds(300);
        File.WriteAllText(Kiosk, """{"state":"idle"}"""); // nobody's there to open it
        AiSays(null, ("open_app", new { app = "YouTube Music" }));
        AiSays("YouTube Music is now open on the screen.");
        Assert.Equal("I asked for YouTube Music, but it hasn't opened.", (await Ask("open YouTube Music")).Reply);
    }

    [Fact]
    public async Task Full_screen_is_done_by_the_launcher_and_a_locked_screen_opens_nothing()
    {
        Screen("youtube");
        AiSays(null, ("screen_control", new { action = "full_screen" }));
        Assert.Equal("It's full screen.", (await Ask("Full screen the video.")).Reply);
        Assert.Equal(["full-screen"], _asked);

        agent.Services.GetRequiredService<GrevOS.Agent.Data.MemberSessions>().OnScreen(null, locked: true);
        AiSays(null, ("open_app", new { app = "Netflix" }));
        AiSays("Netflix is open.");
        Assert.StartsWith("The screen's locked", (await Ask("open Netflix")).Reply);
        Assert.Equal(["full-screen"], _asked);
    }

    [Fact]
    public async Task Two_things_that_open_both_reach_the_screen()
    {
        Screen();
        AiSays(null, ("set_timer", new { minutes = 10 }), ("show_on_screen", new { page = "calendar" }));
        var reply = await Ask("set a timer for 10 minutes and show the calendar");
        Assert.Equal("calendar", reply.Show!.Screen);
        for (var i = 0; i < 100 && _asked.Count == 0; i++) await Task.Delay(20);
        Assert.StartsWith("show timer", Assert.Single(_asked));
    }

    [Fact]
    public async Task What_wasnt_said_to_it_gets_no_answer()
    {
        AiSays("Not for me.");
        Assert.True(AiAgentService.NotForMe(await Ask("You're locked in an ambulance. Be careful.")));
        Assert.True(AiAgentService.NotForMe(new AiReply("It's 10:25. Not for me.", "agent", [])));
        Assert.False(AiAgentService.NotForMe(new AiReply("Not for me to say, but the red one.", "agent", [])));
    }

    [Theory]
    [InlineData("Close YouTube and open YouTube Music.", 2)]
    [InlineData("I know. I want you to open YouTube Music and close YouTube app.", 2)]
    [InlineData("Turn this off and put some better music on.", 2)]
    [InlineData("Open Netflix, turn the volume up, then add milk to the shopping list", 3)]
    [InlineData("You've told me YouTube Music is open on the tablet. It's not. Open YouTube Music.", 1)]
    [InlineData("Full screen the video.", 1)]
    [InlineData("add milk, bread and eggs to the shopping list", 1)]
    [InlineData("add bread and butter pudding to the meal plan", 1)]
    [InlineData("play Stop and Stare by OneRepublic", 1)]
    [InlineData("remind me to put the bins out and close the shed", 1)]
    [InlineData("Close that down, stop the song.", 1)]
    [InlineData("what's the weather tomorrow", 1)]
    [InlineData("Close your eyes. Close your eyes.", 1)]
    public void How_many_things_are_asked_for(string said, int many) => Assert.Equal(many, GrevOS.Agent.Assistant.Requests.Count(said));

    [Theory]
    [InlineData("Turn the lights off. Hey, Mycroft.", "Turn the lights off")]
    [InlineData("What's on the calendar? Hey my croft", "What's on the calendar")]
    [InlineData("Hey Mycroft.", null)]
    [InlineData("GrevMind, stop listening.", null)]
    [InlineData("No, I want you to stop listening to me.", null)]
    [InlineData("No, just stop listening. No, just stop listening.", null)]
    [InlineData("play Stop Listening by the Beatles", "play Stop Listening by the Beatles")]
    [InlineData("okay, now book the dentist", "okay, now book the dentist")]
    [InlineData("Turn the volume up.", "Turn the volume up.")]
    public void The_stop_word_ends_what_was_said(string said, string? left) => Assert.Equal(left, DotsService.Silenced(said, "hey_mycroft"));

    [Theory]
    [InlineData("Yeah, I bought this for my dad and I bought this for my dad.", true)]
    [InlineData("And now the headlines. The prime minister has defended the new budget.", true)]
    [InlineData("I told you not to open that door, Michael. Now look what you've done.", false)] // "look" could be asking: the AI's answer stands
    [InlineData("Thank you, that was really very helpful.", false)]
    [InlineData("I'm a bit bored.", false)]
    [InlineData("I'd like a recipe with chicken in it", false)]
    [InlineData("Is it going to rain on Saturday afternoon", false)]
    public void Talk_that_asks_for_nothing(string said, bool talk) => Assert.Equal(talk, GrevOS.Agent.Assistant.Requests.JustTalk(said));

    [Theory]
    [InlineData("...  ...  ...  ...", true)]
    [InlineData("Close your eyes.  Close your eyes.  Close your eyes.  Close your eyes.", true)]
    [InlineData("What does it have? What does it have?", false)]
    [InlineData("Turn it up. Turn it up.", false)]
    [InlineData("Milk. Bread. Eggs.", false)]
    public void A_noisy_room_isnt_a_question(string heard, bool noise) => Assert.Equal(noise, DotsService.Noise(heard));
}
