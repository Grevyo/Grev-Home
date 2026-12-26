using System.Globalization;
using GrevOS.Agent.Assistant;

namespace GrevOS.Agent.Tests;

/// <summary>Days and times as people say them. Now is always Saturday 26 December 2026, 18:30.</summary>
public sealed class SpokenWhenTests
{
    private static readonly DateTime Now = new(2026, 12, 26, 18, 30, 0);

    [Theory]
    [InlineData("dentist next friday at 3pm", "2027-01-01", "15:00", "dentist")]
    [InlineData("ring mum tomorrow at 6", "2026-12-27", "18:00", "ring mum")]
    [InlineData("ring mum tomorrow morning at 6", "2026-12-27", "06:00", "ring mum")]
    [InlineData("dentist on friday at half 3", "2027-01-01", "15:30", "dentist")]
    [InlineData("swimming tuesday at quarter to 4", "2026-12-29", "15:45", "swimming")]
    [InlineData("swimming at quarter past nine on monday", "2026-12-28", "09:15", "swimming")]
    [InlineData("school play on the 5th of january at 14:30", "2027-01-05", "14:30", "school play")]
    [InlineData("school play january 5th 2.30pm", "2027-01-05", "14:30", "school play")]
    [InlineData("mot 05/01/2027 at 9am", "2027-01-05", "09:00", "mot")]
    [InlineData("mot on 5/1", "2027-01-05", null, "mot")]
    [InlineData("party on the 3rd", "2027-01-03", null, "party")]
    [InlineData("party on the 28th at noon", "2026-12-28", "12:00", "party")]
    [InlineData("haircut in two weeks", "2027-01-09", null, "haircut")]
    [InlineData("haircut a week on tuesday", "2027-01-05", null, "haircut")]
    [InlineData("haircut tuesday week at 11", "2027-01-05", "11:00", "haircut")]
    [InlineData("film tonight at 8", "2026-12-26", "20:00", "film")]
    [InlineData("bins the day after tomorrow", "2026-12-28", null, "bins")]
    [InlineData("tea with nan on saturday", "2027-01-02", null, "tea with nan")]
    [InlineData("tea this saturday at 5", "2026-12-26", "17:00", "tea")]
    [InlineData("buy 2 pints of milk", null, null, "buy 2 pints of milk")]
    [InlineData("flight at quarter to 12am tomorrow", "2026-12-27", "23:45", "flight")]
    public void Reads_the_day_and_time(string said, string? day, string? time, string rest)
    {
        var when = SpokenWhen.Parse(said, Now);
        Assert.Null(when.Problem);
        Assert.Equal(day, when.Day?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        Assert.Equal(time, when.Time?.ToString("HH:mm", CultureInfo.InvariantCulture));
        Assert.Equal(rest, when.Rest);
    }

    [Theory]
    [InlineData("party on 31 february")]
    [InlineData("party on 32/1/2027")]
    [InlineData("party tomorrow at 25:00")]
    [InlineData("party tomorrow at 15pm")]
    public void Says_when_a_date_or_time_cannot_be(string said) => Assert.NotNull(SpokenWhen.Parse(said, Now).Problem);

    [Fact]
    public void Next_friday_is_the_one_in_next_week()
    {
        var tuesday = new DateTime(2026, 12, 29, 9, 0, 0);
        Assert.Equal(new DateOnly(2027, 1, 1), SpokenWhen.Parse("friday", tuesday).Day);
        Assert.Equal(new DateOnly(2027, 1, 8), SpokenWhen.Parse("next friday", tuesday).Day);
    }

    [Fact]
    public void Says_back_exactly_what_it_worked_out()
    {
        Assert.Equal("Friday 1 January at 3pm", SpokenWhen.Say(new(2027, 1, 1), new(15, 0), Now));
        Assert.Equal("tomorrow, Sunday 27 December, at 6pm", SpokenWhen.Say(new(2026, 12, 27), new(18, 0), Now));
        Assert.True(SpokenWhen.Parse("tomorrow at 6", Now).Guessed);
        Assert.False(SpokenWhen.Parse("tomorrow at 6pm", Now).Guessed);
    }
}
