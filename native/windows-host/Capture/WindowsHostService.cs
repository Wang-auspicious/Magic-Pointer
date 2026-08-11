using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;

using MagicPointer.WindowsHost;
using MagicPointer.WindowsHost.Imaging;
using MagicPointer.WindowsHost.Protocol;

namespace MagicPointer.WindowsHost.Capture;

/// <summary>
/// Resident capture host state machine. Idle while unarmed; one bounded ring
/// of frames while an epoch is armed; commit freezes ownership of one frame;
/// materialization turns the frozen frame into an immutable PNG artifact.
/// </summary>
internal sealed class WindowsHostService
{
    private const int RingSize = 4;
    private const long MaxFrameBytes = 256L * 1024 * 1024;
    private const long MaxDimension = 16_384;

    private readonly object _lock = new();
    private readonly string _artifactRoot;
    private readonly ICaptureBackend _backend;
    private readonly Func<long> _monotonicMs;
    private readonly Func<long> _utcMs;
    private readonly long _captureIntervalMs;
    private readonly long _defaultLeaseTtlMs;

    private readonly string _hostInstanceId = Guid.NewGuid().ToString("N");
    private readonly Dictionary<string, FrozenFrame> _frozen = new();
    private readonly Dictionary<string, MaterializedArtifact> _materialized = new();
    private readonly HashSet<string> _seenLeaseIds = new();
    private readonly HashSet<string> _expiredLeaseIds = new();

    private long _hostGeneration = 1;
    private Epoch? _activeEpoch;
    private Thread? _captureThread;
    private CancellationTokenSource? _captureStop;
    private bool _closed;

    public WindowsHostService(
        ICaptureBackend backend,
        string artifactRoot,
        long captureIntervalMs = 16,
        long leaseTtlMs = 60_000,
        Func<long>? monotonicMs = null,
        Func<long>? utcMs = null)
    {
        _backend = backend;
        _artifactRoot = Path.GetFullPath(artifactRoot);
        _captureIntervalMs = captureIntervalMs;
        _defaultLeaseTtlMs = leaseTtlMs;
        _monotonicMs = monotonicMs ?? MonotonicNow;
        _utcMs = utcMs ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
    }

    public string HostInstanceId => _hostInstanceId;

    public bool Closed
    {
        get
        {
            lock (_lock)
            {
                return _closed;
            }
        }
    }

    public long HostGeneration
    {
        get
        {
            lock (_lock)
            {
                return _hostGeneration;
            }
        }
    }

    public static long MonotonicNow() => (long)(Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency);

    public JsonObject Handle(string method, JsonObject? parameters)
    {
        return method switch
        {
            "ping" => Ping(),
            "arm" => Arm(parameters),
            "commit" => Commit(parameters),
            "materialize" => Materialize(parameters),
            "release" => Release(parameters),
            "cancel" => Cancel(parameters),
            "shutdown" => Shutdown(),
            _ => throw new ProtocolError("method_not_found", $"unsupported method: {method}"),
        };
    }

    public void TickCaptureForTest()
    {
        int[] bounds;
        string epochId;
        lock (_lock)
        {
            if (_closed || _activeEpoch is null)
            {
                return;
            }

            bounds = _activeEpoch.SurfaceBoundsPx;
            epochId = _activeEpoch.EpochId;
        }

        TimedRawFrame? captured = _backend.Capture(0, _monotonicMs(), _utcMs());
        if (captured is null)
        {
            return;
        }

        lock (_lock)
        {
            if (_closed || _activeEpoch is null || _activeEpoch.EpochId != epochId)
            {
                return;
            }

            _activeEpoch.Ring.Add(new CapturedFrame(captured.Raw, captured.CapturedAtMonotonicMs, captured.CapturedAtUtcMs));
            if (_activeEpoch.Ring.Count > RingSize)
            {
                _activeEpoch.Ring.RemoveAt(0);
            }
        }
    }

