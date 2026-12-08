using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Online;

/// <summary>How long it takes to drive from home to a place, in minutes.</summary>
public sealed record TravelTime(string To, int Minutes, double Kilometres);

/// <summary>
/// Leave-by alerts: how long it takes to drive from home to an event's place, so the screen and the Dots can say when to
/// leave. Off until someone turns it on in Settings, because the place's address goes to OpenStreetMap to find it.
/// Answers are kept for a day (and a place it can't find, for an hour), so each place is looked up rarely.
/// </summary>
public sealed class TravelService(HttpClient http, AgentOptions options, HomeStore store, ILogger<TravelService> logger)
{
    public const string OnKey = "travel.leaveBy";
    // Shared by every copy (a typed HttpClient's service is made afresh each time), by where home is and the place.
    private static readonly ConcurrentDictionary<string, (TravelTime? Time, DateTimeOffset Until)> _known = new(StringComparer.OrdinalIgnoreCase);
    private static readonly SemaphoreSlim _one = new(1, 1); // OpenStreetMap asks for one request at a time

    public bool On
    {
        get => store.GetSetting(OnKey) == "true";
        set => store.SetSetting(OnKey, value ? "true" : null);
    }

    /// <summary>The drive from home to a place, or null when it's off, there's no home location, or the place can't be found.</summary>
    public async Task<TravelTime?> ToAsync(string place, CancellationToken ct)
    {
        place = place.Trim();
        if (!On || place.Length is < 3 or > 200 || store.Location is not { } home) return null;
        var key = $"{home.Latitude},{home.Longitude}|{place}";
        if (_known.TryGetValue(key, out var kept) && kept.Until > DateTimeOffset.UtcNow) return kept.Time;
        await _one.WaitAsync(ct);
        try
        {
            if (_known.TryGetValue(key, out kept) && kept.Until > DateTimeOffset.UtcNow) return kept.Time;
            var found = await FindAsync(place, home, ct);
            _known[key] = (found, DateTimeOffset.UtcNow + (found is null ? TimeSpan.FromHours(1) : TimeSpan.FromDays(1)));
            return found;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            logger.LogInformation("Couldn't work out the drive to a place: {Message}", ex.Message);
            return null;
        }
        finally { _one.Release(); }
    }

    private async Task<TravelTime?> FindAsync(string place, Place home, CancellationToken ct)
    {
        string N(double v) => v.ToString("0.#####", CultureInfo.InvariantCulture);
        // Near home first (a box about 100 km across), then anywhere.
        var box = $"{N(home.Longitude - 0.7)},{N(home.Latitude + 0.45)},{N(home.Longitude + 0.7)},{N(home.Latitude - 0.45)}";
        var search = $"{options.AddressBaseUrl}/search?q={Uri.EscapeDataString(place)}&format=jsonv2&limit=1&viewbox={box}";
        using var where = JsonDocument.Parse(await http.GetStringAsync(search, ct));
        if (where.RootElement.GetArrayLength() == 0) return null;
        var spot = where.RootElement[0];
        var (lat, lon) = (double.Parse(spot.GetProperty("lat").GetString()!, CultureInfo.InvariantCulture), double.Parse(spot.GetProperty("lon").GetString()!, CultureInfo.InvariantCulture));
        var route = $"{options.RouteBaseUrl}/route/v1/driving/{N(home.Longitude)},{N(home.Latitude)};{N(lon)},{N(lat)}?overview=false";
        using var way = JsonDocument.Parse(await http.GetStringAsync(route, ct));
        if (way.RootElement.GetProperty("code").GetString() != "Ok" || way.RootElement.GetProperty("routes").GetArrayLength() == 0) return null;
        var best = way.RootElement.GetProperty("routes")[0];
        var minutes = (int)Math.Ceiling(best.GetProperty("duration").GetDouble() / 60);
        return new TravelTime(place, Math.Max(1, minutes), Math.Round(best.GetProperty("distance").GetDouble() / 1000, 1));
    }
}
