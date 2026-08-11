using System.Text.Json.Nodes;

namespace MagicPointer.WindowsHost.Capture;

/// <summary>
/// Lease-owned immutable frozen frame. The BGRA buffer is a private copy; the
/// JSON lease only exposes opaque identifiers, never native pointers.
/// </summary>
internal sealed class FrozenFrame
{
    public required string FrameLeaseId { get; init; }

    public required string EpochId { get; init; }

    public required string FrozenArtifactId { get; init; }

    public required string HostInstanceId { get; init; }

    public required long HostGeneration { get; init; }

    public required byte[] Bgra { get; init; }

    public required int Width { get; init; }

    public required int Height { get; init; }

    public required int RowPitch { get; init; }

    public required long CapturedAtMonotonicMs { get; init; }

    public required long CapturedAtUtcMs { get; init; }

    public required long FrozenAtMonotonicMs { get; init; }

    public required long FrozenAtUtcMs { get; init; }

    public required double FreezeLatencyMs { get; init; }

    public required string Source { get; init; }

    public required JsonObject TargetWindow { get; init; }

    public required int[] SurfaceBoundsPx { get; init; }

    public required string DisplayId { get; init; }

    public required double ScaleFactor { get; init; }

    public required JsonObject Gesture { get; init; }

    public required bool OverlayExcluded { get; init; }

    public required long LeaseTtlMs { get; init; }

    public bool Released { get; set; }

    public JsonObject ToLeaseJson()
    {
        var bounds = new JsonArray();
        foreach (int value in SurfaceBoundsPx)
        {
            bounds.Add(value);
        }

        return new JsonObject
        {
            ["schemaVersion"] = 2,
            ["frameLeaseId"] = FrameLeaseId,
            ["epochId"] = EpochId,
            ["frozenArtifact"] = new JsonObject
            {
                ["frozenArtifactId"] = FrozenArtifactId,
                ["storage"] = "native-host",
                ["pixelFormat"] = "bgra8",
                ["width"] = Width,
                ["height"] = Height,
                ["rowPitch"] = RowPitch,
                ["hostInstanceId"] = HostInstanceId,
                ["hostGeneration"] = HostGeneration,
            },
            ["capturedAtMonotonicMs"] = CapturedAtMonotonicMs,
            ["capturedAtUtc"] = WindowsHostService.FormatUtc(CapturedAtUtcMs),
            ["frozenAtMonotonicMs"] = FrozenAtMonotonicMs,
            ["source"] = Source,
            ["targetWindow"] = TargetWindow.DeepClone(),
            ["surfaceBoundsPx"] = bounds,
            ["displayId"] = DisplayId,
            ["scaleFactor"] = ScaleFactor,
            ["gesture"] = Gesture.DeepClone(),
            ["overlayExcluded"] = OverlayExcluded,
            ["freezeLatencyMs"] = FreezeLatencyMs,
        };
    }
}
