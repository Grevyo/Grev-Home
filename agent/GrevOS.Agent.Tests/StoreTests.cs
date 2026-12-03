using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Store;
using GrevOS.Agent.SystemServices;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

public sealed class StoreApiTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private string CataloguePath => Path.Combine(agent.SysRoot, "usr", "share", "grevos", "store", "catalogue.json");
    private string StatusDir => Path.Combine(agent.SysRoot, "var", "lib", "grevos-store");
    private string RequestFile => Path.Combine(agent.SysRoot, "run", "grevos-apps", "request.json");
    private string LauncherFile => Path.Combine(agent.SysRoot, "run", "grevos-kiosk", "apps.json");
    private string adminId = "";

    public async Task InitializeAsync()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(CataloguePath)!);
        File.Copy(ShippedCatalogue(), CataloguePath, overwrite: true);
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            var setup = await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" });
            setup.EnsureSuccessStatusCode();
        }
        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
        agent.Commands.Calls.Clear();
        agent.Commands.Respond = _ => new CommandResult(0, "", "");
    }

    public Task DisposeAsync() => Task.CompletedTask;

    /// <summary>store/catalogue.json in this repository: the catalogue that ships in the grevos-agent package.</summary>
    public static string ShippedCatalogue()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var path = Path.Combine(dir.FullName, "store", "catalogue.json");
            if (File.Exists(path)) return path;
        }
        throw new FileNotFoundException("store/catalogue.json");
    }

    private object Approval(string pin = "1234") => new { adminGrevId = adminId, adminPin = pin };

    private async Task<JsonElement> App(string id)
    {
        var store = await Client.GetFromJsonAsync<JsonElement>("/api/store");
        return store.GetProperty("apps").EnumerateArray().First(a => a.GetProperty("id").GetString() == id);
    }

    private void InstallerSays(string id, string state, DateTimeOffset? time = null)
    {
        Directory.CreateDirectory(StatusDir);
        File.WriteAllText(Path.Combine(StatusDir, id + ".json"),
            JsonSerializer.Serialize(new { state, message = "Downloading", time = (time ?? DateTimeOffset.UtcNow).ToString("O") }));
    }

    private void LauncherSays(string state, string? app = null)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(LauncherFile)!);
        File.WriteAllText(LauncherFile, JsonSerializer.Serialize(new { state, app, open = app is null ? [] : new[] { new { app, profile = "family" } }, message = "", request = "", time = DateTimeOffset.UtcNow.ToString("O") }));
    }

    private JsonElement LastRequest() => JsonDocument.Parse(File.ReadAllText(RequestFile)).RootElement;

    [Fact]
    public async Task Every_app_in_the_shipped_catalogue_is_offered()
    {
        using var shipped = JsonDocument.Parse(File.ReadAllText(ShippedCatalogue()));
        var ids = shipped.RootElement.GetProperty("apps").EnumerateArray().Select(a => a.GetProperty("id").GetString()).ToList();
        var store = await Client.GetFromJsonAsync<JsonElement>("/api/store");
        var offered = store.GetProperty("apps").EnumerateArray().Select(a => a.GetProperty("id").GetString()).ToList();
        Assert.Equal(ids, offered); // none was refused as invalid
        Assert.Equal(ids.Count, ids.Distinct().Count());

        var firefox = await App("firefox");
        Assert.True(firefox.GetProperty("builtIn").GetBoolean());
        Assert.Equal("installed", firefox.GetProperty("state").GetString());
        Assert.Equal("available", (await App("primevideo")).GetProperty("state").GetString());
    }

    [Fact]
    public async Task Adding_an_app_needs_an_admin()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/store/youtube/install", new { adminGrevId = adminId, adminPin = (string?)null })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/store/youtube/install", Approval("9999"))).StatusCode);
        Assert.Equal("available", (await App("youtube")).GetProperty("state").GetString());
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/store/brave/install", Approval("0000"))).StatusCode);
        Assert.Empty(agent.Commands.Calls);
    }

    [Fact]
    public async Task A_web_app_goes_on_the_home_screen_without_installing_anything()
    {
        var added = await Client.PostAsJsonAsync("/api/store/iplayer/install", Approval());
        Assert.Equal(HttpStatusCode.Accepted, added.StatusCode);
        var app = await App("iplayer");
        Assert.Equal("installed", app.GetProperty("state").GetString());
        Assert.True(app.GetProperty("onHome").GetBoolean());
        var store = await Client.GetFromJsonAsync<JsonElement>("/api/store");
        Assert.Contains("iplayer", store.GetProperty("home").EnumerateArray().Select(e => e.GetString()));
        Assert.Empty(agent.Commands.Calls);

        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsJsonAsync("/api/store/iplayer/remove", Approval())).StatusCode);
        Assert.Equal("available", (await App("iplayer")).GetProperty("state").GetString());
    }

    [Fact]
    public async Task A_flathub_app_is_installed_and_removed_by_the_root_units()
    {
        if (File.Exists(Path.Combine(StatusDir, "freetube.json"))) File.Delete(Path.Combine(StatusDir, "freetube.json"));
        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsJsonAsync("/api/store/freetube/install", Approval())).StatusCode);
        Assert.Contains(agent.Commands.Calls, c => c.SequenceEqual(["start", "--no-block", "grevos-store-install@freetube.service"]));

        InstallerSays("freetube", "installing");
        var installing = await App("freetube");
        Assert.Equal("installing", installing.GetProperty("state").GetString());
        Assert.Equal("Downloading", installing.GetProperty("message").GetString());
        Assert.Equal(HttpStatusCode.Conflict, (await Client.PostAsJsonAsync("/api/store/freetube/remove", Approval())).StatusCode);

        InstallerSays("freetube", "installed");
        Assert.Equal("installed", (await App("freetube")).GetProperty("state").GetString());

        agent.Commands.Calls.Clear();
        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsJsonAsync("/api/store/freetube/remove", Approval())).StatusCode);
        Assert.Contains(agent.Commands.Calls, c => c.SequenceEqual(["start", "--no-block", "grevos-store-remove@freetube.service"]));
        Assert.False((await App("freetube")).GetProperty("onHome").GetBoolean());
    }

    [Fact]
    public async Task Firefox_is_the_default_browser_until_another_installed_browser_is_chosen()
    {
        var store = await Client.GetFromJsonAsync<JsonElement>("/api/store");
        Assert.Equal("firefox", store.GetProperty("defaultBrowser").GetString());
        Assert.True((await App("firefox")).GetProperty("isDefaultBrowser").GetBoolean());
        Assert.True((await App("chromium")).GetProperty("isBrowser").GetBoolean());
        Assert.False((await App("netflix")).GetProperty("isBrowser").GetBoolean());

        // Not installed yet, not a browser, or no admin: refused.
        if (File.Exists(Path.Combine(StatusDir, "chromium.json"))) File.Delete(Path.Combine(StatusDir, "chromium.json"));
        Assert.Equal(HttpStatusCode.Conflict, (await Client.PostAsJsonAsync("/api/store/chromium/default-browser", Approval())).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Client.PostAsJsonAsync("/api/store/netflix/default-browser", Approval())).StatusCode);
        InstallerSays("chromium", "installed");
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/store/chromium/default-browser", Approval("9999"))).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await Client.PostAsJsonAsync("/api/store/chromium/default-browser", Approval())).StatusCode);
        store = await Client.GetFromJsonAsync<JsonElement>("/api/store");
        Assert.Equal("chromium", store.GetProperty("defaultBrowser").GetString());
        Assert.False((await App("firefox")).GetProperty("isDefaultBrowser").GetBoolean());

        // Uninstalled: back to Firefox.
        File.Delete(Path.Combine(StatusDir, "chromium.json"));
        store = await Client.GetFromJsonAsync<JsonElement>("/api/store");
        Assert.Equal("firefox", store.GetProperty("defaultBrowser").GetString());
    }

    [Fact]
    public async Task An_install_that_never_finished_shows_as_failed()
    {
        InstallerSays("tuxpaint", "installing", DateTimeOffset.UtcNow.AddHours(-3));
        var app = await App("tuxpaint");
        Assert.Equal("failed", app.GetProperty("state").GetString());
    }

    [Fact]
    public async Task Apps_outside_the_catalogue_are_refused()
    {
        foreach (var id in new[] { "org.evil.App", "steam", "..%2Fetc", "BRAVE" })
        {
            Assert.Equal(HttpStatusCode.NotFound, (await Client.PostAsJsonAsync($"/api/store/{id}/install", Approval())).StatusCode);
        }
        Assert.Equal(HttpStatusCode.Conflict, (await Client.PostAsync("/api/apps/steam/open", null)).StatusCode);
        Assert.Empty(agent.Commands.Calls);
    }

    [Fact]
    public async Task Opening_asks_the_kiosk_launcher_and_the_open_apps_are_listed()
    {
        if (File.Exists(LauncherFile)) File.Delete(LauncherFile);
        await Client.PostAsJsonAsync("/api/store/netflix/install", Approval());
        // No launcher (installer stick, development machine): say so instead of waiting for nothing.
        Assert.Equal(HttpStatusCode.Conflict, (await Client.PostAsync("/api/apps/netflix/open", null)).StatusCode);

        LauncherSays("idle");
        Assert.Equal(HttpStatusCode.Conflict, (await Client.PostAsync("/api/apps/disneyplus/open", null)).StatusCode); // not added
        var open = await Client.PostAsync("/api/apps/netflix/open", null);
        Assert.Equal(HttpStatusCode.Accepted, open.StatusCode);
        var request = LastRequest();
        Assert.Equal("open", request.GetProperty("action").GetString());
        Assert.Equal("netflix", request.GetProperty("app").GetString());
        Assert.Equal((await open.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("request").GetString(), request.GetProperty("id").GetString());
        Assert.Equal("family", request.GetProperty("profile").GetString()); // no one unlocked: the family's sign-ins

        // Opened by someone who unlocked: their own sign-ins.
        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsJsonAsync("/api/apps/netflix/open", new { memberId = adminId })).StatusCode);
        Assert.Equal(adminId.ToLowerInvariant(), LastRequest().GetProperty("profile").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/apps/netflix/open", new { memberId = "GH-000000000000" })).StatusCode);

        // Removing a member asks the launcher to delete their sign-ins, and lists who is still here (so a clean-up
        // isn't lost if another removal overwrites the request).
        var kid = (await (await Client.PostAsJsonAsync("/api/members", new { name = "Kid", colour = "#FF8800", adminGrevId = adminId, adminPin = "1234" }))
            .Content.ReadFromJsonAsync<JsonElement>()).GetProperty("grevId").GetString()!;
        (await Client.PostAsJsonAsync($"/api/members/{kid}/remove", new { adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
        Assert.Equal("forget-member", LastRequest().GetProperty("action").GetString());
        Assert.Equal(kid.ToLowerInvariant(), LastRequest().GetProperty("profile").GetString());
        var members = JsonDocument.Parse(File.ReadAllText(Path.Combine(Path.GetDirectoryName(RequestFile)!, "members.json"))).RootElement;
        var profiles = members.GetProperty("profiles").EnumerateArray().Select(p => p.GetString()).ToList();
        Assert.Contains(adminId.ToLowerInvariant(), profiles);
        Assert.DoesNotContain(kid.ToLowerInvariant(), profiles);

        // Firefox is built in: it opens without being added.
        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsync("/api/apps/firefox/open", null)).StatusCode);

        LauncherSays("running", "netflix");
        var session = await Client.GetFromJsonAsync<JsonElement>("/api/apps/session");
        Assert.Equal("netflix", session.GetProperty("app").GetString());
        File.WriteAllText(Path.Combine(Path.GetDirectoryName(LauncherFile)!, "nav-netflix"), "back ");
        session = await Client.GetFromJsonAsync<JsonElement>("/api/apps/session?after=0");
        var netflix = session.GetProperty("open").EnumerateArray().Single();
        Assert.True(netflix.GetProperty("back").GetBoolean());
        Assert.False(netflix.GetProperty("forward").GetBoolean());

        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsync("/api/apps/press/back", null)).StatusCode);
        Assert.Equal("back", LastRequest().GetProperty("action").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await Client.PostAsync("/api/apps/press/terminal", null)).StatusCode);
        await Client.PostAsync("/api/apps/close?app=netflix", null);
        Assert.Equal("close", LastRequest().GetProperty("action").GetString());
        Assert.Equal("netflix", LastRequest().GetProperty("app").GetString());
    }

    [Fact]
    public async Task The_terminal_opens_only_for_an_admin()
    {
        LauncherSays("idle");
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/apps/terminal", new { adminGrevId = adminId, adminPin = "0000" })).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsJsonAsync("/api/apps/terminal", Approval())).StatusCode);
        Assert.Equal("terminal", LastRequest().GetProperty("action").GetString());
    }

    [Fact]
    public async Task Claude_and_ChatGPT_are_web_apps_in_the_store()
    {
        var store = await Client.GetFromJsonAsync<JsonElement>("/api/store");
        foreach (var id in new[] { "claude", "chatgpt" })
        {
            var app = store.GetProperty("apps").EnumerateArray().Single(a => a.GetProperty("id").GetString() == id);
            Assert.Equal("web", app.GetProperty("kind").GetString());
        }
    }

    [Fact]
    public async Task Removing_an_open_web_app_closes_it_and_forgets_its_sign_ins()
    {
        await Client.PostAsJsonAsync("/api/store/spotify/install", Approval());
        LauncherSays("running", "spotify");
        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsJsonAsync("/api/store/spotify/remove", Approval())).StatusCode);
        var request = LastRequest();
        Assert.Equal("forget", request.GetProperty("action").GetString());
        Assert.Equal("spotify", request.GetProperty("app").GetString());
    }

    [Fact]
    public async Task Grev_Home_says_where_the_app_goes()
    {
        var view = new { app = "youtube", x = 124, y = 108, width = 1244, height = 804, colours = new { board = "#0d1430", line = "rgba(120, 160, 255, 0.18)", key = "red; } * { color: red" } };
        Assert.Equal(HttpStatusCode.NoContent, (await Client.PutAsJsonAsync("/api/apps/view", view)).StatusCode);
        var written = JsonDocument.Parse(File.ReadAllText(Path.Combine(Path.GetDirectoryName(RequestFile)!, "view.json"))).RootElement;
        Assert.Equal("youtube", written.GetProperty("app").GetString());
        Assert.Equal(1244, written.GetProperty("width").GetInt32());
        Assert.Equal(["board", "line"], written.GetProperty("colours").EnumerateObject().Select(c => c.Name));
    }
}

