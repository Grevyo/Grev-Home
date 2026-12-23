using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using GrevOS.Agent.Data;
using GrevOS.Agent.Files;
using GrevOS.Agent.Servers;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Photos;

/// <summary>A photo or video someone chose to show, and what its copy is called. <paramref name="Version"/> changes when the original does.</summary>
/// <param name="Id">What the screen asks for it by.</param>
/// <param name="Live">The video of a live photo.</param>
public sealed record ChosenMedia(string Kind, string Source, string Id, string? Name, string? Live, string Key, string? LiveKey, string? Version, string? LiveVersion);

/// <summary>What was in an album or a folder the last time it could be asked.</summary>
/// <param name="From">The Immich and album it came from.</param>
public sealed record ChosenList(DateTimeOffset At, IReadOnlyList<ChosenMedia> Items, string? From = null);

/// <param name="File">The copy, or null when there isn't one: the original does (see <paramref name="Why"/>).</param>
/// <param name="Why">"fine": it's on this device and easy to play already. "cannot": a copy can't be made.</param>
public sealed record KeptFile(string? Version, string? File, long Size, string? Why = null);

public sealed record KeptStatus(bool On, int Kept, int Of, long Bytes, bool Full, string? Doing);

/// <summary>
/// Copies on this device of the photos and videos chosen for the photo frames and the lock screen, wherever they come from,
/// so they show without the network. Each is fetched once; videos are made no bigger than the screen needs (1080p, 30 frames
/// a second), which the tablet plays smoothly and coolly. What's taken out of an album or folder is deleted here too. When
/// a server can't be reached, what was in it last time stays.
/// </summary>
public sealed class KeptMedia(AgentOptions options, HomeStore store, PhotoService photos, ZimaService zima, FilesService files, HeatService heat, ILogger<KeptMedia> logger)
{
    /// <summary>How often albums and folders are looked at again.</summary>
    public static readonly TimeSpan Every = TimeSpan.FromMinutes(15);
    /// <summary>Always left free on the device.</summary>
    internal const long Spare = 6L * 1024 * 1024 * 1024;
    private const long BiggestVideo = 4L * 1024 * 1024 * 1024;
    private const double Warm = 75;

    private sealed record Saved(Dictionary<string, ChosenList> Lists, Dictionary<string, KeptFile> Files);

    private readonly object _gate = new();
    private Saved? _saved;
    private string _looked = "";
    private DateTimeOffset _lookedAt;
    private bool _full;
    /// <summary>How much was free when a video didn't fit. It isn't fetched again until there's clearly more.</summary>
    private long? _tight;
    /// <summary>What wouldn't come last time: tried after everything else.</summary>
    private readonly HashSet<string> _missed = [];
    private string? _doing;

    private string Folder => Path.Combine(options.DataDirectory, "kept");
    private string Index => Path.Combine(Folder, "kept.json");

    /// <summary>Turning it on looks at the albums and folders straight away.</summary>
    public bool On { get => store.GetSetting("photos.keep") != "off"; set { store.SetSetting("photos.keep", value ? null : "off"); _looked = ""; } }

    /// <summary>Makes a copy at a path: 0 when it's made, or a status. Tests make them without FFmpeg.</summary>
    internal Func<ChosenCopy, string, CancellationToken, Task<int>>? Make { get; set; }
    internal Func<long?>? FreeSpace { get; set; }

    /// <param name="Open">The original. Null when it can't be had now.</param>
    /// <param name="Ready">Whether it's a photo that's already the right size.</param>
    internal sealed record ChosenCopy(string Key, string? Version, bool Video, bool Ready, string? Local, Func<CancellationToken, Task<Stream?>> Open);

