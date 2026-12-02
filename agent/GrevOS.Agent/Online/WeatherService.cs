using System.Globalization;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Online;

public sealed record WeatherNow(double Temperature, double FeelsLike, int Code, string Summary, string Icon, double WindSpeed, bool IsDay);

public sealed record WeatherDay(string Date, double Max, double Min, int Code, string Summary, string Icon, int RainChance);

public sealed record WeatherReport(string Place, WeatherNow Now, IReadOnlyList<WeatherDay> Days, DateTimeOffset Fetched, bool Stale);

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
                  "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day" +
                  "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
                  "&timezone=auto&forecast_days=5";
        using var document = JsonDocument.Parse(await http.GetStringAsync(url, cancellationToken));
        var current = document.RootElement.GetProperty("current");
        var code = current.GetProperty("weather_code").GetInt32();
        var isDay = current.GetProperty("is_day").GetInt32() == 1;
        var now = new WeatherNow(
            current.GetProperty("temperature_2m").GetDouble(),
            current.GetProperty("apparent_temperature").GetDouble(),
            code,
            WeatherCodes.Summary(code),
            WeatherCodes.Icon(code, isDay),
            current.GetProperty("wind_speed_10m").GetDouble(),
            isDay);

        var daily = document.RootElement.GetProperty("daily");
        var dates = daily.GetProperty("time").EnumerateArray().Select(d => d.GetString()!).ToArray();
        var days = new List<WeatherDay>();
        for (var i = 0; i < dates.Length; i++)
        {
            var dayCode = daily.GetProperty("weather_code")[i].GetInt32();
            var rain = daily.GetProperty("precipitation_probability_max")[i];
            days.Add(new WeatherDay(
                dates[i],
                daily.GetProperty("temperature_2m_max")[i].GetDouble(),
                daily.GetProperty("temperature_2m_min")[i].GetDouble(),
                dayCode,
                WeatherCodes.Summary(dayCode),
                WeatherCodes.Icon(dayCode, true),
                rain.ValueKind == JsonValueKind.Number ? rain.GetInt32() : 0));
        }

        return new WeatherReport(place.Name, now, days, DateTimeOffset.UtcNow, false);
    }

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
