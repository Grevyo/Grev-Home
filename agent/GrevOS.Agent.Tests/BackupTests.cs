using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Data;
using GrevOS.Agent.Organiser;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Tests;

public sealed class BackupTests : IDisposable
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 1, 4, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    private readonly AgentOptions _options = new() { DataDirectory = Path.Combine(Path.GetTempPath(), "grevos-backup-tests-" + Guid.NewGuid().ToString("N")) };
    private readonly Clock _clock = new();
    private BackupService Backups => new(_options, _clock);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try { Directory.Delete(_options.DataDirectory, recursive: true); } catch (IOException) { }
    }

    private OrganiserService Lists() { _ = new HomeStore(_options); return new OrganiserService(_options); }

    [Fact]
    public void One_is_made_each_night_and_a_week_is_kept()
    {
        Lists();
        Assert.True(Backups.MakeNightly());
        Assert.False(Backups.MakeNightly()); // today's is made
        Backups.Make(byHand: true);
        _clock.Now = _clock.Now.AddDays(1).AddHours(-2);
        Assert.False(Backups.MakeNightly()); // 2am
        for (var night = 0; night < 9; night++)
        {
            _clock.Now = _clock.Now.AddDays(1).AddHours(night == 0 ? 2 : 0);
            Assert.True(Backups.MakeNightly());
        }
        var kept = Backups.List();
        Assert.Equal(7, kept.Count(b => !b.ByHand));
        Assert.Single(kept, b => b.ByHand); // a nightly one never pushes out one that was asked for
        Assert.Equal(_clock.Now.Date, kept[0].At.Date);
        Assert.All(kept, b => Assert.True(b.Bytes > 0));
    }

    [Fact]
    public void Putting_one_back_brings_back_what_was_there_and_can_be_undone()
    {
        var lists = Lists();
        var notes = Directory.CreateDirectory(Path.Combine(_options.DataDirectory, "notes")).FullName;
        File.WriteAllText(Path.Combine(notes, "board.json"), "before");
        var party = lists.AddList("Party", "🎉");
        lists.AddItem(party.Id, "Balloons", null);
        var backup = Backups.Make(byHand: true);

        lists.RemoveList(party.Id);
        File.WriteAllText(Path.Combine(notes, "board.json"), "after");
        _clock.Now = _clock.Now.AddHours(1);
        Assert.False(Backups.Stage("../../etc"));
        Assert.False(Backups.Stage("20200101-000000"));
        Assert.True(Backups.Stage(backup.Id));
        Assert.DoesNotContain(lists.GetLists(), l => l.Name == "Party"); // not until it starts again

        SqliteConnection.ClearAllPools();
        Assert.True(BackupService.FinishRestore(_options));
        Assert.False(BackupService.FinishRestore(_options)); // once
        lists = Lists();
        Assert.Equal("Balloons", Assert.Single(lists.GetItems(lists.GetLists().First(l => l.Name == "Party").Id)).Text);
        Assert.Equal("before", File.ReadAllText(Path.Combine(notes, "board.json")));

        // How things were just before is kept too.
        Assert.True(Backups.Stage(Backups.List()[0].Id));
        SqliteConnection.ClearAllPools();
        BackupService.FinishRestore(_options);
        Assert.DoesNotContain(Lists().GetLists(), l => l.Name == "Party");
        Assert.Equal("after", File.ReadAllText(Path.Combine(notes, "board.json")));
    }

    [Fact]
    public void A_damaged_one_is_refused()
    {
        var lists = Lists();
        lists.AddList("Party", "🎉");
        var backup = Backups.Make(byHand: true);
        File.WriteAllText(Path.Combine(_options.DataDirectory, "backups", backup.Id, "grevos.db"), "not a database, and long enough to look like one");
        Assert.Throws<InvalidOperationException>(() => Backups.Stage(backup.Id));
        SqliteConnection.ClearAllPools();
        Assert.False(BackupService.FinishRestore(_options));
        Assert.Contains(Lists().GetLists(), l => l.Name == "Party");
    }
}

public sealed class BackupApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task Putting_one_back_needs_an_admins_pin()
    {
        (await agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
        var made = await (await agent.Client.PostAsync("/api/backups", null)).Content.ReadFromJsonAsync<JsonElement>();
        var id = made.GetProperty("id").GetString();
        var listed = await agent.Client.GetFromJsonAsync<JsonElement>("/api/backups");
        Assert.Equal(id, listed[0].GetProperty("id").GetString());
        Assert.True(listed[0].GetProperty("byHand").GetBoolean());

        var admin = (await agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString();
        Assert.Equal(HttpStatusCode.Forbidden, (await agent.Client.PostAsJsonAsync($"/api/backups/{id}/restore", new { adminGrevId = admin, adminPin = "9999" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await agent.Client.PostAsJsonAsync("/api/backups/nonsense/restore", new { adminGrevId = admin, adminPin = "1234" })).StatusCode);
    }

    [Fact]
    public async Task Stopping_doesnt_wait_for_an_open_page()
    {
        var own = new AgentFixture();
        await own.InitializeAsync();
        var seen = await own.Client.GetFromJsonAsync<JsonElement>("/api/changes");
        long At(string name) => seen.GetProperty(name).GetInt64();
        var waiting = own.Client.GetAsync($"/api/changes?show={At("show")}&presses={At("presses")}&sound={seen.GetProperty("sound").GetProperty("presses").GetInt64()}&data={At("data")}");
        await Task.Delay(300);
        Assert.False(waiting.IsCompleted);
        own.Services.GetRequiredService<IHostApplicationLifetime>().StopApplication();
        await waiting.WaitAsync(TimeSpan.FromSeconds(10));
        await own.DisposeAsync();
    }
}