    private Saved State()
    {
        if (_saved is not null) return _saved;
        try { _saved = JsonSerializer.Deserialize<Saved>(File.ReadAllText(Index), JsonOptions.Default); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        return _saved = _saved is { Lists: not null, Files: not null } ? _saved : new Saved([], []);
    }

    private void Write()
    {
        Directory.CreateDirectory(Folder);
        // Never half a file: the tablet can lose power.
        File.WriteAllText(Index + ".new", JsonSerializer.Serialize(State(), JsonOptions.Default));
        File.Move(Index + ".new", Index, overwrite: true);
    }

    // ---- for the screen -----------------------------------------------------------------------------------

    public static string ImmichKey(string kind, string id) => $"immich:{kind}:{id.ToLowerInvariant()}";
    public static string ServerKey(string kind, string root, string path) => $"{root}:{kind}:{path.Trim('/')}";
    public static string LocalKey(string path) => $"local:video:{path}";

    /// <summary>The copy of something, if there is one.</summary>
    public string? Find(string key, string? version = null)
    {
        lock (_gate)
        {
            if (!On || State().Files.GetValueOrDefault(key) is not { File: { } name } kept || version is not null && kept.Version != version) return null;
            return Path.Combine(Folder, name) is var path && File.Exists(path) ? path : null;
        }
    }

    /// <summary>Whether a copy of it is still to be made. Until then a video is held back, not fetched twice and played badly.</summary>
    public bool Waiting(string? key, string? version)
    {
        lock (_gate) return key is not null && On && !_full && !_missed.Contains(key) && !(State().Files.GetValueOrDefault(key) is { } kept && kept.Version == version);
    }

    /// <summary>What's in one of the choices, as last seen; null when it isn't followed.</summary>
    public IReadOnlyList<ChosenMedia>? Known(string id)
    {
        lock (_gate) return On ? State().Lists.GetValueOrDefault(id)?.Items : null;
    }

    public KeptStatus Status()
    {
        lock (_gate)
        {
            var state = State();
            var wanted = Wanted(state).Select(w => w.Key).ToHashSet();
            return new KeptStatus(On, wanted.Count(state.Files.ContainsKey), wanted.Count, state.Files.Values.Sum(f => f.Size), _full, _doing);
        }
    }

    // ---- what's chosen ------------------------------------------------------------------------------------

    /// <summary>What's in a choice that isn't on this device. Null, with why, when it can't be asked now.</summary>
    public async Task<(IReadOnlyList<ChosenMedia>? Items, string? Error)> AskAsync(string id, PictureChoice choice, CancellationToken ct)
    {
        if (choice.From is null or "immich")
        {
            if (!photos.Connected) return ([], choice.From is null ? null : "Photos aren't set up.");
            if (choice.Photo is { } one)
            {
                var (asset, problem) = await photos.AssetAsync(one, ct);
                return asset is not null ? ([Of(asset with { Type = "image" })], null) : problem == PhotoService.Gone ? ([], problem) : (null, problem);
            }
            var (assets, error) = await photos.AlbumAsync(choice.From is null ? photos.Album : choice.Album, ct);
            return error is null || error == PhotoService.Gone ? ([.. assets.DistinctBy(a => a.Id).Select(Of)], error) : (null, error);
        }
        if (choice is { From: "server", Root: { } root })
        {
            if (!zima.Connected) return ([], "Your server isn't connected.");
            var (entries, error) = await zima.ListAsync(root, choice.Album, ct);
            if (entries is null) return (null, error);
            static string Version(FileEntry e) => $"{e.Size}:{e.Modified.UtcTicks}";
            return ([.. AgentHost.WithLive(entries, e => (choice.Photo ?? e.Path) == e.Path).Select(e => new ChosenMedia(e.File.Kind, "server", $"{id}/{e.File.Path}", e.File.Name,
                e.Live is null ? null : $"{id}/{e.Live}", ServerKey(e.File.Kind, root, e.File.Path), e.Live is null ? null : ServerKey("video", root, e.Live),
                Version(e.File), entries.FirstOrDefault(x => x.Path == e.Live) is { } live ? Version(live) : null))], null);
        }
        return ([], null);
    }

    private static ChosenMedia Of(ImmichAsset a) =>
        new(a.Type, "immich", a.Id, a.Name, a.Live, ImmichKey(a.Type, a.Id), a.Live is null ? null : ImmichKey("video", a.Live), a.Version, a.Live is null ? null : a.Version);

    /// <summary>Every copy there should be: photos first, as they're quick, then videos.</summary>
    private IReadOnlyList<ChosenCopy> Wanted(Saved state)
    {
        var all = new Dictionary<string, ChosenCopy>();
        foreach (var (id, list) in state.Lists)
        {
            foreach (var item in list.Items)
            {
                all.TryAdd(item.Key, Copy(id, item.Source, item.Id, item.Kind == "video", item.Key, item.Version));
                if (item is { Live: { } live, LiveKey: { } key }) all.TryAdd(key, Copy(id, item.Source, live, true, key, item.LiveVersion));
            }
            // Videos on this device play from it already, but one that's bigger than the screen still needs a smoother copy.
            var choice = AgentHost.ReadChoice(store, id);
            if (choice is null || choice.From is not (null or "local")) continue;
            foreach (var video in files.StandbyMedia().Where(f => f.Kind == "video" && AgentHost.IsChosen(choice, f)))
            {
                if (files.Resolve(FilesService.Family, video.Path) is not { } full) continue;
                all.TryAdd(LocalKey(video.Path), new ChosenCopy(LocalKey(video.Path), LocalVersion(video), true, false, full, _ => Task.FromResult<Stream?>(File.OpenRead(full))));
            }
        }
        return [.. all.Values.OrderBy(c => c.Video)];
    }

    public static string LocalVersion(FileEntry file) => $"{file.Size}:{file.Modified.UtcTicks}";

    private ChosenCopy Copy(string list, string source, string id, bool video, string key, string? version)
    {
        if (source == "immich")
            return new ChosenCopy(key, version, video, !video, null, async ct => video
                ? await photos.VideoAsync(id, null, ct) is { } found ? await found.Content.ReadAsStreamAsync(ct) : null
                : await photos.ImageAsync(id, ct) is { } image ? new MemoryStream(image.Bytes) : null);
        var root = AgentHost.ReadChoice(store, list)?.Root;
        var path = id[(id.IndexOf('/') + 1)..];
        return new ChosenCopy(key, version, video, false, null, async ct =>
            root is not null && await zima.OpenAsync(root, path, false, null, ct) is { } found ? await found.Content.ReadAsStreamAsync(ct) : null);
    }

    // ---- keeping up ---------------------------------------------------------------------------------------

    /// <summary>Looks at the albums and folders when it's time (or what's chosen has changed), clears out what's gone, and fetches what's new.</summary>
    public async Task KeepUpAsync(DateTimeOffset now, CancellationToken ct, bool look = false)
    {
        if (!On)
        {
            lock (_gate)
            {
                if (Directory.Exists(Folder)) Directory.Delete(Folder, recursive: true);
                (_saved, _looked, _full) = (null, "", false);
            }
            return;
        }
        var chosen = Chosen();
        if (!look && chosen == _looked && now - _lookedAt < Every) return;
        await LookAsync(now, ct);
        (_looked, _lookedAt) = (chosen, now);
        await FetchAsync(chosen, ct);
    }

    private string Chosen() => string.Join(',', AgentHost.PicturesInUse(store).Order(StringComparer.Ordinal)) + $"|{photos.Url}|{photos.Album}|{photos.Connected}|{zima.Connected}";

    private async Task LookAsync(DateTimeOffset now, CancellationToken ct)
    {
        var inUse = AgentHost.PicturesInUse(store);
        var from = $"{photos.Url}|{photos.Album}";
        foreach (var id in inUse)
        {
            if (AgentHost.ReadChoice(store, id) is not { } choice) continue;
            ChosenList? before;
            lock (_gate) before = State().Lists.GetValueOrDefault(id);
            // A random mix is picked once a day, so it isn't always fetching.
            var random = choice.From is null or "immich" && choice.Photo is null && (choice.From is null ? photos.Album : choice.Album) is null;
            if (random && photos.Connected && before is { Items.Count: > 0 } && before.From == from && now - before.At < TimeSpan.FromDays(1) && now >= before.At) continue;
            var (items, error) = await AskAsync(id, choice, ct);
            if (items is null) { logger.LogInformation("Kept photos: {Error}", error); continue; } // as it was
            lock (_gate) State().Lists[id] = new ChosenList(now, items, from);
        }
        lock (_gate)
        {
            var state = State();
            foreach (var id in state.Lists.Keys.Except(inUse).ToList()) state.Lists.Remove(id);
            var wanted = Wanted(state).Select(w => w.Key).ToHashSet();
            foreach (var key in state.Files.Keys.Where(k => !wanted.Contains(k)).ToList()) state.Files.Remove(key);
            Write();
            // And any file that isn't one of them: what was just let go, and anything left half made.
            var named = state.Files.Values.Select(f => f.File).OfType<string>().Append(Path.GetFileName(Index)).ToHashSet();
            foreach (var file in Directory.EnumerateFiles(Folder))
            {
                if (named.Contains(Path.GetFileName(file))) continue;
                try { File.Delete(file); } catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* being shown: next time */ }
            }
        }
    }

