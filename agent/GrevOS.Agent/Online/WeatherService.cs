using System.Globalization;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Online;

public sealed record WeatherNow(double Temperature, double FeelsLike, int Code, string Summary, string Icon, double WindSpeed, bool IsDay,
    int? Humidity = null, int? WindDirection = null, double? WindGusts = null);

public sealed record WeatherDay(string Date, double Max, double Min, int Code, string Summary, string Icon, int RainChance,
    string? Sunrise = null, string? Sunset = null, double? UvMax = null, double? RainMm = null, double? WindMax = null);

public sealed record WeatherHour(string Time, double Temperature, int Code, string Icon, int RainChance);

public sealed record WeatherReport(string Place, WeatherNow Now, IReadOnlyList<WeatherDay> Days, DateTimeOffset Fetched, bool Stale,
    IReadOnlyList<WeatherHour>? Hours = null, IReadOnlyList<string>? Tips = null, IReadOnlyList<string>? TomorrowTips = null);

/// <summary>
/// Weather and place search from Open-Meteo (free, no API key). The last good report is kept in memory and
/// on disk, so tiles keep showing weather when the internet drops.
/// </summary>
public sealed class WeatherService(HttpClient http, AgentOptions options, HomeStore store)
{
    private static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(15);
    private readonly SemaphoreSlim _lock = new(1, 1);
    private WeatherReport? _last;

    private string CacheFile => Path.Combine(options.DataDirectory, "weather-cache.json");

