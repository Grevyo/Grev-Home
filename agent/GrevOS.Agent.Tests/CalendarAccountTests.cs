using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Calendar;

namespace GrevOS.Agent.Tests;

/// <summary>Calendars that can be changed from the screen, against pretend iCloud, Google and Outlook servers.</summary>
public sealed class CalendarAccountTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private const string ICloudHome = "https://p01-caldav.icloud.com/1/calendars/";
    private static readonly DateTime Start = DateTime.UtcNow.Date.AddDays(2).AddHours(10);

    private HttpClient Client => agent.Client;

    private static string Day(int days) => DateTime.UtcNow.AddDays(days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + "T00:00:00Z";
    private static string Stamp(DateTime t) => t.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
    private static object Event(string title) => new { title, allDay = false, start = Start.ToString("O"), end = Start.AddHours(1).ToString("O"), location = "Town" };

    private void Answer(string url, string body, HttpStatusCode status = HttpStatusCode.OK) => agent.Feeds.Responses[url] = (status, body);

    private void Clients()
    {
        var folder = Path.Combine(agent.SysRoot, "usr", "share", "grevos");
        Directory.CreateDirectory(folder);
        File.WriteAllText(Path.Combine(folder, "oauth.json"), """{"googleClientId":"g-id","googleClientSecret":"g-secret","outlookClientId":"o-id"}""");
    }

    private async Task<JsonElement> Find(string title)
    {
        var events = await Client.GetFromJsonAsync<JsonElement>("/api/calendar/events");
        return events.EnumerateArray().Single(e => e.GetProperty("title").GetString() == title);
    }

    private async Task<JsonElement> Source(string name) =>
        (await Client.GetFromJsonAsync<JsonElement>("/api/calendar/sources")).EnumerateArray().Single(s => s.GetProperty("name").GetString() == name);

    [Fact]
    public async Task An_icloud_event_can_be_changed_and_deleted_but_a_repeating_one_cannot()
    {
        static string Dav(string inner) => $"""<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">{inner}</d:multistatus>""";
        static string Item(string id, string extra) => $"""
            <d:response><d:href>/1/calendars/home/{id}.ics</d:href><d:propstat><d:prop><d:getetag>"tag-{id}"</d:getetag><c:calendar-data>BEGIN:VCALENDAR
            BEGIN:VEVENT
            UID:{id}
            SUMMARY:Cloud {id}
            DTSTART:{Stamp(Start)}
            DTEND:{Stamp(Start.AddHours(1))}
            {extra}
            END:VEVENT
            END:VCALENDAR
            </c:calendar-data></d:prop></d:propstat></d:response>
            """.Replace("\r", "");
        Answer("https://caldav.icloud.com/", Dav("<d:response><d:href>/</d:href><d:current-user-principal><d:href>/1/principal/</d:href></d:current-user-principal></d:response>"));
        Answer("https://caldav.icloud.com/1/principal/", Dav($"<d:response><c:calendar-home-set><d:href>{ICloudHome}</d:href></c:calendar-home-set></d:response>"));
        Answer(ICloudHome, Dav("""
            <d:response><d:href>/1/calendars/home/</d:href><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Cloud home</d:displayname></d:response>
            <d:response><d:href>/1/calendars/tasks/</d:href><d:resourcetype><c:calendar/></d:resourcetype><d:displayname>Reminders</d:displayname><c:comp name="VTODO"/></d:response>
            """));
        Answer(ICloudHome + "home/", Dav(Item("one", "X-KEEP:me") + Item("weekly", "RRULE:FREQ=WEEKLY;COUNT=1")));
        Answer(ICloudHome + "home/one.ics", "");

        var connected = await Client.PostAsJsonAsync("/api/calendar/accounts/icloud", new { user = "someone@example.com", password = "abcd" });
        Assert.Contains("1 calendar.", await connected.Content.ReadAsStringAsync());
        var source = (await Source("Cloud home")).GetProperty("id").GetString();
        Assert.True((await Find("Cloud one")).GetProperty("editable").GetBoolean());
        Assert.False((await Find("Cloud weekly")).GetProperty("editable").GetBoolean());

        (await Client.PutAsJsonAsync($"/api/calendar/sources/{source}/events?uid=one", Event("Lunch, then shops"))).EnsureSuccessStatusCode();
        var put = agent.Feeds.Seen.Single(r => r.Method == "PUT" && r.Url == ICloudHome + "home/one.ics");
        Assert.Contains("SUMMARY:Lunch\\, then shops", put.Body);
        Assert.Contains("X-KEEP:me", put.Body);
        Assert.DoesNotContain("Cloud one", put.Body);
        Assert.StartsWith("Basic ", put.Auth);

        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync($"/api/calendar/sources/{source}/events?uid=weekly", Event("No"))).StatusCode);
        (await Client.DeleteAsync($"/api/calendar/sources/{source}/events?uid=one")).EnsureSuccessStatusCode();
        Assert.Contains(agent.Feeds.Seen, r => r.Method == "DELETE" && r.Url == ICloudHome + "home/one.ics");
    }

    [Fact]
    public async Task A_password_is_only_sent_to_icloud()
    {
        var cloud = new ICloudCalendar(new CalendarAccount("x", "icloud", "someone", "secret"), new HttpClient(agent.Feeds, disposeHandler: false));
        await Assert.ThrowsAsync<CalendarAccountException>(() => cloud.DownloadAsync("https://icloud.com.example.com/calendar/", CancellationToken.None));
        Assert.DoesNotContain(agent.Feeds.Seen, r => r.Url.Contains("icloud.com.example.com"));
    }

    [Fact]
    public async Task Google_signs_in_on_the_screen_and_takes_new_events()
    {
        Clients();
        const string api = "https://www.googleapis.com/calendar/v3/";
        Answer("https://oauth2.googleapis.com/token", """{"access_token":"g-access","refresh_token":"g-refresh","expires_in":3600}""");
        Answer(api + "users/me/calendarList?maxResults=250", """{"items":[{"id":"me@example.com","summary":"Google mine","accessRole":"owner"},{"id":"hols","summary":"Google holidays","accessRole":"reader"}]}""");
        foreach (var id in new[] { "me%40example.com", "hols" })
            Answer($"{api}calendars/{id}/events?singleEvents=true&maxResults=2500&timeMin={Day(-60)}&timeMax={Day(400)}",
                $$"""{"items":[{"id":"{{id[..2]}}1","summary":"Google {{id[..2]}}","start":{"dateTime":"{{Start:yyyy-MM-ddTHH:mm:ssZ}}"},"end":{"dateTime":"{{Start.AddHours(1):yyyy-MM-ddTHH:mm:ssZ}}"} }]}""");
        Answer(api + "calendars/me%40example.com/events", "{}");

        // The kiosk is running, so the sign-in page can open.
        Directory.CreateDirectory(Path.Combine(agent.SysRoot, "run", "grevos-kiosk"));
        File.WriteAllText(Path.Combine(agent.SysRoot, "run", "grevos-kiosk", "apps.json"), """{"state":"idle"}""");
        (await Client.PostAsJsonAsync("/api/calendar/accounts/google", new { })).EnsureSuccessStatusCode();
        var request = JsonDocument.Parse(File.ReadAllText(Path.Combine(agent.SysRoot, "run", "grevos-apps", "request.json"))).RootElement;
        Assert.Equal("sign-in", request.GetProperty("action").GetString());
        var url = request.GetProperty("url").GetString()!;
        Assert.Matches(@"^https://accounts\.google\.com/o/oauth2/v2/auth\?[A-Za-z0-9._~%&=+-]+$", url); // what the launcher accepts

        Assert.Contains("expired", await Client.GetStringAsync("/oauth/google?state=guess&code=abc"));
        var state = Regex.Match(url, "[?&]state=([^&]+)").Groups[1].Value;
        Assert.Contains("2 calendars", await Client.GetStringAsync($"/oauth/google?state={state}&code=abc"));

        Assert.True((await Find("Google me")).GetProperty("editable").GetBoolean());
        Assert.False((await Find("Google ho")).GetProperty("editable").GetBoolean());
        var mine = (await Source("Google mine")).GetProperty("id").GetString();
        (await Client.PostAsJsonAsync($"/api/calendar/sources/{mine}/events", Event("Dentist"))).EnsureSuccessStatusCode();
        var sent = agent.Feeds.Seen.Single(r => r.Method == "POST" && r.Url == api + "calendars/me%40example.com/events");
        Assert.Contains("Dentist", sent.Body);
        Assert.Equal("Bearer g-access", sent.Auth);

        var holidays = (await Source("Google holidays")).GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync($"/api/calendar/sources/{holidays}/events", Event("No"))).StatusCode);
    }

    [Fact]
    public async Task Outlook_signs_in_with_a_code_on_a_phone()
    {
        Clients();
        const string login = "https://login.microsoftonline.com/common/oauth2/v2.0/", graph = "https://graph.microsoft.com/v1.0/me/";
        Answer(login + "devicecode", """{"device_code":"d","user_code":"ABC123","verification_uri":"https://microsoft.com/devicelogin","interval":0,"expires_in":900}""");
        Answer(login + "token", """{"error":"authorization_pending"}""", HttpStatusCode.BadRequest);
        Answer(graph + "calendars?$top=100", """{"value":[{"id":"cal/1=","name":"Outlook mine","canEdit":true}]}""");
        Answer($"{graph}calendars/cal%2F1%3D/calendarView?$top=500&$select=id,subject,start,end,isAllDay,isCancelled,location,bodyPreview,showAs,categories,organizer,attendees,onlineMeeting,isReminderOn,reminderMinutesBeforeStart&startDateTime={Day(-60)}&endDateTime={Day(400)}",
            $$"""{"value":[{"id":"ev/1=","subject":"Outlook event","isAllDay":false,"start":{"dateTime":"{{Start:yyyy-MM-ddTHH:mm:ss}}.0000000"},"end":{"dateTime":"{{Start.AddHours(1):yyyy-MM-ddTHH:mm:ss}}.0000000"} }]}""");
        Answer(graph + "events/ev%2F1%3D", "", HttpStatusCode.NoContent);
        // Whole days, with midnight as it is and as summer time in London gives it in UTC.
        foreach (var (id, midnight) in new[] { ("plain", Start.Date), ("summer", Start.Date.AddHours(-1)) })
        {
            var (url, body) = agent.Feeds.Responses.Where(r => r.Key.Contains("calendarView")).Select(r => (r.Key, r.Value.Body)).Single();
            Answer(url, body.Replace("\"value\":[", $"\"value\":[{{\"id\":\"{id}\",\"subject\":\"Day {id}\",\"isAllDay\":true,\"start\":{{\"dateTime\":\"{midnight:yyyy-MM-ddTHH:mm:ss}.0000000\"}},\"end\":{{\"dateTime\":\"{midnight.AddDays(1):yyyy-MM-ddTHH:mm:ss}.0000000\"}}}},"));
        }

        var started = await (await Client.PostAsJsonAsync("/api/calendar/accounts/outlook", new { })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ABC123", started.GetProperty("code").GetString());
        Answer(login + "token", """{"access_token":"o-access","refresh_token":"o-refresh","expires_in":3600}""");
        var state = "waiting";
        for (var i = 0; i < 100 && state == "waiting"; i++)
        {
            await Task.Delay(50);
            state = (await Client.GetFromJsonAsync<JsonElement>("/api/calendar/accounts")).GetProperty("status").GetProperty("state").GetString();
        }
        Assert.Equal("done", state);

        foreach (var title in new[] { "Day plain", "Day summer" })
            Assert.Equal(Start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), (await Find(title)).GetProperty("start").GetString());
        var ev = await Find("Outlook event");
        Assert.Equal(Start, ev.GetProperty("start").GetDateTime());
        var source = ev.GetProperty("sourceId").GetString();
        (await Client.DeleteAsync($"/api/calendar/sources/{source}/events?uid={Uri.EscapeDataString(ev.GetProperty("eventId").GetString()!)}")).EnsureSuccessStatusCode();
        Assert.Contains(agent.Feeds.Seen, r => r.Method == "DELETE" && r.Url == graph + "events/ev%2F1%3D");
    }
}
