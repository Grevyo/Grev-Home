using System.Globalization;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Calendar;

/// <summary>
/// The UK's bank holidays, from gov.uk. They're never put on the calendar: a work or school day on one offers
/// Bank holiday first when someone marks it. Asked for when one is opened, and kept for a month, so it works offline.
/// </summary>
public sealed class BankHolidays(HomeStore store, IHttpClientFactory http, ILogger<BankHolidays> log)
{
    public const string Url = "https://www.gov.uk/bank-holidays.json";
    private const string NationKey = "calendar.nation", DaysKey = "calendar.bankHolidays", WhenKey = "calendar.bankHolidaysAt";
    public static readonly string[] Nations = ["england-and-wales", "scotland", "northern-ireland"];
    private readonly SemaphoreSlim _one = new(1, 1);
    private DateTimeOffset _notBefore;

    public string Nation
    {
        get => store.GetSetting(NationKey) ?? Nations[0];
        set => store.SetSetting(NationKey, value);
    }

    /// <summary>Each one's name by its day (yyyy-MM-dd), where they live. Empty if they've never been reached.</summary>
    public async Task<IReadOnlyDictionary<string, string>> DaysAsync(CancellationToken ct)
    {
        await _one.WaitAsync(ct);
        try
        {
            if (DateTimeOffset.UtcNow > _notBefore && !Fresh())
            {
                _notBefore = DateTimeOffset.UtcNow.AddHours(1); // not asked again straight away if it can't be reached
                try { await FetchAsync(ct); }
                catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidOperationException or KeyNotFoundException || (ex is TaskCanceledException && !ct.IsCancellationRequested))
                {
                    log.LogInformation("Couldn't get the bank holidays: {Message}", ex.Message);
                }
            }
        }
        finally { _one.Release(); }
        return store.GetSetting(DaysKey) is { } kept && JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, string>>>(kept)!.TryGetValue(Nation, out var days) ? days : new Dictionary<string, string>();
    }

    private bool Fresh() => DateTimeOffset.TryParse(store.GetSetting(WhenKey), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) && DateTimeOffset.UtcNow - at < TimeSpan.FromDays(30);

    private async Task FetchAsync(CancellationToken ct)
    {
        using var client = http.CreateClient(CalendarService.HttpClientName);
        using var found = JsonDocument.Parse(await client.GetStringAsync(Url, ct));
        var today = DateTime.Today.AddYears(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var all = new Dictionary<string, Dictionary<string, string>>();
        foreach (var nation in Nations)
        {
            var days = all[nation] = [];
            foreach (var e in found.RootElement.GetProperty(nation).GetProperty("events").EnumerateArray())
            {
                if (e.GetProperty("date").GetString() is { Length: 10 } day && string.CompareOrdinal(day, today) >= 0 && e.GetProperty("title").GetString() is { Length: > 0 and <= 100 } title) days[day] = title;
            }
        }
        store.SetSetting(DaysKey, JsonSerializer.Serialize(all));
        store.SetSetting(WhenKey, DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
    }
}
