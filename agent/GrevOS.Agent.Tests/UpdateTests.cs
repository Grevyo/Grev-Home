using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Tests;

public sealed class DebianVersionTests
{
    [Theory]
    [InlineData("0.2.0", "0.1.0", 1)]
    [InlineData("0.2.0", "0.2.0", 0)]
    [InlineData("0.2.0~ci5", "0.2.0", -1)]
    [InlineData("0.2.0~ci12", "0.2.0~ci9", 1)]
    [InlineData("0.10.0", "0.9.9", 1)]
    [InlineData("1:0.1", "9.9", 1)]
    [InlineData("0.2.0-2", "0.2.0-1", 1)]
    [InlineData("0.2.0a", "0.2.0", 1)]
    public void Orders_versions_like_dpkg(string a, string b, int expected)
    {
        Assert.Equal(expected, Math.Sign(DebianVersion.Compare(a, b)));
        Assert.Equal(-expected, Math.Sign(DebianVersion.Compare(b, a)));
    }
}

public sealed class UpdateApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;
    private string StatusFile => Path.Combine(agent.SysRoot, "var", "lib", "grevos-update", "status.json");

    private void Installed(string version) =>
        File.WriteAllText(Path.Combine(agent.SysRoot, "etc", "grevos-release"), $"NAME=\"GrevOS\"\nVERSION=\"{version}\"\n");

    private void Feed(string version) => agent.Feeds.Responses[AgentFixture.UpdateFeedUrl] = (HttpStatusCode.OK,
        JsonSerializer.Serialize(new { ok = true, version, published = "2026-12-02T20:00:00Z", notes = "New things", url = "https://github.com/Grevyo/Grev-Home/releases/tag/v" + version }));

    private void Updater(string state, DateTimeOffset time)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(StatusFile)!);
        File.WriteAllText(StatusFile, JsonSerializer.Serialize(new { state, message = state, version = "0.3.0", time = time.ToString("O") }));
    }

    [Fact]
    public async Task Check_finds_a_newer_release_and_install_starts_the_updater_once()
    {
        Installed("0.2.0");
        Feed("0.3.0");
        if (File.Exists(StatusFile)) File.Delete(StatusFile);

        var before = await Client.GetFromJsonAsync<JsonElement>("/api/updates");
        Assert.Equal("0.2.0", before.GetProperty("current").GetString());

        var check = await (await Client.PostAsync("/api/updates/check", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(check.GetProperty("available").GetBoolean());
        Assert.Equal("0.3.0", check.GetProperty("latest").GetProperty("version").GetString());
        Assert.Equal(JsonValueKind.Null, check.GetProperty("checkError").ValueKind);

        agent.Commands.Calls.Clear();
        Assert.Equal(HttpStatusCode.Accepted, (await Client.PostAsync("/api/updates/install", null)).StatusCode);
        Assert.Contains(agent.Commands.Calls, c => c.SequenceEqual(["start", "--no-block", "grevos-update.service"]));

        // While the updater is working, a second tap does not start it again.
        Updater("installing", DateTimeOffset.UtcNow);
        agent.Commands.Calls.Clear();
        var busy = await (await Client.PostAsync("/api/updates/install", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(busy.GetProperty("busy").GetBoolean());
        Assert.Empty(agent.Commands.Calls);
    }

    [Fact]
    public async Task Updates_install_at_night_only_once_that_is_switched_on()
    {
        async Task<bool> Auto(bool on) => (await (await Client.PutAsJsonAsync("/api/updates/auto", new { on })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("auto").GetBoolean();
        Assert.False((await Client.GetFromJsonAsync<JsonElement>("/api/updates")).GetProperty("auto").GetBoolean());
        Assert.True(await Auto(true));
        Assert.False(await Auto(false));
    }

    [Fact]
    public async Task Same_or_older_release_is_not_offered_and_offline_is_explained()
    {
        Installed("0.3.0");
        Feed("0.3.0");
        var same = await (await Client.PostAsync("/api/updates/check", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(same.GetProperty("available").GetBoolean());

        agent.Feeds.Responses[AgentFixture.UpdateFeedUrl] = (0, "");
        var offline = await (await Client.PostAsync("/api/updates/check", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("internet", offline.GetProperty("checkError").GetString());
    }

    [Fact]
    public async Task An_update_that_never_finished_is_shown_as_failed_not_running()
    {
        Updater("downloading", DateTimeOffset.UtcNow.AddHours(-3));
        var info = await Client.GetFromJsonAsync<JsonElement>("/api/updates");
        Assert.False(info.GetProperty("busy").GetBoolean());
        Assert.Equal("failed", info.GetProperty("updater").GetProperty("state").GetString());
    }

    [Fact]
    public async Task Failing_to_start_the_updater_is_reported()
    {
        if (File.Exists(StatusFile)) File.Delete(StatusFile);
        agent.Commands.Respond = args => args.Contains("grevos-update.service")
            ? new CommandResult(1, "", "Access denied\n")
            : new CommandResult(0, "", "");
        try
        {
            var response = await Client.PostAsync("/api/updates/install", null);
            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
            Assert.Contains("Access denied", await response.Content.ReadAsStringAsync());
        }
        finally
        {
            agent.Commands.Respond = _ => new CommandResult(0, "", "");
        }
    }
}
