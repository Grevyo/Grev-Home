using GrevOS.Agent.Online;

namespace GrevOS.Agent.Tests;

public sealed class WeatherTipsTests
{
    private static WeatherDay Day(string date, double max, double min, int rain, double? uv = 2, double? wind = 15) =>
        new(date, max, min, 3, "Cloudy", "☁️", rain, UvMax: uv, WindMax: wind);

    private static WeatherHour Hour(string time, int rain) => new(time, 8, 3, "☁️", rain);

    [Fact]
    public void Tomorrow_warns_of_rain_from_its_hour_and_of_frost_tonight()
    {
        var days = new[] { Day("2026-12-03", 7, 2, 10), Day("2026-12-04", 6, -1, 70) };
        var hours = new[] { Hour("2026-12-03T20:00", 5), Hour("2026-12-04T06:00", 80), Hour("2026-12-04T08:00", 30), Hour("2026-12-04T15:00", 75) };
        var tips = WeatherService.TomorrowTips(days, hours);
        Assert.Equal("☔ Rain likely tomorrow from about 15:00: put umbrellas and coats by the door.", tips[0]); // 6am is before the day starts
        Assert.Contains("🧊 Frost tonight: cover the windscreen or leave time to de-ice the car.", tips);
        Assert.DoesNotContain(tips, t => t.StartsWith("👕"));
    }

    [Fact]
    public void A_dry_breezy_warm_tomorrow_is_a_drying_day_and_high_uv_means_sun_cream()
    {
        var days = new[] { Day("2026-06-03", 20, 12, 10), Day("2026-06-04", 24, 13, 5, uv: 7, wind: 18) };
        var tips = WeatherService.TomorrowTips(days, []);
        Assert.Equal(["🧴 High UV tomorrow: pack sun cream and hats.", "👕 Good drying day tomorrow: hang the washing out."], tips);
        Assert.Empty(WeatherService.TomorrowTips([days[0]], []));
    }
}
