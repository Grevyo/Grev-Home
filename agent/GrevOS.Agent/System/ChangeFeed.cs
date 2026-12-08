namespace GrevOS.Agent.SystemServices;

/// <summary>
/// Counts changes to the family's things (anything sent to the agent that isn't a GET), so the screen fetches reminders
/// and events again only when something changed, rather than on a timer. GET /api/changes waits on this and on the
/// tablet's buttons and the Dots in one call.
/// </summary>
public sealed class ChangeFeed
{
    public PressCounter Data { get; } = new();
}
