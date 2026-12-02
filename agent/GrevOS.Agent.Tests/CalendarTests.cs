using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Calendar;

namespace GrevOS.Agent.Tests;

public sealed class IcsTests
{
    private static DateTime Utc(int y, int mo, int d, int h = 0, int mi = 0) => new(y, mo, d, h, mi, 0, DateTimeKind.Utc);

    private static List<Occurrence> Between(string ics, DateTime from, DateTime to) =>
        Ics.Occurrences(Ics.Parse(ics), from, to).OrderBy(o => o.StartUtc).ToList();

    private static string Calendar(string events) => "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + events + "END:VCALENDAR\r\n";

    [Fact]
    public void Parses_a_simple_event_with_folded_lines_and_escapes()
    {
        var items = Ics.Parse(Calendar("""
            BEGIN:VEVENT
            UID:a1
            SUMMARY:Swimming\, then
              tea
            DTSTART:20261205T100000Z
            DTEND:20261205T110000Z
            LOCATION:Leisure centre
            BEGIN:VALARM
            SUMMARY:Ignore me
            END:VALARM
            END:VEVENT

            """.Replace("            ", "")));
        var item = Assert.Single(items);
        Assert.Equal("Swimming, then tea", item.Title);
        Assert.Equal("Leisure centre", item.Location);
        Assert.Equal(Utc(2026, 12, 5, 10), item.Start.ToUtc());
        Assert.Equal(Utc(2026, 12, 5, 11), item.End.ToUtc());
    }

    [Fact]
    public void Weekly_rule_with_days_and_count()
    {
        var ics = Calendar("BEGIN:VEVENT\r\nUID:w\r\nSUMMARY:Football\r\nDTSTART:20261130T170000Z\r\nDTEND:20261130T180000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5\r\nEND:VEVENT\r\n");
        var days = Between(ics, Utc(2026, 11, 1), Utc(2027, 1, 31)).Select(o => o.StartUtc.Day).ToList();
        Assert.Equal([30, 2, 7, 9, 14], days); // Mon 30 Nov, Wed 2, Mon 7, Wed 9, Mon 14 Dec
    }

    [Fact]
    public void Monthly_by_weekday_ordinal_and_until()
    {
        var ics = Calendar("BEGIN:VEVENT\r\nUID:m\r\nSUMMARY:Book club\r\nDTSTART:20260113T190000Z\r\nDTEND:20260113T200000Z\r\nRRULE:FREQ=MONTHLY;BYDAY=2TU;UNTIL=20260430T235959Z\r\nEND:VEVENT\r\n");
        var dates = Between(ics, Utc(2026, 1, 1), Utc(2026, 12, 31)).Select(o => o.StartUtc.ToString("MM-dd")).ToList();
        Assert.Equal(["01-13", "02-10", "03-10", "04-14"], dates);
    }

    [Fact]
    public void Excluded_and_moved_occurrences()
    {
        var ics = Calendar("""
            BEGIN:VEVENT
            UID:d
            SUMMARY:School run
            DTSTART:20261207T080000Z
            DTEND:20261207T083000Z
            RRULE:FREQ=DAILY;COUNT=4
            EXDATE:20261208T080000Z
            END:VEVENT
            BEGIN:VEVENT
            UID:d
            RECURRENCE-ID:20261209T080000Z
            SUMMARY:School run (late start)
            DTSTART:20261209T093000Z
            DTEND:20261209T100000Z
            END:VEVENT

            """.Replace("            ", ""));
        var list = Between(ics, Utc(2026, 12, 1), Utc(2026, 12, 31));
        Assert.Equal(["07 08:00 School run", "09 09:30 School run (late start)", "10 08:00 School run"],
            list.Select(o => $"{o.StartUtc:dd HH:mm} {o.Item.Title}").ToList());
    }

