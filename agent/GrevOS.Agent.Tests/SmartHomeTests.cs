using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

public sealed class SmartHomeTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private const string Ha = "http://ha.test:8123";
    private HttpClient Client => agent.Client;
    private string adminId = "";

    private const string States = """
        [
          {"entity_id":"light.kitchen","state":"on","attributes":{"friendly_name":"Kitchen lights","brightness":128}},
          {"entity_id":"switch.fan","state":"off","attributes":{"friendly_name":"Bedroom fan"}},
          {"entity_id":"climate.hall","state":"heat","attributes":{"friendly_name":"Heating","current_temperature":19.5,"temperature":21}},
          {"entity_id":"lock.front_door","state":"locked","attributes":{"friendly_name":"Front door"}},
          {"entity_id":"sensor.outside","state":"7.2","attributes":{"friendly_name":"Outside","unit_of_measurement":"°C"}},
          {"entity_id":"automation.morning","state":"on","attributes":{"friendly_name":"Morning"}},
          {"entity_id":"sun.sun","state":"above_horizon","attributes":{}}
        ]
        """;

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
        agent.Feeds.Responses[$"{Ha}/api/config"] = (HttpStatusCode.OK, """{"location_name":"Our House"}""");
        agent.Feeds.Responses[$"{Ha}/api/states"] = (HttpStatusCode.OK, States);
        foreach (var service in new[] { "light/turn_off", "light/turn_on", "switch/turn_on", "climate/set_temperature", "lock/unlock" })
            agent.Feeds.Responses[$"{Ha}/api/services/{service}"] = (HttpStatusCode.OK, "[]");
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private async Task Connect()
    {
        var saved = await Client.PutAsJsonAsync("/api/smarthome", new { url = Ha + "/", token = "secret-token", adminGrevId = adminId, adminPin = "1234" });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
    }

    [Fact]
    public async Task Connecting_needs_an_admin_and_never_returns_the_token()
    {
        var refused = await Client.PutAsJsonAsync("/api/smarthome", new { url = Ha, token = "secret-token", adminGrevId = adminId, adminPin = "9999" });
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        await Connect();
        var text = await Client.GetStringAsync("/api/smarthome");
        Assert.Contains("\"connected\":true", text);
        Assert.DoesNotContain("secret-token", text);
    }

    [Fact]
    public async Task Devices_are_listed_and_controlled_with_the_token()
    {
        await Connect();
        var data = await Client.GetFromJsonAsync<JsonElement>("/api/smarthome/devices");
        Assert.True(data.GetProperty("error").ValueKind == JsonValueKind.Null, data.ToString());
        var ids = data.GetProperty("devices").EnumerateArray().Select(d => d.GetProperty("entityId").GetString()).ToList();
        Assert.Equal(["light.kitchen", "switch.fan", "climate.hall", "lock.front_door", "sensor.outside"], ids);
        var light = data.GetProperty("devices")[0];
        Assert.Equal(50, light.GetProperty("brightness").GetDouble());

        (await Client.PostAsJsonAsync("/api/smarthome/devices/climate.hall/action", new { action = "temperature", value = 20.5 })).EnsureSuccessStatusCode();
        var sent = agent.Feeds.Seen.Last(s => s.Url.EndsWith("/climate/set_temperature"));
        Assert.Equal("Bearer secret-token", sent.Auth);
        Assert.Contains("\"temperature\":20.5", sent.Body);

        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/smarthome/devices/sensor.outside/action", new { action = "turn_on" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/smarthome/devices/light.kitchen/action", new { action = "brightness", value = 150 })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.PostAsJsonAsync("/api/smarthome/devices/..%2Fx/action", new { action = "toggle" })).StatusCode);
    }

    [Fact]
    public async Task Unlocking_a_door_needs_an_admin()
    {
        await Connect();
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/smarthome/devices/lock.front_door/action", new { action = "unlock" })).StatusCode);
        (await Client.PostAsJsonAsync("/api/smarthome/devices/lock.front_door/action", new { action = "unlock", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task Ask_Grev_switches_devices_by_name_without_an_AI()
    {
        await Connect();
        var reply = await (await Client.PostAsJsonAsync("/api/ai/ask", new { message = "Hey Grev, turn off the kitchen lights", history = Array.Empty<object>() })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("OK, Kitchen lights is off.", reply.GetProperty("reply").GetString());
        Assert.Contains(agent.Feeds.Seen, s => s.Url == $"{Ha}/api/services/light/turn_off" && s.Body.Contains("light.kitchen"));

        reply = await (await Client.PostAsJsonAsync("/api/ai/ask", new { message = "switch the bedroom fan on", history = Array.Empty<object>() })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("OK, Bedroom fan is on.", reply.GetProperty("reply").GetString());

        // A question, not a command: nothing is switched.
        var before = agent.Feeds.Seen.Count;
        await Client.PostAsJsonAsync("/api/ai/ask", new { message = "is the fan on?", history = Array.Empty<object>() });
        Assert.DoesNotContain(agent.Feeds.Seen.Skip(before), s => s.Url.Contains("/api/services/"));
    }
}