public sealed class StoreCatalogueTests : IDisposable
{
    private readonly string root = Path.Combine(Path.GetTempPath(), "grevos-store-tests-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try { Directory.Delete(root, recursive: true); } catch (IOException) { }
    }

    [Fact]
    public void Leaves_out_entries_that_could_install_or_open_something_unexpected()
    {
        var path = Path.Combine(root, "usr", "share", "grevos", "store", "catalogue.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, JsonSerializer.Serialize(new
        {
            apps = new object[]
            {
                new { id = "good", name = "Good", kind = "web", url = "https://example.com/", icon = "x", colour = "#000000", category = "Watch", summary = "", description = "" },
                new { id = "plain-http", name = "Plain", kind = "web", url = "http://example.com/", icon = "x", colour = "#000000", category = "Watch", summary = "", description = "" },
                new { id = "../escape", name = "Escape", kind = "web", url = "https://example.com/", icon = "x", colour = "#000000", category = "Watch", summary = "", description = "" },
                new { id = "shell", name = "Shell", kind = "flatpak", flatpak = "com.example.App; rm -rf /", icon = "x", colour = "#000000", category = "Tools", summary = "", description = "" },
                new { id = "deb", name = "Deb", kind = "deb", icon = "x", colour = "#000000", category = "Tools", summary = "", description = "" },
                new { id = "flat", name = "Flat", kind = "flatpak", flatpak = "com.example.App", icon = "x", colour = "#000000", category = "Tools", summary = "", description = "" },
                new { id = "good", name = "Duplicate", kind = "browser", icon = "x", colour = "#000000", category = "Watch", summary = "", description = "" },
            },
        }));
        var store = new StoreService(new AgentOptions { SystemRoot = root, DataDirectory = Path.Combine(root, "data") },
            new FakeCommandRunner(), Microsoft.Extensions.Logging.Abstractions.NullLogger<StoreService>.Instance);
        Assert.Equal(["good", "flat"], store.Catalogue().Select(a => a.Id));
        Assert.Equal("Good", store.Find("good")!.Name);
    }
}

