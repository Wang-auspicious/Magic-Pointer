namespace MagicPointer.WindowsHost.Capture;

/// <summary>
/// A capture backend produces raw BGRA8 frames without stamping time itself
/// (the service passes its clocks). Arm binds the target surface; Disarm
/// releases it; Capture returns the newest available frame or null when none
/// exists yet (e.g. an event-driven WGC source that has not delivered).
/// </summary>
internal interface ICaptureBackend
{
    string Source { get; }

    void Arm(long targetHwnd, int left, int top, int right, int bottom, bool overlayExcluded);

    void Disarm();

    TimedRawFrame? Capture(long sequence, long monotonicMs, long utcMs);
}
