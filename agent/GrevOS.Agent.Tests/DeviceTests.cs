using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.SystemServices;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

public sealed class DeviceTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    private const string Objects = """
        {"type":"a{oa{sa{sv}}}","data":[{
          "/org/bluez":{"org.bluez.AgentManager1":{}},
          "/org/bluez/hci0":{"org.bluez.Adapter1":{"Address":{"type":"s","data":"00:00:00:00:00:01"},"Powered":{"type":"b","data":true}}},
          "/org/bluez/hci0/dev_A":{"org.bluez.Device1":{"Address":{"type":"s","data":"AA:AA:AA:AA:AA:AA"},"Name":{"type":"s","data":"Kitchen speaker"},
            "Alias":{"type":"s","data":"Kitchen speaker"},"Icon":{"type":"s","data":"audio-card"},"Paired":{"type":"b","data":false},"Connected":{"type":"b","data":false}}},
          "/org/bluez/hci0/dev_B":{"org.bluez.Device1":{"Address":{"type":"s","data":"BB:BB:BB:BB:BB:BB"},"Alias":{"type":"s","data":"BB-BB"},
            "Paired":{"type":"b","data":false},"Connected":{"type":"b","data":false}}}}]}
        """;

    [Fact]
    public async Task A_new_resolution_goes_back_unless_it_is_kept()
    {
        var kiosk = Path.Combine(agent.SysRoot, "run", "grevos-kiosk");
        Directory.CreateDirectory(kiosk);
        File.WriteAllText(Path.Combine(kiosk, "screen.json"), """
            {"builtIn":true,"current":{"width":2736,"height":1824,"refresh":59.959},"modes":[{"width":2736,"height":1824,"refresh":59.959,"preferred":true}]}
            """);
        var screen = agent.Services.GetRequiredService<ScreenService>();
        var modes = (await Client.GetFromJsonAsync<JsonElement>("/api/screen")).GetProperty("modes").EnumerateArray().Select(m => m.GetProperty("width").GetInt32());
        Assert.Equal([2736, 2052, 1368], modes);
        int? Wanted() => JsonDocument.Parse(File.ReadAllText(Path.Combine(agent.SysRoot, "run", "grevos-apps", "screen.json"))).RootElement.GetProperty("mode")
            is { ValueKind: JsonValueKind.Object } mode ? mode.GetProperty("width").GetInt32() : null;
        Assert.Null(Wanted());

        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/screen", new { width = 640, height = 480, refresh = 60 })).StatusCode);
        screen.TryFor = TimeSpan.FromMilliseconds(300);
        Assert.Equal(HttpStatusCode.OK, (await Client.PutAsJsonAsync("/api/screen", new { width = 1368, height = 912, refresh = 60 })).StatusCode);
        for (var i = 0; i < 50 && screen.Get().Trying; i++) await Task.Delay(100);
        Assert.Null(Wanted());
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsync("/api/screen/keep", null)).StatusCode);

        screen.TryFor = TimeSpan.FromMinutes(1);
        await Client.PutAsJsonAsync("/api/screen", new { width = 1368, height = 912, refresh = 60 });
        Assert.Equal(HttpStatusCode.OK, (await Client.PostAsync("/api/screen/keep", null)).StatusCode);
        await Client.PutAsJsonAsync("/api/screen", new { width = 2052, height = 1368, refresh = 60 });
        Assert.Equal(2052, Wanted());
        await Client.PostAsync("/api/screen/back", null);
        Assert.Equal(1368, Wanted());
    }

    [Fact]
    public async Task The_volume_is_passed_to_the_kiosk_and_remembered()
    {
        var level = await (await Client.PutAsJsonAsync("/api/sound", new { volume = 130, muted = true })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(100, level.GetProperty("volume").GetInt32());
        Assert.False(level.GetProperty("available").GetBoolean()); // no kiosk has reported
        var file = JsonDocument.Parse(File.ReadAllText(Path.Combine(agent.SysRoot, "run", "grevos-apps", "sound.json"))).RootElement;
        Assert.Equal(100, file.GetProperty("volume").GetInt32());
        Assert.True(file.GetProperty("muted").GetBoolean());

        Directory.CreateDirectory(Path.Combine(agent.SysRoot, "run", "grevos-kiosk"));
        File.WriteAllText(Path.Combine(agent.SysRoot, "run", "grevos-kiosk", "sound.json"), """{"volume":40,"muted":false,"microphone":true}""");
        level = await Client.GetFromJsonAsync<JsonElement>("/api/sound");
        Assert.True(level.GetProperty("available").GetBoolean());
        Assert.Equal(100, level.GetProperty("volume").GetInt32());
    }

    [Fact]
    public async Task Connecting_a_new_speaker_pairs_it_first()
    {
        agent.Commands.Respond = a => new CommandResult(0, a.Contains("GetManagedObjects") ? Objects : "", "");
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/bluetooth");
        Assert.Equal("Kitchen speaker", Assert.Single(status.GetProperty("devices").EnumerateArray()).GetProperty("name").GetString());

        agent.Commands.Calls.Clear();
        (await Client.PostAsJsonAsync("/api/bluetooth/connect", new { address = "AA:AA:AA:AA:AA:AA" })).EnsureSuccessStatusCode();
        var calls = agent.Commands.Calls.Where(c => c.Contains("/org/bluez/hci0/dev_A")).Select(c => c.First(x => x is "Pair" or "Trusted" or "Connect"));
        Assert.Equal(["Pair", "Trusted", "Connect"], calls);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Client.PostAsJsonAsync("/api/bluetooth/connect", new { address = "/; reboot" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.PostAsJsonAsync("/api/bluetooth/explode", new { })).StatusCode);
    }

    [Fact]
    public async Task No_bluetooth_is_not_an_error()
    {
        agent.Commands.Respond = _ => new CommandResult(1, "", "not running");
        Assert.False((await Client.GetFromJsonAsync<JsonElement>("/api/bluetooth")).GetProperty("available").GetBoolean());
    }

    [Fact]
    public async Task Restart_and_shut_down()
    {
        agent.Commands.Respond = _ => new CommandResult(0, "", "");
        agent.Commands.Calls.Clear();
        (await Client.PostAsJsonAsync("/api/power/restart", new { })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/power/off", new { })).EnsureSuccessStatusCode();
        Assert.Equal(["reboot", "poweroff"], agent.Commands.Calls.Select(c => c[0]));
    }
}
