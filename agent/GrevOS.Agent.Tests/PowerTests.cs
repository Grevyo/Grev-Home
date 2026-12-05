using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json;
using GrevOS.Agent.Online;
using GrevOS.Agent.SystemServices;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace GrevOS.Agent.Tests;

public sealed class PowerTests : IAsyncLifetime
{
    private readonly AgentFixture _agent = new();
    public Task InitializeAsync() => _agent.InitializeAsync();
    public Task DisposeAsync() => _agent.DisposeAsync();

    // From a Surface Pro 7: the power button, the volume buttons and the keyboard, which has volume keys too.
    private const string Devices = """
        I: Bus=0019 Vendor=0000 Product=0001 Version=0000
        N: Name="Power Button"
        H: Handlers=kbd event2
        B: EV=3
        B: KEY=10000000000000 0

        I: Bus=0019 Vendor=0001 Product=0001 Version=0100
        N: Name="gpio-keys"
        H: Handlers=kbd event3
        B: EV=100003
        B: KEY=c000000000000 0

        I: Bus=0003 Vendor=045e Product=09c0 Version=0111
        N: Name="Microsoft Surface Type Cover Keyboard"
        H: Handlers=sysrq kbd leds event5
        B: EV=120013
        B: KEY=1000000000007 ff9f207ac14057ff feaeffdfffefffff fffffffffffffffe

        """;

