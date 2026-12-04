using GrevOS.Agent.Data;

namespace GrevOS.Agent.Files;

/// <summary>A place files live: the family's own files on this device, or a USB stick or drive that is plugged in.</summary>
public sealed record FileRoot(string Id, string Name, bool Removable, long? FreeBytes);

/// <summary>One file or folder. <paramref name="Kind"/> is folder, image, video, audio, document or other.</summary>
public sealed record FileEntry(string Name, string Path, string Kind, long Size, DateTimeOffset Modified);

/// <summary>A calendar (.ics) file on a drive that is plugged in.</summary>
public sealed record CalendarFile(string Root, string Path, string Name, string Drive);

/// <summary>
/// Family files: a folder on this device (Photos, Videos, Documents, Music) that admins can look after, and USB
/// sticks to copy from. Photos and Videos are what the lock screen shows in standby. Every path is checked so it
/// stays inside its root: nothing outside these folders can be read, changed or deleted.
/// </summary>
public sealed class FilesService(AgentOptions options, HomeStore store)
{
    public const string Family = "family";
    public static readonly string[] StandardFolders = ["Photos", "Videos", "Documents", "Music"];
    public static readonly string[] ImageTypes = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".avif"];
    public static readonly string[] VideoTypes = [".mp4", ".webm", ".m4v", ".mov", ".ogv", ".mkv"];
    public static readonly string[] AudioTypes = [".mp3", ".m4a", ".ogg", ".oga", ".flac", ".wav", ".opus", ".aac"];
    public static readonly string[] DocumentTypes = [".pdf", ".txt", ".md", ".doc", ".docx", ".odt", ".xls", ".xlsx", ".ods", ".csv", ".ppt", ".pptx"];

    public string FamilyDirectory
    {
        get
        {
            var dir = Path.Combine(options.DataDirectory, "files");
            foreach (var folder in StandardFolders) Directory.CreateDirectory(Path.Combine(dir, folder));
            return dir;
        }
    }

    /// <summary>The family's files, then each USB stick or drive the system mounted (under /media or /run/media).</summary>
    public IReadOnlyList<FileRoot> Roots()
    {
        var roots = new List<FileRoot> { new(Family, "Family files", false, Free(FamilyDirectory)) };
        roots.AddRange(Removable().Select(r => new FileRoot(r.Id, r.Name, true, Free(r.Path))));
        return roots;
    }

    private IEnumerable<(string Id, string Name, string Path)> Removable()
    {
        foreach (var top in new[] { "/media", "/run/media" })
        {
            var dir = options.SystemPath(top);
            if (!Directory.Exists(dir)) continue;
            // /media/<label> or /media/<user>/<label>
            foreach (var first in SafeDirs(dir))
            {
                var inner = SafeDirs(first).ToList();
                var mounts = inner.Count > 0 && !SafeFiles(first).Any() ? inner : [first];
                foreach (var mount in mounts)
                {
                    var name = System.IO.Path.GetFileName(mount);
                    var id = "usb-" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(mount)))[..10].ToLowerInvariant();
                    yield return (id, name, mount);
                }
            }
        }
    }

    /// <summary>Calendar files on the USB sticks and drives plugged in, for anyone to import.</summary>
    public IReadOnlyList<CalendarFile> CalendarFiles()
    {
        var options = new EnumerationOptions
        {
            RecurseSubdirectories = true, MaxRecursionDepth = 3, IgnoreInaccessible = true, MatchCasing = MatchCasing.CaseInsensitive,
            AttributesToSkip = FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint,
        };
        var found = new List<CalendarFile>();
        foreach (var (id, name, path) in Removable())
        {
            try
            {
                found.AddRange(Directory.EnumerateFiles(path, "*.ics", options).Take(50)
                    .Select(f => new CalendarFile(id, System.IO.Path.GetRelativePath(path, f).Replace('\\', '/'), System.IO.Path.GetFileName(f), name)));
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { } // just unplugged
        }
        return found;
    }

    private static IEnumerable<string> SafeDirs(string dir)
    {
        try { return Directory.GetDirectories(dir).Where(d => !System.IO.Path.GetFileName(d).StartsWith('.')).ToList(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return []; }
    }

    private static IEnumerable<string> SafeFiles(string dir)
    {
        try { return Directory.GetFiles(dir); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return []; }
    }

    public static long? Free(string path)
    {
        try { return new DriveInfo(System.IO.Path.GetFullPath(path)).AvailableFreeSpace; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { return null; }
    }

    /// <summary>The real directory for a root id, or null.</summary>
    public string? RootPath(string root) => root == Family ? FamilyDirectory : Removable().FirstOrDefault(r => r.Id == root).Path;

    /// <summary>
    /// The full path of <paramref name="relative"/> inside the root, or null if it would leave the root
    /// ("../", absolute paths, links pointing outside).
    /// </summary>
    public string? Resolve(string root, string? relative)
    {
        if (RootPath(root) is not { } basePath) return null;
        var full = System.IO.Path.GetFullPath(basePath);
        var rel = (relative ?? "").Replace('\\', '/').Trim('/');
        if (rel.Split('/').Any(p => p is ".." or "." ) || rel.Contains('\0')) return null;
        var target = System.IO.Path.GetFullPath(System.IO.Path.Combine(full, rel));
        if (target != full && !target.StartsWith(full + System.IO.Path.DirectorySeparatorChar, StringComparison.Ordinal)) return null;
        // A link inside the folder must not lead outside it.
        for (var p = target; p.Length > full.Length; p = System.IO.Path.GetDirectoryName(p)!)
        {
            FileSystemInfo info = Directory.Exists(p) ? new DirectoryInfo(p) : new FileInfo(p);
            if (info.Exists && info.LinkTarget is not null) return null;
        }
        return target;
    }

    public static string KindOf(string name)
    {
        var ext = System.IO.Path.GetExtension(name).ToLowerInvariant();
        if (ImageTypes.Contains(ext)) return "image";
        if (VideoTypes.Contains(ext)) return "video";
        if (AudioTypes.Contains(ext)) return "audio";
        if (DocumentTypes.Contains(ext)) return "document";
        return "other";
    }

    public static string ContentType(string name) => System.IO.Path.GetExtension(name).ToLowerInvariant() switch
    {
        ".jpg" or ".jpeg" => "image/jpeg", ".png" => "image/png", ".gif" => "image/gif", ".webp" => "image/webp",
        ".bmp" => "image/bmp", ".avif" => "image/avif",
        ".mp4" or ".m4v" => "video/mp4", ".webm" => "video/webm", ".mov" => "video/quicktime", ".ogv" => "video/ogg", ".mkv" => "video/x-matroska",
        ".mp3" => "audio/mpeg", ".m4a" or ".aac" => "audio/mp4", ".ogg" or ".oga" or ".opus" => "audio/ogg", ".flac" => "audio/flac", ".wav" => "audio/wav",
        ".pdf" => "application/pdf", ".txt" or ".md" or ".csv" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };

    /// <summary>What is in a folder: folders first, then files, by name. Hidden files are left out.</summary>
    public (IReadOnlyList<FileEntry>? Entries, string? Error) List(string root, string? path)
    {
        if (Resolve(root, path) is not { } dir || !Directory.Exists(dir)) return (null, "That folder isn't there.");
        var basePath = System.IO.Path.GetFullPath(RootPath(root)!);
        try
        {
            var info = new DirectoryInfo(dir);
            var entries = info.EnumerateFileSystemInfos()
                .Where(e => !e.Name.StartsWith('.') && e.LinkTarget is null)
                .Select(e => new FileEntry(e.Name, System.IO.Path.GetRelativePath(basePath, e.FullName).Replace('\\', '/'),
                    e is DirectoryInfo ? "folder" : KindOf(e.Name), e is FileInfo f ? f.Length : 0, e.LastWriteTimeUtc))
                .OrderBy(e => e.Kind != "folder").ThenBy(e => e.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
            return (entries, null);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return (null, "That folder can't be read.");
        }
    }

    /// <summary>A file or folder name people can type: no slashes, not hidden, not too long.</summary>
    public static string? CheckName(string? name)
    {
        var n = (name ?? "").Trim();
        if (n.Length is 0 or > 120) return null;
        if (n.StartsWith('.') || n.IndexOfAny(['/', '\\', '\0', ':', '*', '?', '"', '<', '>', '|']) >= 0) return null;
        return n;
    }

    public string? MakeFolder(string path, string name)
    {
        if (CheckName(name) is not { } n) return "Choose a name without slashes.";
        if (Resolve(Family, path) is not { } dir || !Directory.Exists(dir)) return "That folder isn't there.";
        var target = System.IO.Path.Combine(dir, n);
        if (Directory.Exists(target) || File.Exists(target)) return $"There is already something called {n}.";
        Directory.CreateDirectory(target);
        return null;
    }

    public string? Rename(string path, string name)
    {
        if (CheckName(name) is not { } n) return "Choose a name without slashes.";
        if (Resolve(Family, path) is not { } source || source == System.IO.Path.GetFullPath(FamilyDirectory)) return "That can't be renamed.";
        if (IsStandard(path)) return "Photos, Videos, Documents and Music are needed. Make a folder inside them instead.";
        var target = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(source)!, n);
        if (Directory.Exists(target) || File.Exists(target)) return $"There is already something called {n}.";
        if (Directory.Exists(source)) Directory.Move(source, target);
        else if (File.Exists(source)) File.Move(source, target);
        else return "That isn't there any more.";
        return null;
    }

    public string? Delete(string path)
    {
        if (Resolve(Family, path) is not { } target || target == System.IO.Path.GetFullPath(FamilyDirectory)) return "That can't be deleted.";
        if (IsStandard(path)) return "Photos, Videos, Documents and Music are needed. Delete what's in them instead.";
        if (Directory.Exists(target)) Directory.Delete(target, recursive: true);
        else if (File.Exists(target)) File.Delete(target);
        else return "That isn't there any more.";
        return null;
    }

    /// <summary>Moves something to another folder in the family's files.</summary>
    public string? Move(string path, string toFolder)
    {
        if (Resolve(Family, path) is not { } source || IsStandard(path) || source == System.IO.Path.GetFullPath(FamilyDirectory)) return "That can't be moved.";
        if (Resolve(Family, toFolder) is not { } dir || !Directory.Exists(dir)) return "That folder isn't there.";
        if ((dir + System.IO.Path.DirectorySeparatorChar).StartsWith(source + System.IO.Path.DirectorySeparatorChar, StringComparison.Ordinal)) return "A folder can't go inside itself.";
        var target = System.IO.Path.Combine(dir, System.IO.Path.GetFileName(source));
        if (Directory.Exists(target) || File.Exists(target)) return $"There is already something called {System.IO.Path.GetFileName(source)} there.";
        if (Directory.Exists(source)) Directory.Move(source, target); else File.Move(source, target);
        return null;
    }

    /// <summary>
    /// Copies a file or folder from any root (a USB stick, usually) into a folder of the family's files. Existing
    /// files are not overwritten: the copy gets " (2)" on its name. Returns how many files were copied.
    /// </summary>
    public (int Copied, string? Error) CopyIn(string root, string path, string toFolder)
    {
        if (Resolve(root, path) is not { } source || (!File.Exists(source) && !Directory.Exists(source))) return (0, "That isn't there any more.");
        if (Resolve(Family, toFolder) is not { } dir || !Directory.Exists(dir)) return (0, "That folder isn't there.");
        if (root == Family && (dir + System.IO.Path.DirectorySeparatorChar).StartsWith(source + System.IO.Path.DirectorySeparatorChar, StringComparison.Ordinal))
            return (0, "A folder can't be copied into itself.");
        try
        {
            var free = Free(dir);
            var size = Directory.Exists(source)
                ? new DirectoryInfo(source).EnumerateFiles("*", SearchOption.AllDirectories).Where(f => f.LinkTarget is null).Sum(f => f.Length)
                : new FileInfo(source).Length;
            if (free is { } bytes && size > bytes - 512L * 1024 * 1024) return (0, "There isn't enough space on this device for that.");
            return (CopyItem(source, dir), null);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return (0, $"Copying stopped: {ex.Message}");
        }
    }

    private static int CopyItem(string source, string intoDir)
    {
        var target = Unique(System.IO.Path.Combine(intoDir, System.IO.Path.GetFileName(source)));
        if (File.Exists(source))
        {
            File.Copy(source, target);
            return 1;
        }
        Directory.CreateDirectory(target);
        var count = 0;
        foreach (var entry in new DirectoryInfo(source).EnumerateFileSystemInfos())
        {
            if (entry.LinkTarget is not null || entry.Name.StartsWith('.')) continue;
            count += CopyItem(entry.FullName, target);
        }
        return count;
    }

    private static string Unique(string path)
    {
        if (!File.Exists(path) && !Directory.Exists(path)) return path;
        var dir = System.IO.Path.GetDirectoryName(path)!;
        var name = System.IO.Path.GetFileNameWithoutExtension(path);
        var ext = System.IO.Path.GetExtension(path);
        for (var i = 2; ; i++)
        {
            var candidate = System.IO.Path.Combine(dir, $"{name} ({i}){ext}");
            if (!File.Exists(candidate) && !Directory.Exists(candidate)) return candidate;
        }
    }

    /// <summary>Saves bytes (from Immich, say) as a new file in a family folder. Returns the relative path.</summary>
    public async Task<string?> SaveAsync(string toFolder, string name, Stream content, CancellationToken ct)
    {
        if (CheckName(name) is not { } n || Resolve(Family, toFolder) is not { } dir) return null;
        Directory.CreateDirectory(dir);
        var target = Unique(System.IO.Path.Combine(dir, n));
        try { await using var file = File.Create(target); await content.CopyToAsync(file, ct); }
        catch { File.Delete(target); throw; } // half a file is no use
        return System.IO.Path.GetRelativePath(System.IO.Path.GetFullPath(FamilyDirectory), target).Replace('\\', '/');
    }

    private static bool IsStandard(string path) => StandardFolders.Contains((path ?? "").Replace('\\', '/').Trim('/'), StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// The photos and videos the lock screen shows in standby: everything under Photos and Videos in the family's
    /// files (and their folders), newest first.
    /// </summary>
    public IReadOnlyList<FileEntry> StandbyMedia()
    {
        var basePath = System.IO.Path.GetFullPath(FamilyDirectory);
        var list = new List<FileEntry>();
        foreach (var folder in new[] { "Photos", "Videos" })
        {
            var dir = System.IO.Path.Combine(basePath, folder);
            try
            {
                foreach (var f in new DirectoryInfo(dir).EnumerateFiles("*", new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.Hidden | FileAttributes.ReparsePoint }))
                {
                    if (f.Name.StartsWith('.')) continue;
                    var kind = KindOf(f.Name);
                    if (kind is not ("image" or "video")) continue;
                    list.Add(new FileEntry(f.Name, System.IO.Path.GetRelativePath(basePath, f.FullName).Replace('\\', '/'), kind, f.Length, f.LastWriteTimeUtc));
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
        return list.OrderByDescending(f => f.Modified).Take(2000).ToList();
    }

    /// <summary>Whether a family-files path is one the lock screen may show without an admin (under Photos or Videos).</summary>
    public static bool IsStandbyPath(string path)
    {
        var p = (path ?? "").Replace('\\', '/').TrimStart('/');
        return (p.StartsWith("Photos/", StringComparison.OrdinalIgnoreCase) || p.StartsWith("Videos/", StringComparison.OrdinalIgnoreCase))
               && KindOf(p) is "image" or "video";
    }

    // ---- standby settings ----

    /// <summary>What the lock screen shows: local photos and videos, Immich, or both; and whether videos play.</summary>
    public StandbySettings Settings() => new(
        store.GetSetting("standby.local") != "off",
        store.GetSetting("standby.immich") != "off",
        store.GetSetting("standby.videos") != "off",
        int.TryParse(store.GetSetting("standby.seconds"), out var s) && s is >= 5 and <= 600 ? s : 30,
        store.GetSetting("standby.shuffle") != "off");

    public void SaveSettings(StandbySettings s)
    {
        store.SetSetting("standby.local", s.Local ? null : "off");
        store.SetSetting("standby.immich", s.Immich ? null : "off");
        store.SetSetting("standby.videos", s.Videos ? null : "off");
        store.SetSetting("standby.seconds", Math.Clamp(s.Seconds, 5, 600).ToString(System.Globalization.CultureInfo.InvariantCulture));
        store.SetSetting("standby.shuffle", s.Shuffle ? null : "off");
    }
}

/// <param name="Seconds">How long each photo shows (videos play to the end).</param>
public sealed record StandbySettings(bool Local, bool Immich, bool Videos, int Seconds, bool Shuffle);
