using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

/// <summary>Account settings (name, PIN or password, auto-lock), and private things staying private.</summary>
public sealed class AccountTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private async Task<string> AddMember(string name, string? pin = null)
    {
        var status = await agent.Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
            status = await agent.Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var admin = status.GetProperty("members")[0].GetProperty("grevId").GetString();
        var added = await agent.Client.PostAsJsonAsync("/api/members", new { name, colour = "#FF8800", pin, adminGrevId = admin, adminPin = "1234" });
        added.EnsureSuccessStatusCode();
        return (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("grevId").GetString()!;
    }

    private async Task<string> Unlock(string id, string? pin = null)
    {
        var response = await agent.Client.PostAsJsonAsync($"/api/members/{id}/unlock", new { pin });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString()!;
    }

    /// <summary>A request as an unlocked member, or as the Family account without a session.</summary>
    private async Task<(HttpStatusCode Status, string Body)> Send(HttpMethod method, string path, string? session, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (session is not null) request.Headers.Add("X-GrevOS-Member", session);
        if (body is not null) request.Content = JsonContent.Create(body);
        using var response = await agent.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    private static string Id(string body) => JsonDocument.Parse(body).RootElement.GetProperty("id").GetString()!;

    [Theory]
    [InlineData("1234", true, "4")]
    [InlineData("123456", true, "6")]
    [InlineData("12345678", true, "8")]
    [InlineData("purple elephant", true, "words")]
    [InlineData("12345", false, null)]
    [InlineData("abc", false, null)]
    public async Task A_pin_is_4_6_or_8_digits_or_words(string pin, bool ok, string? kind)
    {
        var id = await AddMember("Pin");
        var session = await Unlock(id);
        var (status, body) = await Send(HttpMethod.Put, $"/api/members/{id}/pin", session, new { current = (string?)null, pin });
        Assert.Equal(ok ? HttpStatusCode.OK : HttpStatusCode.BadRequest, status);
        if (!ok) return;
        Assert.Equal(kind, JsonDocument.Parse(body).RootElement.GetProperty("pinKind").GetString());
        await Unlock(id, pin);
        // Changing it again needs the current one.
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{id}/pin", session, new { current = "0000", pin = "4321" })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/members/{id}/pin", session, new { current = pin, pin = (string?)null })).Status);
    }

    [Fact]
    public async Task Members_change_only_their_own_profile()
    {
        var mine = await AddMember("Old name");
        var other = await AddMember("Other");
        var session = await Unlock(mine);
        var profile = new { name = "New name", colour = "#3EE08F", autoLock = 10 };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{other}/profile", session, profile)).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{mine}/profile", null, profile)).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Put, $"/api/members/{mine}/profile", session, profile with { autoLock = 0 })).Status);
        var saved = JsonDocument.Parse((await Send(HttpMethod.Put, $"/api/members/{mine}/profile", session, profile)).Body).RootElement;
        Assert.Equal("New name", saved.GetProperty("name").GetString());
        Assert.Equal(10, saved.GetProperty("autoLock").GetInt32());
        // Their own time-out, and only an admin sets someone else's.
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/members/{mine}/auto-lock", session, new { minutes = 15 })).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{other}/auto-lock", session, new { minutes = 15 })).Status);
        // Locking ends it.
        await Send(HttpMethod.Post, "/api/members/lock", session);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{mine}/profile", session, profile)).Status);
    }

    [Fact]
    public async Task Events_keep_their_people_guests_and_reminders()
    {
        var (a, b) = (await AddMember("Ann"), await AddMember("Ben"));
        var party = new { title = "Barbecue", start = "2027-03-01T15:00:00Z", end = "2027-03-01T17:00:00Z", repeat = "fortnightly",
            details = new { kind = "party", people = new[] { a, b }, guests = new[] { "Nan" }, alerts = new[] { 60 }, until = "2027-03-20" } };
        var id = Id((await Send(HttpMethod.Post, "/api/calendar/events", null, party)).Body);
        async Task<List<JsonElement>> Events() => JsonDocument.Parse((await Send(HttpMethod.Get, "/api/calendar/events?from=2027-03-01T00:00:00Z&to=2027-04-30T00:00:00Z", null)).Body)
            .RootElement.EnumerateArray().Where(e => e.GetProperty("eventId").GetString() == id).ToList();
        var found = await Events();
        Assert.Equal(["2027-03-01T15:00:00Z", "2027-03-15T15:00:00Z"], found.Select(e => e.GetProperty("start").GetString()));
        Assert.Equal("party", found[0].GetProperty("kind").GetString());
        Assert.Equal([a, b], found[0].GetProperty("people").EnumerateArray().Select(p => p.GetString()));
        Assert.Equal("Nan", found[0].GetProperty("guests")[0].GetProperty("name").GetString());
        Assert.Equal(60, found[0].GetProperty("alerts")[0].GetInt32());
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "/api/calendar/events", null, party with { details = party.details with { people = new[] { "GV-X" } } })).Status);
        await Send(HttpMethod.Delete, $"/api/calendar/events/{id}", null);
    }

    [Fact]
    public async Task People_are_kept_to_choose_again_with_their_colour()
    {
        object Person(string name, string colour, string? was = null) => new { name, colour, group = "family", was };
        async Task<HttpStatusCode> Save(object person) => (await Send(HttpMethod.Put, "/api/calendar/people", null, person)).Status;
        Assert.Equal(HttpStatusCode.OK, await Save(Person("Grandmma", "#14B8A6")));
        Assert.Equal(HttpStatusCode.BadRequest, await Save(Person("grandmma", "#14B8A6")));
        var id = Id((await Send(HttpMethod.Post, "/api/calendar/events", null, new { title = "Babysitting", start = "2027-06-01T15:00:00Z", end = "2027-06-01T17:00:00Z", details = new { guests = new[] { "Grandmma" } } })).Body);
        async Task<JsonElement> Guest() => JsonDocument.Parse((await Send(HttpMethod.Get, "/api/calendar/events?from=2027-06-01T00:00:00Z&to=2027-06-02T00:00:00Z", null)).Body)
            .RootElement.EnumerateArray().Single(e => e.GetProperty("eventId").GetString() == id).GetProperty("guests")[0];
        await Save(Person("Zoë", "#14B8A6"));
        await Save(Person("ZOË", "#14B8A6"));
        Assert.Equal("#14B8A6", (await Guest()).GetProperty("colour").GetString());

        // A new name is on their events too.
        Assert.Equal(HttpStatusCode.OK, await Save(Person("Grandma", "#1F9D55", "Grandmma")));
        Assert.Equal("Grandma", (await Guest()).GetProperty("name").GetString());
        Assert.Equal("#1F9D55", (await Guest()).GetProperty("colour").GetString());
        Assert.Equal(HttpStatusCode.NotFound, await Save(Person("X", "#1F9D55", "Grandmma")));

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Delete, "/api/calendar/people?name=Grandma", null)).Status);
        Assert.Equal("Grandma", (await Guest()).GetProperty("name").GetString());
        await Send(HttpMethod.Delete, $"/api/calendar/events/{id}", null);
    }

    [Fact]
    public async Task A_chore_on_the_calendar_is_on_the_chores_page_until_either_is_removed()
    {
        var who = await AddMember("Cleaner");
        object Chore(string title) => new { title, allDay = true, start = "2027-05-03", end = "2027-05-04", memberId = who, repeat = "weekly", details = new { kind = "chore", points = 3 } };
        async Task<string> Chores() => (await Send(HttpMethod.Get, "/api/chores?day=2027-05-10", null)).Body;
        var id = Id((await Send(HttpMethod.Post, "/api/calendar/events", null, Chore("Clean the car"))).Body);
        Assert.Contains("Clean the car", await Chores());
        await Send(HttpMethod.Put, $"/api/calendar/events/{id}", null, Chore("Wash the car"));
        Assert.Contains("Wash the car", await Chores());
        // Changed on the chores page: the calendar follows, to the Wednesday.
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/chores/{id}", null, new { title = "Polish the car", points = 4, repeat = "weekly", days = new[] { 3 } })).Status);
        var changed = (await Send(HttpMethod.Get, $"/api/calendar/events/{id}", null)).Body;
        Assert.Contains("Polish the car", changed);
        Assert.Contains("2027-05-05", changed);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Delete, $"/api/chores/{id}", null)).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, $"/api/calendar/events/{id}", null)).Status);
        id = Id((await Send(HttpMethod.Post, "/api/calendar/events", null, Chore("Clean the car"))).Body);
        await Send(HttpMethod.Delete, $"/api/calendar/events/{id}", null);
        Assert.DoesNotContain("Clean the car", await Chores());
    }

    [Fact]
    public async Task Private_things_show_only_to_their_owner_and_everything_else_to_the_family()
    {
        var mine = await AddMember("Owner");
        var me = await Unlock(mine);
        var someoneElse = await Unlock(await AddMember("Nosy"));
        var day = DateTime.Now.ToString("yyyy-MM-dd");
        var next = DateTime.Now.AddDays(1).ToString("yyyy-MM-dd");

        object Event(string title, bool isPrivate) => new { title, allDay = true, start = day, end = next, @private = isPrivate };
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "/api/calendar/events", null, Event("x", true))).Status);
        var ev = Id((await Send(HttpMethod.Post, "/api/calendar/events", me, Event("Surprise party", true))).Body);
        await Send(HttpMethod.Post, "/api/calendar/events", me, Event("Shared picnic", false));
        var list = Id((await Send(HttpMethod.Post, "/api/lists", me, new { name = "Secret presents", @private = true })).Body);
        var note = Id((await Send(HttpMethod.Post, "/api/records/note", me, new { title = "Secret note", extra = new { @private = "1" } })).Body);

        foreach (var (path, secret) in new[] { ("/api/calendar/events", "Surprise party"), ("/api/lists", "Secret presents"), ("/api/records/note", "Secret note"), ("/api/briefing?tomorrow=false", "Surprise party") })
        {
            Assert.Contains(secret, (await Send(HttpMethod.Get, path, me)).Body);
            Assert.DoesNotContain(secret, (await Send(HttpMethod.Get, path, null)).Body);
            Assert.DoesNotContain(secret, (await Send(HttpMethod.Get, path, someoneElse)).Body);
        }
        Assert.Contains("Shared picnic", (await Send(HttpMethod.Get, "/api/calendar/events", null)).Body);

        foreach (var path in new[] { $"/api/calendar/events/{ev}", $"/api/lists/{list}", $"/api/records/item/{note}" })
            Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Delete, path, someoneElse)).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, $"/api/lists/{list}/items", null)).Status);

        // Asking in words only finds a private list for whoever unlocked, whatever member the request names.
        var ask = new { text = "add perfume to the secret presents list", memberId = mine };
        await Send(HttpMethod.Post, "/api/command", someoneElse, ask);
        Assert.DoesNotContain("Perfume", (await Send(HttpMethod.Get, $"/api/lists/{list}/items", me)).Body);
        foreach (var made in JsonDocument.Parse((await Send(HttpMethod.Get, "/api/lists", null)).Body).RootElement.EnumerateArray()
            .Where(l => l.GetProperty("name").GetString()!.Equals("secret presents", StringComparison.OrdinalIgnoreCase)))
            await Send(HttpMethod.Delete, $"/api/lists/{made.GetProperty("id").GetString()}", null);
        await Send(HttpMethod.Post, "/api/command", me, ask);
        Assert.Contains("Perfume", (await Send(HttpMethod.Get, $"/api/lists/{list}/items", me)).Body);

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, $"/api/lists/{list}/share", me)).Status);
        Assert.Contains("Secret presents", (await Send(HttpMethod.Get, "/api/lists", null)).Body);

        // Removing someone who has private things works.
        var admin = (await agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString();
        (await agent.Client.PostAsJsonAsync($"/api/members/{mine}/remove", new { adminGrevId = admin, adminPin = "1234" })).EnsureSuccessStatusCode();
    }

    private async Task<List<(string Title, string Start, string End, bool Editable)>> Shifts(string member, string from, string to) =>
        JsonDocument.Parse((await Send(HttpMethod.Get, $"/api/calendar/events?from={from}T00:00:00Z&to={to}T00:00:00Z", null)).Body).RootElement.EnumerateArray()
            .Where(e => e.GetProperty("shift").GetBoolean() && e.GetProperty("memberId").GetString() == member)
            .Select(e => (e.GetProperty("title").GetString()!, Local(e, "start"), Local(e, "end"), e.GetProperty("editable").GetBoolean())).ToList();

    private static string Local(JsonElement e, string name) => e.GetProperty(name).GetDateTimeOffset().ToLocalTime().ToString("ddd d HH:mm", System.Globalization.CultureInfo.InvariantCulture);

    [Fact]
    public async Task Two_nights_on_and_four_off_moves_back_a_day_each_week()
    {
        var id = await AddMember("Night");
        var session = await Unlock(id);
        var work = new { start = "22:00", end = "08:00", kind = "rotating", on = 2, off = 4, first = "2026-12-07" };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{id}/work", null, work)).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Put, $"/api/members/{id}/work", session, work with { on = 0 })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/members/{id}/work", session, work)).Status);

        var shifts = await Shifts(id, "2026-12-01", "2026-12-22");
        Assert.Equal(["Mon 7 22:00", "Tue 8 22:00", "Sun 13 22:00", "Mon 14 22:00", "Sat 19 22:00", "Sun 20 22:00"], shifts.Select(s => s.Start));
        Assert.Equal(("Night working", "Tue 8 08:00", false), (shifts[0].Title, shifts[0].End, shifts[0].Editable));

        // A shift taken off, which saving the pattern again keeps.
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Put, $"/api/members/{id}/day-off", session, new { day = "2026-12-09", off = true })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/members/{id}/day-off", session, new { day = "2026-12-08", off = true })).Status);
        await Send(HttpMethod.Put, $"/api/members/{id}/work", session, work);
        Assert.DoesNotContain("Tue 8 22:00", (await Shifts(id, "2026-12-01", "2026-12-22")).Select(s => s.Start));
        Assert.Contains("Night off work", (await Send(HttpMethod.Get, "/api/calendar/events?from=2026-12-08T00:00:00Z&to=2026-12-09T00:00:00Z", null)).Body);
        await Send(HttpMethod.Put, $"/api/members/{id}/day-off", session, new { day = "2026-12-08", off = false });
        Assert.Equal(6, (await Shifts(id, "2026-12-01", "2026-12-22")).Count);

        // An extra shift, which can be changed, on top of the pattern.
        var start = new DateTime(2026, 12, 10, 22, 0, 0, DateTimeKind.Local).ToUniversalTime();
        var extra = new { title = "Work", allDay = false, start = start.ToString("O"), end = start.AddHours(10).ToString("O"), memberId = (string?)id, shift = true };
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "/api/calendar/events", session, extra with { memberId = null })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "/api/calendar/events", session, extra)).Status);
        Assert.Contains(("Night working", "Thu 10 22:00", "Fri 11 08:00", true), await Shifts(id, "2026-12-10", "2026-12-12"));

        // An extra school day is a shift called "School": it shows as school, not work.
        var school = new DateTime(2026, 12, 12, 8, 45, 0, DateTimeKind.Local).ToUniversalTime();
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "/api/calendar/events", session,
            extra with { title = "School", start = school.ToString("O"), end = school.AddHours(6.5).ToString("O") })).Status);
        var day = JsonDocument.Parse((await Send(HttpMethod.Get, "/api/calendar/events?from=2026-12-12T00:00:00Z&to=2026-12-13T00:00:00Z", null)).Body).RootElement
            .EnumerateArray().Single(e => e.GetProperty("memberId").GetString() == id && e.GetProperty("shift").GetBoolean() && Local(e, "start") == "Sat 12 08:45");
        Assert.Equal(("Night at school", "school-day"), (day.GetProperty("title").GetString(), day.GetProperty("kind").GetString()));

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Delete, $"/api/members/{id}/work", session)).Status);
        Assert.Equal(2, (await Shifts(id, "2026-12-01", "2026-12-22")).Count); // the extra shift and school day stay
    }

    [Fact]
    public async Task Weekday_work_shows_monday_to_friday()
    {
        var id = await AddMember("Day");
        await Send(HttpMethod.Put, $"/api/members/{id}/work", await Unlock(id), new { start = "08:30", end = "17:00", kind = "weekly", days = new[] { 1, 2, 3, 4, 5 } });
        var shifts = await Shifts(id, "2026-12-05", "2026-12-14");
        Assert.Equal(["Mon 7 08:30", "Tue 8 08:30", "Wed 9 08:30", "Thu 10 08:30", "Fri 11 08:30"], shifts.Select(s => s.Start));
        Assert.Equal("Mon 7 17:00", shifts[0].End);
    }

    [Fact]
    public async Task An_admin_can_set_school_times_which_leave_out_holidays()
    {
        var id = await AddMember("Pupil");
        var admin = (await agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString()!;
        var times = new { start = "08:45", end = "15:15", kind = "weekly", days = new[] { 1, 2, 3, 4, 5 } };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{id}/school", await Unlock(await AddMember("Other")), times)).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/members/{id}/school", await Unlock(admin, "1234"), times)).Status);
        var holiday = Id((await Send(HttpMethod.Post, "/api/school/breaks", null, new { title = "Training day", from = "2028-05-09", to = "2028-05-10" })).Body);
        var days = await Shifts(id, "2028-05-06", "2028-05-14");
        Assert.Equal(["Mon 8 08:45", "Thu 11 08:45", "Fri 12 08:45"], days.Select(s => s.Start));
        Assert.Equal("Pupil at school", days[0].Title);
        await Send(HttpMethod.Delete, $"/api/school/breaks/{holiday}", null);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Delete, $"/api/members/{id}/school", await Unlock(id))).Status);
        Assert.Empty(await Shifts(id, "2028-05-06", "2028-05-14"));
    }

    [Fact]
    public async Task Fridays_can_finish_earlier_than_the_rest_of_the_week()
    {
        var id = await AddMember("Early");
        var session = await Unlock(id);
        var friday = new { start = "08:30", end = "15:00", kind = "weekly", days = new[] { 5 } };
        var work = new { start = "08:30", end = "17:00", kind = "weekly", days = new[] { 1, 2, 3, 4 }, more = new[] { friday } };
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Put, $"/api/members/{id}/work", session, work with { more = [friday with { end = "late" }] })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/members/{id}/work", session, work)).Status);
        Assert.Equal(["Mon 7 17:00", "Tue 8 17:00", "Wed 9 17:00", "Thu 10 17:00", "Fri 11 15:00"], (await Shifts(id, "2026-12-05", "2026-12-14")).Select(s => s.End));
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/members/{id}/day-off", session, new { day = "2026-12-11", off = true })).Status);
        Assert.Equal(4, (await Shifts(id, "2026-12-05", "2026-12-14")).Count);
    }

    [Fact]
    public async Task Importing_a_calendar_file_only_replaces_the_same_file_and_never_someones_private_one()
    {
        var id = await AddMember("Files");
        var session = await Unlock(id);
        var stick = Path.Combine(agent.SysRoot, "media", "FILES");
        foreach (var folder in new[] { "School", "Work" })
        {
            Directory.CreateDirectory(Path.Combine(stick, folder));
            File.WriteAllText(Path.Combine(stick, folder, "calendar.ics"), "BEGIN:VCALENDAR\nEND:VCALENDAR\n");
        }
        File.WriteAllText(Path.Combine(stick, "readme.txt"), "");
        var files = JsonDocument.Parse((await Send(HttpMethod.Get, "/api/calendar/files", null)).Body).RootElement.EnumerateArray()
            .Where(f => f.GetProperty("drive").GetString() == "FILES").OrderBy(f => f.GetProperty("path").GetString()).ToList();
        async Task<string> Import(int file, string? who)
        {
            var sent = await Send(HttpMethod.Post, "/api/calendar/files", who, new { root = files[file].GetProperty("root").GetString(), path = files[file].GetProperty("path").GetString(), memberId = id });
            Assert.Equal(HttpStatusCode.OK, sent.Status);
            return JsonDocument.Parse(sent.Body).RootElement.GetProperty("id").GetString()!;
        }

        var (school, work) = (await Import(0, session), await Import(1, session));
        Assert.NotEqual(school, work);
        Assert.Equal(school, await Import(0, null));
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/calendar/sources/{school}/private", session, new { @private = true })).Status);
        Assert.NotEqual(school, await Import(0, null));
        Assert.Equal(school, await Import(0, session));
        Directory.Delete(stick, true);
    }

    [Fact]
    public async Task An_admin_gives_out_roles_and_there_is_always_one_admin()
    {
        var id = await AddMember("Role");
        var members = JsonDocument.Parse((await Send(HttpMethod.Get, "/api/members", null)).Body).RootElement;
        var admin = members[0].GetProperty("grevId").GetString();
        Assert.Equal("admin", members[0].GetProperty("role").GetString());
        object Role(string role, string pin = "1234", string name = "Role", string? newPin = null) => new { name, colour = "#FF8800", pin = newPin, role, adminGrevId = admin, adminPin = pin };

        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{id}", null, Role("admin", "0000"))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Put, $"/api/members/{admin}", null, Role("adult"))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Put, $"/api/members/{id}", null, Role("boss"))).Status);
        var saved = JsonDocument.Parse((await Send(HttpMethod.Put, $"/api/members/{id}", null, Role("adult"))).Body).RootElement;
        Assert.Equal(("adult", false), (saved.GetProperty("role").GetString(), saved.GetProperty("isAdmin").GetBoolean()));

        // Their name and PIN too. A new PIN ends their sessions, no PIN given keeps it, and an empty one removes it.
        var session = await Unlock(id);
        saved = JsonDocument.Parse((await Send(HttpMethod.Put, $"/api/members/{id}", null, Role("child", name: "Renamed", newPin: "2468"))).Body).RootElement;
        Assert.Equal(("Renamed", true), (saved.GetProperty("name").GetString(), saved.GetProperty("hasPin").GetBoolean()));
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Post, $"/api/members/{id}/unlock", session, new { pin = (string?)null })).Status);
        await Send(HttpMethod.Put, $"/api/members/{id}", null, Role("child"));
        await Unlock(id, "2468");
        await Send(HttpMethod.Put, $"/api/members/{id}", null, Role("child", newPin: ""));
        await Unlock(id);
    }

    [Fact]
    public async Task A_session_from_before_locking_opens_only_its_own_account_until_it_ends()
    {
        var id = await AddMember("Back", "1357");
        var other = await AddMember("Other", "1357");
        var session = await Unlock(id, "1357");
        async Task<HttpStatusCode> Again(string who, string? pin = null) => (await Send(HttpMethod.Post, $"/api/members/{who}/unlock", session, new { pin })).Status;
        Assert.Equal(HttpStatusCode.OK, await Again(id));
        Assert.Equal(HttpStatusCode.Forbidden, await Again(id, "0000"));
        Assert.Equal(HttpStatusCode.Forbidden, await Again(other));
        await Send(HttpMethod.Post, "/api/members/lock", session);
        Assert.Equal(HttpStatusCode.Forbidden, await Again(id));
    }
}
