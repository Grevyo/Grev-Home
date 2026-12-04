using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Kitchen;

namespace GrevOS.Agent.Tests;

public sealed class MealShoppingTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    [Theory]
    [InlineData("2 tins of chopped tomatoes", "Chopped tomatoes")]
    [InlineData("500g beef mince", "Beef mince")]
    [InlineData("1 large onion, chopped", "Onion")]
    [InlineData("- Spaghetti", "Spaghetti")]
    [InlineData("3 cloves garlic", "Garlic")]
    [InlineData("2 x 400g tins chopped tomatoes", "Chopped tomatoes")]
    [InlineData("900g/2lb beef mince", "Beef mince")]
    [InlineData("350g / 12oz Fresh Lasagne Sheets", "Fresh Lasagne Sheets")]
    [InlineData("1x 690g/1.5lb jar of Tomato Passata (Pureed Tomatoes in US)", "Tomato Passata")]
    [InlineData("1 tbsp oil (whichever you have in - vegetable, rapeseed)", "Oil")]
    [InlineData("½ tsp freshly ground black pepper, or to taste", "Black pepper")]
    [InlineData("Apples", "Apples")]
    public void Ingredient_names_lose_their_amounts(string line, string name) => Assert.Equal(name, Ingredients.Name(line));

    [Theory]
    [InlineData("2 tins of chopped tomatoes", "tins", 2)]
    [InlineData("500g beef mince", "g", 500)]
    [InlineData("50g butter", "", 0)]
    [InlineData("1/2 onion", "", 0)]
    [InlineData("Spaghetti", "packs", 0)]
    [InlineData("2 eggs", "g", 0)]
    [InlineData("0.5kg mince", "g", 500)]
    [InlineData("2 tbsp olive oil", "ml", 30)]
    [InlineData("2 garlic cloves", "", 0)]
    public void How_much_a_recipe_uses(string line, string unit, double amount) => Assert.Equal(amount, Ingredients.Amount(line, unit));

    [Theory]
    [InlineData("Semi-skimmed milk", "Milk")]
    [InlineData("Coconut milk", null)]
    [InlineData("Chicken stock", null)]
    [InlineData("Chicken breasts", "Chicken")]
    [InlineData("Chopped tomatoes", "Tinned tomatoes")]
    [InlineData("Oil", null)] // not toilet roll
    [InlineData("Minced beef", "Beef mince")]
    [InlineData("Wipes", null)]
    public void Ingredients_are_found_in_home_supplies(string name, string? item)
    {
        StockItem Made(string n, string location) => new(n, n, location, 1, "", null, null, null, null, null, null, default);
        Assert.Equal(item, Ingredients.Find(name, [Made("Milk", "fridge"), Made("Chicken", "fridge"), Made("Tinned tomatoes", "cupboard"), Made("Toilet roll", "toiletries"), Made("Baby wipes", "baby"), Made("Beef mince", "freezer")])?.Name);
    }

    [Fact]
    public async Task Different_kinds_of_the_same_thing_stay_apart()
    {
        await Client.PostAsJsonAsync("/api/inventory/several", new { text = "Squash" });
        await Client.PostAsJsonAsync("/api/inventory/several", new { text = "Orange squash, Lemon squash, Orange squash" });
        var stock = (await Client.GetFromJsonAsync<JsonElement>("/api/inventory")).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("item"))
            .ToDictionary(i => i.GetProperty("name").GetString()!, i => i.GetProperty("quantity").GetDouble());
        Assert.Equal((1, 2, 1), (stock["Squash"], stock["Orange squash"], stock["Lemon squash"]));
    }

    [Fact]
    public async Task Packs_are_counted_by_what_is_in_them()
    {
        var item = await (await Client.PostAsJsonAsync("/api/inventory", new { name = "Plasters", location = "medicine", quantity = 24, packSize = 12, pack = "packs", min = 7, people = new[] { "GH-1", "GH-2" } }))
            .Content.ReadFromJsonAsync<JsonElement>();
        var id = item.GetProperty("id").GetString();
        async Task<JsonElement> Change(double change, string reason) =>
            await (await Client.PostAsJsonAsync($"/api/inventory/{id}/adjust", new { change, reason })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False((await Change(-16, "used")).GetProperty("addedToShopping").GetBoolean());
        Assert.True((await Change(-1, "used")).GetProperty("addedToShopping").GetBoolean()); // 7 left
        await Client.PostAsJsonAsync("/api/inventory/several", new { text = "Plasters" }); // another pack
        var now = (await Client.GetFromJsonAsync<JsonElement>("/api/inventory")).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("item")).Single(i => i.GetProperty("id").GetString() == id);
        Assert.Equal((19, 12, 2), (now.GetProperty("quantity").GetDouble(), now.GetProperty("packSize").GetDouble(), now.GetProperty("people").GetArrayLength()));
    }

    [Fact]
    public async Task Making_a_recipe_takes_what_it_used_and_shops_for_what_ran_out()
    {
        var added = await (await Client.PostAsJsonAsync("/api/inventory/several", new { text = "6 free range eggs, Streaky bacon\n3 tins of sweetcorn" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(["Free range eggs", "Streaky bacon", "Sweetcorn"], added.GetProperty("added").EnumerateArray().Select(a => a.GetString()));
        var recipe = await (await Client.PostAsJsonAsync("/api/records/recipe", new { title = "Big breakfast", body = "1 free range eggs\nStreaky bacon\n1 tin of sweetcorn\nHash browns\n1 free range eggs" })).Content.ReadFromJsonAsync<JsonElement>();
        var made = (await Client.GetFromJsonAsync<JsonElement>($"/api/meals/made/{recipe.GetProperty("id").GetString()}")).EnumerateArray().ToList();
        Assert.Equal([4, 1, 2, 0], made.Select(i => i.GetProperty("left").GetDouble()));
        string? Id(int i) => made[i].GetProperty("itemId").GetString();
        Assert.Null(Id(3));

        var result = await (await Client.PostAsJsonAsync("/api/meals/made", new
        {
            left = new[] { new { itemId = Id(0), left = 4 }, new { itemId = Id(1), left = 0 }, new { itemId = Id(2), left = 2 } },
            gone = new[] { "Hash browns" },
        })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(["Streaky bacon", "Hash browns"], result.GetProperty("added").EnumerateArray().Select(a => a.GetString()));
        var stock = (await Client.GetFromJsonAsync<JsonElement>("/api/inventory")).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("item"))
            .ToDictionary(i => i.GetProperty("name").GetString()!, i => i.GetProperty("quantity").GetDouble());
        Assert.Equal((4, 0, 2), (stock["Free range eggs"], stock["Streaky bacon"], stock["Sweetcorn"]));
    }

    [Fact]
    public async Task A_planned_meal_puts_its_recipe_on_the_shopping_list_except_what_the_house_has()
    {
        var recipe = await Client.PostAsJsonAsync("/api/records/recipe", new
        {
            title = "Spag bol",
            body = "Ingredients:\n500g beef mince\n1 large onion, chopped\n2 tins of chopped tomatoes\nSpaghetti",
            extra = new Dictionary<string, string> { ["serves"] = "4", ["method"] = "Brown the mince. Add the onion and tomatoes. Simmer for 30 minutes." },
        });
        recipe.EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/inventory", new { name = "Spaghetti", location = "cupboard", quantity = 2, unit = "packs" })).EnsureSuccessStatusCode();
        var monday = DateOnly.FromDateTime(DateTime.Today).ToString("yyyy-MM-dd");
        (await Client.PutAsJsonAsync("/api/meals", new { day = monday, slot = "dinner", text = "Spag bol" })).EnsureSuccessStatusCode();
        (await Client.PutAsJsonAsync("/api/meals", new { day = monday, slot = "lunch", text = "Beans on toast" })).EnsureSuccessStatusCode();

        var plan = (await Client.GetFromJsonAsync<JsonElement>($"/api/meals/plan?from={monday}&days=1")).GetProperty("meals");
        Assert.Equal(("Beans on toast", 0), (plan[0].GetProperty("text").GetString(), plan[0].GetProperty("needs").GetArrayLength()));
        var missing = plan[1].GetProperty("needs").EnumerateArray().Where(n => n.GetProperty("state").GetString() != "have").Select(n => n.GetProperty("line").GetString()).ToArray();
        var result = await (await Client.PostAsJsonAsync("/api/meals/need", new { lines = missing })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(["Beef mince", "Onion", "Chopped tomatoes"], result.GetProperty("added").EnumerateArray().Select(e => e.GetString()));

        // Tick two and put them away: they go into home supplies and off the list.
        var lists = await Client.GetFromJsonAsync<JsonElement>("/api/lists");
        var shopping = lists.EnumerateArray().First(l => l.GetProperty("name").GetString()!.Contains("Shop", StringComparison.OrdinalIgnoreCase)).GetProperty("id").GetString();
        var items = await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{shopping}/items");
        foreach (var item in items.EnumerateArray().Where(i => i.GetProperty("text").GetString() is "Onion" or "Beef mince"))
            await Client.PostAsJsonAsync($"/api/lists/{shopping}/items/{item.GetProperty("id").GetString()}/toggle", new { memberId = (string?)null });
        var put = await (await Client.PostAsJsonAsync($"/api/lists/{shopping}/put-away", new { memberId = (string?)null })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(2, put.GetProperty("put").GetArrayLength());
        var stock = await Client.GetFromJsonAsync<JsonElement>("/api/inventory");
        var names = stock.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("item").GetProperty("name").GetString()).ToList();
        Assert.Contains("Onion", names);
        Assert.Contains("Beef mince", names);
        items = await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{shopping}/items");
        Assert.DoesNotContain(items.EnumerateArray(), i => i.GetProperty("text").GetString() == "Onion");
    }
}

public sealed class BinDayTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task Fortnightly_bins_come_round_and_Grev_says_which_go_out()
    {
        var client = agent.Client;
        var today = DateOnly.FromDateTime(DateTime.Now);
        var none = await (await client.PostAsJsonAsync("/api/command", new { text = "which bins go out?" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("don't know", none.GetProperty("reply").GetString());

        var tomorrow = today.AddDays(1);
        (await client.PostAsJsonAsync("/api/records/bin", new { title = "Recycling", date = tomorrow.AddDays(-28).ToString("yyyy-MM-dd"), repeat = "fortnightly", extra = new Dictionary<string, string> { ["colour"] = "#2F6FED" } })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/records/bin", new { title = "Garden waste", date = tomorrow.AddDays(7).ToString("yyyy-MM-dd"), repeat = "fortnightly" })).EnsureSuccessStatusCode();
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/records/bin", new { title = "No date", repeat = "weekly" })).StatusCode);

        var next = await client.GetFromJsonAsync<JsonElement>("/api/bins/next");
        Assert.Equal(1, next.GetProperty("daysAway").GetInt32());
        Assert.Equal("Recycling", next.GetProperty("bins")[0].GetProperty("title").GetString());

        var reply = await (await client.PostAsJsonAsync("/api/command", new { text = "Which bins go out?" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Recycling is collected tomorrow, so they go out tonight.", reply.GetProperty("reply").GetString());
        // Bin bags are shopping, not bin day.
        var bags = await (await client.PostAsJsonAsync("/api/command", new { text = "we need bin bags" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("shopping list", bags.GetProperty("reply").GetString());
    }
}

public sealed class ReminderTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task A_reminder_needs_a_day_and_a_time()
    {
        var client = agent.Client;
        var today = DateOnly.FromDateTime(DateTime.Now).ToString("yyyy-MM-dd");
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/records/reminder", new { title = "Dentist", date = today })).StatusCode);
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/records/reminder", new { title = "Dentist", date = today, extra = new Dictionary<string, string> { ["time"] = "25:00" } })).StatusCode);
        var ok = await client.PostAsJsonAsync("/api/records/reminder", new { title = "Call the dentist", date = today, repeat = "weekly", extra = new Dictionary<string, string> { ["time"] = "15:00" } });
        Assert.Equal(System.Net.HttpStatusCode.OK, ok.StatusCode);
        var list = await client.GetFromJsonAsync<JsonElement>("/api/records/reminder");
        Assert.Equal(today, list.GetProperty("records")[0].GetProperty("due").GetString());
    }
}

public sealed class MealIdeasTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task Ideas_put_recipes_that_use_up_food_first_and_the_week_fills_with_recipes()
    {
        var client = agent.Client;
        var today = DateOnly.FromDateTime(DateTime.Now);
        (await client.PostAsJsonAsync("/api/records/recipe", new { title = "Omelette", body = "3 eggs\nCheese\nMilk" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/records/recipe", new { title = "Fish pie", body = "Cod\nPotatoes\nMilk" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/inventory", new { name = "Eggs", location = "fridge", quantity = 6, unit = "", expires = today.AddDays(1).ToString("yyyy-MM-dd"), expiryKind = "best-before" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/inventory", new { name = "Milk", location = "fridge", quantity = 2, unit = "pints" })).EnsureSuccessStatusCode();

        var ideas = await client.GetFromJsonAsync<JsonElement>("/api/meals/ideas");
        Assert.Equal("Omelette", ideas[0].GetProperty("title").GetString());
        Assert.Equal("Eggs", ideas[0].GetProperty("usesUp")[0].GetString());
        Assert.Equal(["Cheese"], ideas[0].GetProperty("missing").EnumerateArray().Select(e => e.GetString()!).ToArray());

        var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7)).ToString("yyyy-MM-dd");
        (await client.PutAsJsonAsync("/api/meals", new { day = monday, slot = "dinner", text = "Takeaway" })).EnsureSuccessStatusCode();
        var fill = await (await client.PostAsJsonAsync("/api/meals/fill", new { from = monday, slot = "dinner" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(6, fill.GetProperty("added").GetArrayLength());
        var meals = await client.GetFromJsonAsync<JsonElement>($"/api/meals?from={monday}&days=7");
        Assert.Contains(meals.EnumerateArray(), m => m.GetProperty("text").GetString() == "Takeaway");
        Assert.All(meals.EnumerateArray().Where(m => m.GetProperty("text").GetString() != "Takeaway"), m => Assert.Contains(m.GetProperty("text").GetString(), new[] { "Omelette", "Fish pie" }));
    }
}

public sealed class MealPlanTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private static string Day(int ahead) => DateOnly.FromDateTime(DateTime.Now).AddDays(ahead).ToString("yyyy-MM-dd");

    [Fact]
    public async Task Planned_meals_say_what_they_still_need()
    {
        var client = agent.Client;
        foreach (var stock in new object[] { new { name = "Mince", location = "fridge", quantity = 700, unit = "g" }, new { name = "Butter", location = "fridge", quantity = 1, min = 1 }, new { name = "Cheese", location = "fridge", quantity = 0 } })
            (await client.PostAsJsonAsync("/api/inventory", stock)).EnsureSuccessStatusCode();
        var recipe = await (await client.PostAsJsonAsync("/api/records/recipe", new { title = "Cottage pie", body = "500g mince\nButter\n100g cheese\nPotatoes\nSalt and pepper" })).Content.ReadFromJsonAsync<JsonElement>();
        foreach (var ahead in new[] { 0, 1 }) (await client.PutAsJsonAsync("/api/meals", new { day = Day(ahead), slot = "dinner", text = "Cottage pie" })).EnsureSuccessStatusCode();

        async Task<List<string>> States(int meal)
        {
            var plan = await client.GetFromJsonAsync<JsonElement>($"/api/meals/plan?from={Day(0)}&days=3");
            return plan.GetProperty("meals")[meal].GetProperty("needs").EnumerateArray().Select(n => n.GetProperty("state").GetString()!).ToList();
        }
        Assert.Equal(["have", "low", "out", "unknown", "have"], await States(0));
        Assert.Equal(["short", "low", "out", "unknown", "have"], await States(1)); // the first has used 500g

        (await client.PostAsJsonAsync("/api/meals/got", new { lines = new[] { "100g cheese", "Potatoes" } })).EnsureSuccessStatusCode();
        var needed = await (await client.PostAsJsonAsync("/api/meals/need", new { lines = new[] { "500g mince" } })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Mince", needed.GetProperty("added")[0].GetString());
        Assert.Equal(["have", "low", "have", "have", "have"], await States(0));

        // Cooked, so tomorrow's can have it all; and it keeps its recipe when that's renamed.
        (await client.PostAsJsonAsync("/api/meals/made", new { left = Array.Empty<object>(), gone = Array.Empty<string>(), day = Day(0), slot = "dinner" })).EnsureSuccessStatusCode();
        (await client.PutAsJsonAsync($"/api/records/item/{recipe.GetProperty("id").GetString()}", new { title = "Nan's pie", body = "500g mince" })).EnsureSuccessStatusCode();
        Assert.Empty(await States(0));
        Assert.Equal(["have"], await States(1));
    }

    [Fact]
    public async Task Recipes_come_from_web_pages()
    {
        const string page = """
            <script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":["Recipe"],"name":"Mac &amp;amp; cheese","recipeYield":["4","4 people"],"prepTime":"PT10M","cookTime":"PT1H","image":[{"url":"https://food.test/mac.jpg"}],
            "recipeIngredient":["300g macaroni ((dried))","100g cheese"],"recipeInstructions":[{"@type":"HowToSection","itemListElement":[{"@type":"HowToStep","text":"Boil the <b>pasta</b>."},{"@type":"HowToStep","text":"Add the
            cheese."}]}]}]}</script>
            """;
        agent.Feeds.Responses["https://food.test/mac"] = (System.Net.HttpStatusCode.OK, page);
        agent.Feeds.Responses["https://food.test/none"] = (System.Net.HttpStatusCode.OK, "<p>Hello</p>");
        var r = await agent.Client.GetFromJsonAsync<JsonElement>("/api/recipes/read?url=food.test/mac");
        Assert.Equal(("Mac & cheese", "4", "1 hr 10 min", "https://food.test/mac.jpg"), (r.GetProperty("title").GetString(), r.GetProperty("serves").GetString(), r.GetProperty("time").GetString(), r.GetProperty("photo").GetString()));
        Assert.Equal(["300g macaroni (dried)", "100g cheese"], r.GetProperty("ingredients").EnumerateArray().Select(i => i.GetString()));
        Assert.Equal(["Boil the pasta.", "Add the cheese."], r.GetProperty("steps").EnumerateArray().Select(i => i.GetString()));
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await agent.Client.GetAsync("/api/recipes/read?url=https://food.test/none")).StatusCode);
    }
}
