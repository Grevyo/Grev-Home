using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Data;

/// <param name="Birthday">yyyy-MM-dd, or --MM-dd when the year isn't given; null when not set.</param>
public sealed record Member(string GrevId, string Name, string Colour, bool HasPin, bool IsAdmin, DateTimeOffset Created, string? Birthday = null);

public sealed record Place(string Name, double Latitude, double Longitude, string? Timezone);

/// <summary>
/// Local household data: settings, members and their PINs. SQLite in the agent's data folder is the
/// source of truth on the device; nothing here needs the internet.
/// </summary>
public sealed class HomeStore
{
    private readonly string _connectionString;

    public HomeStore(AgentOptions options)
    {
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(options.DataDirectory, "grevos.db"),
            Pooling = false,
        }.ToString();
        Migrate();
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }

    private void Migrate()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS members (
                grev_id  TEXT PRIMARY KEY,
                name     TEXT NOT NULL,
                colour   TEXT NOT NULL,
                pin_hash TEXT NULL,
                is_admin INTEGER NOT NULL DEFAULT 0,
                created  TEXT NOT NULL
            );
            """;
        command.ExecuteNonQuery();
        // Birthdays came later: add the column to older databases.
        command.CommandText = "SELECT COUNT(*) FROM pragma_table_info('members') WHERE name = 'birthday'";
        if (Convert.ToInt32(command.ExecuteScalar(), System.Globalization.CultureInfo.InvariantCulture) == 0)
        {
            command.CommandText = "ALTER TABLE members ADD COLUMN birthday TEXT NULL";
            command.ExecuteNonQuery();
        }
    }

    // ---- settings -------------------------------------------------------------------------------

    public string? GetSetting(string key)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT value FROM settings WHERE key = $key";
        command.Parameters.AddWithValue("$key", key);
        return command.ExecuteScalar() as string;
    }

    public void SetSetting(string key, string? value)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        if (value is null)
        {
            command.CommandText = "DELETE FROM settings WHERE key = $key";
        }
        else
        {
            command.CommandText = "INSERT INTO settings(key, value) VALUES($key, $value) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
            command.Parameters.AddWithValue("$value", value);
        }
        command.Parameters.AddWithValue("$key", key);
        command.ExecuteNonQuery();
    }

    public bool SetupComplete => GetSetting("setup.complete") == "true";

    public string? HouseholdName => GetSetting("household.name");

    public Place? Location
    {
        get
        {
            var name = GetSetting("location.name");
            if (name is null ||
                !double.TryParse(GetSetting("location.latitude"), System.Globalization.CultureInfo.InvariantCulture, out var lat) ||
                !double.TryParse(GetSetting("location.longitude"), System.Globalization.CultureInfo.InvariantCulture, out var lon))
            {
                return null;
            }
            return new Place(name, lat, lon, GetSetting("location.timezone"));
        }
    }

    public void SetLocation(Place place)
    {
        var inv = System.Globalization.CultureInfo.InvariantCulture;
        SetSetting("location.name", place.Name);
        SetSetting("location.latitude", place.Latitude.ToString(inv));
        SetSetting("location.longitude", place.Longitude.ToString(inv));
        SetSetting("location.timezone", place.Timezone);
    }

    // ---- members --------------------------------------------------------------------------------

    public IReadOnlyList<Member> GetMembers()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT grev_id, name, colour, pin_hash IS NOT NULL, is_admin, created, birthday FROM members ORDER BY created";
        using var reader = command.ExecuteReader();
        var members = new List<Member>();
        while (reader.Read())
        {
            members.Add(new Member(
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetBoolean(3),
                reader.GetBoolean(4),
                DateTimeOffset.Parse(reader.GetString(5), System.Globalization.CultureInfo.InvariantCulture),
                reader.IsDBNull(6) ? null : reader.GetString(6)));
        }
        return members;
    }

    public Member? GetMember(string grevId) => GetMembers().FirstOrDefault(m => m.GrevId == grevId);

    public Member AddMember(string name, string colour, string? pin, bool isAdmin)
    {
        var member = new Member(NewGrevId(), name.Trim(), colour, pin is not null, isAdmin, DateTimeOffset.UtcNow);
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "INSERT INTO members(grev_id, name, colour, pin_hash, is_admin, created) VALUES($id, $name, $colour, $pin, $admin, $created)";
        command.Parameters.AddWithValue("$id", member.GrevId);
        command.Parameters.AddWithValue("$name", member.Name);
        command.Parameters.AddWithValue("$colour", member.Colour);
        command.Parameters.AddWithValue("$pin", pin is null ? DBNull.Value : PinHasher.Hash(pin));
        command.Parameters.AddWithValue("$admin", isAdmin ? 1 : 0);
        command.Parameters.AddWithValue("$created", member.Created.ToString("O"));
        command.ExecuteNonQuery();
        return member;
    }

    /// <summary>Sets (or with null clears) a member's birthday: yyyy-MM-dd, or --MM-dd without the year.</summary>
    public bool SetBirthday(string grevId, string? birthday)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE members SET birthday = $b WHERE grev_id = $id";
        command.Parameters.AddWithValue("$b", birthday is null ? DBNull.Value : birthday);
        command.Parameters.AddWithValue("$id", grevId);
        return command.ExecuteNonQuery() > 0;
    }

    /// <summary>
    /// The next birthday on or after a day, and the age then (null without a year). 29 February birthdays are
    /// on 28 February in other years.
    /// </summary>
    public static (DateOnly Day, int? Age)? NextBirthday(string? birthday, DateOnly from)
    {
        if (birthday is not { Length: >= 7 }) return null;
        var parts = birthday.TrimStart('-').Split('-');
        int? year = parts.Length == 3 && int.TryParse(parts[0], System.Globalization.CultureInfo.InvariantCulture, out var y) ? y : null;
        var md = parts.Length == 3 ? parts[1..] : parts;
        if (md.Length != 2 || !int.TryParse(md[0], System.Globalization.CultureInfo.InvariantCulture, out var month) || !int.TryParse(md[1], System.Globalization.CultureInfo.InvariantCulture, out var dayOfMonth)) return null;
        if (month is < 1 or > 12 || dayOfMonth < 1 || dayOfMonth > (month == 2 ? 29 : DateTime.DaysInMonth(2001, month))) return null;
        DateOnly On(int y2) => new(y2, month, Math.Min(dayOfMonth, DateTime.DaysInMonth(y2, month)));
        var next = On(from.Year);
        if (next < from) next = On(from.Year + 1);
        return (next, year is { } born ? next.Year - born : null);
    }

    public bool VerifyPin(string grevId, string? pin)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT pin_hash FROM members WHERE grev_id = $id";
        command.Parameters.AddWithValue("$id", grevId);
        var result = command.ExecuteScalar();
        if (result is null) return false;               // no such member
        if (result is DBNull) return true;              // member has no PIN
        return pin is not null && PinHasher.Verify(pin, (string)result);
    }

    public bool RemoveMember(string grevId)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM members WHERE grev_id = $id";
        command.Parameters.AddWithValue("$id", grevId);
        return command.ExecuteNonQuery() > 0;
    }

    /// <summary>A permanent local identity, in the same spirit as Grevstation's GrevID.</summary>
    private static string NewGrevId() => "GH-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(6));
}

public static class PinHasher
{
    private const int Iterations = 120_000;

    public static string Hash(string pin)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(pin, salt, Iterations, HashAlgorithmName.SHA256, 32);
        return $"pbkdf2-sha256${Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public static bool Verify(string pin, string stored)
    {
        var parts = stored.Split('$');
        if (parts.Length != 4 || parts[0] != "pbkdf2-sha256" || !int.TryParse(parts[1], out var iterations)) return false;
        var salt = Convert.FromBase64String(parts[2]);
        var expected = Convert.FromBase64String(parts[3]);
        var actual = Rfc2898DeriveBytes.Pbkdf2(pin, salt, iterations, HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(actual, expected);
    }
}
