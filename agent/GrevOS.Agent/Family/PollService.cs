using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Family;

/// <summary>A family vote: "What's for tea?", "Film night". Each member has one vote, which they can change.</summary>
public sealed record Poll(string Id, string Question, string Emoji, IReadOnlyList<string> Options, string? CreatedBy,
    DateTimeOffset Created, DateTimeOffset? Closed, IReadOnlyList<PollVote> Votes)
{
    /// <summary>The option(s) with the most votes; empty before anyone votes.</summary>
    public IReadOnlyList<int> Leading
    {
        get
        {
            if (Votes.Count == 0) return [];
            var counts = Votes.GroupBy(v => v.Option).ToDictionary(g => g.Key, g => g.Count());
            var top = counts.Values.Max();
            return counts.Where(c => c.Value == top).Select(c => c.Key).Order().ToList();
        }
    }
}

public sealed record PollVote(string MemberId, int Option);

public sealed class PollService
{
    private readonly string _connectionString;
    private readonly TimeProvider _time;

    public PollService(AgentOptions options, TimeProvider? time = null)
    {
        _time = time ?? TimeProvider.System;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = false }.ToString();
        Execute("""
            CREATE TABLE IF NOT EXISTS polls (
                id TEXT PRIMARY KEY, question TEXT NOT NULL, emoji TEXT NOT NULL, options TEXT NOT NULL, created_by TEXT,
                created TEXT NOT NULL, closed TEXT);
            CREATE TABLE IF NOT EXISTS poll_votes (
                poll_id TEXT NOT NULL, member_id TEXT NOT NULL, option INTEGER NOT NULL, PRIMARY KEY (poll_id, member_id));
            """);
    }

    /// <summary>Open votes first, then the last few closed ones.</summary>
    public IReadOnlyList<Poll> List()
    {
        var votes = Query("SELECT poll_id, member_id, option FROM poll_votes", r => (r.GetString(0), new PollVote(r.GetString(1), r.GetInt32(2))))
            .ToLookup(x => x.Item1, x => x.Item2);
        var polls = Query("SELECT id, question, emoji, options, created_by, created, closed FROM polls ORDER BY created DESC", r => new Poll(
            r.GetString(0), r.GetString(1), r.GetString(2), JsonSerializer.Deserialize<List<string>>(r.GetString(3)) ?? [],
            r.IsDBNull(4) ? null : r.GetString(4), DateTimeOffset.Parse(r.GetString(5), CultureInfo.InvariantCulture),
            r.IsDBNull(6) ? null : DateTimeOffset.Parse(r.GetString(6), CultureInfo.InvariantCulture), []));
        var withVotes = polls.Select(p => p with { Votes = votes[p.Id].ToList() }).ToList();
        return [.. withVotes.Where(p => p.Closed is null), .. withVotes.Where(p => p.Closed is not null).Take(10)];
    }

    public Poll? Get(string id) => List().FirstOrDefault(p => p.Id == id);

    public Poll Add(string question, string emoji, IReadOnlyList<string> options, string? createdBy)
    {
        var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
        Execute("INSERT INTO polls(id, question, emoji, options, created_by, created) VALUES ($id, $q, $e, $o, $by, $at)",
            ("$id", id), ("$q", question), ("$e", emoji), ("$o", JsonSerializer.Serialize(options)), ("$by", createdBy), ("$at", _time.GetUtcNow().ToString("O")));
        // Closed votes older than the last ten are tidied away.
        Execute("""
            DELETE FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE closed IS NOT NULL ORDER BY created DESC LIMIT -1 OFFSET 10);
            DELETE FROM polls WHERE id IN (SELECT id FROM polls WHERE closed IS NOT NULL ORDER BY created DESC LIMIT -1 OFFSET 10);
            """);
        return Get(id)!;
    }

    /// <summary>Records (or changes) a member's vote. Tapping the option they already chose takes the vote back.</summary>
    public (Poll? Poll, string? Error) Vote(string pollId, string memberId, int option)
    {
        if (Get(pollId) is not { } poll) return (null, "That vote was not found.");
        if (poll.Closed is not null) return (null, "That vote has finished.");
        if (option < 0 || option >= poll.Options.Count) return (null, "Choose one of the answers.");
        if (poll.Votes.Any(v => v.MemberId == memberId && v.Option == option))
            Execute("DELETE FROM poll_votes WHERE poll_id = $p AND member_id = $m", ("$p", pollId), ("$m", memberId));
        else
            Execute("INSERT INTO poll_votes(poll_id, member_id, option) VALUES ($p, $m, $o) ON CONFLICT(poll_id, member_id) DO UPDATE SET option = $o",
                ("$p", pollId), ("$m", memberId), ("$o", option));
        return (Get(pollId), null);
    }

    public Poll? Close(string pollId)
    {
        Execute("UPDATE polls SET closed = $at WHERE id = $id AND closed IS NULL", ("$at", _time.GetUtcNow().ToString("O")), ("$id", pollId));
        return Get(pollId);
    }

    public bool Remove(string pollId)
    {
        Execute("DELETE FROM poll_votes WHERE poll_id = $id", ("$id", pollId));
        return Execute("DELETE FROM polls WHERE id = $id", ("$id", pollId)) > 0;
    }

    public void ForgetMember(string memberId) => Execute(
        "DELETE FROM poll_votes WHERE member_id = $id; UPDATE polls SET created_by = NULL WHERE created_by = $id;", ("$id", memberId));

    private SqliteConnection Open() { var c = new SqliteConnection(_connectionString); c.Open(); return c; }

    private int Execute(string sql, params (string Name, object? Value)[] parameters)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        return command.ExecuteNonQuery();
    }

    private List<T> Query<T>(string sql, Func<SqliteDataReader, T> map, params (string Name, object? Value)[] parameters)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        using var reader = command.ExecuteReader();
        var rows = new List<T>();
        while (reader.Read()) rows.Add(map(reader));
        return rows;
    }
}
