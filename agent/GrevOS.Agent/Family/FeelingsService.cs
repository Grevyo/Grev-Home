using System.Globalization;
using GrevOS.Agent.Data;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Family;

/// <summary>How somebody said they felt one day. The latest of the day is kept.</summary>
public sealed record Feeling(string MemberId, string Day, string Mood, string? Note);

/// <summary>
/// The feelings check-in. Whoever's signed in sees their own; grown-ups also see the children's. With nobody signed in,
/// only who has checked in today can be seen, never what they said.
/// </summary>
public sealed class FeelingsService
{
    public static readonly string[] Moods = ["great", "good", "ok", "tired", "worried", "sad", "cross", "poorly"];
    private const string AskKey = "feelings.ask";
    private readonly string _connectionString;
    private readonly HomeStore _store;

    public FeelingsService(AgentOptions options, HomeStore store)
    {
        _store = store;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = true }.ToString();
        Execute("CREATE TABLE IF NOT EXISTS feelings (member_id TEXT NOT NULL, day TEXT NOT NULL, mood TEXT NOT NULL, note TEXT, PRIMARY KEY (member_id, day));");
    }

    /// <summary>Asks each child once a day, when they sign in after school.</summary>
    public bool Ask { get => _store.GetSetting(AskKey) != "off"; set => _store.SetSetting(AskKey, value ? null : "off"); }

    private static string Text(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public void Say(string memberId, DateOnly day, string mood, string? note) => Execute(
        "INSERT INTO feelings (member_id, day, mood, note) VALUES ($id, $day, $mood, $note) ON CONFLICT (member_id, day) DO UPDATE SET mood = $mood, note = $note;",
        ("$id", memberId), ("$day", Text(day)), ("$mood", mood), ("$note", note));

    private List<Feeling> Since(DateOnly day)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT member_id, day, mood, note FROM feelings WHERE day >= $day ORDER BY day";
        command.Parameters.AddWithValue("$day", Text(day));
        using var reader = command.ExecuteReader();
        var rows = new List<Feeling>();
        while (reader.Read()) rows.Add(new Feeling(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetString(3)));
        return rows;
    }

    /// <summary>Who's said how they are today, and everything this person may see.</summary>
    public (IReadOnlyList<string> Said, IReadOnlyList<Feeling> Seen) For(string? viewer, DateOnly today, int days)
    {
        var all = Since(today.AddDays(1 - days));
        var members = _store.GetMembers();
        var grownUp = members.Any(m => m.GrevId == viewer && m.Role != "child");
        var children = members.Where(m => m.Role == "child").Select(m => m.GrevId).ToHashSet();
        return ([.. all.Where(f => f.Day == Text(today)).Select(f => f.MemberId)],
            viewer is null ? [] : [.. all.Where(f => f.MemberId == viewer || (grownUp && children.Contains(f.MemberId)))]);
    }

    public void ForgetMember(string memberId) => Execute("DELETE FROM feelings WHERE member_id = $id;", ("$id", memberId));

    private SqliteConnection Open() { var c = new SqliteConnection(_connectionString); c.Open(); return c; }

    private void Execute(string sql, params (string Name, object? Value)[] parameters)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        command.ExecuteNonQuery();
    }
}
