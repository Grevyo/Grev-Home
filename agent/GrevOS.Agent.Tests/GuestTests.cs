using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

public sealed class GuestApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task An_admin_sets_the_guest_wifi_and_notes_and_anyone_can_see_them()
    {
        var client = agent.Client;
        var status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await client.PostAsJsonAsync("/api/setup", new { householdName = "The Grevs", memberName = "Mum", colour = "#3A7BD5", pin = "1234" })).EnsureSuccessStatusCode();
            status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var adminId = status.GetProperty("members").EnumerateArray().First(m => m.GetProperty("isAdmin").GetBoolean()).GetProperty("grevId").GetString()!;

        Assert.Equal(HttpStatusCode.Forbidden, (await client.PutAsJsonAsync("/api/guest", new { wifiName = "Guests", wifiPassword = "letmein123", adminGrevId = adminId, adminPin = "0000" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/guest", new { wifiName = "Guests", wifiPassword = "short", wifiSecurity = "WPA", adminGrevId = adminId, adminPin = "1234" })).StatusCode);

        (await client.PutAsJsonAsync("/api/guest", new { wifiName = "Guests", wifiPassword = "letmein123", wifiSecurity = "WPA", notes = "Bedtime is 7pm.", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
        var guest = await client.GetFromJsonAsync<JsonElement>("/api/guest");
        Assert.Equal("Guests", guest.GetProperty("wifi").GetProperty("name").GetString());
        Assert.Equal("letmein123", guest.GetProperty("wifi").GetProperty("password").GetString());
        Assert.Equal("Bedtime is 7pm.", guest.GetProperty("notes").GetString());
        var reply = (await (await client.PostAsJsonAsync("/api/command", new { text = "Grev, what's the wifi password?" })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reply").GetString();
        Assert.StartsWith("The guest Wi-Fi is Guests, and the password is letmein123.", reply);

        // An open network keeps no password; clearing the name takes the Wi-Fi card away.
        (await client.PutAsJsonAsync("/api/guest", new { wifiName = "Cafe", wifiPassword = "ignored", wifiSecurity = "none", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
        guest = await client.GetFromJsonAsync<JsonElement>("/api/guest");
        Assert.Equal("", guest.GetProperty("wifi").GetProperty("password").GetString());
        Assert.Equal(JsonValueKind.Null, guest.GetProperty("notes").ValueKind);
        (await client.PutAsJsonAsync("/api/guest", new { wifiName = "", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
        Assert.Equal(JsonValueKind.Null, (await client.GetFromJsonAsync<JsonElement>("/api/guest")).GetProperty("wifi").ValueKind);
    }
}
