using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

public sealed class NoteForTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task A_note_can_be_for_one_family_member_and_marked_read()
    {
        var client = agent.Client;
        var status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await client.PostAsJsonAsync("/api/setup", new { householdName = "The Grevs", memberName = "Mum", colour = "#3A7BD5", pin = "1234" })).EnsureSuccessStatusCode();
            status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var mumId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;

        var refused = await client.PostAsJsonAsync("/api/records/note", new { title = "Hi", extra = new Dictionary<string, string> { ["to"] = "GH-NOBODY" } });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);

        var note = await (await client.PostAsJsonAsync("/api/records/note", new { title = "Dinner's in the oven", memberId = mumId, extra = new Dictionary<string, string> { ["to"] = mumId } }))
            .Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(mumId, note.GetProperty("extra").GetProperty("to").GetString());
        var read = await (await client.PostAsJsonAsync($"/api/records/item/{note.GetProperty("id").GetString()}/done", new { })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(read.GetProperty("done").GetBoolean());
    }
}