    private JsonObject Ping()
    {
        lock (_lock)
        {
            EnsureOpen();
        }

        return new JsonObject
        {
            ["protocolReady"] = true,
            ["hostInstanceId"] = _hostInstanceId,
            ["hostGeneration"] = HostGeneration,
            ["version"] = Program.HostVersion,
            ["backends"] = new JsonArray(_backend.Source),
            ["wgcSupport"] = new JsonObject
            {
                ["available"] = false,
                ["reason"] = "wgc_not_verified_on_this_os",
            },
        };
    }

    private JsonObject Arm(JsonObject? parameters)
    {
        JsonObject p = RequireParams(parameters);
        string epochId = RequireString(p, "epochId");
        JsonObject targetWindow = RequireObject(p, "targetWindow");
        RequireKeys(targetWindow, "hwnd", "processId", "processName", "title");
        int[] bounds = RequireIntArray(p, "surfaceBoundsPx", 4);
        ValidateBounds(bounds);
        string displayId = RequireString(p, "displayId");
        double scaleFactor = RequireDouble(p, "scaleFactor");
        if (!(scaleFactor > 0))
        {
            throw new ProtocolError("invalid_params", "scaleFactor must be > 0");
        }

        bool overlayExcluded = RequireBool(p, "overlayExcluded");
        long captureIntervalMs = OptionalLong(p, "captureIntervalMs") ?? _captureIntervalMs;
        if (captureIntervalMs < 0)
        {
            throw new ProtocolError("invalid_params", "captureIntervalMs must be >= 0");
        }

        long leaseTtlMs = OptionalLong(p, "leaseTtlMs") ?? _defaultLeaseTtlMs;
        if (leaseTtlMs <= 0)
        {
            throw new ProtocolError("invalid_params", "leaseTtlMs must be > 0");
        }

        Thread? oldThread;
        long generation;
        lock (_lock)
        {
            EnsureOpen();
            oldThread = StopActiveEpochLocked();
            generation = _hostGeneration++;
            var epoch = new Epoch
            {
                EpochId = epochId,
                HostGeneration = generation,
                TargetWindow = targetWindow,
                TargetHwnd = ReadHwnd(targetWindow),
                SurfaceBoundsPx = bounds,
                DisplayId = displayId,
                ScaleFactor = scaleFactor,
                OverlayExcluded = overlayExcluded,
                LeaseTtlMs = leaseTtlMs,
            };
            _backend.Arm(epoch.TargetHwnd, bounds[0], bounds[1], bounds[2], bounds[3], overlayExcluded);
            _activeEpoch = epoch;
            if (captureIntervalMs > 0)
            {
                _captureStop = new CancellationTokenSource();
                var stop = _captureStop;
                _captureThread = new Thread(() => CaptureLoop(epochId, stop, captureIntervalMs))
                {
                    IsBackground = true,
                    Name = "mp-native-capture",
                };
                _captureThread.Start();
            }
        }

        JoinThread(oldThread);
        return new JsonObject
        {
            ["armed"] = true,
            ["epochId"] = epochId,
            ["generation"] = generation,
            ["source"] = _backend.Source,
        };
    }

    private void CaptureLoop(string epochId, CancellationTokenSource stop, long intervalMs)
    {
        long sequence = 0;
        var wait = TimeSpan.FromMilliseconds(intervalMs);
        while (!stop.IsCancellationRequested)
        {
            TimedRawFrame? captured;
            try
            {
                captured = _backend.Capture(sequence++, _monotonicMs(), _utcMs());
            }
            catch (Exception exc)
            {
                Console.Error.WriteLine(
                    $"{{\"event\":\"capture_failed\",\"message\":{JsonSerializer.Serialize(exc.Message)}}}");
                return;
            }

            if (captured is not null)
            {
                lock (_lock)
                {
                    if (_closed || _activeEpoch is null || _activeEpoch.EpochId != epochId)
                    {
                        return;
                    }

                    var frame = new CapturedFrame(captured.Raw, captured.CapturedAtMonotonicMs, captured.CapturedAtUtcMs);
                    _activeEpoch.Ring.Add(frame);
                    if (_activeEpoch.Ring.Count > RingSize)
                    {
                        _activeEpoch.Ring.RemoveAt(0);
                    }
                }
            }

            if (stop.Token.WaitHandle.WaitOne(wait))
            {
                return;
            }
        }
    }

