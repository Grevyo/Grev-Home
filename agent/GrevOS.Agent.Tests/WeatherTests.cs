using System.Text.Json;
using GrevOS.Agent.Online;

namespace GrevOS.Agent.Tests;

public sealed class WeatherTests
{
    private static string Sample(int[] rain, double minToday = 4, double uv = 1)
    {
        var times = Enumerable.Range(0, 30).Select(i => $"2026-12-03T{(i % 24):00}:00").ToArray();
        var hourly = new
        {
            time = times,
            temperature_2m = Enumerable.Range(0, 30).Select(i => 5.0 + i % 5).ToArray(),
            weather_code = Enumerable.Repeat(3, 30).ToArray(),
            precipitation_probability = Enumerable.Range(0, 30).Select(i => i < rain.Length ? rain[i] : 0).ToArray(),
            is_day = Enumerable.Range(0, 30).Select(i => i is >= 8 and < 16 ? 1 : 0).ToArray(),
        };
        return JsonSerializer.Serialize(new
        {
            current = new { time = "2026-12-03T00:15", temperature_2m = 6.1, apparent_temperature = 3.2, weather_code = 3, wind_speed_10m = 9.5, is_day = 0, relative_humidity_2m = 81, wind_direction_10m = 230, wind_gusts_10m = 21.0 },
            hourly,
            daily = new
            {
                time = new[] { "2026-12-03", "2026-12-04" },
                weather_code = new[] { 61, 2 },
                temperature_2m_max = new[] { 9.0, 10.0 },
                temperature_2m_min = new[] { minToday, 5.0 },
                precipitation_probability_max = new[] { 80, 10 },
                sunrise = new[] { "2026-12-03T08:01", "2026-12-04T08:02" },
                sunset = new[] { "2026-12-03T15:53", "2026-12-04T15:52" },
                uv_index_max = new[] { uv, 0.8 },
                precipitation_sum = new[] { 4.2, 0.0 },
                wind_speed_10m_max = new[] { 18.0, 9.0 },
            },
        });
    }

    [Fact]
    public void Reads_hours_sun_times_and_details()
    {
        var report = WeatherService.Parse(Sample([0, 0, 0, 70]), "Leeds", DateTimeOffset.UtcNow);
        Assert.Equal(24, report.Hours!.Count);
        Assert.Equal("2026-12-03T00:00", report.Hours[0].Time);
        Assert.Equal(81, report.Now.Humidity);
        Assert.Equal("2026-12-03T15:53", report.Days[0].Sunset);
        Assert.Equal(4.2, report.Days[0].RainMm);
        Assert.Contains(report.Tips!, t => t.Contains("Rain likely from about 03:00"));
        Assert.Contains(report.Tips!, t => t.Contains("warm coat"));
    }

    [Fact]
    public void Frost_and_sun_get_their_own_advice()
    {
        var report = WeatherService.Parse(Sample([], minToday: -2, uv: 7), "Leeds", DateTimeOffset.UtcNow);
        Assert.Contains(report.Tips!, t => t.Contains("Frost"));
        Assert.Contains(report.Tips!, t => t.Contains("High UV"));
    }

    [Fact]
    public void Old_cached_reports_without_the_new_fields_still_load()
    {
        const string old = """{"place":"Leeds","now":{"temperature":5,"feelsLike":3,"code":3,"summary":"Overcast","icon":"☁️","windSpeed":10,"isDay":true},"days":[],"fetched":"2026-12-01T10:00:00Z","stale":false}""";
        var report = JsonSerializer.Deserialize<WeatherReport>(old, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.Null(report.Hours);
        Assert.Equal("Leeds", report.Place);
    }
}