public sealed class EdgeSwipeTests
{
    private const ushort Syn = 0, Key = 1, Abs = 3;
    private const ushort Slot = 0x2f, MtY = 0x36, TrackingId = 0x39, AbsY = 0x01, BtnTouch = 0x14a;

    private static TimeSpan Ms(int ms) => TimeSpan.FromMilliseconds(ms);

    /// <summary>A finger in a slot moving through the given heights, 20 ms apart. Returns how many swipes were seen.</summary>
    private static int Swipe(EdgeSwipeDetector detector, int slot, int[] heights, int start = 0, int step = 20)
    {
        var seen = 0;
        detector.Feed(Ms(start), Abs, Slot, slot);
        detector.Feed(Ms(start), Abs, TrackingId, 100 + slot);
        for (var i = 0; i < heights.Length; i++)
        {
            if (detector.Feed(Ms(start + i * step), Abs, MtY, heights[i])) seen++;
            detector.Feed(Ms(start + i * step), Syn, 0, 0);
        }
        detector.Feed(Ms(start + heights.Length * step), Abs, Slot, slot);
        detector.Feed(Ms(start + heights.Length * step), Abs, TrackingId, -1);
        return seen;
    }

    [Fact]
    public void A_swipe_up_from_the_bottom_edge_counts_once()
    {
        var detector = new EdgeSwipeDetector(0, 1000, multiTouch: true);
        Assert.Equal(1, Swipe(detector, 0, [990, 950, 900, 800, 700, 600]));
    }

