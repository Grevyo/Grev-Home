using System.Globalization;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Family;

/// <summary>A child's pocket money: what they can spend, and their weekly pocket money.</summary>
/// <param name="Weekly">Pocket money each week, in pence (0: none).</param>
/// <param name="PayDay">0 = Sunday … 6 = Saturday.</param>
public sealed record MoneyAccount(string MemberId, int Balance, int Weekly, int PayDay, int SavedInGoals);

/// <summary>Something a child is saving up for.</summary>
public sealed record SavingsGoal(string Id, string MemberId, string Title, string Emoji, int Target, int Saved, DateTimeOffset Created, DateTimeOffset? Reached);

/// <summary>One movement of money. Pence; positive in, negative out. GoalId set: it moved into or out of a goal.</summary>
public sealed record MoneyMove(string Id, string MemberId, int Amount, string Kind, string Note, string? GoalId, DateTimeOffset At);

/// <summary>
/// Pocket money, kept in pence so it always adds up. Each child has spending money and any number of savings
/// goals; weekly pocket money is paid in on their pay day (the first time anything looks after that day starts).
/// Grown-ups add and take out money (it mirrors real coins); children move their own money into goals.
/// </summary>
public sealed class MoneyService
{
    public static readonly string[] Kinds = ["pocket money", "gift", "earned", "spent", "saved", "taken from savings", "goal bought", "correction"];
    private readonly string _connectionString;
    private readonly TimeProvider _time;
    private readonly Lock _payLock = new();

