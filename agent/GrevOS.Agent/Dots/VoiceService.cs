using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Dots;

/// <summary>
/// Voiceprints, so a Dot can tell who's talking. A voiceprint is 256 numbers worked out from a few seconds of speech
/// by the voice ID service beside the Dots' speech services (WeSpeaker). Only those numbers are kept here, never what
/// was said or a recording. Each person teaches a Dot their voice by repeating a few sentences.
/// </summary>
public sealed class VoiceService
{
    public const int Size = 256;
    /// <summary>How alike (cosine, 0 to 1) a voice must be to someone's, and how far ahead of the next person.</summary>
    public const double Alike = 0.6, Ahead = 0.08;
    private const int MostSamples = 12;

    private readonly string _connectionString;
    private readonly Lock _gate = new();

    public VoiceService(AgentOptions options)
    {
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = false }.ToString();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "CREATE TABLE IF NOT EXISTS member_voices (grev_id TEXT PRIMARY KEY, samples TEXT NOT NULL, updated TEXT NOT NULL)";
        command.ExecuteNonQuery();
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }

    /// <summary>A voiceprint scaled to length 1, or null if it isn't one.</summary>
    public static float[]? Clean(IReadOnlyList<float>? voice)
    {
        if (voice is not { Count: Size } || voice.Any(v => !float.IsFinite(v))) return null;
        var length = Math.Sqrt(voice.Sum(v => (double)v * v));
        return length < 1e-6 ? null : [.. voice.Select(v => (float)(v / length))];
    }

    private Dictionary<string, List<float[]>> All()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT grev_id, samples FROM member_voices";
        using var reader = command.ExecuteReader();
        var all = new Dictionary<string, List<float[]>>();
        while (reader.Read()) all[reader.GetString(0)] = JsonSerializer.Deserialize<List<float[]>>(reader.GetString(1)) ?? [];
        return all;
    }

    /// <summary>How many samples each person has taught.</summary>
    public IReadOnlyDictionary<string, int> Counts() => All().ToDictionary(p => p.Key, p => p.Value.Count);

    /// <summary>Adds a sample of someone's voice; the oldest go once there are plenty. False if it isn't a voiceprint.</summary>
    public bool Add(string grevId, IReadOnlyList<float>? voice)
    {
        if (Clean(voice) is not { } sample) return false;
        lock (_gate)
        {
            var samples = All().GetValueOrDefault(grevId) ?? [];
            samples.Add(sample);
            if (samples.Count > MostSamples) samples.RemoveRange(0, samples.Count - MostSamples);
            using var connection = Open();
            using var command = connection.CreateCommand();
            command.CommandText = "INSERT INTO member_voices (grev_id, samples, updated) VALUES ($id, $s, $u) ON CONFLICT(grev_id) DO UPDATE SET samples = $s, updated = $u";
            command.Parameters.AddWithValue("$id", grevId);
            command.Parameters.AddWithValue("$s", JsonSerializer.Serialize(samples));
            command.Parameters.AddWithValue("$u", DateTimeOffset.UtcNow.ToString("o"));
            command.ExecuteNonQuery();
        }
        return true;
    }

    public bool Forget(string grevId)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM member_voices WHERE grev_id = $id";
        command.Parameters.AddWithValue("$id", grevId);
        return command.ExecuteNonQuery() > 0;
    }

    /// <summary>Whose voice this is, if it's clearly one person's (alike enough, and well ahead of everyone else).</summary>
    public string? Match(IReadOnlyList<float>? voice)
    {
        if (Clean(voice) is not { } heard) return null;
        var scores = All().Where(p => p.Value.Count > 0)
            .Select(p => (Id: p.Key, Score: Cosine(heard, Centre(p.Value))))
            .OrderByDescending(s => s.Score).ToList();
        if (scores.Count == 0 || scores[0].Score < Alike) return null;
        return scores.Count == 1 || scores[0].Score - scores[1].Score >= Ahead ? scores[0].Id : null;
    }

    private static float[] Centre(List<float[]> samples)
    {
        var centre = new float[Size];
        foreach (var s in samples) for (var i = 0; i < Size; i++) centre[i] += s[i];
        return Clean(centre) ?? centre;
    }

    private static double Cosine(float[] a, float[] b)
    {
        double dot = 0;
        for (var i = 0; i < Size; i++) dot += a[i] * b[i];
        return dot; // both are length 1
    }
}