    public async Task<WeatherReport?> GetAsync(CancellationToken cancellationToken)
    {
        var place = store.Location;
        if (place is null) return null;

        await _lock.WaitAsync(cancellationToken);
        try
        {
            _last ??= LoadCache();
            if (_last is not null && _last.Place == place.Name && DateTimeOffset.UtcNow - _last.Fetched < CacheFor)
            {
                return _last;
            }

            try
            {
                var report = await FetchAsync(place, cancellationToken);
                _last = report;
                await File.WriteAllTextAsync(CacheFile, JsonSerializer.Serialize(report, JsonOptions.Default), cancellationToken);
                return report;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException)
            {
                return _last is not null && _last.Place == place.Name ? _last with { Stale = true } : null;
            }
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task<IReadOnlyList<Place>> SearchPlacesAsync(string query, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(query)) return [];
        var url = $"{options.GeocodingBaseUrl}/v1/search?name={Uri.EscapeDataString(query.Trim())}&count=8&language=en&format=json";
        using var document = JsonDocument.Parse(await http.GetStringAsync(url, cancellationToken));
        if (!document.RootElement.TryGetProperty("results", out var results)) return [];
        return results.EnumerateArray().Select(result =>
        {
            var parts = new[] { "name", "admin1", "country" }
                .Select(key => result.TryGetProperty(key, out var value) ? value.GetString() : null)
                .Where(value => !string.IsNullOrWhiteSpace(value))
                .Distinct();
            return new Place(
                string.Join(", ", parts),
                result.GetProperty("latitude").GetDouble(),
                result.GetProperty("longitude").GetDouble(),
                result.TryGetProperty("timezone", out var tz) ? tz.GetString() : null);
        }).ToList();
    }

    private async Task<WeatherReport> FetchAsync(Place place, CancellationToken cancellationToken)
    {
        var inv = CultureInfo.InvariantCulture;
        var url = $"{options.WeatherBaseUrl}/v1/forecast?latitude={place.Latitude.ToString(inv)}&longitude={place.Longitude.ToString(inv)}" +
                  "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day,relative_humidity_2m,wind_direction_10m,wind_gusts_10m" +
                  "&hourly=temperature_2m,weather_code,precipitation_probability,is_day" +
                  "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max,precipitation_sum,wind_speed_10m_max" +
                  "&timezone=auto&forecast_days=7&wind_speed_unit=mph";
        return Parse(await http.GetStringAsync(url, cancellationToken), place.Name, DateTimeOffset.UtcNow);
    }

    /// <summary>Reads an Open-Meteo forecast. Wind is in mph.</summary>
    public static WeatherReport Parse(string json, string placeName, DateTimeOffset fetched)
    {
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        var current = root.GetProperty("current");
        var code = current.GetProperty("weather_code").GetInt32();
        var isDay = current.GetProperty("is_day").GetInt32() == 1;
        var now = new WeatherNow(
            current.GetProperty("temperature_2m").GetDouble(),
            current.GetProperty("apparent_temperature").GetDouble(),
            code,
            WeatherCodes.Summary(code),
            WeatherCodes.Icon(code, isDay),
            current.GetProperty("wind_speed_10m").GetDouble(),
            isDay,
            (int?)Number(current, "relative_humidity_2m"),
            (int?)Number(current, "wind_direction_10m"),
            Number(current, "wind_gusts_10m"));

        var daily = root.GetProperty("daily");
        var dates = daily.GetProperty("time").EnumerateArray().Select(d => d.GetString()!).ToArray();
        var days = new List<WeatherDay>();
        for (var i = 0; i < dates.Length; i++)
        {
            var dayCode = daily.GetProperty("weather_code")[i].GetInt32();
            days.Add(new WeatherDay(
                dates[i],
                daily.GetProperty("temperature_2m_max")[i].GetDouble(),
                daily.GetProperty("temperature_2m_min")[i].GetDouble(),
                dayCode,
                WeatherCodes.Summary(dayCode),
                WeatherCodes.Icon(dayCode, true),
                (int)(Number(daily, "precipitation_probability_max", i) ?? 0),
                Text(daily, "sunrise", i), Text(daily, "sunset", i), Number(daily, "uv_index_max", i),
                Number(daily, "precipitation_sum", i), Number(daily, "wind_speed_10m_max", i)));
        }

        // The next 24 hours, from the current hour.
        var hours = new List<WeatherHour>();
        if (root.TryGetProperty("hourly", out var hourly) && hourly.TryGetProperty("time", out var times))
        {
            var currentHour = current.TryGetProperty("time", out var t) && t.GetString() is { Length: >= 13 } ct ? ct[..13] : null;
            var all = times.EnumerateArray().Select(x => x.GetString()!).ToArray();
            var from = currentHour is null ? 0 : Math.Max(0, Array.FindIndex(all, x => x.StartsWith(currentHour, StringComparison.Ordinal)));
            for (var i = from; i < all.Length && hours.Count < 24; i++)
            {
                var hourCode = (int)(Number(hourly, "weather_code", i) ?? 0);
                hours.Add(new WeatherHour(all[i], Number(hourly, "temperature_2m", i) ?? 0, hourCode,
                    WeatherCodes.Icon(hourCode, Number(hourly, "is_day", i) != 0), (int)(Number(hourly, "precipitation_probability", i) ?? 0)));
            }
        }
        return new WeatherReport(placeName, now, days, fetched, false, hours, Tips(now, days, hours), TomorrowTips(days, hours));
    }

    /// <summary>Plain advice for the family: coats, umbrellas, sun cream, washing.</summary>
    public static IReadOnlyList<string> Tips(WeatherNow now, IReadOnlyList<WeatherDay> days, IReadOnlyList<WeatherHour> hours)
    {
        var tips = new List<string>();
        if (days.Count == 0) return tips;
        var today = days[0];
        var daytime = hours.Take(12).ToList();
        var rainSoon = daytime.Where(h => h.RainChance >= 60).Select(h => h.Time).FirstOrDefault();
        if (rainSoon is { Length: >= 16 }) tips.Add($"☔ Rain likely from about {rainSoon[11..16]}: take an umbrella.");
        else if (today.RainChance >= 50) tips.Add("☔ Showers possible today: take an umbrella.");
        if (today.Min <= 1) tips.Add("🧊 Frost likely: allow time to de-ice the car.");
        else if (now.FeelsLike < 8) tips.Add("🧥 Cold out: wear a warm coat.");
        if (today.UvMax is >= 6) tips.Add("🧴 High UV: sun cream and hats.");
        else if (today.UvMax is >= 3 && today.Max >= 18) tips.Add("🧢 Moderate UV around midday.");
        if (today.WindMax is >= 40) tips.Add("💨 Very windy: secure the bins and garden furniture.");
        var dry = daytime.Count > 0 && daytime.All(h => h.RainChance < 25);
        if (dry && today.Max >= 12 && today.WindMax is >= 8) tips.Add("👕 Good drying day for the washing.");
        return tips;
    }

    /// <summary>The evening's advice for tomorrow: what to get ready tonight (umbrellas, de-icing, sun cream).</summary>
    public static IReadOnlyList<string> TomorrowTips(IReadOnlyList<WeatherDay> days, IReadOnlyList<WeatherHour> hours)
    {
        var tips = new List<string>();
        if (days.Count < 2) return tips;
        var day = days[1];
        // Tomorrow's daytime hours that the next-24-hours forecast reaches (7am to 6pm).
        var daytime = hours.Where(h => h.Time.StartsWith(day.Date, StringComparison.Ordinal) && h.Time.Length >= 13
            && int.TryParse(h.Time[11..13], CultureInfo.InvariantCulture, out var hour) && hour is >= 7 and <= 18).ToList();
        var rainFrom = daytime.Where(h => h.RainChance >= 60).Select(h => h.Time).FirstOrDefault();
        if (rainFrom is { Length: >= 16 }) tips.Add($"☔ Rain likely tomorrow from about {rainFrom[11..16]}: put umbrellas and coats by the door.");
        else if (day.RainChance >= 50) tips.Add("☔ Showers possible tomorrow: put umbrellas and coats by the door.");
        if (day.Min <= 1) tips.Add("🧊 Frost tonight: cover the windscreen or leave time to de-ice the car.");
        else if (day.Max < 8) tips.Add("🧥 Cold tomorrow: get warm coats, hats and gloves out.");
        if (day.UvMax is >= 6) tips.Add("🧴 High UV tomorrow: pack sun cream and hats.");
        if (day.WindMax is >= 40) tips.Add("💨 Very windy tomorrow: tie down or bring in anything loose tonight.");
        if (day.RainChance < 25 && day.Max >= 12 && day.WindMax is >= 8) tips.Add("👕 Good drying day tomorrow: hang the washing out.");
        return tips;
    }

    private static double? Number(JsonElement parent, string name, int? index = null)
    {
        if (!parent.TryGetProperty(name, out var value)) return null;
        if (index is int i) value = value.ValueKind == JsonValueKind.Array && i < value.GetArrayLength() ? value[i] : default;
        return value.ValueKind == JsonValueKind.Number ? value.GetDouble() : null;
    }

    private static string? Text(JsonElement parent, string name, int index) =>
        parent.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Array && index < value.GetArrayLength() ? value[index].GetString() : null;

    private WeatherReport? LoadCache()
    {
        try
        {
            return File.Exists(CacheFile)
                ? JsonSerializer.Deserialize<WeatherReport>(File.ReadAllText(CacheFile), JsonOptions.Default)
                : null;
        }
        catch (JsonException) { return null; }
        catch (IOException) { return null; }
    }
}

/// <summary>WMO weather interpretation codes, as used by Open-Meteo.</summary>
public static class WeatherCodes
{
    public static string Summary(int code) => code switch
    {
        0 => "Clear",
        1 => "Mostly clear",
        2 => "Partly cloudy",
        3 => "Cloudy",
        45 or 48 => "Fog",
        51 or 53 or 55 => "Drizzle",
        56 or 57 => "Freezing drizzle",
        61 => "Light rain",
        63 => "Rain",
        65 => "Heavy rain",
        66 or 67 => "Freezing rain",
        71 => "Light snow",
        73 => "Snow",
        75 => "Heavy snow",
        77 => "Snow grains",
        80 or 81 => "Showers",
        82 => "Heavy showers",
        85 or 86 => "Snow showers",
        95 => "Thunderstorm",
        96 or 99 => "Thunderstorm with hail",
        _ => "Unknown",
    };

    /// <summary>An emoji icon, so the Grev Home app needs no icon font.</summary>
    public static string Icon(int code, bool isDay) => code switch
    {
        0 => isDay ? "☀️" : "🌙",
        1 or 2 => isDay ? "🌤️" : "☁️",
        3 => "☁️",
        45 or 48 => "🌫️",
        >= 51 and <= 67 => "🌧️",
        >= 71 and <= 77 => "🌨️",
        80 or 81 or 82 => "🌦️",
        85 or 86 => "🌨️",
        >= 95 => "⛈️",
        _ => "🌡️",
    };
}