    private async Task FetchAsync(string chosen, CancellationToken ct)
    {
        IReadOnlyList<ChosenCopy> wanted;
        lock (_gate) wanted = [.. Wanted(State()).Where(w => State().Files.GetValueOrDefault(w.Key) is not { } have || have.Version != w.Version).OrderBy(w => _missed.Contains(w.Key))];
        _full = false;
        var missed = 0;
        var since = Stopwatch.StartNew();
        try
        {
            for (var i = 0; i < wanted.Count; i++)
            {
                if (!On || Chosen() != chosen || since.Elapsed >= Every) return; // something else was chosen, or it's time: look again first
                var copy = wanted[i];
                var free = Free();
                if (free < Spare || copy.Video && free < _tight + 1024L * 1024 * 1024) { _full = true; logger.LogInformation("Kept photos: this device is nearly full, so the rest play from where they are."); return; }
                _doing = copy.Video ? "Getting videos ready" : "Copying photos";
                if (copy.Video) await CoolAsync(ct);
                var name = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{copy.Key}\n{copy.Version}")))[..32] + (copy.Video ? ".mp4" : ".jpg");
                var path = Path.Combine(Folder, name);
                var watch = Stopwatch.StartNew();
                int made;
                try { made = await (Make ?? MakeAsync)(copy, path, ct); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or HttpRequestException || ex is OperationCanceledException && !ct.IsCancellationRequested) { made = 404; }
                if (made == 404)
                {
                    // It didn't come. A few in a row, and the server is off: again in a quarter of an hour.
                    lock (_gate) _missed.Add(copy.Key);
                    if (++missed >= 3) return;
                    continue;
                }
                if (made == CompatibleVideo.NoRoom) { (_full, _tight) = (true, free); return; }
                if (copy.Video) _tight = null;
                missed = 0;
                lock (_gate)
                {
                    _missed.Remove(copy.Key);
                    var state = State();
                    var old = state.Files.GetValueOrDefault(copy.Key)?.File;
                    state.Files[copy.Key] = made switch
                    {
                        0 => new KeptFile(copy.Version, name, new FileInfo(path).Length),
                        AsItIs => new KeptFile(copy.Version, null, 0, "fine"),
                        _ => new KeptFile(copy.Version, null, 0, "cannot"),
                    };
                    if (old is not null && old != name) try { File.Delete(Path.Combine(Folder, old)); } catch (IOException) { /* being shown: cleared out next time */ }
                    // Photos come quickly: not a write for every one.
                    if (copy.Video || i % 20 == 0 || i == wanted.Count - 1 || wanted[i + 1].Video) Write();
                }
                // As long a rest as it took, so making them never keeps the tablet hot.
                if (copy.Video) await Task.Delay(TimeSpan.FromSeconds(Math.Min(120, watch.Elapsed.TotalSeconds)), ct);
            }
        }
        finally { _doing = null; }
    }

