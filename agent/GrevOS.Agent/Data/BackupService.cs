using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Data;

/// <summary>A copy of the family's things: when it was made, how big it is, and whether someone asked for it.</summary>
public sealed record Backup(string Id, DateTime At, long Bytes, bool ByHand);

/// <summary>
/// Copies of everything the family has put in (the database, and the message board's drawings and voice messages), kept in the
/// agent's own private folder. One is made each night, and the last week's are kept. They're for undoing a mistake: they
/// don't leave the tablet. Putting one back happens as the agent starts, before anything opens the database.
/// </summary>
public sealed partial class BackupService(AgentOptions options, TimeProvider? time = null)
{
    private const int KeepNightly = 7;
    private const int KeepByHand = 3;
    private const long Spare = 500_000_000; // always left free on the drive
    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly Lock _gate = new();

    private string Folder => Path.Combine(options.DataDirectory, "backups");
    private static string Database(AgentOptions options) => Path.Combine(options.DataDirectory, "grevos.db");
    private static string Waiting(AgentOptions options) => Path.Combine(options.DataDirectory, "restore");

    [GeneratedRegex(@"^\d{8}-\d{6}(-by-hand)?$")]
    private static partial Regex Name();

    /// <summary>Newest first.</summary>
    public IReadOnlyList<Backup> List() => !Directory.Exists(Folder) ? [] : Directory.EnumerateDirectories(Folder)
        .Select(d => new DirectoryInfo(d)).Where(d => Name().IsMatch(d.Name) && File.Exists(Path.Combine(d.FullName, "grevos.db")))
        .Select(d => new Backup(d.Name, DateTime.ParseExact(d.Name[..15], "yyyyMMdd-HHmmss", CultureInfo.InvariantCulture),
            d.EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length), d.Name.EndsWith("-by-hand", StringComparison.Ordinal)))
        .OrderByDescending(b => b.At).ToList();

    /// <summary>Makes one now. Throws InvalidOperationException, saying why, when there isn't room.</summary>
    public Backup Make(bool byHand)
    {
        lock (_gate)
        {
            var size = new FileInfo(Database(options)).Length;
            if (Files.FilesService.Free(options.DataDirectory) is { } free && free < size * 2 + Spare)
                throw new InvalidOperationException("There isn't enough room on this screen for a backup.");
            var id = _time.GetLocalNow().ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture) + (byHand ? "-by-hand" : "");
            // Made under another name first, so half of one is never listed.
            var making = Path.Combine(Folder, "making");
            if (Directory.Exists(making)) Directory.Delete(making, recursive: true);
            Directory.CreateDirectory(making);
            using (var connection = Open(Database(options), SqliteOpenMode.ReadWrite))
            using (var command = connection.CreateCommand())
            {
                command.CommandText = "VACUUM INTO $to";
                command.Parameters.AddWithValue("$to", Path.Combine(making, "grevos.db"));
                command.ExecuteNonQuery();
            }
            CopyNotes(Path.Combine(options.DataDirectory, "notes"), Path.Combine(making, "notes"));
            var to = Path.Combine(Folder, id);
            if (Directory.Exists(to)) Directory.Delete(to, recursive: true); // twice in a second
            Directory.Move(making, to);
            var all = List();
            foreach (var old in all.Where(b => !b.ByHand).Skip(KeepNightly).Concat(all.Where(b => b.ByHand).Skip(KeepByHand)))
                Directory.Delete(Path.Combine(Folder, old.Id), recursive: true);
            return all.First(b => b.Id == id);
        }
    }

    /// <summary>Makes tonight's, from 3am, if there isn't one yet. A tablet that was off then makes it when it's next on.</summary>
    public bool MakeNightly()
    {
        var now = _time.GetLocalNow().DateTime;
        if (now.Hour < 3 || !File.Exists(Database(options)) || List().Any(b => !b.ByHand && b.At.Date == now.Date)) return false;
        Make(byHand: false);
        return true;
    }

    /// <summary>
    /// Gets a backup ready to go back in when the agent next starts, after making one of how things are now. False when there's
    /// no such backup. Throws InvalidOperationException when it can't be read.
    /// </summary>
    public bool Stage(string id)
    {
        if (!Name().IsMatch(id) || List().All(b => b.Id != id)) return false;
        lock (_gate)
        {
            var from = Path.Combine(Folder, id);
            Check(Path.Combine(from, "grevos.db"));
            var waiting = Waiting(options);
            if (Directory.Exists(waiting)) Directory.Delete(waiting, recursive: true);
            Directory.CreateDirectory(waiting);
            CopyNotes(Path.Combine(from, "notes"), Path.Combine(waiting, "notes"));
            File.Copy(Path.Combine(from, "grevos.db"), Path.Combine(waiting, "copying.db"));
            Make(byHand: true); // so putting it back can be undone; this can clear away the one being used, which is copied by now
            File.Move(Path.Combine(waiting, "copying.db"), Path.Combine(waiting, "grevos.db")); // only now is it ready
            return true;
        }
    }

    /// <summary>Puts a staged backup in place. Must run before anything opens the database.</summary>
    public static bool FinishRestore(AgentOptions options)
    {
        var waiting = Waiting(options);
        var staged = Path.Combine(waiting, "grevos.db");
        if (!File.Exists(staged)) return false;
        CopyNotes(Path.Combine(waiting, "notes"), Path.Combine(options.DataDirectory, "notes"));
        // The old database's journal must not be played into this one. If the power goes here, the next start carries on.
        foreach (var journal in new[] { "-wal", "-shm" }) File.Delete(Database(options) + journal);
        File.Move(staged, Database(options), overwrite: true);
        Directory.Delete(waiting, recursive: true);
        return true;
    }

    private static void Check(string file)
    {
        try
        {
            using var connection = Open(file, SqliteOpenMode.ReadOnly);
            using var command = connection.CreateCommand();
            command.CommandText = "PRAGMA quick_check";
            if (command.ExecuteScalar() as string != "ok") throw new InvalidOperationException("That backup is damaged. Try another.");
            command.CommandText = "SELECT COUNT(*) FROM members";
            command.ExecuteScalar();
        }
        catch (SqliteException) { throw new InvalidOperationException("That backup is damaged. Try another."); }
    }

    private static SqliteConnection Open(string file, SqliteOpenMode mode)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = file, Mode = mode, Pooling = false }.ToString());
        connection.Open();
        return connection;
    }

    private static void CopyNotes(string from, string to)
    {
        if (!Directory.Exists(from)) return;
        Directory.CreateDirectory(to);
        foreach (var file in Directory.EnumerateFiles(from))
            try { File.Copy(file, Path.Combine(to, Path.GetFileName(file)), overwrite: true); }
            catch (FileNotFoundException) { /* its note was just taken down */ }
    }
}

/// <summary>Looks every half hour whether tonight's backup is still to make.</summary>
public sealed class BackupWorker(BackupService backups, ILogger<BackupWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(30));
        await Task.Delay(TimeSpan.FromMinutes(3), stoppingToken).ConfigureAwait(false); // not while everything is starting
        do
        {
            try { backups.MakeNightly(); }
            catch (Exception e) { log.LogWarning(e, "Backup: could not make tonight's"); }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false));
    }
}