    [Fact]
    public void Swipes_that_start_higher_up_or_are_short_or_slow_do_not_count()
    {
        var detector = new EdgeSwipeDetector(0, 1000, multiTouch: true);
        Assert.Equal(0, Swipe(detector, 0, [700, 500, 300, 100])); // scrolling in the middle of the screen
        Assert.Equal(0, Swipe(detector, 0, [990, 960, 920, 900])); // too short
        Assert.Equal(0, Swipe(detector, 0, [990, 950, 900, 800, 700], step: 400)); // too slow (a drag, not a swipe)
        Assert.Equal(0, Swipe(detector, 0, [100, 990, 500])); // jumps don't make a new start
    }

    [Fact]
    public void A_second_finger_can_swipe_while_the_first_rests()
    {
        var detector = new EdgeSwipeDetector(100, 1100, multiTouch: true);
        detector.Feed(Ms(0), Abs, Slot, 0);
        detector.Feed(Ms(0), Abs, TrackingId, 7);
        detector.Feed(Ms(0), Abs, MtY, 500);
        Assert.Equal(1, Swipe(detector, 1, [1090, 1000, 900, 800], start: 50));
    }

    [Fact]
    public void A_finger_landing_where_the_last_one_left_can_swipe()
    {
        var detector = new EdgeSwipeDetector(0, 1000, multiTouch: true);
        Assert.Equal(0, Swipe(detector, 0, [500, 990]));
        detector.Feed(Ms(1000), Abs, TrackingId, 8); // still at 990, so no height is sent
        detector.Feed(Ms(1000), Syn, 0, 0);
        Assert.True(detector.Feed(Ms(1050), Abs, MtY, 800));
    }

