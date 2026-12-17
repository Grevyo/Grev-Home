using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Family;

/// <summary>Drawings and recorded messages left on the message board, and the family's whiteboard.</summary>
public sealed partial class NoteMediaService(AgentOptions options, RecordsService records)
{
    public const int MostBytes = 4 * 1024 * 1024;

    private static readonly Dictionary<string, string> Types = new(StringComparer.OrdinalIgnoreCase)
    {
        ["image/png"] = "png", ["image/jpeg"] = "jpg", ["audio/webm"] = "webm", ["audio/ogg"] = "ogg", ["audio/mp4"] = "m4a",
    };

    private string Folder => Directory.CreateDirectory(Path.Combine(options.DataDirectory, "notes")).FullName;
    private string BoardFile => Path.Combine(Folder, "board.json");

    [GeneratedRegex("^[0-9a-f]{24}$")]
    private static partial Regex Id();

    public static bool Takes(string? type) => type is not null && Types.ContainsKey(type.Split(';')[0].Trim());

    /// <summary>Keeps it, and clears out any whose note was taken down.</summary>
    public string Save(byte[] bytes, string type)
    {
        Tidy();
        var id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(12));
        File.WriteAllBytes(Path.Combine(Folder, $"{id}.{Types[type.Split(';')[0].Trim()]}"), bytes);
        return id;
    }

    public (string Path, string Type)? Find(string id)
    {
        if (!Id().IsMatch(id)) return null;
        foreach (var (type, ending) in Types)
            if (Path.Combine(Folder, $"{id}.{ending}") is var path && File.Exists(path)) return (path, type);
        return null;
    }

    /// <summary>Files no note has any more. A day's grace, for one that's just been made and not left yet.</summary>
    private void Tidy()
    {
        var kept = records.List("note").SelectMany(r => new[] { r.Extra.GetValueOrDefault("drawing"), r.Extra.GetValueOrDefault("voice") }).OfType<string>().ToHashSet();
        foreach (var file in Directory.EnumerateFiles(Folder))
        {
            if (file == BoardFile || kept.Contains(Path.GetFileNameWithoutExtension(file)) || File.GetLastWriteTimeUtc(file) > DateTime.UtcNow.AddDays(-1)) continue;
            try { File.Delete(file); } catch (IOException) { /* next time */ }
        }
    }

    /// <summary>What's on the whiteboard: its strokes, as the screen drew them.</summary>
    public string Board() => File.Exists(BoardFile) ? File.ReadAllText(BoardFile) : """{"strokes":[]}""";

    public bool SaveBoard(byte[] json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object || !doc.RootElement.TryGetProperty("strokes", out var strokes) || strokes.ValueKind != JsonValueKind.Array) return false;
        }
        catch (JsonException) { return false; }
        // Never half a file: the tablet can lose power.
        var temp = BoardFile + ".new";
        File.WriteAllBytes(temp, json);
        File.Move(temp, BoardFile, overwrite: true);
        return true;
    }
}