    private JsonObject Commit(JsonObject? parameters)
    {
        JsonObject p = RequireParams(parameters);
        string epochId = RequireString(p, "epochId");
        lock (_lock)
        {
            EnsureOpen();
            if (_activeEpoch is null)
            {
                throw new ProtocolError("epoch_not_armed", "no capture epoch is armed");
            }

            if (_activeEpoch.EpochId != epochId)
            {
                throw new ProtocolError("stale_epoch", $"active epoch is {_activeEpoch.EpochId}, not {epochId}");
            }
        }

        long cutoffUtc = RequireLong(p, "committedAtUtcMs");
        JsonObject gesture = RequireObject(p, "gesture");
        RequireKeys(gesture, "coordinateSpace", "strokes");

        CapturedFrame? selected;
        Epoch epoch;
        FrozenFrame frozen;
        long frozenAtMonotonic;
        long frozenAtUtc;
        Thread? oldThread;
        lock (_lock)
        {
            EnsureOpen();
            if (_activeEpoch is null)
            {
                throw new ProtocolError("epoch_not_armed", "no capture epoch is armed");
            }

            if (_activeEpoch.EpochId != epochId)
            {
                throw new ProtocolError("stale_epoch", $"active epoch is {_activeEpoch.EpochId}, not {epochId}");
            }

            CapturedFrame? best = null;
            foreach (CapturedFrame frame in _activeEpoch.Ring)
            {
                if (frame.CapturedAtUtcMs <= cutoffUtc && (best is null || frame.CapturedAtUtcMs > best.CapturedAtUtcMs))
                {
                    best = frame;
                }
            }

            if (best is null)
            {
                throw new ProtocolError("frame_unavailable", "no buffered frame exists at or before pointerup");
            }

            epoch = _activeEpoch;
            selected = best;
            frozenAtMonotonic = _monotonicMs();
            frozenAtUtc = _utcMs();
            oldThread = StopActiveEpochLocked();
        }

        JoinThread(oldThread);

        string leaseId = $"frame-{Guid.NewGuid():N}";
        string artifactId = $"frozen-{Guid.NewGuid():N}";
        double freezeLatencyMs = Math.Max(0, frozenAtMonotonic - selected.CapturedAtMonotonicMs);
        frozen = new FrozenFrame
        {
            FrameLeaseId = leaseId,
            EpochId = epoch.EpochId,
            FrozenArtifactId = artifactId,
            HostInstanceId = _hostInstanceId,
            HostGeneration = epoch.HostGeneration,
            Bgra = (byte[])selected.Bgra.Clone(),
            Width = selected.Width,
            Height = selected.Height,
            RowPitch = selected.RowPitch,
            CapturedAtMonotonicMs = selected.CapturedAtMonotonicMs,
            CapturedAtUtcMs = selected.CapturedAtUtcMs,
            FrozenAtMonotonicMs = frozenAtMonotonic,
            FrozenAtUtcMs = frozenAtUtc,
            FreezeLatencyMs = freezeLatencyMs,
            Source = _backend.Source,
            TargetWindow = epoch.TargetWindow,
            SurfaceBoundsPx = epoch.SurfaceBoundsPx,
            DisplayId = epoch.DisplayId,
            ScaleFactor = epoch.ScaleFactor,
            Gesture = (JsonObject)gesture.DeepClone(),
            OverlayExcluded = epoch.OverlayExcluded,
            LeaseTtlMs = epoch.LeaseTtlMs,
            Released = false,
        };

        lock (_lock)
        {
            if (_closed)
            {
                throw new ProtocolError("host_closed", "host is closed");
            }

            _frozen[leaseId] = frozen;
            _seenLeaseIds.Add(leaseId);
        }

        return frozen.ToLeaseJson();
    }

