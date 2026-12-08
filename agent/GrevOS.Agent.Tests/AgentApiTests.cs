using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.SystemServices;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>Runs the real agent on a free port with a fake /sys tree and a fake command runner.</summary>
public sealed class AgentFixture : IAsyncLifetime
{
    public string Root { get; } = Path.Combine(Path.GetTempPath(), "grevos-agent-tests-" + Guid.NewGuid().ToString("N"));
    public FakeCommandRunner Commands { get; } = new();
    public FakeFeedHandler Feeds { get; } = new();
    public HttpClient Client { get; private set; } = null!;
    public string Token { get; private set; } = string.Empty;
    public string SysRoot => Path.Combine(Root, "sys");
    public IServiceProvider Services => _app.Services;
    public const string UpdateFeedUrl = "https://updates.test/api/grevos/latest";
    public const string GrevDadUrl = "https://grevdad.test";
    private WebApplication _app = null!;

    public async Task InitializeAsync()
    {
        var web = Path.Combine(Root, "web");
        Directory.CreateDirectory(web);
        File.WriteAllText(Path.Combine(web, "index.html"), "<meta name=\"grevos-token\" content=\"__GREVOS_TOKEN__\">");
        File.WriteAllText(Path.Combine(web, "app.css"), "body{}");

        var backlight = Path.Combine(SysRoot, "sys", "class", "backlight", "intel_backlight");
        Directory.CreateDirectory(backlight);
        File.WriteAllText(Path.Combine(backlight, "max_brightness"), "1000");
        File.WriteAllText(Path.Combine(backlight, "brightness"), "500");
        var battery = Path.Combine(SysRoot, "sys", "class", "power_supply", "BAT1");
        Directory.CreateDirectory(battery);
        File.WriteAllText(Path.Combine(battery, "capacity"), "51");
        File.WriteAllText(Path.Combine(battery, "status"), "Not charging");
        Directory.CreateDirectory(Path.Combine(SysRoot, "etc"));
        File.WriteAllText(Path.Combine(SysRoot, "etc", "os-release"), "NAME=\"GrevOS\"\nVERSION=\"0.1 (Debian 13)\"\n");

        var port = FreePort();
        var options = new AgentOptions
        {
            Port = port,
            DataDirectory = Path.Combine(Root, "data"),
            WebRoot = web,
            SystemRoot = SysRoot,
            WeatherBaseUrl = "http://127.0.0.1:9",
            RadioBaseUrl = "https://radio.test",
            GeocodingBaseUrl = "http://127.0.0.1:9",
            UpdateFeedUrl = UpdateFeedUrl,
            GrevDadUrl = GrevDadUrl,
        };
        _app = AgentHost.Build([], options, services =>
        {
            services.AddSingleton<ICommandRunner>(Commands);
            services.AddHttpClient(CalendarService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Kitchen.VideoService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Kitchen.RecipeFinder.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(UpdateService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Assistant.AiAgentService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Entertainment.RadioService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Entertainment.StreamRelay.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Store.FlathubService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Photos.PhotoService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Servers.ZimaService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.SmartHome.SmartHomeService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Calendar.PhotoImport.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient<GrevOS.Agent.Online.TravelService>()
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
            services.AddHttpClient(GrevOS.Agent.Online.GrevDadLinkService.HttpClientName)
                .ConfigurePrimaryHttpMessageHandler(() => Feeds)
                .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
        });
        await _app.StartAsync();

        Client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        var html = await Client.GetStringAsync("/");
        Token = Regex.Match(html, "content=\"([0-9A-F]+)\"").Groups[1].Value;
        Client.DefaultRequestHeaders.Add(AgentHost.TokenHeader, Token);
    }

    public async Task DisposeAsync()
    {
        Client.Dispose();
        await _app.StopAsync();
        await _app.DisposeAsync();
        try { Directory.Delete(Root, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    // Several agents run at once (one per test class, or per test). Windows can hand the same free port out
    // again straight after it is released, so never give two agents the same one.
    private static readonly HashSet<int> UsedPorts = [];

    private static int FreePort()
    {
        while (true)
        {
            var listener = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            var port = ((IPEndPoint)listener.LocalEndpoint).Port;
            listener.Stop();
            lock (UsedPorts)
            {
                if (UsedPorts.Add(port)) return port;
            }
        }
    }
}

public sealed class FakeCommandRunner : ICommandRunner
{
    public List<IReadOnlyList<string>> Calls { get; } = [];
    public Func<IReadOnlyList<string>, CommandResult> Respond { get; set; } = _ => new CommandResult(0, string.Empty, string.Empty);

    public Task<CommandResult> RunAsync(string fileName, IReadOnlyList<string> arguments, CancellationToken cancellationToken)
    {
        Calls.Add(arguments);
        return Task.FromResult(Respond(arguments));
    }
}

/// <summary>Answers calendar link downloads and update checks from memory.</summary>
public sealed class FakeFeedHandler : HttpMessageHandler
{
    public Dictionary<string, (HttpStatusCode Status, string Body)> Responses { get; } = [];
    /// <summary>Content types for answers that aren't text (images).</summary>
    public Dictionary<string, string> ContentTypes { get; } = [];
    /// <summary>Answers given in turn (one per request) before falling back to <see cref="Responses"/>.</summary>
    public System.Collections.Concurrent.ConcurrentDictionary<string, System.Collections.Concurrent.ConcurrentQueue<string>> Queued { get; } = [];

    /// <summary>Every request seen: method, address, Authorization header, X-GrevOS-Version header and body.</summary>
    public System.Collections.Concurrent.ConcurrentQueue<(string Method, string Url, string? Auth, string? Version, string Body)> Seen { get; } = new();

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var url = request.RequestUri!.ToString();
        var sent = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
        Seen.Enqueue((request.Method.Method, url, request.Headers.Authorization?.ToString(),
            request.Headers.TryGetValues("X-GrevOS-Version", out var v) ? string.Join(",", v) : null, sent));
        if (Queued.TryGetValue(url, out var queue) && queue.TryDequeue(out var next)) return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(next) };
        var (status, body) = Responses.TryGetValue(url, out var r) ? r : (HttpStatusCode.NotFound, "");
        if (status == 0) throw new HttpRequestException("offline");
        var content = new StringContent(body);
        if (ContentTypes.TryGetValue(url, out var type)) content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(type);
        return new HttpResponseMessage(status) { Content = content };
    }
}

public sealed class AgentApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    [Fact]
    public async Task Page_gets_a_token_and_api_refuses_calls_without_it()
    {
        Assert.Matches("^[0-9A-F]{48}$", agent.Token);
        using var bare = new HttpClient { BaseAddress = Client.BaseAddress };
        Assert.Equal(HttpStatusCode.Unauthorized, (await bare.GetAsync("/api/status")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await bare.GetAsync("/api/health")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await bare.GetAsync("/app.css")).StatusCode);
    }

    [Fact]
    public async Task Requests_for_other_host_names_are_refused()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/health");
        request.Headers.Host = "evil.example";
        Assert.Equal(HttpStatusCode.MisdirectedRequest, (await Client.SendAsync(request)).StatusCode);
    }

    [Fact]
    public async Task Setup_creates_household_and_admin_and_cannot_run_twice()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            var bad = await Client.PostAsJsonAsync("/api/setup", new { householdName = "", memberName = "Grev", colour = "#3A7BD5" });
            Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);

