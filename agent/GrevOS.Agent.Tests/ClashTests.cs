using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>Clashes, who's taking a child, undoing a delete, and the school's lunch menu.</summary>
public sealed class ClashTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private string sam = "", mia = "";

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Sam", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
            agent.Services.GetRequiredService<HomeStore>().AddMember("Mia", "#FF5C7A", null, "child");
            status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var members = status.GetProperty("members").EnumerateArray().ToList();
        sam = members.Single(m => m.GetProperty("name").GetString() == "Sam").GetProperty("grevId").GetString()!;
        mia = members.Single(m => m.GetProperty("name").GetString() == "Mia").GetProperty("grevId").GetString()!;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private async Task<string> Add(string title, string start, string end, string who)
    {
        var answer = await Client.PostAsJsonAsync("/api/calendar/events", new { title, start, end, allDay = false, memberId = who });
        answer.EnsureSuccessStatusCode();
        return (await answer.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    private async Task<List<JsonElement>> Get(string what, string day) =>
        [.. (await Client.GetFromJsonAsync<JsonElement>($"/api/calendar/{what}?from={day}T00:00:00Z&to={day}T23:59:00Z")).EnumerateArray()];

    [Fact]
    public async Task Clashes_are_found_settled_and_undone()
    {
        const string day = "2028-02-12"; // a Saturday, so no school or work
        const string at = day + "T10:00:00Z";
        var swim = await Add("Swimming", at, day + "T11:00:00Z", mia);
        Assert.Empty(await Get("clashes", day));

        // Sam, the only grown-up, has something on: nobody can take her.
        await Add("Haircut", day + "T09:30:00Z", day + "T10:30:00Z", sam);
        var clash = Assert.Single(await Get("clashes", day));
        Assert.Equal("Sam isn't free to take Mia", clash.GetProperty("text").GetString());
        var id = clash.GetProperty("eventId").GetString();

        // Someone outside the family can't be chosen; Sam can, and it still says they're busy.
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/calendar/taking", new { eventId = id, start = at, memberId = "GH-NOBODY" })).StatusCode);
        (await Client.PutAsJsonAsync("/api/calendar/taking", new { eventId = id, start = at, memberId = sam })).EnsureSuccessStatusCode();
        Assert.Contains("is taking Mia", Assert.Single(await Get("clashes", day)).GetProperty("text").GetString());

        // Deleted and put back: who's taking her comes back too.
        (await Client.DeleteAsync($"/api/calendar/events/{swim}")).EnsureSuccessStatusCode();
        Assert.Empty(await Get("clashes", day));
        (await Client.PostAsync($"/api/calendar/events/{swim}/restore", null)).EnsureSuccessStatusCode();
        Assert.Equal(sam, (await Get("events", day)).Single(e => e.GetProperty("title").GetString() == "Swimming").GetProperty("taking").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await Client.PostAsync("/api/calendar/events/nonsense/restore", null)).StatusCode);

        // "That's fine" stops it being said.
        (await Client.PostAsJsonAsync("/api/calendar/clashes/fine", new { eventId = id, start = at })).EnsureSuccessStatusCode();
        Assert.Empty(await Get("clashes", day));
    }

    [Fact]
    public async Task Two_things_at_once_are_said_once()
    {
        const string day = "2028-02-19";
        await Add("Match", day + "T13:00:00Z", day + "T15:00:00Z", sam);
        await Add("Party", day + "T14:00:00Z", day + "T16:00:00Z", sam);
        Assert.StartsWith("Sam also has Match", Assert.Single(await Get("clashes", day)).GetProperty("text").GetString());
    }

    [Fact]
    public void A_lunch_menu_read_from_a_photo_is_checked()
    {
        var found = PhotoImport.ParseMenu("""
            [{"date":"2027-03-02","food":"Fish fingers"},{"date":"2027-03-01","food":"Pasta bake"},{"date":"2027-03-01","food":"Again"},
             {"date":"2027-03-06","food":"A Saturday"},{"date":"2027-02-26","food":"Gone"},{"date":"soon","food":"What"},{"date":"2027-03-03"}]
            """, new DateOnly(2027, 3, 1))!;
        Assert.Equal([new FoundMenuDay("2027-03-01", "Pasta bake"), new FoundMenuDay("2027-03-02", "Fish fingers")], found);
        Assert.Null(PhotoImport.ParseMenu("I can't read it", new DateOnly(2027, 3, 1)));
    }

    [Fact]
    public async Task The_lunch_menu_is_saved_and_cleared()
    {
        var day = DateOnly.FromDateTime(DateTime.Now).AddDays(3).ToString("yyyy-MM-dd");
        async Task<string> Put(string? food)
        {
            var answer = await Client.PutAsJsonAsync("/api/school/menu", new { days = new[] { new { date = day, food } } });
            answer.EnsureSuccessStatusCode();
            return await answer.Content.ReadAsStringAsync();
        }
        Assert.Contains("Roast chicken", await Put("Roast chicken"));
        Assert.Contains("Roast chicken", await Client.GetStringAsync("/api/school"));
        Assert.DoesNotContain("Roast chicken", await Put(null));
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/school/menu", new { days = new[] { new { date = "tomorrow", food = "x" } } })).StatusCode);
    }

    [Fact]
    public async Task The_tablet_sends_its_own_photo()
    {
        var started = await Client.PostAsJsonAsync("/api/import/photo", new { kind = "menu" });
        started.EnsureSuccessStatusCode();
        var code = (await started.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();
        ByteArrayContent Photo() { var p = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xD9]); p.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg"); return p; }
        Assert.Equal(HttpStatusCode.OK, (await Client.PostAsync($"/api/import/photo/{code}", Photo())).StatusCode);
        Assert.Equal(HttpStatusCode.Gone, (await Client.PostAsync($"/api/import/photo/{code}", Photo())).StatusCode);
    }
}
