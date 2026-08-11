namespace MagicPointer.WindowsHost.Capture;

/// <summary>
/// Deterministic backend for protocol tests and the native selftest.
/// Every frame is a solid color derived from its sequence number, so the
/// frozen frame content is predictable without any desktop session.
/// </summary>
internal sealed class TestCaptureBackend : ICaptureBackend
{
    public string Source => "test";

    public RawFrame Capture(int left, int top, int right, int bottom, long sequence)
    {
        int width = right - left;
        int height = bottom - top;
        if (width <= 0 || height <= 0)
        {
            throw new ArgumentException("capture bounds must have positive area");
        }

        int rowPitch = width * 4;
        var pixels = new byte[rowPitch * height];
        byte channel = (byte)(sequence % 256);
        for (int offset = 0; offset < pixels.Length; offset += 4)
        {
            pixels[offset] = channel;      // B
            pixels[offset + 1] = 20;       // G
            pixels[offset + 2] = 40;       // R
            pixels[offset + 3] = 255;      // A
        }

        return new RawFrame(pixels, width, height, rowPitch);
    }
}
