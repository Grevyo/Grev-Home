using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Organiser;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>Search, drawings and recordings, the whiteboard and how everyone feels.</summary>
public sealed class SearchTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private string sam = "", mia = "";

    public async Task InitializeAsync()
    {
        var store = agent.Services.GetRequiredService<HomeStore>();
        if (store.GetMembers().Count == 0)
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Sam", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
            store.AddMember("Mia", "#FF5C7A", null, "child");
        }
        sam = store.GetMembers().Single(m => m.Name == "Sam").GrevId;
        mia = store.GetMembers().Single(m => m.Name == "Mia").GrevId;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private FamilyRecord Record(string kind, string title, string? by = null, params (string, string)[] extra) =>
        agent.Services.GetRequiredService<RecordsService>().Save(new FamilyRecord("", kind, title, null, null, "none", null, by, false, false, extra.ToDictionary(x => x.Item1, x => x.Item2), default, default));

    [Fact]
    public void Finds_things_by_any_word_in_them()
    {
        var organiser = agent.Services.GetRequiredService<OrganiserService>();
        var list = organiser.AddList("Camping", "⛺");
        organiser.AddItem(list.Id, "Crème fraîche", null);
        Record("contact", "Smile Dentist");
        var search = agent.Services.GetRequiredService<SearchService>();

        var item = Assert.Single(search.Find("creme", null, DateTime.Now));
        Assert.Equal(("Lists", "organiser/lists:" + list.Id), (item.Group, item.Go));
        Assert.Equal("records/contact", Assert.Single(search.Find("dentist smile", null, DateTime.Now)).Go);
        Assert.Empty(search.Find("dentist camping", null, DateTime.Now));
        Assert.Empty(search.Find("  ", null, DateTime.Now));
    }

    [Fact]
    public void Never_finds_somebody_elses_message_a_private_list_or_a_bill()
    {
        Record("note", "Zebra surprise", sam, ("to", mia));
        Record("bill", "Zebra insurance");
        Record("medicine", "Zebra tablets");
        agent.Services.GetRequiredService<OrganiserService>().AddList("Zebra presents", "🎁", sam);
        var search = agent.Services.GetRequiredService<SearchService>();

        Assert.Empty(search.Find("zebra", null, DateTime.Now));
        Assert.Equal("Notes", Assert.Single(search.Find("zebra", mia, DateTime.Now)).Group);
        Assert.Equal(["Lists", "Notes"], search.Find("zebra", sam, DateTime.Now).Select(h => h.Group).Order());
    }

    [Fact]
    public async Task Keeps_drawings_recordings_and_the_whiteboard()
    {
        static ByteArrayContent Body(string type, params byte[] bytes) { var c = new ByteArrayContent(bytes); c.Headers.ContentType = MediaTypeHeaderValue.Parse(type); return c; }
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await Client.PostAsync("/api/notes/media", Body("text/html", 1))).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await Client.PostAsync("/api/notes/media", Body("image/png", new byte[NoteMediaService.MostBytes + 1]))).StatusCode);
        var saved = await Client.PostAsync("/api/notes/media", Body("audio/webm;codecs=opus", 1, 2, 3));
        var id = (await saved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        var back = await Client.GetAsync($"/api/notes/media/{id}");
        Assert.Equal("audio/webm", back.Content.Headers.ContentType!.MediaType);
        Assert.Equal([1, 2, 3], await back.Content.ReadAsByteArrayAsync());
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/notes/media/board")).StatusCode);

        (await Client.PutAsJsonAsync("/api/board", new { strokes = new[] { new { c = "#111", w = 4, p = new[] { 1, 2 } } } })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/board", new { strokes = "no" })).StatusCode);
        Assert.Equal(1, (await Client.GetFromJsonAsync<JsonElement>("/api/board")).GetProperty("strokes").GetArrayLength());
    }

    [Fact]
    public async Task Only_grown_ups_see_how_the_children_feel()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/feelings", new { memberId = mia, mood = "hungry" })).StatusCode);
        (await Client.PostAsJsonAsync("/api/feelings", new { memberId = mia, mood = "sad" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/feelings", new { memberId = mia, mood = "worried", note = "Spelling test" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/feelings", new { memberId = sam, mood = "tired" })).EnsureSuccessStatusCode();
        var feelings = agent.Services.GetRequiredService<FeelingsService>();
        var today = DateOnly.FromDateTime(DateTime.Now);

        Assert.Equal(("worried", "Spelling test"), feelings.For(sam, today, 7).Seen.Where(f => f.MemberId == mia).Select(f => (f.Mood, f.Note!)).Single());
        Assert.DoesNotContain(feelings.For(mia, today, 7).Seen, f => f.MemberId == sam);
        var nobody = feelings.For(null, today, 7);
        Assert.Empty(nobody.Seen);
        Assert.Contains(mia, nobody.Said);
    }
}