    [Fact]
    public async Task Notices_a_touchscreen_that_appears_late_or_comes_back()
    {
        var root = Path.Combine(Path.GetTempPath(), "grevos-touch-" + Guid.NewGuid().ToString("N"));
        var folder = Path.Combine(root, "proc", "bus", "input");
        Directory.CreateDirectory(folder);
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var service = new TouchGestureService(new AgentOptions { SystemRoot = root }, Microsoft.Extensions.Logging.Abstractions.NullLogger<TouchGestureService>.Instance);
        var reads = 0;
        var cameBack = new TaskCompletionSource();
        var stayed = new TaskCompletionSource();
        var watching = service.WatchAsync((_, _) =>
        {
            if (Interlocked.Increment(ref reads) == 1) return Task.CompletedTask; // the device went away
            cameBack.TrySetResult();
            return stayed.Task;
        }, TimeSpan.FromMilliseconds(10), stop.Token);
        try
        {
            await Task.Delay(50);
            Assert.Equal(0, reads);
            File.WriteAllText(Path.Combine(folder, "devices"), "H: Handlers=event7\nB: PROP=2\nB: ABS=261800000000003\n");
            await cameBack.Task.WaitAsync(stop.Token);
            await Task.Delay(100);
            Assert.Equal(2, reads); // one reader at a time
        }
        finally
        {
            stop.Cancel();
            stayed.TrySetResult();
            await watching;
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Single_touch_screens_work_too()
    {
        var detector = new EdgeSwipeDetector(0, 4095, multiTouch: false);
        var seen = 0;
        detector.Feed(Ms(0), Key, BtnTouch, 1);
        foreach (var (y, t) in new[] { (4080, 0), (3800, 30), (3300, 60), (2800, 90) })
        {
            if (detector.Feed(Ms(t), Abs, AbsY, y)) seen++;
        }
        detector.Feed(Ms(120), Key, BtnTouch, 0);
        Assert.Equal(1, seen);
    }

    [Fact]
    public void Finds_touchscreens_but_not_touchpads()
    {
        var root = Path.Combine(Path.GetTempPath(), "grevos-touch-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(root, "proc", "bus", "input"));
        File.WriteAllText(Path.Combine(root, "proc", "bus", "input", "devices"), """
            I: Bus=0018 Vendor=045e Product=0000 Version=0000
            N: Name="IPTS Touch"
            H: Handlers=mouse2 event7
            B: PROP=2
            B: EV=b
            B: KEY=400 0 0 0 0 0
            B: ABS=261800000000003

            I: Bus=0003 Vendor=045e Product=09c0 Version=0111
            N: Name="Microsoft Surface Type Cover Touchpad"
            H: Handlers=mouse1 event5
            B: PROP=5
            B: EV=1b
            B: ABS=2e0800000000003

            I: Bus=0018 Vendor=0000 Product=0000 Version=0000
            N: Name="Old single touch screen"
            H: Handlers=event9
            B: PROP=2
            B: EV=b
            B: ABS=3
            """.Replace("            ", ""));
        try
        {
            var service = new TouchGestureService(new AgentOptions { SystemRoot = root }, Microsoft.Extensions.Logging.Abstractions.NullLogger<TouchGestureService>.Instance);
            var found = service.FindTouchscreens();
            Assert.Equal(2, found.Count);
            Assert.EndsWith("event7", found[0].Device);
            Assert.True(found[0].MultiTouch);
            Assert.EndsWith("event9", found[1].Device);
            Assert.False(found[1].MultiTouch);
        }
        finally { Directory.Delete(root, recursive: true); }
    }
}
