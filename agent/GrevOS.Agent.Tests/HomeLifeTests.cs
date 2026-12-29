using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Dots;
using GrevOS.Agent.Organiser;
using GrevOS.Agent.SystemServices;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>Announcements, holiday mode, wishlists, who's home, leave-by times, events from a photo and the change feed.</summary>
public sealed class HomeLifeTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private string adminId = "";

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
            status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private async Task<HttpClient> AddDot(string name, string room)
    {
        var hello = await (await Client.PostAsJsonAsync("/dots/pair", new { model = "Echo Dot (2nd gen)", version = "0.1" })).Content.ReadFromJsonAsync<JsonElement>();
        var pairing = hello.GetProperty("pairing").GetString();
        (await Client.PostAsJsonAsync("/api/dots/pair", new { code = hello.GetProperty("code").GetString(), name, room, adminGrevId = adminId, adminPin = "4321" })).EnsureSuccessStatusCode();
        var key = (await (await Client.PostAsJsonAsync("/dots/pair/check", new { pairing })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("key").GetString()!;
        var dot = new HttpClient { BaseAddress = Client.BaseAddress };
        dot.DefaultRequestHeaders.Add(AgentHost.DotTokenHeader, key);
        return dot;
    }

    private static async Task<string[]> Said(HttpClient dot) =>
        (await dot.GetFromJsonAsync<JsonElement>("/dots/me")).GetProperty("commands").EnumerateArray()
            .Where(c => c.GetProperty("kind").GetString() == "say").Select(c => c.GetProperty("text").GetString()!).ToArray();

    private async Task<string> AddMember(string name, string pin)
    {
        var added = await Client.PostAsJsonAsync("/api/members", new { name, colour = "#FF8800", pin, adminGrevId = adminId, adminPin = "4321" });
        added.EnsureSuccessStatusCode();
        return (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("grevId").GetString()!;
    }

    private async Task<string> Unlock(string id, string pin) =>
        (await (await Client.PostAsJsonAsync($"/api/members/{id}/unlock", new { pin })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString()!;

    private async Task<HttpResponseMessage> As(string? session, HttpMethod method, string path, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path) { Content = body is null ? null : JsonContent.Create(body) };
        if (session is not null) request.Headers.Add(MemberSessions.Header, session);
        return await Client.SendAsync(request);
    }

    [Fact]
    public async Task An_announcement_is_said_on_every_dot_or_just_the_ones_in_a_room()
    {
        var kitchen = await AddDot("Kitchen Dot", "Kitchen");
        var bedroom = await AddDot("Robin's Dot", "Robin's room");
        await Said(kitchen); await Said(bedroom); // start empty

        (await Client.PostAsJsonAsync("/api/dots/announce", new { text = "Dinner's ready!" })).EnsureSuccessStatusCode();
        Assert.Contains("Dinner's ready!", await Said(kitchen));
        Assert.Contains("Dinner's ready!", await Said(bedroom));
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/dots/announce", new { text = " " })).StatusCode);

        // Said to a Dot: every other Dot says it, or the ones in the room asked for.
        var told = await (await kitchen.PostAsJsonAsync("/dots/me/ask", new { text = "Announce that the car is here" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.StartsWith("Told", told.GetProperty("say").GetString());
        Assert.Contains("the car is here", await Said(bedroom));
        Assert.DoesNotContain("the car is here", await Said(kitchen));
        await bedroom.PostAsJsonAsync("/dots/me/ask", new { text = "announce in the kitchen, bath time" });
        Assert.Contains("bath time", await Said(kitchen));
        var nowhere = await (await kitchen.PostAsJsonAsync("/dots/me/ask", new { text = "announce in the garage: coats on" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("I couldn't find a Dot in the garage.", nowhere.GetProperty("say").GetString());
    }

    [Fact]
    public async Task Holiday_mode_pauses_chores_and_keeps_the_dots_quiet()
    {
        var dot = await AddDot("Hall Dot", "Hall");
        var today = DateTime.Now.ToString("yyyy-MM-dd");
        (await Client.PostAsJsonAsync("/api/chores", new { title = "Feed the fish", points = 1, repeat = "daily" })).EnsureSuccessStatusCode();
        Assert.NotEmpty((await Client.GetFromJsonAsync<JsonElement[]>("/api/chores"))!);
        try
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/holiday", new { away = true, from = today, to = "2000-01-01" })).StatusCode);
            (await Client.PutAsJsonAsync("/api/holiday", new { away = true, from = today, to = today, note = "Cornwall" })).EnsureSuccessStatusCode();
            Assert.Equal("Cornwall", (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("holiday").GetProperty("note").GetString());
            Assert.Empty((await Client.GetFromJsonAsync<JsonElement[]>("/api/chores"))!);
            var sound = (await dot.GetFromJsonAsync<JsonElement>("/dots/me")).GetProperty("settings").GetProperty("sound");
            Assert.True(sound.GetProperty("quietHours").GetBoolean());
            Assert.Equal("00:00", sound.GetProperty("quietFrom").GetString());
        }
        finally { (await Client.PutAsJsonAsync("/api/holiday", new { away = false })).EnsureSuccessStatusCode(); }
        Assert.Empty(GrevOS.Agent.Family.Holiday.Past(agent.Services.GetRequiredService<HomeStore>())); // back the same day: no days away kept
        Assert.NotEmpty((await Client.GetFromJsonAsync<JsonElement[]>("/api/chores"))!);
        Assert.False((await dot.GetFromJsonAsync<JsonElement>("/dots/me")).GetProperty("settings").GetProperty("sound").GetProperty("quietHours").GetBoolean());
    }

    [Fact]
    public void Days_away_are_kept_after_coming_back_so_streaks_stay_whole()
    {
        var store = agent.Services.GetRequiredService<HomeStore>();
        var today = DateOnly.FromDateTime(DateTime.Now);
        string D(int days) => today.AddDays(days).ToString("yyyy-MM-dd");
        try
        {
            GrevOS.Agent.Family.Holiday.Save(store, new(D(-5), D(3)));
            GrevOS.Agent.Family.Holiday.Save(store, null); // back early, today
            var away = GrevOS.Agent.Family.Holiday.Days(store);
            Assert.True(away(today.AddDays(-5)) && away(today.AddDays(-1)));
            Assert.False(away(today) || away(today.AddDays(1)));
            // The next holiday doesn't wipe it.
            GrevOS.Agent.Family.Holiday.Save(store, new(D(10), D(12)));
            away = GrevOS.Agent.Family.Holiday.Days(store);
            Assert.True(away(today.AddDays(-3)) && away(today.AddDays(11)));
        }
        finally { GrevOS.Agent.Family.Holiday.Save(store, null); store.SetSetting("holiday.past", null); }
    }

    [Fact]
    public async Task A_wish_bought_by_someone_else_stays_a_surprise_to_whoever_wished_for_it()
    {
        var robin = await AddMember("Robin", "2468");
        var sam = await AddMember("Sam", "1357");
        var (robinSession, samSession) = (await Unlock(robin, "2468"), await Unlock(sam, "1357"));
        var wish = await (await As(robinSession, HttpMethod.Post, "/api/records/wish", new { title = "Lego castle", memberId = robin, extra = new Dictionary<string, string> { ["price"] = "£40" } })).Content.ReadFromJsonAsync<JsonElement>();
        var id = wish.GetProperty("id").GetString()!;

        Assert.Equal(HttpStatusCode.Forbidden, (await As(robinSession, HttpMethod.Post, $"/api/records/item/{id}/done")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As(null, HttpMethod.Post, $"/api/records/item/{id}/done")).StatusCode);
        (await As(samSession, HttpMethod.Post, $"/api/records/item/{id}/done")).EnsureSuccessStatusCode();

        async Task<JsonElement> Seen(string? session) =>
            (await (await As(session, HttpMethod.Get, "/api/records/wish")).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("records").EnumerateArray()
                .Select(r => r.GetProperty("record")).First(r => r.GetProperty("id").GetString() == id);
        var toSam = await Seen(samSession);
        Assert.True(toSam.GetProperty("done").GetBoolean());
        Assert.Equal(sam, toSam.GetProperty("extra").GetProperty("boughtBy").GetString());
        foreach (var hidden in new[] { await Seen(robinSession), await Seen(null) })
        {
            Assert.False(hidden.GetProperty("done").GetBoolean());
            Assert.False(hidden.GetProperty("extra").TryGetProperty("boughtBy", out _));
        }

        // Sam editing it, sending back what was shown (who bought it too), is fine.
        (await As(samSession, HttpMethod.Put, $"/api/records/item/{id}", new { title = "Lego castle", memberId = robin, extra = new Dictionary<string, string> { ["price"] = "£40", ["boughtBy"] = robin } })).EnsureSuccessStatusCode();
        Assert.Equal(sam, (await Seen(samSession)).GetProperty("extra").GetProperty("boughtBy").GetString());

        // Robin editing the wish doesn't undo it being bought.
        (await As(robinSession, HttpMethod.Put, $"/api/records/item/{id}", new { title = "Lego castle (big one)", memberId = robin, done = false })).EnsureSuccessStatusCode();
        Assert.True((await Seen(samSession)).GetProperty("done").GetBoolean());
    }

    [Fact]
    public async Task Whos_home_comes_from_phones_on_the_wifi()
    {
        var presence = agent.Services.GetRequiredService<PresenceService>();
        var arp = Path.Combine(agent.SysRoot, "proc", "net", "arp");
        Directory.CreateDirectory(Path.GetDirectoryName(arp)!);
        const string Header = "IP address       HW type     Flags       HW address            Mask     Device\n";
        File.WriteAllText(arp, Header +
            "192.168.1.20     0x1         0x2         aa:bb:cc:dd:ee:01     *        wlan0\n" +
            "192.168.1.21     0x1         0x0         00:00:00:00:00:00     *        wlan0\n");
        await presence.ScanAsync(CancellationToken.None);
        var devices = await Client.GetFromJsonAsync<JsonElement>("/api/presence/devices");
        Assert.Contains(devices.EnumerateArray(), d => d.GetProperty("mac").GetString() == "aa:bb:cc:dd:ee:01");
        Assert.DoesNotContain(devices.EnumerateArray(), d => d.GetProperty("ip").GetString() == "192.168.1.21");

        (await Client.PutAsJsonAsync("/api/presence/phone", new { grevId = adminId, mac = "AA:BB:CC:DD:EE:01" })).EnsureSuccessStatusCode();
        var people = await Client.GetFromJsonAsync<JsonElement>("/api/presence");
        Assert.True(people.GetProperty("people").EnumerateArray().First(p => p.GetProperty("grevId").GetString() == adminId).GetProperty("home").GetBoolean());
        (await Client.PutAsJsonAsync("/api/presence/phone", new { grevId = adminId, mac = (string?)null })).EnsureSuccessStatusCode();
        File.Delete(arp);
    }

    [Fact]
    public async Task The_drive_to_an_event_comes_from_openstreetmap_once_it_is_on()
    {
        var store = agent.Services.GetRequiredService<HomeStore>();
        store.SetLocation(new Place("Home", 51.5, -0.1, "Europe/London"));
        Assert.Equal(JsonValueKind.Null, (await Client.GetFromJsonAsync<JsonElement>("/api/travel?to=Leisure Centre")).GetProperty("time").ValueKind);

        agent.Feeds.Responses["https://nominatim.openstreetmap.org/search?q=Leisure Centre&format=jsonv2&limit=1&viewbox=-0.8,51.95,0.6,51.05"] =
            (HttpStatusCode.OK, """[{"lat":"51.6","lon":"-0.2"}]""");
        agent.Feeds.Responses["https://router.project-osrm.org/route/v1/driving/-0.1,51.5;-0.2,51.6?overview=false"] =
            (HttpStatusCode.OK, """{"code":"Ok","routes":[{"duration":1250,"distance":15432}]}""");
        (await Client.PutAsJsonAsync("/api/travel", new { on = true })).EnsureSuccessStatusCode();
        try
        {
            var time = (await Client.GetFromJsonAsync<JsonElement>("/api/travel?to=Leisure Centre")).GetProperty("time");
            Assert.Equal(21, time.GetProperty("minutes").GetInt32());
            Assert.Equal(15.4, time.GetProperty("kilometres").GetDouble());
            // Asked again: it remembers, rather than asking OpenStreetMap again.
            var asked = agent.Feeds.Seen.Count;
            await Client.GetFromJsonAsync<JsonElement>("/api/travel?to=Leisure Centre");
            Assert.Equal(asked, agent.Feeds.Seen.Count);
        }
        finally { await Client.PutAsJsonAsync("/api/travel", new { on = false }); }
    }

    [Fact]
    public async Task A_supply_keeps_its_own_picture_and_voice_still_finds_it_by_name()
    {
        var added = await (await Client.PostAsJsonAsync("/api/inventory", new { name = "Dog chews", location = "pets", quantity = 3, emoji = "🦴" })).Content.ReadFromJsonAsync<JsonElement>();
        var id = added.GetProperty("id").GetString()!;
        Assert.Equal("🦴", added.GetProperty("emoji").GetString());
        // Buying more by voice keeps it.
        (await Client.PostAsJsonAsync("/api/command", new { text = "we bought dog chews" })).EnsureSuccessStatusCode();
        var items = await Client.GetFromJsonAsync<JsonElement>("/api/inventory");
        var item = items.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("item")).First(i => i.GetProperty("id").GetString() == id);
        Assert.Equal(4, item.GetProperty("quantity").GetDouble());
        Assert.Equal("🦴", item.GetProperty("emoji").GetString());
        // Back to the one that goes with its name.
        var cleared = await (await Client.PutAsJsonAsync($"/api/inventory/{id}", new { name = "Dog chews", location = "pets", quantity = 3, emoji = "" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("emoji").ValueKind);
    }

    [Fact]
    public void Buying_one_thing_only_ticks_off_that_thing()
    {
        Assert.True(GrevOS.Agent.Kitchen.InventoryService.Satisfies("Semi-skimmed milk", "Milk"));
        Assert.False(GrevOS.Agent.Kitchen.InventoryService.Satisfies("Milk", "Oat milk"));
        Assert.False(GrevOS.Agent.Kitchen.InventoryService.Satisfies("Chicken", "Chicken stock"));
    }

    [Theory]
    [InlineData("Which one would you like?", true)]
    [InlineData("Shall I add it? 😊", true)]
    [InlineData("Did you mean the red one?\")", true)]
    [InlineData("Done. Is there anything else?", false)] // an offer isn't waiting for an answer
    [InlineData("I can't do that. What would you like to check or do today?", false)]
    [InlineData("Good morning! Are you looking for something specific today?", false)]
    [InlineData("What time would you like it?", true)]
    [InlineData("Added milk to the list.", false)]
    [InlineData("Is it raining? Yes, a little.", false)]
    public void A_dot_listens_again_only_when_the_answer_ends_with_a_question(string reply, bool listens) =>
        Assert.Equal(listens, DotsService.AsksBack(reply));

    [Fact]
    public async Task Goodnight_said_to_a_dot_puts_the_screen_to_sleep_and_good_morning_gives_the_day()
    {
        var dot = await AddDot("Landing Dot", "Landing");
        var dots = agent.Services.GetRequiredService<DotsService>();
        // The family Dot answers as the family, without asking who it is.
        var me = await dot.GetFromJsonAsync<JsonElement>("/dots/me");
        var settings = System.Text.Json.Nodes.JsonNode.Parse(me.GetProperty("settings").GetRawText())!;
        settings["voice"]!["memberId"] = "family";
        var id = (await Client.GetFromJsonAsync<JsonElement>("/api/dots")).GetProperty("dots").EnumerateArray().First(d => d.GetProperty("settings").GetProperty("name").GetString() == "Landing Dot").GetProperty("id").GetString();
        (await Client.PutAsJsonAsync($"/api/dots/{id}", settings)).EnsureSuccessStatusCode();

        var shows = dots.Shows;
        var night = await (await dot.PostAsJsonAsync("/dots/me/ask", new { text = "Goodnight everyone" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.StartsWith("Goodnight!", night.GetProperty("say").GetString());
        Assert.False(night.GetProperty("listen").GetBoolean());
        Assert.Equal("sleep", (await dots.WaitShowAsync(shows, TimeSpan.Zero, CancellationToken.None))!.Show.Screen);

        var morning = await (await dot.PostAsJsonAsync("/dots/me/ask", new { text = "Good morning" })).Content.ReadFromJsonAsync<JsonElement>();
        // In the evening it's tomorrow's day instead.
        Assert.Contains(new[] { 0, 1 }, ahead => morning.GetProperty("say").GetString()!.Contains(DateTime.Now.AddDays(ahead).ToString("dddd", System.Globalization.CultureInfo.InvariantCulture)));
    }

    [Fact]
    public async Task Bedtime_is_set_and_turned_off()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/bedtime", new { on = true, time = "7pm" })).StatusCode);
        (await Client.PutAsJsonAsync("/api/bedtime", new { on = true, time = "19:30", dim = true, announce = true })).EnsureSuccessStatusCode();
        var bed = (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("bedtime");
        Assert.Equal("19:30", bed.GetProperty("time").GetString());
        Assert.True(bed.GetProperty("announce").GetBoolean());
        (await Client.PutAsJsonAsync("/api/bedtime", new { on = false })).EnsureSuccessStatusCode();
        Assert.Equal(JsonValueKind.Null, (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("bedtime").ValueKind);
    }

    [Fact]
    public async Task Packing_lists_are_made_once_and_unticked_next_time()
    {
        var lists = await (await Client.PostAsJsonAsync("/api/holiday/packing", new { })).Content.ReadFromJsonAsync<JsonElement>();
        var house = lists.EnumerateArray().First(l => l.GetProperty("name").GetString() == "Packing: House").GetProperty("id").GetString()!;
        Assert.Contains(lists.EnumerateArray(), l => l.GetProperty("name").GetString() == "Packing: Admin");
        var items = await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{house}/items");
        Assert.Equal("Passports", items[0].GetProperty("text").GetString());
        var passports = items[0].GetProperty("id").GetString();
        (await Client.PostAsJsonAsync($"/api/lists/{house}/items/{passports}/toggle", new { })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync($"/api/lists/{house}/items", new { text = "Dog to the kennels" })).EnsureSuccessStatusCode();

        var again = await (await Client.PostAsJsonAsync("/api/holiday/packing", new { })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(lists.GetArrayLength(), again.GetArrayLength());
        var next = await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{house}/items");
        Assert.All(next.EnumerateArray(), i => Assert.False(i.GetProperty("done").GetBoolean()));
        Assert.Contains(next.EnumerateArray(), i => i.GetProperty("text").GetString() == "Dog to the kennels");
    }

    [Fact]
    public void Things_read_off_a_receipt_are_checked()
    {
        var found = PhotoImport.ParseItems("""
            [{"name":"Semi-skimmed milk","quantity":2},{"name":"Bananas"},{"name":"semi-skimmed milk","quantity":1},{"name":""},{"quantity":3},{"name":"Bread","quantity":-1}]
            """)!;
        Assert.Equal([new FoundItem("Semi-skimmed milk", 3), new FoundItem("Bananas", 1), new FoundItem("Bread", 1)], found);
        Assert.Null(PhotoImport.ParseItems("no receipt here"));
    }

    [Fact]
    public async Task What_was_bought_goes_into_supplies_and_off_the_shopping_list()
    {
        var lists = await Client.GetFromJsonAsync<JsonElement>("/api/lists");
        var shopping = lists.EnumerateArray().FirstOrDefault(l => l.GetProperty("icon").GetString() == "🛒") is { ValueKind: JsonValueKind.Object } s
            ? s.GetProperty("id").GetString()!
            : (await (await Client.PostAsJsonAsync("/api/lists", new { name = "Shopping", icon = "🛒" })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        (await Client.PostAsJsonAsync($"/api/lists/{shopping}/items", new { text = "Baked beans" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync($"/api/lists/{shopping}/items", new { text = "Kitchen foil" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync($"/api/lists/{shopping}/items", new { text = "Bean sprouts" })).EnsureSuccessStatusCode();

        var done = await (await Client.PostAsJsonAsync("/api/inventory/shopped", new { items = new[] { new { name = "Baked beans", quantity = 4 } } })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, done.GetProperty("added").GetInt32());
        Assert.Equal(1, done.GetProperty("ticked").GetInt32());
        var left = await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{shopping}/items");
        Assert.DoesNotContain(left.EnumerateArray(), i => i.GetProperty("text").GetString() == "Baked beans");
        Assert.Contains(left.EnumerateArray(), i => i.GetProperty("text").GetString() == "Kitchen foil");
        Assert.Contains(left.EnumerateArray(), i => i.GetProperty("text").GetString() == "Bean sprouts");
        var stock = await Client.GetFromJsonAsync<JsonElement>("/api/inventory");
        Assert.Contains(stock.GetProperty("items").EnumerateArray(), i => i.GetProperty("item").GetProperty("name").GetString() == "Baked beans");
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/inventory/shopped", new { items = Array.Empty<object>() })).StatusCode);
    }

    [Fact]
    public async Task A_barcode_is_read_and_looked_up()
    {
        var import = agent.Services.GetRequiredService<PhotoImport>();
        agent.Commands.Respond = args => args.Count == 3 && args[0] == "--quiet" ? new CommandResult(0, "5000112637922\n", "") : new CommandResult(0, "", "");
        agent.Feeds.Responses["https://world.openfoodfacts.org/api/v2/product/5000112637922.json?fields=product_name,product_name_en,generic_name,quantity,packaging_tags"] =
            (HttpStatusCode.OK, """{"product":{"product_name":"Cola","quantity":"1.5 L","packaging_tags":["en:plastic","en:pet-bottle"]}}""");
        try
        {
            Assert.Equal(new FoundItem("Cola", 1, 1500, "ml", "5000112637922", "bottles"), await import.BarcodeAsync([1, 2, 3], CancellationToken.None));
            agent.Commands.Respond = _ => new CommandResult(0, "", "");
            await Assert.ThrowsAnyAsync<Exception>(() => import.BarcodeAsync([1, 2, 3], CancellationToken.None));
            // Held up to the tablet's camera: no barcode in a frame yet, then a code the browser read itself.
            Assert.Equal(HttpStatusCode.NoContent, (await Client.PostAsync("/api/barcode/scan", new ByteArrayContent([1, 2, 3]))).StatusCode);
            var looked = await Client.GetFromJsonAsync<JsonElement>("/api/barcode/5000112637922");
            Assert.Equal("Cola", looked.GetProperty("name").GetString());
            Assert.Equal(HttpStatusCode.BadRequest, (await Client.GetAsync("/api/barcode/not-a-code")).StatusCode);
        }
        finally { agent.Commands.Respond = _ => new CommandResult(0, "", ""); }
    }

    [Theory]
    [InlineData("6 Deep Filled Mince Pies", "360g = 6 x 60g", "Deep Filled Mince Pies", 6, null)]
    [InlineData("6 Deep Filled Mince Pies", null, "Deep Filled Mince Pies", 6, null)]
    [InlineData("12 free range British eggs", "12", "Free range British eggs", 12, null)]
    [InlineData("10 Large Eggs", "10 large eggs", "Large Eggs", 10, null)]
    [InlineData("Free range British eggs", "12 x 55g", "Free range British eggs", 12, null)]
    [InlineData("Baked Beans 4 Pack", "4 x 415g", "Baked Beans", 4, null)]
    [InlineData("Baked Beans 4 x 415g", null, "Baked Beans", 4, null)]
    [InlineData("Yoghurts (pack of 6)", "720 g", "Yoghurts", 6, null)]
    [InlineData("Cola", "330 ml x 24", "Cola", 24, null)]
    [InlineData("Baked Beans 415g", "415 g", "Baked Beans", 415, "g")]
    [InlineData("Baked Beans, 415g", null, "Baked Beans", 415, "g")]
    [InlineData("Oats", "1 x 1.5 kg", "Oats", 1500, "g")]
    [InlineData("Milk", "4 pints", "Milk", null, null)]
    [InlineData("7 Up", "330ml", "7 Up", 330, "ml")]
    [InlineData("3 Cheese Crisps", "150 g", "3 Cheese Crisps", 150, "g")]
    [InlineData("4 Cheese Pizza", "350 g", "4 Cheese Pizza", 350, "g")]
    [InlineData("2 in 1 Tablets", null, "2 in 1 Tablets", null, null)]
    [InlineData("Vitamin B12", null, "Vitamin B12", null, null)]
    [InlineData("6", "6", "6", 6, null)]
    public void How_many_are_in_a_pack_is_kept_out_of_its_name(string name, string? quantity, string tidy, int? size, string? unit) =>
        Assert.Equal((tidy, (double?)size, unit), PhotoImport.Contents(name, quantity));

    [Fact]
    public async Task A_box_of_six_is_one_box_with_six_in_it()
    {
        agent.Feeds.Responses["https://world.openfoodfacts.org/api/v2/product/5000221604846.json?fields=product_name,product_name_en,generic_name,quantity,packaging_tags"] =
            (HttpStatusCode.OK, """{"product":{"product_name":"6 Deep Filled Mince Pies","quantity":"360g = 6 x 60g","packaging_tags":["en:card-box","en:foil-tray"]}}""");
        Assert.Equal(new FoundItem("Deep Filled Mince Pies", 1, 6, null, "5000221604846", "boxes"), await agent.Services.GetRequiredService<PhotoImport>().LookUpAsync("5000221604846", CancellationToken.None));
    }

    [Fact]
    public void Events_read_from_a_photo_are_checked()
    {
        var found = PhotoImport.Parse("""
            Here you go:
            [{"title":"Year 3 trip","date":"2027-03-04","start":"9:15","end":"15:00","location":"Zoo","notes":"Packed lunch"},
             {"title":"Inset day","date":"2027-03-05","start":null,"end":"10:00"},
             {"title":"No date"},
             {"title":"Bad date","date":"4th March"},
             {"title":"Bad time","date":"2027-03-06","start":"25:00"}]
            """)!;
        Assert.Equal(3, found.Count);
        Assert.Equal(new FoundEvent("Year 3 trip", "2027-03-04", "09:15", "15:00", "Zoo", "Packed lunch"), found[0]);
        Assert.Equal(new FoundEvent("Inset day", "2027-03-05", null, null, null, null), found[1]); // no start, so no end
        Assert.Null(found[2].Start);
        Assert.Null(PhotoImport.Parse("Sorry, I can't see any events."));
        Assert.Empty(PhotoImport.Parse("[]")!);
    }

    [Fact]
    public async Task A_phone_sends_a_photo_once_with_its_code()
    {
        var import = agent.Services.GetRequiredService<PhotoImport>();
        var (code, _) = import.Start();
        using var phone = new HttpClient { BaseAddress = Client.BaseAddress };
        Assert.Contains("Events from a photo", await phone.GetStringAsync($"/dots/phone/{code}"));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await phone.PostAsync($"/dots/phone/{code}", new StringContent("hello"))).StatusCode);
        var photo = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xD9]);
        photo.Headers.ContentType = new("image/jpeg");
        Assert.Equal(HttpStatusCode.OK, (await phone.PostAsync($"/dots/phone/{code}", photo)).StatusCode);
        var again = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xD9]);
        again.Headers.ContentType = new("image/jpeg");
        Assert.Equal(HttpStatusCode.Gone, (await phone.PostAsync($"/dots/phone/{code}", again)).StatusCode);
        Assert.Equal(HttpStatusCode.Gone, (await phone.PostAsync("/dots/phone/nonsense", again)).StatusCode);

        // No AI connected: it says so.
        JsonElement state = default;
        for (var i = 0; i < 50; i++)
        {
            state = await Client.GetFromJsonAsync<JsonElement>($"/api/import/photo/{code}");
            if (state.GetProperty("state").GetString() is "failed" or "ready") break;
            await Task.Delay(100);
        }
        Assert.Equal("failed", state.GetProperty("state").GetString());
        Assert.Contains("Local AI", state.GetProperty("error").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/import/photo/nonsense")).StatusCode);
    }

    [Fact]
    public async Task The_change_feed_answers_when_something_changes()
    {
        var now = await Client.GetFromJsonAsync<JsonElement>("/api/changes");
        string Query(JsonElement c) => $"show={c.GetProperty("show")}&presses={c.GetProperty("presses")}&sound={c.GetProperty("sound").GetProperty("presses")}&data={c.GetProperty("data")}";
        var waiting = Client.GetFromJsonAsync<JsonElement>($"/api/changes?{Query(now)}");
        await Task.Delay(300);
        Assert.False(waiting.IsCompleted);
        (await Client.PostAsJsonAsync("/api/records/note", new { title = "Milk" })).EnsureSuccessStatusCode();
        var changed = await waiting.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.True(changed.GetProperty("data").GetInt64() > now.GetProperty("data").GetInt64());

        // The screen saying it's still there isn't a change.
        var quiet = Client.GetFromJsonAsync<JsonElement>($"/api/changes?{Query(changed)}");
        await Client.PostAsJsonAsync("/api/screen", new { locked = true });
        await Task.Delay(300);
        Assert.False(quiet.IsCompleted);
    }
}
