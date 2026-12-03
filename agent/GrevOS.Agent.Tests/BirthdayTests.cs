using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Tests;

public sealed class BirthdayTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Theory]
    [InlineData("2018-06-10", "2026-03-01", "2026-06-10", 8)]
    [InlineData("2018-06-10", "2026-06-10", "2026-06-10", 8)]   // the day itself
    [InlineData("2018-01-05", "2026-03-01", "2027-01-05", 9)]   // already been this year
    [InlineData("2016-02-29", "2027-01-01", "2027-02-28", 11)]  // leap day, in a year without one
    [InlineData("2016-02-29", "2028-01-01", "2028-02-29", 12)]
    [InlineData("--12-25", "2026-03-01", "2026-12-25", null)]  // no year: no age
    public void Next_birthday_and_age(string birthday, string from, string expected, int? age)
    {
        var next = HomeStore.NextBirthday(birthday, DateOnly.Parse(from));
        Assert.Equal(DateOnly.Parse(expected), next!.Value.Day);
        Assert.Equal(age, next.Value.Age);
        Assert.Null(HomeStore.NextBirthday("--13-01", DateOnly.Parse(from)));
    }

    [Fact]
    public async Task A_birthday_today_changes_the_greeting_and_Grev_knows_how_old_they_are()
    {
        var client = agent.Client;
        var status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await client.PostAsJsonAsync("/api/setup", new { householdName = "The Grevs", memberName = "Mum", colour = "#3A7BD5", pin = "1234" })).EnsureSuccessStatusCode();
            status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
        var kid = await (await client.PostAsJsonAsync("/api/members", new { name = "Zoe", colour = "#FF8800", adminGrevId = adminId, adminPin = "1234" })).Content.ReadFromJsonAsync<JsonElement>();
        var kidId = kid.GetProperty("grevId").GetString()!;

        var today = DateOnly.FromDateTime(DateTime.Now);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/members/{kidId}/birthday", new { birthday = today.AddDays(3).ToString("yyyy-MM-dd") })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/members/{kidId}/birthday", new { birthday = "--02-30" })).StatusCode);
        var born = today.Month == 2 && today.Day == 29 ? today.AddYears(-8) : new DateOnly(today.Year - 7, today.Month, today.Day);
        (await client.PutAsJsonAsync($"/api/members/{kidId}/birthday", new { birthday = born.ToString("yyyy-MM-dd") })).EnsureSuccessStatusCode();
        var members = (await client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members").EnumerateArray();
        Assert.Equal(born.ToString("yyyy-MM-dd"), members.Single(m => m.GetProperty("grevId").GetString() == kidId).GetProperty("birthday").GetString());

        var briefing = await client.GetFromJsonAsync<JsonElement>("/api/briefing?tomorrow=false");
        Assert.StartsWith("Happy birthday,", briefing.GetProperty("greeting").GetString());
        Assert.Contains(briefing.GetProperty("items").EnumerateArray(), i => i.GetProperty("text").GetString() == "Zoe is 7 today! Happy birthday!");

        async Task<string> Ask(string text) =>
            (await (await client.PostAsJsonAsync("/api/command", new { text })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reply").GetString()!;
        Assert.Equal("Zoe is 7 today. Happy birthday!", await Ask("How old is Zoe?"));
        Assert.Equal("It's Zoe's birthday today! Happy birthday!", await Ask("When is Zoe's birthday?"));

        (await client.PutAsJsonAsync($"/api/members/{kidId}/birthday", new { birthday = (string?)null })).EnsureSuccessStatusCode();
        Assert.Equal("I don't know Zoe's birthday yet. Add it in Settings → Family.", await Ask("when's zoe's birthday"));
    }
}