    private long? Free() => FreeSpace is { } f ? f() : FilesService.Free(options.DataDirectory);

    /// <summary>Waits for the processor to cool, for up to ten minutes.</summary>
    private async Task CoolAsync(CancellationToken ct)
    {
        for (var i = 0; i < 20 && heat.Get().Processor >= Warm; i++) await Task.Delay(TimeSpan.FromSeconds(30), ct);
    }

    internal const int AsItIs = 1;

    private async Task<int> MakeAsync(ChosenCopy copy, string path, CancellationToken ct)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        if (copy.Ready)
        {
            await using var source = await copy.Open(ct);
            if (source is null) return 404;
            await using (var file = File.Create(path + ".part")) await source.CopyToAsync(file, ct);
            File.Move(path + ".part", path, overwrite: true);
            return 0;
        }
        if (copy.Local is { } local && CompatibleVideo.PlaysEasily(local)) return AsItIs;
        return copy.Video ? await CompatibleVideo.MakeSmoothAsync(path, copy.Open, BiggestVideo, () => !(Free() < Spare), ct) : await CompatibleVideo.MakeScreenSizedAsync(path, copy.Open, ct);
    }
}

/// <summary>Keeps the copies up to date in the background.</summary>
public sealed class KeptMediaWorker(KeptMedia kept, ILogger<KeptMediaWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try { await kept.KeepUpAsync(DateTimeOffset.UtcNow, stoppingToken); }
                catch (Exception ex) when (ex is not OperationCanceledException) { logger.LogWarning(ex, "Kept photos: something went wrong"); }
            }
        }
        catch (OperationCanceledException) { }
    }
}
