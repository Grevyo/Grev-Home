using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Organiser;
using GrevOS.Agent.SmartHome;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

// Each test gets its own agent, since signing in and lists change state the others would see.
public sealed class ListSyncTests : IAsyncLifetime
{
    private const string Ha = "http://ha.test:8123";
    private readonly AgentFixture _agent = new();
    private OrganiserService Lists => _agent.Services.GetRequiredService<OrganiserService>();
    private string Shopping => Lists.GetLists().First(l => l.Name == "Shopping").Id;
    private string _admin = "";

    public async Task InitializeAsync()
    {
        await _agent.InitializeAsync();
        (await _agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
        _admin = (await _agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString()!;
        Answer("/auth/login_flow", """{"type":"form","flow_id":"f1","step_id":"init","errors":{}}""");
        Answer("/auth/login_flow/f1", """{"type":"create_entry","result":"code-1"}""");
        Answer("/auth/token", """{"access_token":"access-1","refresh_token":"refresh-1","expires_in":1800,"token_type":"Bearer"}""");
        Answer("/auth/revoke", "");
        Answer("/api/config", """{"location_name":"Our House","state":"RUNNING"}""");
        States("2");
        foreach (var service in new[] { "add_item", "update_item", "remove_item" }) Answer("/api/services/todo/" + service, "[]");
        Answer("/api/config/config_entries/flow", """{"type":"form","flow_id":"c1"}""");
        Answer("/api/config/config_entries/flow/c1", """{"type":"create_entry"}""");
    }

    public Task DisposeAsync() => _agent.DisposeAsync();

    private void Answer(string path, string body, HttpStatusCode status = HttpStatusCode.OK) => _agent.Feeds.Responses[Ha + path] = (status, body);

    private void States(string? shopping) => Answer("/api/states", shopping is null ? "[]" :
        $$$"""[{"entity_id":"todo.shopping_list","state":"{{{shopping}}}","attributes":{"friendly_name":"Shopping List"}}]""");

    private void Items(params (string Text, bool Done)[] items) => Answer("/api/services/todo/get_items?return_response", JsonSerializer.Serialize(new
    {
        service_response = new Dictionary<string, object>
        {
            ["todo.shopping_list"] = new { items = items.Select(i => new { summary = i.Text, uid = "id-" + i.Text, status = i.Done ? "completed" : "needs_action" }) },
        },
    }));

    private Task<HttpResponseMessage> SignIn(string url = Ha) =>
        _agent.Client.PutAsJsonAsync("/api/smarthome", new { url, username = "sam", password = "pass-word", adminGrevId = _admin, adminPin = "1234" });

    /// <summary>Syncs, and returns what Home Assistant was told to do.</summary>
    private async Task<List<string>> Sync()
    {
        var before = _agent.Feeds.Seen.Count;
        await _agent.Services.GetRequiredService<ListSync>().SyncAsync(default);
        return _agent.Feeds.Seen.Skip(before).Where(s => s.Url.Contains("/todo/") && !s.Url.Contains("get_items")).Select(s =>
        {
            var body = JsonDocument.Parse(s.Body).RootElement;
            return $"{s.Url.Split('/')[^1]} {body.GetProperty("item").GetString()}" + (body.TryGetProperty("status", out var status) ? " " + status.GetString() : "");
        }).ToList();
    }

    private List<string> Here() => Lists.GetItems(Shopping).Select(i => (i.Done ? "✓" : "") + i.Text).Order(StringComparer.Ordinal).ToList();

    [Fact]
    public async Task Signing_in_keeps_a_token_that_is_renewed_and_never_the_password()
    {
        Assert.Equal(HttpStatusCode.OK, (await SignIn("ha.test")).StatusCode); // the rest of the address is filled in
        var saved = await _agent.Client.GetStringAsync("/api/smarthome");
        Assert.Contains($"\"url\":\"{Ha}\"", saved);
        Assert.DoesNotContain("refresh-1", saved);
        Assert.Equal("Bearer access-1", _agent.Feeds.Seen.Last(s => s.Url == Ha + "/api/config").Auth);

        // After a restart only the saved sign-in is left, so a new token is asked for.
        var fresh = ActivatorUtilities.CreateInstance<SmartHomeService>(_agent.Services);
        Answer("/auth/token", """{"access_token":"access-2","expires_in":1800}""");
        Assert.Null((await fresh.DevicesAsync(default)).Error);
        Assert.Equal("Bearer access-2", _agent.Feeds.Seen.Last(s => s.Url == Ha + "/api/states").Auth);

        await _agent.Client.PostAsJsonAsync("/api/smarthome/remove", new { adminGrevId = _admin, adminPin = "1234" });
        Assert.Contains("refresh-1", _agent.Feeds.Seen.Last(s => s.Url == Ha + "/auth/revoke").Body);
    }

    [Fact]
    public async Task A_wrong_password_is_reported_and_nothing_is_saved()
    {
        Answer("/auth/login_flow/f1", """{"type":"form","step_id":"init","errors":{"base":"invalid_auth"}}""");
        var refused = await SignIn();
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains("not right", await refused.Content.ReadAsStringAsync());
        Assert.Contains("\"connected\":false", await _agent.Client.GetStringAsync("/api/smarthome"));
    }

    [Fact]
    public async Task Changes_on_either_side_reach_the_other()
    {
        await SignIn();
        Lists.AddItem(Shopping, "Milk", null);
        Lists.ToggleItem(Shopping, Lists.AddItem(Shopping, "Tea", null).Id, null);
        Items(("Eggs", false), ("Jam", true));
        Assert.Equal(["add_item Milk", "add_item Tea", "update_item Tea completed"], (await Sync()).Order(StringComparer.Ordinal));
        Assert.Equal(["Eggs", "Milk", "✓Jam", "✓Tea"], Here());

        Items(("Eggs", false), ("Jam", true), ("milk", false), ("Tea", true));
        Assert.Empty(await Sync()); // both the same, whatever the capitals

        // Ticked and removed there, ticked and removed here.
        Items(("Eggs", false), ("Jam", true), ("milk", true));
        Lists.RemoveItem(Shopping, Lists.GetItems(Shopping).First(i => i.Text == "Jam").Id);
        Lists.ToggleItem(Shopping, Lists.GetItems(Shopping).First(i => i.Text == "Eggs").Id, null);
        Assert.Equal(["remove_item id-Jam", "update_item id-Eggs completed"], (await Sync()).Order(StringComparer.Ordinal));
        Assert.Equal(["✓Eggs", "✓Milk"], Here());
    }

    [Fact]
    public async Task A_list_that_cannot_be_read_or_is_gone_never_empties_this_one()
    {
        await SignIn();
        Lists.AddItem(Shopping, "Milk", null);
        Items(("Milk", false));
        await Sync();

        States("unavailable");
        Items();
        Assert.Empty(await Sync());
        States("0");
        Answer("/api/services/todo/get_items?return_response", "", HttpStatusCode.InternalServerError);
        Assert.Empty(await Sync());
        States(null);
        Assert.Empty(await Sync());
        Assert.Equal(["Milk"], Here());

        States("0"); // made again, empty: it's filled in
        Items();
        Assert.Equal(["add_item Milk"], await Sync());
        Assert.Equal(["Milk"], Here());
    }

    [Fact]
    public async Task A_change_home_assistant_refuses_is_tried_again()
    {
        await SignIn();
        Lists.AddItem(Shopping, "Milk", null);
        Items();
        Answer("/api/services/todo/add_item", "", HttpStatusCode.InternalServerError);
        Assert.Equal(["add_item Milk"], await Sync());
        Assert.Equal(["add_item Milk"], await Sync());
        Assert.Equal(["Milk"], Here());
    }

    [Fact]
    public async Task Missing_lists_are_made_once_and_private_ones_stay_here()
    {
        await SignIn();
        Lists.AddList("Presents", "🎁", _admin);
        Items();
        int Made(string name) => _agent.Feeds.Seen.Count(s => s.Url.EndsWith("/flow/c1") && s.Body.Contains(name));
        Answer("/api/config", """{"location_name":"Our House","state":"STARTING"}""");
        await Sync();
        Assert.Equal(0, Made("To do"));
        Answer("/api/config", """{"location_name":"Our House","state":"RUNNING"}""");
        Answer("/api/config/config_entries/flow", "", HttpStatusCode.InternalServerError); // tried again when it recovers
        await Sync();
        Assert.Equal(0, Made("To do"));
        Answer("/api/config/config_entries/flow", """{"type":"form","flow_id":"c1"}""");
        await Sync();
        await Sync();
        Assert.Equal((1, 0, 0), (Made("To do"), Made("Shopping"), Made("Presents")));
    }
}