    private JsonObject Materialize(JsonObject? parameters)
    {
        JsonObject p = RequireParams(parameters);
        string leaseId = RequireString(p, "frameLeaseId");
        string artifactId = RequireString(p, "frozenArtifactId");
        string? requestedHost = OptionalString(p, "hostInstanceId");
        if (requestedHost is not null && requestedHost != _hostInstanceId)
        {
            throw new ProtocolError(
                "artifact_host_generation_expired",
                "the frozen artifact belongs to a previous host instance");
        }

        FrozenFrame frozen;
        lock (_lock)
        {
            EnsureOpen();
            if (_materialized.TryGetValue(leaseId, out MaterializedArtifact? existing))
            {
                return existing.ToReadyJson();
            }

            if (!_frozen.TryGetValue(leaseId, out FrozenFrame? found))
            {
                if (_expiredLeaseIds.Contains(leaseId))
                {
                    throw new ProtocolError("lease_expired", "the frozen frame lease has expired");
                }

                if (_seenLeaseIds.Contains(leaseId))
                {
                    throw new ProtocolError("artifact_released", "native ownership was released for this lease");
                }

                throw new ProtocolError("artifact_not_found", $"no frozen artifact for lease {leaseId}");
            }

            if (found.Released)
            {
                throw new ProtocolError("artifact_released", "native ownership was released for this lease");
            }

            if (found.FrozenArtifactId != artifactId)
            {
                throw new ProtocolError("artifact_not_found", "frozenArtifactId does not match the lease");
            }

            long nowUtc = _utcMs();
            if (nowUtc - found.FrozenAtUtcMs > found.LeaseTtlMs)
            {
                _frozen.Remove(leaseId);
                _expiredLeaseIds.Add(leaseId);
                throw new ProtocolError("lease_expired", "the frozen frame lease has expired");
            }

            frozen = found;
        }

        string target = Path.Combine(_artifactRoot, leaseId + ".png");
        ValidateArtifactPath(target);
        Directory.CreateDirectory(_artifactRoot);
        string temporary = Path.Combine(_artifactRoot, "." + leaseId + "." + Guid.NewGuid().ToString("N") + ".tmp");
        long startedMonotonic = _monotonicMs();
        try
        {
            PngWriter.EncodeBgra8(temporary, frozen.Bgra, frozen.Width, frozen.Height, frozen.RowPitch);
            File.Move(temporary, target, overwrite: true);
        }
        catch (Exception exc)
        {
            TryDelete(temporary);
            throw new ProtocolError("materialization_failed", exc.Message);
        }

        string hash = "sha256:" + Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(target))).ToLowerInvariant();
        long latency = _monotonicMs() - startedMonotonic;
        var record = new MaterializedArtifact
        {
            FrameLeaseId = leaseId,
            FrozenArtifactId = frozen.FrozenArtifactId,
            Path = target,
            Width = frozen.Width,
            Height = frozen.Height,
            ContentHash = hash,
            MaterializedAtUtcMs = _utcMs(),
            MaterializationLatencyMs = latency,
        };

        lock (_lock)
        {
            if (_materialized.TryGetValue(leaseId, out MaterializedArtifact? existing))
            {
                return existing.ToReadyJson();
            }

            _materialized[leaseId] = record;
        }

        return record.ToReadyJson();
    }

    private JsonObject Release(JsonObject? parameters)
    {
        JsonObject p = RequireParams(parameters);
        string leaseId = RequireString(p, "frameLeaseId");
        lock (_lock)
        {
            EnsureOpen();
            _materialized.Remove(leaseId);
            if (_frozen.TryGetValue(leaseId, out FrozenFrame? frozen))
            {
                frozen.Released = true;
            }
            else
            {
                _seenLeaseIds.Add(leaseId);
            }
        }

        return new JsonObject { ["released"] = true, ["frameLeaseId"] = leaseId };
    }

    private JsonObject Cancel(JsonObject? parameters)
    {
        JsonObject p = RequireParams(parameters);
        string epochId = RequireString(p, "epochId");
        Thread? oldThread;
        lock (_lock)
        {
            EnsureOpen();
            if (_activeEpoch is null)
            {
                throw new ProtocolError("epoch_not_armed", "no capture epoch is armed");
            }

            if (_activeEpoch.EpochId != epochId)
            {
                throw new ProtocolError("stale_epoch", $"active epoch is {_activeEpoch.EpochId}, not {epochId}");
            }

            oldThread = StopActiveEpochLocked();
        }

        JoinThread(oldThread);
        return new JsonObject { ["cancelled"] = true, ["epochId"] = epochId };
    }

    private JsonObject Shutdown()
    {
        Thread? oldThread;
        lock (_lock)
        {
            oldThread = StopActiveEpochLocked();
            _closed = true;
        }

        JoinThread(oldThread);
        return new JsonObject { ["shutdown"] = true };
    }

    private Thread? StopActiveEpochLocked()
    {
        Thread? thread = _captureThread;
        _captureThread = null;
        _captureStop?.Cancel();
        _captureStop = null;
        _backend.Disarm();
        _activeEpoch = null;
        return thread;
    }

    private void JoinThread(Thread? thread)
    {
        if (thread is null || thread == Thread.CurrentThread)
        {
            return;
        }

        thread.Join(TimeSpan.FromMilliseconds(500));
    }

    private void EnsureOpen()
    {
        if (_closed)
        {
            throw new ProtocolError("host_closed", "host is closed");
        }
    }

    private void ValidateArtifactPath(string target)
    {
        string full = Path.GetFullPath(target);
        string root = Path.GetFullPath(_artifactRoot);
        if (!full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
        {
            throw new ProtocolError("unsafe_artifact_path", "artifact path escapes the configured root");
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
        catch (IOException)
        {
            // Best-effort cleanup only.
        }
    }

    private static JsonObject RequireParams(JsonObject? parameters)
    {
        if (parameters is null)
        {
            throw new ProtocolError("invalid_params", "params must be an object");
        }

        return parameters;
    }

    private static string RequireString(JsonObject source, string name)
    {
        JsonNode? node = source[name];
        if (node is null)
        {
            throw new ProtocolError("invalid_params", $"{name} is required");
        }

        try
        {
            string value = node.GetValue<string>();
            if (string.IsNullOrWhiteSpace(value))
            {
                throw new ProtocolError("invalid_params", $"{name} must be non-empty");
            }

            return value;
        }
        catch (InvalidOperationException)
        {
            throw new ProtocolError("invalid_params", $"{name} must be a string");
        }
    }

    private static string? OptionalString(JsonObject source, string name)
    {
        JsonNode? node = source[name];
        if (node is null)
        {
            return null;
        }

        try
        {
            string value = node.GetValue<string>();
            return string.IsNullOrWhiteSpace(value) ? null : value;
        }
        catch (InvalidOperationException)
        {
            throw new ProtocolError("invalid_params", $"{name} must be a string");
        }
    }

    private static long RequireLong(JsonObject source, string name)
    {
        JsonNode? node = source[name];
        if (node is null)
        {
            throw new ProtocolError("invalid_params", $"{name} is required");
        }

        if (TryReadInt64(node, out long value))
        {
            return value;
        }

        throw new ProtocolError("invalid_params", $"{name} must be an integer");
    }

    private static long? OptionalLong(JsonObject source, string name)
    {
        JsonNode? node = source[name];
        if (node is null)
        {
            return null;
        }

        if (TryReadInt64(node, out long value))
        {
            return value;
        }

        throw new ProtocolError("invalid_params", $"{name} must be an integer");
    }

    private static bool TryReadInt64(JsonNode node, out long value)
    {
        if (node is not JsonValue jsonValue)
        {
            value = 0;
            return false;
        }

        if (jsonValue.TryGetValue<long>(out long longValue))
        {
            value = longValue;
            return true;
        }

        if (jsonValue.TryGetValue<int>(out int intValue))
        {
            value = intValue;
            return true;
        }

        if (jsonValue.TryGetValue<double>(out double doubleValue) && doubleValue == Math.Truncate(doubleValue))
        {
            value = (long)doubleValue;
            return true;
        }

        value = 0;
        return false;
    }

    private static double RequireDouble(JsonObject source, string name)
    {
        JsonNode? node = source[name];
        if (node is null)
        {
            throw new ProtocolError("invalid_params", $"{name} is required");
        }

        try
        {
            return node.GetValue<double>();
        }
        catch (InvalidOperationException)
        {
            throw new ProtocolError("invalid_params", $"{name} must be a number");
        }
    }

    private static bool RequireBool(JsonObject source, string name)
    {
        JsonNode? node = source[name];
        if (node is null)
        {
            throw new ProtocolError("invalid_params", $"{name} is required");
        }

        try
        {
            return node.GetValue<bool>();
        }
        catch (InvalidOperationException)
        {
            throw new ProtocolError("invalid_params", $"{name} must be a boolean");
        }
    }

    private static JsonObject RequireObject(JsonObject source, string name)
    {
        if (source[name] is JsonObject value)
        {
            return value;
        }

        throw new ProtocolError("invalid_params", $"{name} must be an object");
    }

    private static void RequireKeys(JsonObject source, params string[] names)
    {
        foreach (string name in names)
        {
            if (source[name] is null)
            {
                throw new ProtocolError("invalid_params", $"{name} is required");
            }
        }
    }

    private static int[] RequireIntArray(JsonObject source, string name, int length)
    {
        if (source[name] is not JsonArray array || array.Count != length)
        {
            throw new ProtocolError("invalid_params", $"{name} must be an array of {length} numbers");
        }

        var values = new int[length];
        for (int index = 0; index < length; index++)
        {
            JsonNode? item = array[index];
            if (item is null)
            {
                throw new ProtocolError("invalid_params", $"{name}[{index}] is required");
            }

            try
            {
                values[index] = item.GetValue<int>();
            }
            catch (InvalidOperationException)
            {
                throw new ProtocolError("invalid_params", $"{name}[{index}] must be an integer");
            }
        }

        return values;
    }

    private static long ReadHwnd(JsonObject targetWindow)
    {
        JsonNode? node = targetWindow["hwnd"];
        if (node is null)
        {
            return 0;
        }

        try
        {
            return node.GetValue<int>();
        }
        catch (InvalidOperationException)
        {
            // Fall back to a numeric string representation (contract allows both).
            try
            {
                string text = node.GetValue<string>();
                return long.TryParse(text, out long parsed) ? parsed : 0;
            }
            catch (InvalidOperationException)
            {
                return 0;
            }
        }
    }

    private static void ValidateBounds(int[] bounds)
    {
        if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1])
        {
            throw new ProtocolError("invalid_params", "surfaceBoundsPx must have positive area");
        }

        if (bounds[2] - bounds[0] > MaxDimension || bounds[3] - bounds[1] > MaxDimension)
        {
            throw new ProtocolError("invalid_params", "surface exceeds the maximum dimension");
        }

        long bytes = (long)(bounds[2] - bounds[0]) * (bounds[3] - bounds[1]) * 4;
        if (bytes > MaxFrameBytes)
        {
            throw new ProtocolError("invalid_params", "surface exceeds the maximum frame size");
        }
    }

    internal static string FormatUtc(long utcMs) =>
        DateTimeOffset.FromUnixTimeMilliseconds(utcMs).UtcDateTime.ToString(
            "yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    private sealed class Epoch
    {
        public required string EpochId { get; init; }

        public required long HostGeneration { get; init; }

        public required JsonObject TargetWindow { get; init; }

        public required int[] SurfaceBoundsPx { get; init; }

        public required string DisplayId { get; init; }

        public required double ScaleFactor { get; init; }

        public required bool OverlayExcluded { get; init; }

        public required long LeaseTtlMs { get; init; }

        public required long TargetHwnd { get; init; }

        public List<CapturedFrame> Ring { get; } = new();
    }

    private sealed class CapturedFrame
    {
        public CapturedFrame(RawFrame raw, long capturedAtMonotonicMs, long capturedAtUtcMs)
        {
            Bgra = raw.Bgra;
            Width = raw.Width;
            Height = raw.Height;
            RowPitch = raw.RowPitch;
            CapturedAtMonotonicMs = capturedAtMonotonicMs;
            CapturedAtUtcMs = capturedAtUtcMs;
        }

        public byte[] Bgra { get; }

        public int Width { get; }

        public int Height { get; }

        public int RowPitch { get; }

        public long CapturedAtMonotonicMs { get; }

        public long CapturedAtUtcMs { get; }
    }
}