    [Fact]
    public void All_day_events_span_whole_days_and_cancelled_ones_are_hidden()
    {
        var ics = Calendar("""
            BEGIN:VEVENT
            UID:h
            SUMMARY:Holiday
            DTSTART;VALUE=DATE:20261221
            DTEND;VALUE=DATE:20261224
            END:VEVENT
            BEGIN:VEVENT
            UID:c
            SUMMARY:Called off
            STATUS:CANCELLED
            DTSTART;VALUE=DATE:20261222
            END:VEVENT

            """.Replace("            ", ""));
        var item = Assert.Single(Between(ics, Utc(2026, 12, 1), Utc(2027, 1, 1)));
        Assert.True(item.Item.AllDay);
        Assert.Equal(new DateTime(2026, 12, 21), item.Start.Wall);
        Assert.Equal(new DateTime(2026, 12, 24), item.End.Wall);
        Assert.Empty(Between(ics, Utc(2026, 12, 25), Utc(2026, 12, 30)));
    }

    [Fact]
    public void Repeating_events_keep_their_wall_clock_time_across_summer_time()
    {
        if (!TimeZoneInfo.TryFindSystemTimeZoneById("Europe/London", out _)) return; // needs IANA zones (Linux/CI)
        var ics = Calendar("BEGIN:VEVENT\r\nUID:z\r\nSUMMARY:Bins\r\nDTSTART;TZID=Europe/London:20260323T070000\r\nDTEND;TZID=Europe/London:20260323T071500\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\n");
        var list = Between(ics, Utc(2026, 3, 20), Utc(2026, 4, 3));
        Assert.Equal([Utc(2026, 3, 23, 7), Utc(2026, 3, 30, 6)], list.Select(o => o.StartUtc).ToList()); // BST from 29 March
    }

    [Fact]
    public void Durations_and_urls()
    {
        Assert.Equal(TimeSpan.FromMinutes(90), Ics.ParseDuration("PT1H30M"));
        Assert.Equal(TimeSpan.FromDays(15), Ics.ParseDuration("P2W1D"));
        Assert.Equal("https://p01-caldav.icloud.com/published/2/abc", CalendarService.NormaliseUrl("webcal://p01-caldav.icloud.com/published/2/abc"));
        Assert.Null(CalendarService.NormaliseUrl("http://example.com/cal.ics"));
        Assert.Null(CalendarService.NormaliseUrl("file:///etc/passwd"));
        Assert.Null(CalendarService.NormaliseUrl("not a url"));
    }
}