            var ok = await Client.PostAsJsonAsync("/api/setup", new
            {
                householdName = "The Grevs",
                memberName = "Grev",
                colour = "#3A7BD5",
                pin = "1234",
                location = new { name = "Leeds, England, United Kingdom", latitude = 53.8, longitude = -1.55, timezone = "Europe/London" },
            });
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        }

        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        Assert.True(status.GetProperty("setupComplete").GetBoolean());
        Assert.Equal("The Grevs", status.GetProperty("household").GetString());
        var admin = status.GetProperty("members").EnumerateArray().First();
        Assert.True(admin.GetProperty("isAdmin").GetBoolean());
        Assert.True(admin.GetProperty("hasPin").GetBoolean());
        Assert.StartsWith("GH-", admin.GetProperty("grevId").GetString());

        var again = await Client.PostAsJsonAsync("/api/setup", new { householdName = "X", memberName = "Y", colour = "#000000" });
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
    }

    [Fact]
    public async Task Dates_can_be_written_in_numbers()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/settings/date-format", new { format = "odd" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Client.PutAsJsonAsync("/api/settings/date-format", new { format = "dmy" })).StatusCode);
        Assert.Equal("dmy", (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("dateFormat").GetString());
    }

    [Fact]
    public async Task Pins_unlock_only_with_the_right_digits_and_members_need_admin_approval()
    {
        await Setup_creates_household_and_admin_and_cannot_run_twice();
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        var adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString();

        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync($"/api/members/{adminId}/unlock", new { pin = "9999" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Client.PostAsJsonAsync($"/api/members/{adminId}/unlock", new { pin = "1234" })).StatusCode);

        var refused = await Client.PostAsJsonAsync("/api/members", new { name = "Kid", colour = "#FF8800", adminGrevId = adminId, adminPin = "0000" });
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);

        var added = await Client.PostAsJsonAsync("/api/members", new { name = "Kid", colour = "#FF8800", adminGrevId = adminId, adminPin = "1234" });
        Assert.Equal(HttpStatusCode.OK, added.StatusCode);
        var kid = await added.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(kid.GetProperty("hasPin").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await Client.PostAsJsonAsync($"/api/members/{kid.GetProperty("grevId").GetString()}/unlock", new { pin = (string?)null })).StatusCode);

        var lastAdmin = await Client.PostAsJsonAsync($"/api/members/{adminId}/remove", new { adminGrevId = adminId, adminPin = "1234" });
        Assert.Equal(HttpStatusCode.BadRequest, lastAdmin.StatusCode);
    }

    [Fact]
    public async Task Brightness_reads_and_writes_the_backlight_with_a_floor()
    {
        var current = await Client.GetFromJsonAsync<JsonElement>("/api/display/brightness");
        Assert.True(current.GetProperty("available").GetBoolean());

        var set = await (await Client.PutAsJsonAsync("/api/display/brightness", new { percent = 80 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(80, set.GetProperty("percent").GetInt32());
        Assert.Equal("800", File.ReadAllText(Path.Combine(agent.SysRoot, "sys", "class", "backlight", "intel_backlight", "brightness")));

        var floor = await (await Client.PutAsJsonAsync("/api/display/brightness", new { percent = 0 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(5, floor.GetProperty("percent").GetInt32());
    }

    [Fact]
    public async Task System_info_reads_os_release_and_battery()
    {
        var info = await Client.GetFromJsonAsync<JsonElement>("/api/system");
        Assert.Equal("GrevOS", info.GetProperty("osName").GetString());
        Assert.Equal(51, info.GetProperty("battery").GetProperty("percent").GetInt32());
    }

    [Fact]
    public async Task Wifi_scan_parses_nmcli_and_connect_passes_arguments_without_a_shell()
    {
        agent.Commands.Respond = args => args.Contains("list") && args.Contains("IN-USE,SSID,SIGNAL,SECURITY")
            ? new CommandResult(0, "*:Grev Wifi:82:WPA2\n:Next\\:Door:40:WPA2\n:Grev Wifi:30:WPA2\n::20:\n", string.Empty)
            : new CommandResult(0, "yes:Grev Wifi\n", string.Empty);

        var networks = await Client.GetFromJsonAsync<JsonElement>("/api/wifi/networks");
        Assert.Equal(2, networks.GetArrayLength());
        Assert.Equal("Grev Wifi", networks[0].GetProperty("ssid").GetString());
        Assert.True(networks[0].GetProperty("inUse").GetBoolean());
        Assert.Equal("Next:Door", networks[1].GetProperty("ssid").GetString());

        var connect = await Client.PostAsJsonAsync("/api/wifi/connect", new { ssid = "Grev Wifi; rm -rf /", password = "p@ss word" });
        Assert.Equal(HttpStatusCode.OK, connect.StatusCode);
        var call = agent.Commands.Calls.Last(c => c.Contains("connect"));
        Assert.Equal(["device", "wifi", "connect", "Grev Wifi; rm -rf /", "password", "p@ss word"], call);
    }

    [Fact]
    public async Task Wifi_status_tells_connected_without_internet_apart_and_can_disconnect_and_forget()
    {
        agent.Commands.Respond = args => args switch
        {
            ["-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device"] => new CommandResult(0, "wlp0s20f3:wifi:connected:Grev Wifi\neth0:ethernet:unavailable:\nlo:loopback:connected (externally):lo\n", ""),
            ["-t", "-f", "DEVICE,TYPE", "device"] => new CommandResult(0, "wlp0s20f3:wifi\nlo:loopback\n", ""),
            ["-t", "-f", "CONNECTIVITY", "general"] => new CommandResult(0, "limited\n", ""),
            ["-g", "IP4.ADDRESS", "device", "show", "wlp0s20f3"] => new CommandResult(0, "192.168.1.23/24\n", ""),
            _ => new CommandResult(0, "", ""),
        };
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/wifi/status");
        Assert.True(status.GetProperty("connected").GetBoolean());
        Assert.Equal("Grev Wifi", status.GetProperty("ssid").GetString());
        Assert.Equal("192.168.1.23", status.GetProperty("address").GetString());
        Assert.Equal("limited", status.GetProperty("internet").GetString());
        Assert.False(status.GetProperty("wired").GetBoolean());

        (await Client.PostAsJsonAsync("/api/wifi/disconnect", new { })).EnsureSuccessStatusCode();
        Assert.Contains(agent.Commands.Calls, c => c.SequenceEqual(["device", "disconnect", "wlp0s20f3"]));
        (await Client.PostAsJsonAsync("/api/wifi/forget", new { ssid = "Grev Wifi" })).EnsureSuccessStatusCode();
        Assert.Contains(agent.Commands.Calls, c => c.SequenceEqual(["connection", "delete", "id", "Grev Wifi"]));
    }

    [Fact]
    public async Task Wifi_wrong_password_is_reported_and_the_profile_removed()
    {
        agent.Commands.Respond = args => args.Contains("connect")
            ? new CommandResult(4, "", "Error: Connection activation failed: Secrets were required, but not provided.\n")
            : new CommandResult(0, "", "");
        var response = await Client.PostAsJsonAsync("/api/wifi/connect", new { ssid = "Grev Wifi", password = "wrong-pass" });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("Wrong password", await response.Content.ReadAsStringAsync());
        Assert.Contains(agent.Commands.Calls, c => c.SequenceEqual(["connection", "delete", "id", "Grev Wifi"]));
    }

    [Fact]
    public async Task Weather_without_internet_answers_without_crashing()
    {
        var response = await Client.GetAsync("/api/weather");
        Assert.True(response.StatusCode is HttpStatusCode.NoContent or HttpStatusCode.OK);
        var places = await Client.GetAsync("/api/places?q=Leeds");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, places.StatusCode);
    }
}
