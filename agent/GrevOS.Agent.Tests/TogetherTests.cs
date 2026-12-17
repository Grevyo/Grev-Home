using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>What's kept in one app shows in the others.</summary>
public sealed class TogetherTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    private async Task<string> Member()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Sam", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
            status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        return status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    private async Task<string> Say(string text) => (await (await Client.PostAsJsonAsync("/api/command", new { text })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reply").GetString()!;

    private async Task<List<JsonElement>> Events(DateOnly from, int days)
    {
        static string At(DateOnly day) => day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Local).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'");
        return [.. (await Client.GetFromJsonAsync<JsonElement>($"/api/calendar/events?from={At(from)}&to={At(from.AddDays(days))}")).EnumerateArray()];
    }

    [Fact]
    public async Task The_calendar_shows_dates_from_the_other_apps()
    {
        var sam = await Member();
        var day = DateOnly.FromDateTime(DateTime.Now).AddDays(40);
        var key = day.ToString("yyyy-MM-dd");
        (await Client.PutAsJsonAsync($"/api/members/{sam}/birthday", new { birthday = day.AddYears(-30).ToString("yyyy-MM-dd"), adminGrevId = sam, adminPin = "4321" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/records/countdown", new { title = "Holiday", date = key, repeat = "none" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/records/reminder", new { title = "Call the dentist", date = key, repeat = "weekly", extra = new Dictionary<string, string> { ["time"] = "15:00" } })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/school/breaks", new { title = "Half term", from = day.AddDays(-2).ToString("yyyy-MM-dd"), to = key })).EnsureSuccessStatusCode();

        var titles = (await Events(day, 1)).Select(e => e.GetProperty("title").GetString()).ToList();
        Assert.Equal(["🎉 Holiday", "Half term", "Sam's birthday (30)", "🔔 Call the dentist"], titles.OrderBy(t => t!.Contains("dentist")).ThenBy(t => t!.Contains("Sam")).ThenBy(t => t!.Contains("Half")));
        Assert.Equal(3, (await Events(day, 15)).Count(e => e.GetProperty("title").GetString() == "🔔 Call the dentist"));

        // Already on the calendar: once is enough.
        (await Client.PostAsJsonAsync("/api/calendar/events", new { title = "Holiday", allDay = true, start = key, end = day.AddDays(1).ToString("yyyy-MM-dd") })).EnsureSuccessStatusCode();
        Assert.Single(await Events(day, 1), e => e.GetProperty("title").GetString()!.Contains("Holiday"));
        // The day's briefing has its own lines for these.
        Assert.DoesNotContain((await Client.GetFromJsonAsync<JsonElement>("/api/briefing")).GetProperty("items").EnumerateArray(), i => i.GetProperty("text").GetString()!.Contains("dentist"));
    }

    [Fact]
    public async Task Someone_off_sick_takes_no_bag_or_packed_lunch()
    {
        var sam = await Member();
        var day = DateOnly.FromDateTime(DateTime.Now).AddDays(1);
        while (day.DayOfWeek != DayOfWeek.Monday) day = day.AddDays(1);
        agent.Services.GetRequiredService<GrevOS.Agent.Data.HomeStore>().SetWork(sam, new GrevOS.Agent.Data.WorkPattern("08:45", "15:15", "weekly", [1, 2, 3, 4, 5]), school: true);
        (await Client.PutAsJsonAsync($"/api/school/lunches/{sam}/{(int)day.DayOfWeek}", new { lunch = "packed" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/records/bag", new { title = "PE kit", memberId = sam, extra = new Dictionary<string, string> { ["days"] = $"{(int)day.DayOfWeek}" } })).EnsureSuccessStatusCode();
        using var scope = agent.Services.CreateScope();
        var briefing = scope.ServiceProvider.GetRequiredService<GrevOS.Agent.Assistant.BriefingService>();
        int Asked() => briefing.Build(day.ToDateTime(new TimeOnly(8, 0)), null, null, false).Items.Count(i => i.Text is "Packed lunch today: Sam" or "Take today: PE kit");
        Assert.Equal(2, Asked());
        var school = (await Events(day, 1)).Single(e => e.GetProperty("eventId").GetString() == "school:" + sam);
        foreach (var why in new[] { "sick", null, "leave", null, "bank" })
        {
            (await Client.PutAsJsonAsync("/api/calendar/absences", new { eventId = school.GetProperty("id").GetString(), start = school.GetProperty("start").GetString(), memberId = sam, why })).EnsureSuccessStatusCode();
            Assert.Equal(why is null ? 2 : 0, Asked());
        }
        Assert.Empty((await Client.GetFromJsonAsync<JsonElement>($"/api/meals/plan?from={day:yyyy-MM-dd}&days=1")).GetProperty("packed")[0].GetProperty("who").EnumerateArray());
    }

    [Fact]
    public async Task Whole_words_find_home_supplies()
    {
        async Task Add(string name) => (await Client.PostAsJsonAsync("/api/inventory", new { name, location = "cupboard", quantity = 4 })).EnsureSuccessStatusCode();
        await Add("Toilet roll");
        await Add("Peanut butter");
        await Say("We've run out of oil");
        await Say("We've run out of butter");
        await Say("We bought 2 oil");
        Assert.Contains("3 left", await Say("I used a toilet roll"));
        Assert.Contains("3 left", await Say("I used a peanut butter"));
    }

    [Fact]
    public async Task A_later_meal_cant_have_what_an_earlier_one_uses_up()
    {
        (await Client.PostAsJsonAsync("/api/inventory", new { name = "Mince", location = "fridge", quantity = 500, unit = "g" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/records/recipe", new { title = "Chilli", body = "500g mince" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/records/recipe", new { title = "Cottage pie", body = "Mince" })).EnsureSuccessStatusCode();
        var day = DateOnly.FromDateTime(DateTime.Now).AddDays(3);
        (await Client.PutAsJsonAsync("/api/meals", new { day = $"{day:yyyy-MM-dd}", slot = "lunch", text = "Chilli" })).EnsureSuccessStatusCode();
        (await Client.PutAsJsonAsync("/api/meals", new { day = $"{day:yyyy-MM-dd}", slot = "dinner", text = "Cottage pie" })).EnsureSuccessStatusCode();
        var planned = (await Client.GetFromJsonAsync<JsonElement>($"/api/meals/plan?from={day:yyyy-MM-dd}&days=1")).GetProperty("meals").EnumerateArray();
        Assert.Equal(["have", "short"], planned.Select(m => m.GetProperty("needs")[0].GetProperty("state").GetString()));
    }

    [Fact]
    public async Task Says_whats_for_dinner_and_what_to_cook()
    {
        Assert.Contains("Nothing's planned for tea tonight", await Say("What's for tea?"));
        (await Client.PostAsJsonAsync("/api/records/recipe", new { title = "Omelette", body = "3 eggs\nCheese" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/inventory", new { name = "Eggs", location = "fridge", quantity = 6 })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/inventory", new { name = "Cheese", location = "fridge", quantity = 0 })).EnsureSuccessStatusCode();
        (await Client.PutAsJsonAsync("/api/meals", new { day = DateTime.Now.ToString("yyyy-MM-dd"), slot = "dinner", text = "Omelette" })).EnsureSuccessStatusCode();
        Assert.Equal("It's Omelette for dinner tonight. You still need cheese.", await Say("What's for dinner tonight?"));
        Assert.Contains("Omelette: you need cheese.", await Say("What can I cook with what we have?"));
    }
}
