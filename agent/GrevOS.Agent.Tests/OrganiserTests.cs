using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Tests;

public sealed class OrganiserApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    private async Task<string> MemberIdAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Org", memberName = "Grev", colour = "#3A7BD5" })).EnsureSuccessStatusCode();
            status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        return status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    private async Task<JsonElement> PostAsync(string url, object body)
    {
        var response = await Client.PostAsJsonAsync(url, body);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task Lists_start_with_shopping_and_items_tick_reuse_and_clear()
    {
        var member = await MemberIdAsync();
        var lists = await Client.GetFromJsonAsync<JsonElement>("/api/lists");
        var shopping = lists.EnumerateArray().First(l => l.GetProperty("name").GetString() == "Shopping").GetProperty("id").GetString();

        var milk = await PostAsync($"/api/lists/{shopping}/items", new { text = "Milk", memberId = member });
        await PostAsync($"/api/lists/{shopping}/items", new { text = "Bread" });
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync($"/api/lists/{shopping}/items", new { text = " " })).StatusCode);

        var ticked = await PostAsync($"/api/lists/{shopping}/items/{milk.GetProperty("id").GetString()}/toggle", new { memberId = member });
        Assert.True(ticked.GetProperty("done").GetBoolean());
        Assert.Equal(member, ticked.GetProperty("doneBy").GetString());

        // Adding "milk" again brings the ticked line back instead of making a second one.
        var again = await PostAsync($"/api/lists/{shopping}/items", new { text = "milk" });
        Assert.Equal(milk.GetProperty("id").GetString(), again.GetProperty("id").GetString());
        Assert.False(again.GetProperty("done").GetBoolean());

        var bread = (await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{shopping}/items")).EnumerateArray().First(i => i.GetProperty("text").GetString() == "Bread");
        await PostAsync($"/api/lists/{shopping}/items/{bread.GetProperty("id").GetString()}/toggle", new { });
        var cleared = await PostAsync($"/api/lists/{shopping}/clear-done", new { });
        Assert.Equal(1, cleared.GetProperty("removed").GetInt32());
        var items = await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{shopping}/items");
        Assert.Equal(["Milk"], items.EnumerateArray().Select(i => i.GetProperty("text").GetString()).ToList());

        var party = await PostAsync("/api/lists", new { name = "Party", icon = "🎉" });
        Assert.Equal(HttpStatusCode.OK, (await Client.DeleteAsync($"/api/lists/{party.GetProperty("id").GetString()}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync($"/api/lists/{party.GetProperty("id").GetString()}/items")).StatusCode);
    }

    [Fact]
    public async Task Routines_are_everyones_own_to_tick_off_and_streaks_earn_extra()
    {
        var member = await MemberIdAsync();
        object Routine(string title, bool calendar) => new
        {
            title, points = 2, repeat = "weekly", days = new[] { 1, 2, 3 }, steps = new[] { "Brush teeth" }, time = "07:30", minutes = 20, calendar, streaks = new[] { new { times = 2, points = 5, treat = "Pick the film" } },
        };
        var id = (await PostAsync("/api/routines", Routine("Morning", true))).GetProperty("id").GetString();
        async Task<JsonElement?> On(string day) =>
            (await Client.GetFromJsonAsync<JsonElement>($"/api/chores?day={day}")).EnumerateArray().Where(c => c.GetProperty("id").GetString() == id && c.GetProperty("memberId").GetString() == member).Select(c => (JsonElement?)c).SingleOrDefault();
        Task<JsonElement> Tick(string day) => PostAsync($"/api/chores/{id}/toggle", new { day, members = new[] { member } });

        Assert.Null(await On("2029-01-04")); // a Thursday
        Assert.Equal(0, (await Tick("2029-01-03")).GetProperty("extra").GetInt32());
        var second = await Tick("2029-01-08"); // the Monday after
        Assert.Equal((2, 5), (second.GetProperty("streak").GetInt32(), second.GetProperty("extra").GetInt32()));
        Assert.Equal(1, (await Tick("2029-01-10")).GetProperty("streak").GetInt32()); // Tuesday was missed
        Assert.True((await On("2029-01-08"))!.Value.GetProperty("done").GetBoolean());
        Assert.Equal(7, (await Client.GetFromJsonAsync<JsonElement>("/api/chores/points?day=2029-01-08&period=day")).EnumerateArray().Single().GetProperty("points").GetInt32());

        // Changing a day changes what the days after it earned.
        async Task<int> Points(string day) => (await Client.GetFromJsonAsync<JsonElement>($"/api/chores/points?day={day}&period=day")).EnumerateArray().Single().GetProperty("points").GetInt32();
        await Tick("2029-01-09");
        Assert.Equal((2, 7), (await Points("2029-01-09"), await Points("2029-01-10"))); // 2, 3 and 4 in a row
        await Tick("2029-01-03");
        Assert.Equal((2, 7, 2), (await Points("2029-01-08"), await Points("2029-01-09"), await Points("2029-01-10")));

        // Deleting its event only takes it off the calendar.
        Assert.Equal("07:30", DateTime.Parse((await Client.GetFromJsonAsync<JsonElement>($"/api/calendar/events/{id}")).GetProperty("start").GetString()!, System.Globalization.CultureInfo.InvariantCulture).ToString("HH:mm"));
        (await Client.DeleteAsync($"/api/calendar/events/{id}")).EnsureSuccessStatusCode();
        Assert.False((await On("2029-01-08"))!.Value.GetProperty("routine").GetProperty("calendar").GetBoolean());

        (await Client.PutAsJsonAsync($"/api/routines/{id}", Routine("Mornings", true))).EnsureSuccessStatusCode();
        Assert.Equal("Mornings", (await On("2029-01-08"))!.Value.GetProperty("title").GetString());
        (await Client.DeleteAsync($"/api/chores/{id}?keepPoints=false")).EnsureSuccessStatusCode();
        Assert.Null(await On("2029-01-08"));
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync($"/api/calendar/events/{id}")).StatusCode);
    }

    [Fact]
    public async Task Chores_are_due_on_the_right_days_and_points_go_to_whoever_did_them()
    {
        var member = await MemberIdAsync();
        // 2027-01-04 is a Monday.
        await PostAsync("/api/chores", new { title = "Feed the cat", memberId = member, points = 1, repeat = "daily" });
        await PostAsync("/api/chores", new { title = "Bins out", points = 3, repeat = "weekly", days = new[] { 3 } }); // Wednesday
        await PostAsync("/api/chores", new { title = "Tidy garage", points = 5, repeat = "once", day = "2027-01-06" });
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/chores", new { title = "X", points = 1, repeat = "weekly" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/chores", new { title = "X", points = 0, repeat = "daily" })).StatusCode);

        var monday = await Client.GetFromJsonAsync<JsonElement>("/api/chores?day=2027-01-04");
        Assert.Equal(["Feed the cat"], monday.EnumerateArray().Select(c => c.GetProperty("title").GetString()).ToList());
        var wednesday = (await Client.GetFromJsonAsync<JsonElement>("/api/chores?day=2027-01-06")).EnumerateArray().ToList();
        Assert.Equal(3, wednesday.Count);

        var bins = wednesday.First(c => c.GetProperty("title").GetString() == "Bins out").GetProperty("id").GetString();
        var cat = wednesday.First(c => c.GetProperty("title").GetString() == "Feed the cat").GetProperty("id").GetString();
        Assert.True((await PostAsync($"/api/chores/{bins}/toggle", new { day = "2027-01-06", memberId = member })).GetProperty("done").GetBoolean());
        Assert.True((await PostAsync($"/api/chores/{cat}/toggle", new { day = "2027-01-06" })).GetProperty("done").GetBoolean()); // credited to its owner
        Assert.True((await PostAsync($"/api/chores/{cat}/toggle", new { day = "2027-01-07" })).GetProperty("done").GetBoolean());
        Assert.False((await PostAsync($"/api/chores/{cat}/toggle", new { day = "2027-01-07" })).GetProperty("done").GetBoolean()); // un-ticked

        var after = (await Client.GetFromJsonAsync<JsonElement>("/api/chores?day=2027-01-06")).EnumerateArray().ToList();
        Assert.True(after.First(c => c.GetProperty("id").GetString() == bins).GetProperty("done").GetBoolean());

        var points = (await Client.GetFromJsonAsync<JsonElement>("/api/chores/points?day=2027-01-08")).EnumerateArray().Single();
        Assert.Equal(member, points.GetProperty("memberId").GetString());
        Assert.Equal(4, points.GetProperty("points").GetInt32());
        Assert.Empty((await Client.GetFromJsonAsync<JsonElement>("/api/chores/points?day=2027-01-11")).EnumerateArray());
    }

    [Fact]
    public async Task Chores_can_be_picked_up_and_changed_and_earn_treats_and_points_that_stay()
    {
        var member = await MemberIdAsync();
        const string day = "2031-03-05"; // a Wednesday
        async Task<JsonElement> Get(string path) => await Client.GetFromJsonAsync<JsonElement>(path);
        async Task<JsonElement> Chore(string id) => (await Get($"/api/chores?day={day}")).EnumerateArray().Single(c => c.GetProperty("id").GetString() == id);
        async Task<int> Points(string period, string on) => (await Get($"/api/chores/points?day={on}&period={period}")).EnumerateArray().Sum(p => p.GetProperty("points").GetInt32());
        var id = (await PostAsync("/api/chores", new { title = "Wash up", points = 0, treat = "Pick the film", repeat = "once", day })).GetProperty("id").GetString()!;

        await PostAsync($"/api/chores/{id}/pick", new { day, memberId = member });
        Assert.Equal(member, (await Chore(id)).GetProperty("pickers")[0].GetString());
        (await Client.PutAsJsonAsync($"/api/chores/{id}", new { title = "Wash and dry", points = 30, treat = "Pick the film", repeat = "once", day })).EnsureSuccessStatusCode();
        await PostAsync($"/api/chores/{id}/toggle", new { day });
        Assert.Equal((member, "Wash and dry"), ((await Chore(id)).GetProperty("doneBy")[0].GetString(), (await Chore(id)).GetProperty("title").GetString()));

        // Points stay if they're kept; a one-off's go with it otherwise.
        (await Client.DeleteAsync($"/api/chores/{id}?keepPoints=true")).EnsureSuccessStatusCode();
        var mistake = (await PostAsync("/api/chores", new { title = "Mistake", memberId = member, points = 5, repeat = "once", day })).GetProperty("id").GetString();
        await PostAsync($"/api/chores/{mistake}/toggle", new { day });
        Assert.Equal(35, await Points("day", day));
        (await Client.DeleteAsync($"/api/chores/{mistake}")).EnsureSuccessStatusCode();
        Assert.Equal((30, 0), (await Points("day", day), await Points("day", "2031-03-06")));
        Assert.Equal((30, 0), (await Points("month", "2031-03-31"), await Points("month", "2031-04-01")));
        Assert.Equal((30, 0), (await Points("year", "2031-12-31"), await Points("year", "2032-01-01")));
        Assert.Equal((30, 0), (await Points("2031-03-01..2031-03-05", day), await Points("2031-03-06..2031-03-09", day)));

        Assert.Equal("Pick the film", (await Get("/api/rewards/owed")).EnumerateArray().Single().GetProperty("reward").GetString());
        await PostAsync("/api/rewards/given", new { memberId = member, reward = "Pick the film" });
        Assert.Empty((await Get("/api/rewards/owed")).EnumerateArray());

        // A removed chore's points can still be found and taken off.
        var earned = (await Get($"/api/chores/points?day={day}&period=day&memberId={member}")).EnumerateArray().Single();
        Assert.Equal(("Wash and dry", 30), (earned.GetProperty("title").GetString(), earned.GetProperty("points").GetInt32()));
        (await Client.DeleteAsync($"/api/chores/{id}/points?day={day}&memberId={member}")).EnsureSuccessStatusCode();
        Assert.Equal(0, await Points("day", day));

        var mine = (await PostAsync("/api/chores", new { title = "Homework", memberId = member, points = 1, repeat = "once", day })).GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync($"/api/chores/{mine}/pick", new { day, memberId = member })).StatusCode);
    }

    [Fact]
    public void Chores_repeat_wait_until_done_and_share_their_points()
    {
        var data = Directory.CreateTempSubdirectory("grevos-chores").FullName;
        try
        {
            // A chore done or picked up before several people could do one stays that way.
            using (var old = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={Path.Combine(data, "grevos.db")};Pooling=False"))
            {
                old.Open();
                using var command = old.CreateCommand();
                command.CommandText = """
                    CREATE TABLE chores (id TEXT PRIMARY KEY, title TEXT NOT NULL, member_id TEXT NULL, points INTEGER NOT NULL, repeat TEXT NOT NULL, weekday INTEGER NULL, due_day TEXT NULL, created TEXT NOT NULL);
                    CREATE TABLE chore_done (chore_id TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE, day TEXT NOT NULL, member_id TEXT NULL, points INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (chore_id, day));
                    INSERT INTO chores VALUES ('bins', 'Bins', NULL, 4, 'weekly', 3, NULL, '2026-01-01');
                    INSERT INTO chore_done VALUES ('bins', '2026-12-02', 'ava', 4, '2026-12-02');
                    CREATE TABLE chore_picked (chore_id TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE, day TEXT NOT NULL, member_id TEXT NOT NULL, PRIMARY KEY (chore_id, day));
                    INSERT INTO chore_picked VALUES ('bins', '2026-12-09', 'leo');
                    """;
                command.ExecuteNonQuery();
            }
            var organiser = new OrganiserService(new AgentOptions { DataDirectory = data });
            DateOnly Day(string day) => DateOnly.Parse(day, System.Globalization.CultureInfo.InvariantCulture);
            List<string> On(string day) => organiser.GetChoresFor(Day(day)).Select(c => c.Title).ToList();
            Assert.Equal(("ava", 4), organiser.GetPoints(Day("2026-12-01"), Day("2026-12-31")).Select(p => (p.MemberId, p.Points)).Single());
            Assert.Equal(["Bins"], On("2026-12-09")); // a Wednesday
            Assert.Equal(["leo"], organiser.GetChoresFor(Day("2026-12-09")).Single().Pickers);

            organiser.SaveChore(new Chore("", "Filters", 1, "monthly", DueDay: "2027-01-31"));
            organiser.SaveChore(new Chore("", "Sheets", 1, "fortnightly", DueDay: "2027-01-01"));
            var shed = organiser.SaveChore(new Chore("", "Shed", 5, "anytime", Share: "split"));
            Assert.Equal(["Filters", "Shed"], On("2027-02-28"));
            Assert.Equal(["Sheets", "Shed"], On("2027-01-15"));
            Assert.Equal(["Shed"], On("2027-01-08"));

            // Changing it to one person's job means picking it up again.
            foreach (var who in new[] { "ava", "leo" }) organiser.PickChore(organiser.GetChoresFor(Day("2027-01-08")).Single(), Day("2027-01-08"), who);
            Assert.Equal(2, organiser.GetChoresFor(Day("2027-01-08")).Single().Pickers.Count);
            organiser.SaveChore(shed with { Share = null });
            Assert.Empty(organiser.GetChoresFor(Day("2027-01-08")).Single().Pickers);
            organiser.SaveChore(shed);

            Assert.True(organiser.ToggleChore(shed.Id, Day("2027-01-08"), ["ava", "leo"]));
            Assert.Empty(On("2027-01-09"));
            Assert.Equal([3, 2], organiser.GetPoints(Day("2027-01-08"), Day("2027-01-08")).Select(p => p.Points));
            Assert.Contains(organiser.ChoresMade(), c => c.Title == "Shed");

            // Twice a week on any days: it comes back until it's been done on two, then next week. Picking it up is for one time.
            var hoover = organiser.SaveChore(new Chore("", "Hoover", 1, "weekly", Times: 2));
            ChoreToday? Hoover(string day) => organiser.GetChoresFor(Day(day)).SingleOrDefault(c => c.Id == hoover.Id);
            organiser.PickChore(Hoover("2027-03-01")!, Day("2027-03-01"), "leo"); // a Monday
            Assert.Equal(["leo"], Hoover("2027-03-02")!.Pickers);
            Assert.True(organiser.ToggleChore(hoover.Id, Day("2027-03-02")));
            Assert.Equal((false, 1, 0), (Hoover("2027-03-04")!.Done, Hoover("2027-03-04")!.DoneBefore, Hoover("2027-03-04")!.Pickers.Count));
            organiser.PickChore(Hoover("2027-03-04")!, Day("2027-03-04"), "ava");
            Assert.False(organiser.ToggleChore(hoover.Id, Day("2027-03-02"))); // undoing the first time leaves the next one hers
            Assert.Equal(["ava"], Hoover("2027-03-04")!.Pickers);
            Assert.True(organiser.ToggleChore(hoover.Id, Day("2027-03-02"), ["leo"]));
            Assert.True(organiser.ToggleChore(hoover.Id, Day("2027-03-04"), ["ava"]));
            Assert.True(Hoover("2027-03-04")!.Done);
            Assert.Null(Hoover("2027-03-07"));
            Assert.Equal(0, Hoover("2027-03-08")!.DoneBefore);

            // Two people's job: it's credited to both, and becomes one's when the other leaves.
            var car = organiser.SaveChore(new Chore("", "Wash the car", 4, "once", DueDay: "2027-04-01", People: ["ava", "leo"]));
            ChoreToday Car() => organiser.GetChoresFor(Day("2027-04-01")).Single(c => c.Id == car.Id);
            Assert.True(organiser.ToggleChore(car.Id, Day("2027-04-01")));
            Assert.Equal(["ava", "leo"], Car().DoneBy.Order());
            organiser.ForgetMember("ava");
            Assert.Equal(("leo", null), (Car().MemberId, Car().People));

            // One that's forgotten isn't offered again, and stays where it is.
            Assert.True(organiser.ForgetMade(car.Id));
            Assert.DoesNotContain(organiser.ChoresMade(), c => c.Title == "Wash the car");
            Assert.Equal("Wash the car", Car().Title);
        }
        finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); Directory.Delete(data, true); }
    }

    [Fact]
    public async Task Meal_plan_saves_changes_and_clears()
    {
        Assert.Equal(HttpStatusCode.OK, (await Client.PutAsJsonAsync("/api/meals", new { day = "2027-02-01", slot = "dinner", text = "Spaghetti" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Client.PutAsJsonAsync("/api/meals", new { day = "2027-02-03", slot = "lunch", text = "Soup" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Client.PutAsJsonAsync("/api/meals", new { day = "2027-02-01", slot = "dinner", text = "Lasagne" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/meals", new { day = "2027-02-01", slot = "supper", text = "X" })).StatusCode);

        var week = (await Client.GetFromJsonAsync<JsonElement>("/api/meals?from=2027-02-01&days=7")).EnumerateArray().ToList();
        Assert.Equal(["2027-02-01 dinner Lasagne", "2027-02-03 lunch Soup"],
            week.Select(m => $"{m.GetProperty("day").GetString()} {m.GetProperty("slot").GetString()} {m.GetProperty("text").GetString()}").ToList());

        Assert.Equal(HttpStatusCode.OK, (await Client.PutAsJsonAsync("/api/meals", new { day = "2027-02-03", slot = "lunch", text = "" })).StatusCode);
        Assert.Single((await Client.GetFromJsonAsync<JsonElement>("/api/meals?from=2027-02-01&days=7")).EnumerateArray());
    }
}
