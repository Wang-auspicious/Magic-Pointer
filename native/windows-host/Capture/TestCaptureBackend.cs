namespace MagicPointer.WindowsHost.Capture;

/// <summary>
/// Deterministic backend for protocol tests and the native selftest.
/// Every frame is a solid color derived from its sequence number, so the
/// frozen frame content is predictable without any desktop session.
/// </summary>
internal sealed class TestCaptureBackend : ICaptureBackend
{
    private readonly object _lock = new();
    private long _sequence;
    private int _width;
    private int _height;

    public string Source => "test";

    public void Arm(long targetHwnd, int left, int top, int right, int bottom, bool overlayExcluded)
    {
        lock (_lock)
        {
            _width = right - left;
            _height = bottom - top;
            if (_width <= 0 || _height <= 0)
            {
                throw new ArgumentException("capture bounds must have positive area");
            }
        }
    }

    public void Disarm()
    {
        // Nothing to release.
    }

    public TimedRawFrame? Capture(long sequence, long monotonicMs, long utcMs)
    {
        lock (_lock)
        {
            int width = _width;
            int height = _height;
            long localSequence = _sequence++;
            int rowPitch = width * 4;
            var pixels = new byte[rowPitch * height];
            byte channel = (byte)(localSequence % 256);
            for (int offset = 0; offset < pixels.Length; offset += 4)
            {
                pixels[offset] = channel;      // B
                pixels[offset + 1] = 20;       // G
                pixels[offset + 2] = 40;       // R
                pixels[offset + 3] = 255;      // A
            }

            return new TimedRawFrame(new RawFrame(pixels, width, height, rowPitch), monotonicMs, utcMs);
        }
    }
}
