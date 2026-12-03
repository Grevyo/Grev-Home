using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Data;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.SmartHome;

/// <summary>
/// Keeps the family's shared lists (never private ones) the same here and in Home Assistant, so they can be used from
/// its phone app and by speaking to it. Lists pair up by name; one Home Assistant doesn't have is made there once.
/// Each side's changes since the last time are done on the other.
/// </summary>
public sealed class ListSync(SmartHomeService home, OrganiserService organiser, HomeStore store)
{
    private const string Key = "smarthome.lists";
    private const int Longest = 120; // longer items stay where they are
    private readonly SemaphoreSlim _gate = new(1, 1);

    /// <summary>What a list had on it when both sides last agreed: each item, and whether it was ticked.</summary>
    private sealed record Saved(string? Entity, Dictionary<string, bool> Items);

    private sealed record Remote(string Text, bool Done, List<(string Id, bool Done)> Copies);

    public async Task SyncAsync(CancellationToken ct)
    {
        if (!home.Connected) return;
        await _gate.WaitAsync(ct);
        try
        {
            var address = home.Url;
            if (await home.AskAsync("/api/states", null, ct) is not JsonArray states) return;
            var entities = states.OfType<JsonObject>().Where(s => Text(s, "entity_id").StartsWith("todo.", StringComparison.Ordinal))
                .Select(s => (Id: Text(s, "entity_id"), Name: Name(Text(s["attributes"], "friendly_name")), Ready: int.TryParse(Text(s, "state"), out _))).ToList();

            var before = Read(address);
            var after = new Dictionary<string, Saved>();
            foreach (var list in organiser.GetLists())
            {
                before.TryGetValue(list.Id, out var saved);
                var entity = entities.FirstOrDefault(e => e.Id == saved?.Entity);
                if (entity.Id is null) entity = entities.FirstOrDefault(e => e.Name == Name(list.Name));
                if (entity.Id is null || after.Values.Any(s => s.Entity == entity.Id))
                {
                    // Not there (any more): what was on it must not count as taken off if it comes back.
                    if (saved is null && entity.Id is null)
                    {
                        // While it's starting, its lists may only be missing for now.
                        if (Text(await home.AskAsync("/api/config", null, ct), "state") != "RUNNING") continue;
                        // Tried again if it failed, but not if it was refused (the account isn't an admin): asking over and
                        // over would count as failed sign-ins there.
                        try { await CreateAsync(list.Name, ct); }
                        catch (Exception ex) when (Failed(ex)) { continue; }
                    }
                    after[list.Id] = new Saved(null, []);
                    continue;
                }
                // Home Assistant may still be starting. An answer without the list is not an empty list.
                var items = entity.Ready ? await ItemsAsync(entity.Id, ct) : null;
                after[list.Id] = items is null ? saved ?? new Saved(null, [])
                    : new Saved(entity.Id, await MergeAsync(list.Id, entity.Id, items, saved?.Entity == entity.Id ? saved.Items : [], ct));
                Write(address, before, after); // each list as it's done, in case the next one fails
            }
            Write(address, [], after);
        }
        finally { _gate.Release(); }
    }

    private async Task<Dictionary<string, bool>> MergeAsync(string list, string entity, Dictionary<string, Remote> there, Dictionary<string, bool> before, CancellationToken ct)
    {
        var here = organiser.GetItems(list).Where(i => i.Text.Trim().Length <= Longest).GroupBy(i => Same(i.Text)).ToDictionary(g => g.Key, g => g.First());
        var agreed = new Dictionary<string, bool>();
        var changes = new List<(string Key, bool? Want)>();
        foreach (var key in here.Keys.Union(there.Keys).Union(before.Keys))
        {
            bool? h = here.TryGetValue(key, out var mine) ? mine.Done : null;
            bool? t = there.TryGetValue(key, out var theirs) ? theirs.Done : null;
            bool? b = before.TryGetValue(key, out var was) ? was : null;
            // Changed on one side: that's what is wanted. On both: keep it rather than lose it, and still to do rather than done.
            var want = h == t || t == b ? h : h == b ? t : h is null || t is null ? h ?? t : false;
            if (h != want)
            {
                if (want is null) organiser.RemoveItem(list, mine!.Id);
                else
                {
                    var item = mine ?? organiser.AddItem(list, theirs!.Text, null);
                    if (item.Done != want) organiser.ToggleItem(list, item.Id, null);
                }
            }
            if (t != want) changes.Add((key, want));
            else if (want is { } done) agreed[key] = done;
        }
        foreach (var (key, want) in changes)
        {
            // One that fails is tried again next time.
            var ok = await SendAsync(entity, here.GetValueOrDefault(key)?.Text ?? "", there.GetValueOrDefault(key), want, ct);
            if ((ok ? want : before.TryGetValue(key, out var was) ? was : null) is { } done) agreed[key] = done;
        }
        return agreed;
    }