    public MoneyService(AgentOptions options, TimeProvider? time = null)
    {
        _time = time ?? TimeProvider.System;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = false }.ToString();
        Execute("""
            CREATE TABLE IF NOT EXISTS money_accounts (
                member_id TEXT PRIMARY KEY, weekly INTEGER NOT NULL DEFAULT 0, pay_day INTEGER NOT NULL DEFAULT 6, last_paid TEXT);
            CREATE TABLE IF NOT EXISTS money_goals (
                id TEXT PRIMARY KEY, member_id TEXT NOT NULL, title TEXT NOT NULL, emoji TEXT NOT NULL, target INTEGER NOT NULL,
                created TEXT NOT NULL, reached TEXT);
            CREATE TABLE IF NOT EXISTS money_moves (
                id TEXT PRIMARY KEY, member_id TEXT NOT NULL, amount INTEGER NOT NULL, kind TEXT NOT NULL, note TEXT NOT NULL,
                goal_id TEXT, at TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS money_moves_member ON money_moves(member_id, at);
            """);
    }

    private DateOnly Today => DateOnly.FromDateTime(_time.GetLocalNow().DateTime);

    public IReadOnlyList<MoneyAccount> Accounts(IEnumerable<string> memberIds)
    {
        PayPocketMoney();
        var settings = Query("SELECT member_id, weekly, pay_day FROM money_accounts", r => (r.GetString(0), r.GetInt32(1), r.GetInt32(2)))
            .ToDictionary(x => x.Item1, x => (Weekly: x.Item2, PayDay: x.Item3));
        var spending = Query("SELECT member_id, SUM(amount) FROM money_moves WHERE goal_id IS NULL GROUP BY member_id", r => (r.GetString(0), r.GetInt32(1)))
            .ToDictionary(x => x.Item1, x => x.Item2);
        var goals = Query("SELECT member_id, SUM(amount) FROM money_moves WHERE goal_id IS NOT NULL GROUP BY member_id",
            r => (r.GetString(0), r.GetInt32(1))).ToDictionary(x => x.Item1, x => x.Item2);
        return memberIds.Select(id => new MoneyAccount(id, spending.GetValueOrDefault(id), settings.GetValueOrDefault(id).Weekly,
            settings.TryGetValue(id, out var s) ? s.PayDay : 6, goals.GetValueOrDefault(id))).ToList();
    }

    public int Balance(string memberId) =>
        Query("SELECT COALESCE(SUM(amount), 0) FROM money_moves WHERE member_id = $m AND goal_id IS NULL", r => r.GetInt32(0), ("$m", memberId))[0];

    /// <summary>Sets weekly pocket money. If today is pay day and nothing was paid yet, it's paid today.</summary>
    public void SetPocketMoney(string memberId, int weekly, int payDay)
    {
        var yesterday = Today.AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        Execute("""
            INSERT INTO money_accounts(member_id, weekly, pay_day, last_paid) VALUES ($m, $w, $d, $y)
            ON CONFLICT(member_id) DO UPDATE SET weekly = $w, pay_day = $d, last_paid = COALESCE(last_paid, $y)
            """, ("$m", memberId), ("$w", weekly), ("$d", payDay), ("$y", yesterday));
        PayPocketMoney();
    }

    /// <summary>Pays weekly pocket money for every pay day since it was last paid (catching up after the screen was off).</summary>
    public int PayPocketMoney()
    {
        lock (_payLock)
        {
            var today = Today;
            var paid = 0;
            foreach (var (member, weekly, payDay, last) in Query("SELECT member_id, weekly, pay_day, last_paid FROM money_accounts WHERE weekly > 0",
                r => (r.GetString(0), r.GetInt32(1), r.GetInt32(2), r.IsDBNull(3) ? null : r.GetString(3))))
            {
                var from = last is not null && DateOnly.TryParse(last, CultureInfo.InvariantCulture, out var l) ? l.AddDays(1) : today;
                // A screen switched off for months shouldn't pay out a fortune at once: at most 8 weeks are caught up.
                if (from < today.AddDays(-56)) from = today.AddDays(-56);
                for (var day = from; day <= today; day = day.AddDays(1))
                {
                    if ((int)day.DayOfWeek != payDay) continue;
                    Add(member, weekly, "pocket money", $"Pocket money for {day.ToString("d MMM", CultureInfo.InvariantCulture)}", null);
                    paid++;
                }
                Execute("UPDATE money_accounts SET last_paid = $t WHERE member_id = $m", ("$t", today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)), ("$m", member));
            }
            return paid;
        }
    }

    /// <summary>Money in or out of spending money (a grown-up's job). Returns an error when there isn't enough.</summary>
    public (MoneyMove? Move, string? Error) Change(string memberId, int amount, string kind, string? note)
    {
        if (amount < 0 && Balance(memberId) + amount < 0) return (null, $"There's only {Pounds(Balance(memberId))} to spend.");
        return (Add(memberId, amount, kind, string.IsNullOrWhiteSpace(note) ? Title(kind) : note.Trim(), null), null);
    }

    public IReadOnlyList<SavingsGoal> Goals(string? memberId, bool includeReached = true) => Query("""
        SELECT g.id, g.member_id, g.title, g.emoji, g.target, COALESCE((SELECT SUM(amount) FROM money_moves WHERE goal_id = g.id), 0), g.created, g.reached
        FROM money_goals g WHERE ($m IS NULL OR g.member_id = $m) AND ($all = 1 OR g.reached IS NULL)
        ORDER BY g.reached IS NOT NULL, g.created
        """, r => new SavingsGoal(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetInt32(4), r.GetInt32(5),
            DateTimeOffset.Parse(r.GetString(6), CultureInfo.InvariantCulture), r.IsDBNull(7) ? null : DateTimeOffset.Parse(r.GetString(7), CultureInfo.InvariantCulture)),
        ("$m", memberId), ("$all", includeReached ? 1 : 0));

    public SavingsGoal? Goal(string id) => Goals(null).FirstOrDefault(g => g.Id == id);

    public SavingsGoal AddGoal(string memberId, string title, string emoji, int target)
    {
        var id = NewId();
        Execute("INSERT INTO money_goals(id, member_id, title, emoji, target, created) VALUES ($id, $m, $t, $e, $target, $c)",
            ("$id", id), ("$m", memberId), ("$t", title), ("$e", emoji), ("$target", target), ("$c", _time.GetUtcNow().ToString("O")));
        return Goal(id)!;
    }

    /// <summary>Moves money between spending money and a goal (positive: into the goal).</summary>
    public (SavingsGoal? Goal, string? Error) MoveToGoal(string goalId, int amount)
    {
        if (Goal(goalId) is not { Reached: null } goal) return (null, "That goal was not found.");
        if (amount > 0 && Balance(goal.MemberId) < amount) return (null, $"There's only {Pounds(Balance(goal.MemberId))} to save.");
        if (amount < 0 && goal.Saved + amount < 0) return (null, $"There's only {Pounds(goal.Saved)} in {goal.Title}.");
        var at = _time.GetUtcNow();
        Add(goal.MemberId, -amount, amount > 0 ? "saved" : "taken from savings", amount > 0 ? $"Saved for {goal.Title}" : $"Taken out of {goal.Title}", null, at);
        Add(goal.MemberId, amount, amount > 0 ? "saved" : "taken from savings", amount > 0 ? $"Saved for {goal.Title}" : $"Taken out of {goal.Title}", goal.Id, at);
        return (Goal(goalId), null);
    }

    /// <summary>The goal was bought: its savings come out, pay for it, and anything extra stays as spending money.</summary>
    public (SavingsGoal? Goal, string? Error) Reach(string goalId)
    {
        if (Goal(goalId) is not { Reached: null } goal) return (null, "That goal was not found.");
        if (goal.Saved < goal.Target) return (null, $"{goal.Title} needs {Pounds(goal.Target - goal.Saved)} more.");
        MoveToGoal(goalId, -goal.Saved);
        Add(goal.MemberId, -goal.Target, "goal bought", $"Bought {goal.Title}", null);
        Execute("UPDATE money_goals SET reached = $at WHERE id = $id", ("$at", _time.GetUtcNow().ToString("O")), ("$id", goalId));
        return (Goal(goalId), null);
    }

    /// <summary>Removes a goal; what was saved goes back to spending money.</summary>
    public bool RemoveGoal(string goalId)
    {
        if (Goal(goalId) is not { } goal) return false;
        if (goal.Saved > 0) MoveToGoal(goalId, -goal.Saved);
        Execute("DELETE FROM money_moves WHERE goal_id = $id", ("$id", goalId));
        return Execute("DELETE FROM money_goals WHERE id = $id", ("$id", goalId)) > 0;
    }

    /// <summary>Spending money in and out, newest first (moves into goals show as "saved").</summary>
    public IReadOnlyList<MoneyMove> History(string memberId, int limit = 60) => Query(
        "SELECT id, member_id, amount, kind, note, goal_id, at FROM money_moves WHERE member_id = $m AND goal_id IS NULL ORDER BY at DESC LIMIT $n",
        r => new MoneyMove(r.GetString(0), r.GetString(1), r.GetInt32(2), r.GetString(3), r.GetString(4), r.IsDBNull(5) ? null : r.GetString(5),
            DateTimeOffset.Parse(r.GetString(6), CultureInfo.InvariantCulture)), ("$m", memberId), ("$n", limit));

    public void ForgetMember(string memberId) => Execute(
        "DELETE FROM money_moves WHERE member_id = $id; DELETE FROM money_goals WHERE member_id = $id; DELETE FROM money_accounts WHERE member_id = $id;", ("$id", memberId));

    /// <summary>"£2.50", "50p".</summary>
    public static string Pounds(int pence) => Math.Abs(pence) < 100 && pence != 0
        ? $"{(pence < 0 ? "-" : "")}{Math.Abs(pence)}p"
        : $"{(pence < 0 ? "-" : "")}£{Math.Abs(pence) / 100}.{Math.Abs(pence) % 100:00}";

    private MoneyMove Add(string memberId, int amount, string kind, string note, string? goalId, DateTimeOffset? at = null)
    {
        var move = new MoneyMove(NewId(), memberId, amount, kind, note, goalId, at ?? _time.GetUtcNow());
        Execute("INSERT INTO money_moves(id, member_id, amount, kind, note, goal_id, at) VALUES ($id, $m, $a, $k, $n, $g, $at)",
            ("$id", move.Id), ("$m", memberId), ("$a", amount), ("$k", kind), ("$n", note), ("$g", goalId), ("$at", move.At.ToString("O")));
        return move;
    }

    private static string Title(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];
    private static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();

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
