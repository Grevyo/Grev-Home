namespace GrevOS.Agent.SystemServices;

/// <summary>Counts presses of a button, and lets Grev Home wait for the next one.</summary>
public sealed class PressCounter
{
    private readonly Lock _gate = new();
    private TaskCompletionSource _changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private long _count;

    public long Count { get { lock (_gate) return _count; } }

    public void Add()
    {
        lock (_gate)
        {
            _count++;
            _changed.TrySetResult();
            _changed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        }
    }

    /// <summary>Waits until the count is above <paramref name="after"/>, or until the timeout. Returns the count.</summary>
    public async Task<long> WaitAsync(long after, TimeSpan timeout, CancellationToken cancellationToken)
    {
        Task changed;
        lock (_gate)
        {
            if (_count > after) return _count;
            changed = _changed.Task;
        }
        try { await changed.WaitAsync(timeout, cancellationToken); }
        catch (TimeoutException) { }
        return Count;
    }
}
