using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json;
using GrevOS.Agent.Online;
using GrevOS.Agent.SystemServices;
using Microsoft.Extensions.Logging.Abstractions;

namespace GrevOS.Agent.Tests;

public sealed class PowerTests : IAsyncLifetime
{
    private readonly AgentFixture _agent = new();
    public Task InitializeAsync() => _agent.InitializeAsync();
    public Task DisposeAsync() => _agent.DisposeAsync();

    // Two devices from a Surface Pro 7: the ACPI power button and the keyboard (no power key).
    private const string Devices = """
        I: Bus=0019 Vendor=0000 Product=0001 Version=0000
        N: Name="Power Button"
        H: Handlers=kbd event2
        B: EV=3
        B: KEY=10000000000000 0

        I: Bus=0003 Vendor=045e Product=09c0 Version=0111
        N: Name="Microsoft Surface Type Cover Keyboard"
        H: Handlers=sysrq kbd leds event5
        B: EV=120013
        B: KEY=1000000000007 ff9f207ac14057ff feaeffdfffefffff fffffffffffffffe

        """;

    [Fact]
    public void Finds_only_devices_with_a_power_key()
    {
        Assert.True(PowerButtonService.HasKey("10000000000000 0", 116));
        Assert.False(PowerButtonService.HasKey("1000000000007 ff9f207ac14057ff feaeffdfffefffff fffffffffffffffe", 116));
        Assert.False(PowerButtonService.HasKey("0", 116));

        var proc = Path.Combine(_agent.SysRoot, "proc", "bus", "input");
        Directory.CreateDirectory(proc);
        File.WriteAllText(Path.Combine(proc, "devices"), Devices);
        var service = new PowerButtonService(new AgentOptions { SystemRoot = _agent.SysRoot }, NullLogger<PowerButtonService>.Instance);
        var found = Assert.Single(service.FindPowerButtons());
        Assert.EndsWith("dev/input/event2", found.Replace('\\', '/'));
    }

    [Fact]
    public async Task Counts_taps_but_not_long_holds()
    {
        var proc = Path.Combine(_agent.SysRoot, "proc", "bus", "input");
        Directory.CreateDirectory(proc);
        File.WriteAllText(Path.Combine(proc, "devices"), Devices);
        var input = Path.Combine(_agent.SysRoot, "dev", "input");
        Directory.CreateDirectory(input);
        var t = TimeSpan.FromSeconds(1000);
        byte[][] events =
        [
            PowerButtonService.Event(t, 1, 116, 1), PowerButtonService.Event(t + TimeSpan.FromMilliseconds(200), 1, 116, 0), // tap
            PowerButtonService.Event(t + TimeSpan.FromSeconds(10), 0, 0, 0),                                                // sync, ignored
            PowerButtonService.Event(t + TimeSpan.FromSeconds(20), 1, 116, 1), PowerButtonService.Event(t + TimeSpan.FromSeconds(26), 1, 116, 0), // hold: turn off
            PowerButtonService.Event(t + TimeSpan.FromSeconds(40), 1, 116, 1), PowerButtonService.Event(t + TimeSpan.FromSeconds(40.5), 1, 116, 0), // tap
        ];
        File.WriteAllBytes(Path.Combine(input, "event2"), events.SelectMany(e => e).ToArray());

        var service = new PowerButtonService(new AgentOptions { SystemRoot = _agent.SysRoot }, NullLogger<PowerButtonService>.Instance);
        await service.StartAsync(CancellationToken.None);
        Assert.Equal(2, await service.WaitAsync(1, TimeSpan.FromSeconds(5), CancellationToken.None));
        await service.StopAsync(CancellationToken.None);
    }

    [Fact]
    public async Task Power_button_api_answers_at_once_without_after_and_waits_with_it()
    {
        var now = await _agent.Client.GetFromJsonAsync<JsonElement>("/api/power/button");
        Assert.Equal(0, now.GetProperty("presses").GetInt64());

        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(500));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _agent.Client.GetAsync("/api/power/button?after=0", cts.Token));
    }

    [Fact]
    public async Task Sleep_turns_the_backlight_off_and_wake_restores_it()
    {
        var brightness = Path.Combine(_agent.SysRoot, "sys", "class", "backlight", "intel_backlight", "brightness");
        (await _agent.Client.PostAsJsonAsync("/api/display/sleep", new { })).EnsureSuccessStatusCode();
        Assert.Equal("0", File.ReadAllText(brightness).Trim());
        (await _agent.Client.PostAsJsonAsync("/api/display/wake", new { })).EnsureSuccessStatusCode();
        Assert.Equal("500", File.ReadAllText(brightness).Trim());
    }

    [Fact]
    public void Online_problems_say_what_went_wrong()
    {
        var dns = new HttpRequestException("x", new SocketException((int)SocketError.HostNotFound));
        Assert.Contains("DNS", OnlineProblem.Describe("Place search", dns));
        Assert.Contains("timed out", OnlineProblem.Describe("Place search", new TaskCanceledException()));
        var tls = new HttpRequestException("x", new System.Security.Authentication.AuthenticationException("bad cert"));
        Assert.Contains("date and time", OnlineProblem.Describe("Place search", tls));
    }
}
