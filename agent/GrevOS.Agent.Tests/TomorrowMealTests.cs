using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Kitchen;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>Dinner for tomorrow from what's in the house.</summary>
public sealed class TomorrowMealTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private const string Ai = "http://meals-ai.test/v1";

    public async Task InitializeAsync()
    {
        if ((await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("setupComplete").GetBoolean()) return;
        (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Sam", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
        foreach (var site in RecipeFinder.Sites.Keys) Search(site, "chicken fried rice", "[]");
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private void Search(string site, string words, string json) =>
        agent.Feeds.Responses[$"https://{site}/wp-json/wp/v2/posts?search={words}&per_page=12&orderby=relevance&_embed=wp:featuredmedia&_fields=title,link,_links.wp:featuredmedia,_embedded"] = (HttpStatusCode.OK, json);

    private static string Reply(string content) => JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content } } } });

    private async Task<JsonElement> Find(string? like = null)
    {
        (await Client.PostAsJsonAsync("/api/meals/tomorrow", new { like })).EnsureSuccessStatusCode();
        for (var i = 0; i < 100; i++)
        {
            var state = await Client.GetFromJsonAsync<JsonElement>("/api/meals/tomorrow");
            if (state.GetProperty("state").GetString() != "working") return state;
            await Task.Delay(50);
        }
        throw new TimeoutException();
    }

    [Fact]
    public async Task Ideas_come_from_what_is_in_and_the_ai_only_picks_real_recipes()
    {
        Assert.Contains("no food", (await Find()).GetProperty("note").GetString());

        (await Client.PostAsJsonAsync("/api/inventory/several", new { text = "Chicken breast, Rice, Eggs", location = "fridge" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/records/recipe", new { title = "Egg rice", body = "2 eggs\n200g rice" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/records/recipe", new { title = "Beef stew", body = "500g beef\n4 carrots" })).EnsureSuccessStatusCode();

        // No AI: the family's own meals that can be made, never one with nothing in the house.
        var plain = await Find();
        Assert.Equal("ready", plain.GetProperty("state").GetString());
        Assert.False(plain.GetProperty("byAi").GetBoolean());
        Assert.Equal(["Egg rice"], plain.GetProperty("ideas").EnumerateArray().Select(i => i.GetProperty("title").GetString()));

        // Past its use-by date, it isn't something they have.
        var stock = agent.Services.GetRequiredService<InventoryService>();
        var eggs = stock.List().Single(i => i.Name == "Eggs");
        stock.Save(eggs with { Expires = DateTime.Now.AddDays(-1).ToString("yyyy-MM-dd"), ExpiryKind = "use-by" }, null);
        var old = Assert.Single((await Find()).GetProperty("ideas").EnumerateArray());
        Assert.Equal(1, old.GetProperty("have").GetInt32());
        Assert.Single(old.GetProperty("missing").EnumerateArray());
        stock.Save(eggs, null);

        // With AI: it says what to look for, then picks from what was found.
        var admin = (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString();
        (await Client.PutAsJsonAsync("/api/ai", new { connection = new { type = "openai", url = Ai, model = "gm-home-1", name = "AI", shareHousehold = true, allowActions = true }, adminGrevId = admin, adminPin = "4321" })).EnsureSuccessStatusCode();
        Search("www.myfussyeater.com", "chicken fried rice", """[{"title":{"rendered":"Chicken fried rice"},"link":"https://www.myfussyeater.com/cfr"}]""");
        agent.Feeds.Responses["https://www.myfussyeater.com/cfr"] = (HttpStatusCode.OK, """<script type="application/ld+json">{"@type":"Recipe","name":"Chicken fried rice","totalTime":"PT25M","recipeIngredient":["300g chicken breast","200g rice","2 eggs","1 tbsp soy sauce"]}</script>""");
        agent.Feeds.Queued[Ai + "/chat/completions"] = new([Reply("""["chicken fried rice"]"""), Reply("""[{"n":9,"why":"made up"},{"n":2,"why":"You have nearly all of it","prep":"Cook the rice tonight"},{"n":1,"why":"Quick","prep":""}]""")]);
        var chosen = await Find("something quick");
        Assert.True(chosen.GetProperty("byAi").GetBoolean());
        var ideas = chosen.GetProperty("ideas").EnumerateArray().ToList();
        Assert.Equal(["Chicken fried rice", "Egg rice"], ideas.Select(i => i.GetProperty("title").GetString()));
        Assert.Equal("Cook the rice tonight", ideas[0].GetProperty("prep").GetString());
        Assert.Equal((3, 4, "https://www.myfussyeater.com/cfr"), (ideas[0].GetProperty("have").GetInt32(), ideas[0].GetProperty("of").GetInt32(), ideas[0].GetProperty("link").GetString()));
        Assert.Contains("something quick", agent.Feeds.Seen.Last(s => s.Url.StartsWith(Ai, StringComparison.Ordinal)).Body);

        // Chosen: it's said as planned.
        var tomorrow = chosen.GetProperty("day").GetString();
        (await Client.PutAsJsonAsync("/api/meals", new { day = tomorrow, slot = "dinner", text = "Egg rice" })).EnsureSuccessStatusCode();
        Assert.Equal("Egg rice", (await Client.GetFromJsonAsync<JsonElement>("/api/meals/tomorrow")).GetProperty("planned").GetProperty("text").GetString());
    }

    [Fact]
    public void Replies_that_are_not_what_was_asked_for_are_left_out()
    {
        Assert.Null(MealIdeasService.ParseSearches("I'd suggest a curry"));
        Assert.Equal(["fish pie"], MealIdeasService.ParseSearches("""Sure: ["fish pie", 3, "", "Fish Pie"]"""));
        Assert.Null(MealIdeasService.ParseChoice(null, 3));
        Assert.Equal([(1, null, "Soak the beans")], MealIdeasService.ParseChoice("""[{"n":"2","why":"","prep":"Soak the beans"},{"n":2},{"n":0},{"n":4},{"why":"none"}]""", 3));
    }

    [Theory]
    [InlineData("Strawberry Milkshake", false)]
    [InlineData("Cheesy Mashed Potatoes", false)]
    [InlineData("Easy Pizza Sauce", false)]
    [InlineData("Meatballs in Tomato Sauce", true)]
    [InlineData("Thai Fishcakes", true)]
    public void Puddings_drinks_and_sides_are_not_dinner(string title, bool dinner) => Assert.Equal(dinner, MealIdeasService.IsDinner(title));

    [Fact]
    public async Task The_time_is_saved()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/meals/tomorrow/time", new { on = true, time = "teatime" })).StatusCode);
        (await Client.PutAsJsonAsync("/api/meals/tomorrow/time", new { on = true, time = "20:30", announce = true })).EnsureSuccessStatusCode();
        Assert.Equal("20:30", (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("mealIdeas").GetProperty("time").GetString());
    }
}