    private async Task<bool> SendAsync(string entity, string text, Remote? there, bool? want, CancellationToken ct)
    {
        try
        {
            var ok = true;
            if (there is null)
            {
                ok = await Do("add_item", new() { ["item"] = text });
                if (ok && want == true) ok = await Do("update_item", new() { ["item"] = text, ["status"] = "completed" });
                return ok;
            }
            foreach (var copy in there.Copies.Where(c => c.Done != want))
                ok &= want is null ? await Do("remove_item", new() { ["item"] = copy.Id })
                    : await Do("update_item", new() { ["item"] = copy.Id, ["status"] = want.Value ? "completed" : "needs_action" });
            return ok;
        }
        catch (Exception ex) when (Failed(ex)) { return false; }

        async Task<bool> Do(string service, JsonObject data)
        {
            data["entity_id"] = entity;
            return await home.AskAsync("/api/services/todo/" + service, data, ct) is not null;
        }
    }

    private async Task<Dictionary<string, Remote>?> ItemsAsync(string entity, CancellationToken ct)
    {
        JsonNode? answer;
        try { answer = await home.AskAsync("/api/services/todo/get_items?return_response", new JsonObject { ["entity_id"] = entity }, ct); }
        catch (Exception ex) when (Failed(ex)) { return null; }
        if (answer?["service_response"]?[entity]?["items"] is not JsonArray items) return null;
        return items.OfType<JsonObject>()
            .Select(i => (Text: Text(i, "summary").Trim(), Id: Text(i, "uid"), Done: Text(i, "status") == "completed"))
            .Where(i => i.Text.Length is > 0 and <= Longest)
            .GroupBy(i => Same(i.Text))
            .ToDictionary(g => g.Key, g => new Remote(g.First().Text, g.All(i => i.Done), g.Select(i => (i.Id.Length > 0 ? i.Id : i.Text, i.Done)).ToList()));
    }

    /// <summary>Makes a list with Home Assistant's own Local to-do. It's paired up next time.</summary>
    private async Task CreateAsync(string name, CancellationToken ct)
    {
        var flow = await home.AskAsync("/api/config/config_entries/flow", new JsonObject { ["handler"] = "local_todo" }, ct);
        if (Text(flow, "flow_id") is { Length: > 0 } id)
            await home.AskAsync("/api/config/config_entries/flow/" + id, new JsonObject { ["todo_list_name"] = name }, ct);
    }

    private sealed record State(string? Address, Dictionary<string, Saved> Lists);

    private Dictionary<string, Saved> Read(string? address) =>
        store.GetSetting(Key) is { } json && JsonSerializer.Deserialize<State>(json) is { } state && state.Address == address ? state.Lists : [];

    private void Write(string? address, Dictionary<string, Saved> before, Dictionary<string, Saved> after)
    {
        if (home.Url != address) return; // disconnected or moved meanwhile
        var lists = new Dictionary<string, Saved>(before);
        foreach (var (id, saved) in after) lists[id] = saved;
        var json = JsonSerializer.Serialize(new State(address, lists));
        if (json != store.GetSetting(Key)) store.SetSetting(Key, json);
    }

    private static bool Failed(Exception ex) => ex is HttpRequestException or TaskCanceledException or JsonException;

    private static string Same(string text) => text.Trim().ToLowerInvariant();

    /// <summary>"Shopping" here is "Shopping List" in Home Assistant.</summary>
    private static string Name(string name)
    {
        name = Same(name).Replace("-", " ");
        return name.EndsWith(" list", StringComparison.Ordinal) ? name[..^5] : name;
    }

    private static string Text(JsonNode? node, string name) =>
        node is JsonObject o && o[name] is JsonValue v && v.TryGetValue<string>(out var text) ? text : "";
}

/// <summary>Syncs the lists every 20 seconds while Home Assistant is connected.</summary>
public sealed class ListSyncWorker(ListSync lists, ILogger<ListSyncWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while (true)
            {
                await Task.Delay(TimeSpan.FromSeconds(20), stoppingToken);
                try { await lists.SyncAsync(stoppingToken); }
                catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
                {
                    if (ex is not (HttpRequestException or TaskCanceledException)) log.LogWarning(ex, "Syncing lists with Home Assistant failed");
                }
            }
        }
        catch (OperationCanceledException) { }
    }
}