public sealed class CalendarApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    private async Task<string> MemberIdAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Cal", memberName = "Grev", colour = "#3A7BD5" })).EnsureSuccessStatusCode();
            status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        return status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    private async Task<List<JsonElement>> EventsAsync(string from, string to) =>
        (await Client.GetFromJsonAsync<JsonElement>($"/api/calendar/events?from={from}&to={to}")).EnumerateArray().ToList();

    [Fact]
    public async Task Events_made_on_the_screen_can_be_added_repeated_changed_and_removed()
    {
        var member = await MemberIdAsync();

        var bad = await Client.PostAsJsonAsync("/api/calendar/events", new { title = "", allDay = false, start = "2027-03-01T09:00:00Z", end = "2027-03-01T10:00:00Z" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var backwards = await Client.PostAsJsonAsync("/api/calendar/events", new { title = "X", allDay = false, start = "2027-03-01T10:00:00Z", end = "2027-03-01T09:00:00Z" });
        Assert.Equal(HttpStatusCode.BadRequest, backwards.StatusCode);

        var dentist = await (await Client.PostAsJsonAsync("/api/calendar/events", new
        {
            title = "Dentist", allDay = false, start = "2027-03-02T09:00:00Z", end = "2027-03-02T09:30:00Z", memberId = member,
        })).Content.ReadFromJsonAsync<JsonElement>();
        var id = dentist.GetProperty("id").GetString()!;
        (await Client.PostAsJsonAsync("/api/calendar/events", new { title = "Half term", allDay = true, start = "2027-03-01", end = "2027-03-06" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/calendar/events", new { title = "Piano", allDay = false, start = "2027-03-01T16:00:00Z", end = "2027-03-01T16:30:00Z", repeat = "weekly" })).EnsureSuccessStatusCode();

        var events = await EventsAsync("2027-03-01T00:00:00Z", "2027-03-22T00:00:00Z");
        Assert.Equal(1, events.Count(e => e.GetProperty("title").GetString() == "Dentist"));
        Assert.Equal(3, events.Count(e => e.GetProperty("title").GetString() == "Piano"));
        var halfTerm = events.Single(e => e.GetProperty("title").GetString() == "Half term");
        Assert.True(halfTerm.GetProperty("allDay").GetBoolean());
        Assert.Equal("2027-03-06", halfTerm.GetProperty("end").GetString());
        var found = events.Single(e => e.GetProperty("title").GetString() == "Dentist");
        Assert.Equal(member, found.GetProperty("memberId").GetString());
        Assert.Equal("2027-03-02T09:00:00Z", found.GetProperty("start").GetString());
        Assert.True(found.GetProperty("editable").GetBoolean());

        var moved = await Client.PutAsJsonAsync($"/api/calendar/events/{id}", new { title = "Dentist (moved)", allDay = false, start = "2027-03-03T11:00:00Z", end = "2027-03-03T11:30:00Z" });
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        events = await EventsAsync("2027-03-03T00:00:00Z", "2027-03-04T00:00:00Z");
        Assert.Contains(events, e => e.GetProperty("title").GetString() == "Dentist (moved)" && e.GetProperty("memberId").ValueKind == JsonValueKind.Null);

        Assert.Equal(HttpStatusCode.OK, (await Client.DeleteAsync($"/api/calendar/events/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.DeleteAsync($"/api/calendar/events/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.GetAsync("/api/calendar/events?from=2027-01-01T00:00:00Z&to=2028-01-01T00:00:00Z")).StatusCode);
    }

    [Fact]
    public async Task Calendar_links_are_downloaded_kept_offline_and_never_shown_in_full()
    {
        var member = await MemberIdAsync();
        const string url = "https://calendar.example.com/private-secret123/basic.ics";
        agent.Feeds.Responses[url] = (HttpStatusCode.OK,
            "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:g1\r\nSUMMARY:Parents evening\r\nDTSTART:20270310T180000Z\r\nDTEND:20270310T190000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");

        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/calendar/sources", new { name = "School", url = "http://insecure.example/cal.ics" })).StatusCode);

        var added = await Client.PostAsJsonAsync("/api/calendar/sources", new { name = "School", url = url.Replace("https://", "webcal://"), memberId = member });
        Assert.Equal(HttpStatusCode.OK, added.StatusCode);
        var source = await added.Content.ReadFromJsonAsync<JsonElement>();
        var sourceId = source.GetProperty("id").GetString()!;
        Assert.Equal("calendar.example.com", source.GetProperty("host").GetString());
        Assert.Equal(1, source.GetProperty("eventCount").GetInt32());
        Assert.DoesNotContain("secret123", await Client.GetStringAsync("/api/calendar/sources"));

        var events = await EventsAsync("2027-03-10T00:00:00Z", "2027-03-11T00:00:00Z");
        var evening = events.Single(e => e.GetProperty("title").GetString() == "Parents evening");
        Assert.False(evening.GetProperty("editable").GetBoolean());
        Assert.Equal("School", evening.GetProperty("sourceName").GetString());
        Assert.Equal(member, evening.GetProperty("memberId").GetString());

        // The internet goes away: the last copy keeps showing and the link reports the problem.
        agent.Feeds.Responses[url] = (0, "");
        var synced = await (await Client.PostAsync($"/api/calendar/sources/{sourceId}/sync", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("last copy", synced.GetProperty("lastError").GetString());
        Assert.Single(await EventsAsync("2027-03-10T00:00:00Z", "2027-03-11T00:00:00Z"), e => e.GetProperty("title").GetString() == "Parents evening");

        // Something that is not a calendar is refused without losing the copy.
        agent.Feeds.Responses[url] = (HttpStatusCode.OK, "<html>Sign in</html>");
        synced = await (await Client.PostAsync($"/api/calendar/sources/{sourceId}/sync", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("not a calendar", synced.GetProperty("lastError").GetString());

        Assert.Equal(HttpStatusCode.OK, (await Client.DeleteAsync($"/api/calendar/sources/{sourceId}")).StatusCode);
        Assert.DoesNotContain(await EventsAsync("2027-03-10T00:00:00Z", "2027-03-11T00:00:00Z"), e => e.GetProperty("title").GetString() == "Parents evening");
    }
}
