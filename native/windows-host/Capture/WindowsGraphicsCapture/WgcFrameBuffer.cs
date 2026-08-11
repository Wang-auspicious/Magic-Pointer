namespace MagicPointer.WindowsHost.Capture;

/// <summary>One raw WGC frame with its arrival stamps.</summary>
internal sealed record TimedRawFrame(RawFrame Raw, long CapturedAtMonotonicMs, long CapturedAtUtcMs);

/// <summary>
/// Pure latest-frame buffer for the WGC backend. No WinRT dependency, so the
/// resize-generation and cutoff semantics are deterministic under test.
/// A content-size change bumps the generation; a stale-sized frame can never
/// be labelled with the current generation.
/// </summary>
internal sealed class WgcFrameBuffer
{
    private readonly object _lock = new();
    private TimedRawFrame? _latest;
    private long _sizeGeneration;
    private int _lastWidth;
    private int _lastHeight;

    public long SizeGeneration
    {
        get
        {
            lock (_lock)
            {
                return _sizeGeneration;
            }
        }
    }

    public void Push(byte[] bgra, int width, int height, int rowPitch, long capturedAtMonotonicMs, long capturedAtUtcMs)
    {
        var raw = new RawFrame(bgra, width, height, rowPitch);
        lock (_lock)
        {
            if (width != _lastWidth || height != _lastHeight)
            {
                _sizeGeneration++;
                _lastWidth = width;
                _lastHeight = height;
            }

            _latest = new TimedRawFrame(raw, capturedAtMonotonicMs, capturedAtUtcMs);
        }
    }

    /// <summary>Latest-wins drain: returns the newest frame and clears the slot.</summary>
    public TimedRawFrame? TryTake()
    {
        lock (_lock)
        {
            TimedRawFrame? frame = _latest;
            _latest = null;
            return frame;
        }
    }

    public void Clear()
    {
        lock (_lock)
        {
            _latest = null;
        }
    }
}
