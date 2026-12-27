using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Organiser;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

public sealed class PhoneListTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private OrganiserService Lists => agent.Services.GetRequiredService<OrganiserService>();

    [Fact]
    public async Task A_phone_uses_the_list_its_code_is_for_and_no_other()
    {
        var list = Lists.AddList("Camping", "⛺");
        var other = Lists.AddList("Surprise", "🎁");
        var tent = Lists.AddItem(list.Id, "Tent", null);
        var secret = Lists.AddItem(other.Id, "Bike", null);
        var (code, _) = agent.Services.GetRequiredService<PhoneLists>().Start(list.Id);
        using var phone = new HttpClient { BaseAddress = agent.Client.BaseAddress }; // no token

        Assert.DoesNotContain("Tent", await phone.GetStringAsync($"/dots/list/{code}"));
        var seen = await phone.GetFromJsonAsync<JsonElement>($"/dots/list/{code}/items");
        Assert.Equal("⛺ Camping", seen.GetProperty("name").GetString());
        Assert.Equal("Tent", Assert.Single(seen.GetProperty("items").EnumerateArray()).GetProperty("text").GetString());

        // Sent twice (it wasn't sure the first got here), it's still ticked.
        for (var i = 0; i < 2; i++) (await phone.PutAsJsonAsync($"/dots/list/{code}/items/{tent.Id}", new { done = true })).EnsureSuccessStatusCode();
        Assert.True(Lists.GetItems(list.Id).Single().Done);
        (await phone.PutAsJsonAsync($"/dots/list/{code}/items/{tent.Id}", new { done = false })).EnsureSuccessStatusCode();
        Assert.False(Lists.GetItems(list.Id).Single().Done);

        (await phone.PostAsJsonAsync($"/dots/list/{code}/items", new { text = " Pegs ", done = true })).EnsureSuccessStatusCode();
        Assert.True(Lists.GetItems(list.Id).Single(i => i.Text == "Pegs").Done);
        Assert.Equal(HttpStatusCode.BadRequest, (await phone.PostAsJsonAsync($"/dots/list/{code}/items", new { text = " " })).StatusCode);

        Assert.Equal(HttpStatusCode.NotFound, (await phone.PutAsJsonAsync($"/dots/list/{code}/items/{secret.Id}", new { done = true })).StatusCode);
        Assert.False(Lists.GetItems(other.Id).Single().Done);
        Assert.Equal(HttpStatusCode.Gone, (await phone.GetAsync("/dots/list/nonsense/items")).StatusCode);
        Lists.RemoveList(list.Id);
        Assert.Equal(HttpStatusCode.Gone, (await phone.GetAsync($"/dots/list/{code}/items")).StatusCode);
    }

    [Fact]
    public async Task An_item_can_be_changed_but_not_to_one_that_is_there()
    {
        var list = Lists.AddList("Jobs", "📝");
        var fence = Lists.AddItem(list.Id, "Paint fense", null);
        Lists.AddItem(list.Id, "Mow", null);
        var url = $"/api/lists/{list.Id}/items/{fence.Id}";
        (await agent.Client.PutAsJsonAsync(url, new { text = "Paint fence" })).EnsureSuccessStatusCode();
        Assert.Contains(Lists.GetItems(list.Id), i => i.Id == fence.Id && i.Text == "Paint fence");
        (await agent.Client.PutAsJsonAsync(url, new { text = "Paint Fence" })).EnsureSuccessStatusCode(); // only its capitals
        Assert.Equal(HttpStatusCode.BadRequest, (await agent.Client.PutAsJsonAsync(url, new { text = "mow" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await agent.Client.PutAsJsonAsync(url, new { text = "" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await agent.Client.PutAsJsonAsync($"/api/lists/{list.Id}/items/nope", new { text = "x" })).StatusCode);
    }
}
