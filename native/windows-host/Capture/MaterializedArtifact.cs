using System.Text.Json.Nodes;

namespace MagicPointer.WindowsHost.Capture;

/// <summary>Immutable PNG materialization fact keyed by lease and artifact ids.</summary>
internal sealed class MaterializedArtifact
{
    public required string FrameLeaseId { get; init; }

    public required string FrozenArtifactId { get; init; }

    public required string Path { get; init; }

    public required int Width { get; init; }

    public required int Height { get; init; }

    public required string ContentHash { get; init; }

    public required long MaterializedAtUtcMs { get; init; }

    public required long MaterializationLatencyMs { get; init; }

    public JsonObject ToReadyJson()
    {
        return new JsonObject
        {
            ["schemaVersion"] = 1,
            ["frameLeaseId"] = FrameLeaseId,
            ["frozenArtifactId"] = FrozenArtifactId,
            ["artifact"] = new JsonObject
            {
                ["path"] = Path,
                ["mimeType"] = "image/png",
                ["width"] = Width,
                ["height"] = Height,
            },
            ["contentHash"] = ContentHash,
            ["materializedAtUtc"] = WindowsHostService.FormatUtc(MaterializedAtUtcMs),
            ["materializationLatencyMs"] = MaterializationLatencyMs,
        };
    }
}
