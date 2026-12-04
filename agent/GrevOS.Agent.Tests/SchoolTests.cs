using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Family;

namespace GrevOS.Agent.Tests;

public sealed class SchoolTests : IDisposable
{
    private sealed class Clock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    private readonly string _dir = Path.Combine(Path.GetTempPath(), "grevos-school-" + Guid.NewGuid().ToString("N"));
    public void Dispose() { try { Directory.Delete(_dir, true); } catch (IOException) { } }

    // Wednesday 14 October 2026
    private SchoolService School() => new(new AgentOptions { DataDirectory = _dir }, new Clock(new DateTimeOffset(2026, 10, 14, 8, 0, 0, TimeSpan.Zero)));

    [Fact]
    public void Holidays_and_weekends_are_not_school_days_and_need_no_packed_lunch()
    {
        var school = School();
        school.SetLunch("ava", 4, "packed"); // Thursdays
        school.SetLunch("leo", 4, "school");
        Assert.Equal(["ava"], school.PackedLunchesOn(new DateOnly(2026, 10, 15)));

        school.AddBreak("Half term", new DateOnly(2026, 10, 26), new DateOnly(2026, 10, 30));
        Assert.False(school.IsSchoolDay(new DateOnly(2026, 10, 29)));
        Assert.Empty(school.PackedLunchesOn(new DateOnly(2026, 10, 29)));
        Assert.Equal("Half term", school.BreakOn(new DateOnly(2026, 10, 26))?.Title);
        Assert.Null(school.BreakOn(new DateOnly(2026, 11, 2)));
        Assert.False(school.IsSchoolDay(new DateOnly(2026, 10, 17))); // Saturday

        school.SetLunch("ava", 4, null);
        Assert.Empty(school.PackedLunchesOn(new DateOnly(2026, 10, 15)));
    }

    [Fact]
    public void Homework_due_by_a_day_includes_late_homework_but_not_done_homework()
    {
        var school = School();
        var late = school.AddHomework("ava", "Maths", "Times tables", new DateOnly(2026, 10, 13));
        school.AddHomework("ava", "Spelling", "Spellings", new DateOnly(2026, 10, 15));
        school.AddHomework("ava", "Reading", "Read a chapter", new DateOnly(2026, 10, 20));
        Assert.Equal(["Times tables", "Spellings"], school.DueBy(new DateOnly(2026, 10, 15)).Select(h => h.Title));

        school.SetHomeworkDone(late.Id, true);
        Assert.Equal(["Spellings"], school.DueBy(new DateOnly(2026, 10, 15)).Select(h => h.Title));
        Assert.True(school.ListHomework("ava").Single(h => h.Id == late.Id).Done); // done homework stays for a week, so the tick can be undone

        var veryLate = school.AddHomework("ava", "Maths", "Fractions", new DateOnly(2026, 8, 1));
        school.SetHomeworkDone(veryLate.Id, true);
        school.AddHomework("ava", "Maths", "Decimals", new DateOnly(2026, 10, 21)); // tidies old homework away
        Assert.True(school.ListHomework("ava").Single(h => h.Id == veryLate.Id).Done);
    }
}

public sealed class SchoolApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task Homework_lunches_and_holidays_show_in_tomorrows_briefing()
    {
        var client = agent.Client;
        var status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await client.PostAsJsonAsync("/api/setup", new { householdName = "The Grevs", memberName = "Mum", colour = "#3A7BD5", pin = "1234" })).EnsureSuccessStatusCode();
            status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
        var kid = await (await client.PostAsJsonAsync("/api/members", new { name = "Mia", colour = "#FF8800", adminGrevId = adminId, adminPin = "1234" })).Content.ReadFromJsonAsync<JsonElement>();
        var kidId = kid.GetProperty("grevId").GetString()!;

        var tomorrow = DateOnly.FromDateTime(DateTime.Now).AddDays(1);
        var day = tomorrow.ToString("yyyy-MM-dd");
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/school/homework", new { memberId = kidId, subject = "Knitting", title = "Scarf", due = day })).StatusCode);
        (await client.PostAsJsonAsync("/api/school/homework", new { memberId = kidId, subject = "Spelling", title = "Spellings", due = day })).EnsureSuccessStatusCode();
        var weekday = (int)tomorrow.DayOfWeek;
        var schoolDay = weekday is >= 1 and <= 5;
        if (schoolDay) (await client.PutAsJsonAsync($"/api/school/lunches/{kidId}/{weekday}", new { lunch = "packed" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/school/lunches/{kidId}/6", new { lunch = "packed" })).StatusCode);

        var texts = (await client.GetFromJsonAsync<JsonElement>("/api/briefing?tomorrow=true")).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("text").GetString()).ToList();
        Assert.Contains("Homework due tomorrow: Spellings", texts);
        if (schoolDay) Assert.Contains(texts, t => t is not null && t.StartsWith("Packed lunch tomorrow:") && t.Contains("Mia"));

        // In the holidays: no packed lunch (homework still shows: it may be holiday homework).
        var added = await (await client.PostAsJsonAsync("/api/school/breaks", new { title = "Half term", from = day, to = tomorrow.AddDays(4).ToString("yyyy-MM-dd") })).Content.ReadFromJsonAsync<JsonElement>();
        texts = (await client.GetFromJsonAsync<JsonElement>("/api/briefing?tomorrow=true")).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("text").GetString()).ToList();
        Assert.DoesNotContain(texts, t => t is not null && t.StartsWith("Packed lunch"));
        if (schoolDay) Assert.Contains("No school tomorrow: Half term", texts);
        (await client.DeleteAsync($"/api/school/breaks/{added.GetProperty("id").GetString()}")).EnsureSuccessStatusCode();

        var reply = (await (await client.PostAsJsonAsync("/api/command", new { text = "What homework has Mia got?" })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reply").GetString();
        Assert.Equal("Mia has 1 piece of homework: Spellings (due tomorrow).", reply);

        var all = await client.GetFromJsonAsync<JsonElement>("/api/school");
        var homework = all.GetProperty("homework").EnumerateArray().Single(h => h.GetProperty("memberId").GetString() == kidId);
        (await client.PostAsJsonAsync($"/api/school/homework/{homework.GetProperty("id").GetString()}/done", new { done = true })).EnsureSuccessStatusCode();
        texts = (await client.GetFromJsonAsync<JsonElement>("/api/briefing?tomorrow=true")).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("text").GetString()).ToList();
        Assert.DoesNotContain("Homework due tomorrow: Spellings", texts);
    }
}
