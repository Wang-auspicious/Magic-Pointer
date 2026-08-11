namespace MagicPointer.WindowsHost.Capture;

/// <summary>A capture backend produces raw BGRA8 frames without stamping time.</summary>
internal interface ICaptureBackend
{
    string Source { get; }

    RawFrame Capture(int left, int top, int right, int bottom, long sequence);
}