    [Fact]
    public async Task Cooler_mode_slows_the_processor_and_normal_puts_it_back()
    {
        Assert.False((await _agent.Client.GetFromJsonAsync<JsonElement>("/api/device/cooling")).GetProperty("available").GetBoolean());
        var cpu = Path.Combine(_agent.SysRoot, "sys", "devices", "system", "cpu", "cpufreq");
        foreach (var policy in new[] { "policy0", "policy1" })
        {
            Directory.CreateDirectory(Path.Combine(cpu, policy));
            File.WriteAllText(Path.Combine(cpu, policy, "energy_performance_preference"), "balance_performance");
        }
        var acpi = Path.Combine(_agent.SysRoot, "sys", "firmware", "acpi");
        Directory.CreateDirectory(acpi);
        File.WriteAllText(Path.Combine(acpi, "platform_profile"), "balanced-performance"); // the Surface's own choice
        _agent.Services.GetRequiredService<CoolingService>().Apply();
        Assert.Equal("balanced-performance", File.ReadAllText(Path.Combine(acpi, "platform_profile"))); // Normal leaves it alone

        var cool = await (await _agent.Client.PutAsJsonAsync("/api/device/cooling", new { mode = "cool" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("cool", cool.GetProperty("mode").GetString());
        Assert.True(cool.GetProperty("available").GetBoolean());
        Assert.Equal("balance_power", File.ReadAllText(Path.Combine(cpu, "policy1", "energy_performance_preference")));
        Assert.Equal("low-power", File.ReadAllText(Path.Combine(acpi, "platform_profile")));

        // After a restart the files are back to normal (tmpfiles.d), and the agent puts the choice back.
        File.WriteAllText(Path.Combine(cpu, "policy0", "energy_performance_preference"), "balance_performance");
        _agent.Services.GetRequiredService<CoolingService>().Apply();
        Assert.Equal("balance_power", File.ReadAllText(Path.Combine(cpu, "policy0", "energy_performance_preference")));

        await _agent.Client.PutAsJsonAsync("/api/device/cooling", new { mode = "normal" });
        Assert.Equal("balance_performance", File.ReadAllText(Path.Combine(cpu, "policy1", "energy_performance_preference")));
        Assert.Equal("balanced-performance", File.ReadAllText(Path.Combine(acpi, "platform_profile"))); // given back
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await _agent.Client.PutAsJsonAsync("/api/device/cooling", new { mode = "turbo" })).StatusCode);
    }

    [Fact]
    public async Task Performance_mode_prefers_speed_and_rests_while_the_battery_is_low()
    {
        var cpu = Path.Combine(_agent.SysRoot, "sys", "devices", "system", "cpu", "cpufreq", "policy0");
        Directory.CreateDirectory(cpu);
        File.WriteAllText(Path.Combine(cpu, "energy_performance_preference"), "balance_performance");
        var acpi = Path.Combine(_agent.SysRoot, "sys", "firmware", "acpi");
        Directory.CreateDirectory(acpi);
        File.WriteAllText(Path.Combine(acpi, "platform_profile"), "balanced-performance");
        File.WriteAllText(Path.Combine(acpi, "platform_profile_choices"), "low-power balanced balanced-performance performance");
        var bat = Path.Combine(_agent.SysRoot, "sys", "class", "power_supply", "BAT1");
        var ac = Path.Combine(_agent.SysRoot, "sys", "class", "power_supply", "ADP1");
        Directory.CreateDirectory(bat);
        Directory.CreateDirectory(ac);
        File.WriteAllText(Path.Combine(bat, "type"), "Battery");
        File.WriteAllText(Path.Combine(bat, "capacity"), "80");
        File.WriteAllText(Path.Combine(ac, "type"), "Mains");
        File.WriteAllText(Path.Combine(ac, "online"), "0");
        string Preference() => File.ReadAllText(Path.Combine(cpu, "energy_performance_preference"));
        string Profile() => File.ReadAllText(Path.Combine(acpi, "platform_profile"));
        var cooling = _agent.Services.GetRequiredService<CoolingService>();

        var fast = await (await _agent.Client.PutAsJsonAsync("/api/device/cooling", new { mode = "fast" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("fast", fast.GetProperty("mode").GetString());
        Assert.False(fast.GetProperty("resting").GetBoolean());
        Assert.Equal("performance", Preference());
        Assert.Equal("performance", Profile());

        File.WriteAllText(Path.Combine(bat, "capacity"), "18"); // low, on battery: rests as Normal
        cooling.Tick();
        Assert.Equal("balance_performance", Preference());
        Assert.Equal("balanced-performance", Profile()); // the Surface's own, given back
        Assert.True((await _agent.Client.GetFromJsonAsync<JsonElement>("/api/device/cooling")).GetProperty("resting").GetBoolean());

        File.WriteAllText(Path.Combine(ac, "online"), "1"); // charging: back to Performance
        cooling.Tick();
        Assert.Equal("performance", Preference());
        Assert.Equal("performance", Profile());

        await _agent.Client.PutAsJsonAsync("/api/device/cooling", new { mode = "normal" });
        Assert.Equal("balance_performance", Preference());
        Assert.Equal("balanced-performance", Profile());
    }

    [Fact]
    public async Task The_heat_manager_slows_the_processor_only_while_it_stays_hot()
    {
        var cpu = Path.Combine(_agent.SysRoot, "sys", "devices", "system", "cpu", "cpufreq");
        foreach (var policy in new[] { "policy0", "policy1" })
        {
            Directory.CreateDirectory(Path.Combine(cpu, policy));
            File.WriteAllText(Path.Combine(cpu, policy, "cpuinfo_max_freq"), "3700000");
            File.WriteAllText(Path.Combine(cpu, policy, "scaling_max_freq"), "2000000"); // left by a crash
        }
        var zone = Path.Combine(_agent.SysRoot, "sys", "class", "thermal", "thermal_zone3");
        Directory.CreateDirectory(zone);
        File.WriteAllText(Path.Combine(zone, "type"), "x86_pkg_temp");
        var sen = Path.Combine(_agent.SysRoot, "sys", "class", "thermal", "thermal_zone4"); // the case: not what it watches
        Directory.CreateDirectory(sen);
        File.WriteAllText(Path.Combine(sen, "type"), "SEN1");
        File.WriteAllText(Path.Combine(sen, "temp"), "60000");
        var heat = _agent.Services.GetRequiredService<HeatService>();
        int Limit() => int.Parse(File.ReadAllText(Path.Combine(cpu, "policy1", "scaling_max_freq"))) / 1000;

        heat.Restore();
        Assert.Equal(3700, Limit());
        var now = DateTimeOffset.UtcNow;
        void At(double celsius, double minutes) { File.WriteAllText(Path.Combine(zone, "temp"), $"{celsius * 1000:0}"); heat.Tick(now.AddMinutes(minutes)); }

        At(70, 0); At(92, 0.5); At(92, 2); At(83, 2.5); At(92, 3); At(92, 5.9);
        Assert.Equal(3700, Limit()); // not hot for three minutes on end
        At(92, 6);
        Assert.Equal(3400, Limit());
        At(92, 6.5);
        Assert.Equal(3400, Limit()); // a step a minute
        for (var m = 7; m < 20; m++) At(95, m);
        Assert.Equal(HeatService.FloorMhz, Limit()); // never below the floor
        var status = await _agent.Client.GetFromJsonAsync<JsonElement>("/api/device/heat");
        Assert.True(status.GetProperty("available").GetBoolean());
        Assert.Equal(2000, status.GetProperty("limitMhz").GetInt32());
        Assert.Equal(95, status.GetProperty("processor").GetDouble());

        At(85, 21);
        Assert.Equal(2000, Limit()); // between: held
        At(70, 22); At(70, 23);
        Assert.Equal(2300, Limit());
        await _agent.Client.PutAsJsonAsync("/api/device/heat", new { on = false });
        Assert.Equal(3700, Limit());
        At(60, 30); At(60, 40);
        Assert.Equal(3700, Limit());
        Assert.False((await _agent.Client.GetFromJsonAsync<JsonElement>("/api/device/heat")).GetProperty("on").GetBoolean());
    }

    [Fact]
    public void Tasks_are_read_from_proc_with_friendly_names()
    {
        var proc = Path.Combine(_agent.SysRoot, "proc");
        void Task(int pid, string comm, string line, long ticks, int kb)
        {
            var dir = Path.Combine(proc, pid.ToString());
            Directory.CreateDirectory(dir);
            File.WriteAllText(Path.Combine(dir, "stat"), $"{pid} ({comm}) S 1 1 1 0 -1 4194560 100 0 0 0 {ticks} 0 0 0 20 0 1 0");
            File.WriteAllText(Path.Combine(dir, "cmdline"), line.Replace(' ', '\0'));
            File.WriteAllText(Path.Combine(dir, "status"), $"Name:\t{comm}\nUid:\t1001\nVmRSS:\t  {kb} kB\n");
        }
        Directory.CreateDirectory(Path.Combine(_agent.SysRoot, "etc"));
        File.WriteAllText(Path.Combine(_agent.SysRoot, "etc", "passwd"), "root:x:0:0::/root:/bin/sh\ngrevhome:x:1001:1001::/home/grevhome:/bin/sh\n");
        Task(10, "chromium", "/usr/lib/chromium/chromium --type=gpu-process", 100, 200_000);
        Task(11, "ffmpeg", "/usr/bin/ffmpeg -i x", 50, 50_000);
        Task(12, "kworker/0:1", "", 5, 0);
        var service = new TaskService(new AgentOptions { SystemRoot = _agent.SysRoot });
        var list = service.List();
        Assert.Equal(["Screen: graphics", "Making a photo or video easy to show"], list.Tasks.Select(t => t.Name));
        Assert.Equal("grevhome", list.Tasks[0].User);
        Assert.Equal(200_000L * 1024, list.Tasks[0].Memory);
    }

    [Fact]
    public void Finds_only_devices_with_a_power_or_volume_key()
    {
        Assert.True(PowerButtonService.HasKey("10000000000000 0", 116));
        Assert.False(PowerButtonService.HasKey("1000000000007 ff9f207ac14057ff feaeffdfffefffff fffffffffffffffe", 116));
        Assert.False(PowerButtonService.HasKey("0", 116));

        var proc = Path.Combine(_agent.SysRoot, "proc", "bus", "input");
        Directory.CreateDirectory(proc);
        File.WriteAllText(Path.Combine(proc, "devices"), Devices);
        var service = new PowerButtonService(new AgentOptions { SystemRoot = _agent.SysRoot }, NullLogger<PowerButtonService>.Instance);
        Assert.Equal(["event2", "event3", "event5"], service.FindButtons().Select(Path.GetFileName));
    }

    [Fact]
    public async Task Volume_buttons_change_the_volume()
    {
        var input = Path.Combine(_agent.SysRoot, "dev", "input");
        Directory.CreateDirectory(input);
        Directory.CreateDirectory(Path.Combine(_agent.SysRoot, "proc", "bus", "input"));
        File.WriteAllText(Path.Combine(_agent.SysRoot, "proc", "bus", "input", "devices"), Devices);
        var t = TimeSpan.FromSeconds(1000);
        byte[][] events = [PowerButtonService.Event(t, 1, 115, 1), PowerButtonService.Event(t, 1, 115, 2), PowerButtonService.Event(t, 1, 115, 0), PowerButtonService.Event(t, 1, 114, 1)];
        File.WriteAllBytes(Path.Combine(input, "event3"), events.SelectMany(e => e).ToArray());
        var buttons = new PowerButtonService(new AgentOptions { SystemRoot = _agent.SysRoot }, NullLogger<PowerButtonService>.Instance);
        var pressed = new List<int>();
        var done = new TaskCompletionSource();
        buttons.VolumeKey += key => { pressed.Add(key); if (pressed.Count == 3) done.SetResult(); };
        await buttons.StartAsync(CancellationToken.None);
        await done.Task.WaitAsync(TimeSpan.FromSeconds(5));
        await buttons.StopAsync(CancellationToken.None);
        Assert.Equal([115, 115, 114], pressed);

        (await _agent.Client.PutAsJsonAsync("/api/sound", new { volume = 98, muted = true })).EnsureSuccessStatusCode();
        var sound = _agent.Services.GetRequiredService<SoundService>();
        sound.Press(PowerButtonService.KeyVolumeUp);
        var now = await _agent.Client.GetFromJsonAsync<JsonElement>("/api/sound?after=0");
        Assert.Equal((100, false, 1), (now.GetProperty("volume").GetInt32(), now.GetProperty("muted").GetBoolean(), now.GetProperty("presses").GetInt32()));
        sound.Press(PowerButtonService.KeyMute);
        sound.Press(PowerButtonService.KeyVolumeDown);
        Assert.Equal(95, sound.Get().Volume);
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
