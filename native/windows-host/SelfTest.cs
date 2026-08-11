using System.Security.Cryptography;
using System.Text.Json.Nodes;

using MagicPointer.WindowsHost.Capture;
using MagicPointer.WindowsHost.Protocol;

namespace MagicPointer.WindowsHost;

/// <summary>
/// Deterministic in-process selftest. Runs the service against the test
/// backend with injected fake clocks and a scratch artifact root, so it never
/// touches the real desktop.
/// </summary>
internal static class SelfTest
{
    public static int Run()
    {
        var failures = new List<string>();
        int passed = 0;

        long monotonic = 1_000;
        long utc = 1_700_000_000_000;
        string root = Path.Combine(Path.GetTempPath(), "mp-native-selftest-" + Guid.NewGuid().ToString("N"));
        try
        {
            var service = new WindowsHostService(
                new TestCaptureBackend(),
                root,
                captureIntervalMs: 0,
                leaseTtlMs: 60_000,
                monotonicMs: () => monotonic,
                utcMs: () => utc);

            void Check(bool condition, string name, string detail)
            {
                if (condition)
                {
                    passed++;
                    Console.WriteLine($"PASS {name}");
                }
                else
                {
                    failures.Add(name);
                    Console.WriteLine($"FAIL {name}: {detail}");
                }
            }

            JsonObject Arm(string epochId, long leaseTtlMs = 60_000)
            {
                var bounds = new JsonArray();
                bounds.Add(0);
                bounds.Add(0);
                bounds.Add(320);
                bounds.Add(200);
                return service.Handle("arm", new JsonObject
                {
                    ["epochId"] = epochId,
                    ["targetWindow"] = new JsonObject
                    {
                        ["hwnd"] = 42,
                        ["processId"] = 7,
                        ["processName"] = "demo.exe",
                        ["title"] = "Demo",
                    },
                    ["surfaceBoundsPx"] = bounds,
                    ["displayId"] = "display-1",
                    ["scaleFactor"] = 1.0,
                    ["overlayExcluded"] = true,
                    ["captureIntervalMs"] = 0,
                    ["leaseTtlMs"] = leaseTtlMs,
                });
            }

            JsonObject Commit(string epochId)
            {
                var points = new JsonArray();
                var pointA = new JsonObject { ["x"] = 10, ["y"] = 12, ["t"] = 0 };
                var pointB = new JsonObject { ["x"] = 60, ["y"] = 40, ["t"] = 90 };
                points.Add(pointA);
                points.Add(pointB);
                var strokes = new JsonArray();
                var stroke = new JsonObject { ["points"] = points };
                strokes.Add(stroke);
                return service.Handle("commit", new JsonObject
                {
                    ["epochId"] = epochId,
                    ["committedAtUtcMs"] = utc,
                    ["gesture"] = new JsonObject
                    {
                        ["coordinateSpace"] = "physical_screen_pixels",
                        ["strokes"] = strokes,
                    },
                });
            }

            JsonObject Materialize(JsonObject lease)
            {
                var frozen = lease["frozenArtifact"]!.AsObject();
                return service.Handle("materialize", new JsonObject
                {
                    ["frameLeaseId"] = (string)lease["frameLeaseId"]!,
                    ["frozenArtifactId"] = (string)frozen["frozenArtifactId"]!,
                    ["hostInstanceId"] = service.HostInstanceId,
                });
            }

            bool FailsWith(Func<JsonObject> call, string expectedCode)
            {
                try
                {
                    call();
                    return false;
                }
                catch (ProtocolError exc)
                {
                    return exc.Code == expectedCode;
                }
            }

            TimedRawFrame MakeFrame(int width, int height, byte channel, long mono, long utc)
            {
                int rowPitch = width * 4;
                var pixels = new byte[rowPitch * height];
                for (int offset = 0; offset < pixels.Length; offset += 4)
                {
                    pixels[offset] = channel;
                    pixels[offset + 1] = 20;
                    pixels[offset + 2] = 40;
                    pixels[offset + 3] = 255;
                }

                return new TimedRawFrame(new RawFrame(pixels, width, height, rowPitch), mono, utc);
            }

            // 1. ping reports identity and readiness.
            JsonObject ping = service.Handle("ping", null);
            Check((bool)ping["protocolReady"]!, "ping protocolReady", "protocolReady must be true");
            Check((string)ping["hostInstanceId"]! == service.HostInstanceId, "ping hostInstanceId", "ids differ");
            Check((string)ping["version"]! == Program.HostVersion, "ping version", "version mismatch");
            Check(ping["backends"] is JsonArray { Count: > 0 } and var backends
                && backends.Any(item => (string)item! == "test"), "ping backends", "test backend missing");

            // 2. commit before arm fails closed.
            Check(FailsWith(() => service.Handle("commit", new JsonObject { ["epochId"] = "x" }), "epoch_not_armed"),
                "commit before arm", "expected epoch_not_armed");

            // 3. generation increments per armed epoch.
            Arm("gen-a");
            service.TickCaptureForTest();
            JsonObject leaseA = Commit("gen-a");
            Check((long)leaseA["frozenArtifact"]!["hostGeneration"]! == 1, "first epoch generation", "expected 1");
            Arm("gen-b");
            service.TickCaptureForTest();
            JsonObject leaseB = Commit("gen-b");
            Check((long)leaseB["frozenArtifact"]!["hostGeneration"]! == 2, "second epoch generation", "expected 2");

            // 4. arm/commit returns a valid v2 lease with frozen BGRA facts.
            Arm("epoch-1");
            service.TickCaptureForTest();
            monotonic = 1_005;
            JsonObject lease = Commit("epoch-1");
            Check((int)lease["schemaVersion"]! == 2, "v2 schema", "expected schemaVersion 2");
            Check((string)lease["source"]! == "test", "source", "expected test backend");
            Check((string)lease["frozenArtifact"]!["storage"]! == "native-host", "storage", "expected native-host");
            Check((string)lease["frozenArtifact"]!["pixelFormat"]! == "bgra8", "pixelFormat", "expected bgra8");
            Check((int)lease["frozenArtifact"]!["width"]! == 320, "width", "expected 320");
            Check((int)lease["frozenArtifact"]!["height"]! == 200, "height", "expected 200");
            Check((int)lease["frozenArtifact"]!["rowPitch"]! == 1280, "rowPitch", "expected width * 4");
            Check((double)lease["freezeLatencyMs"]! == 5, "freezeLatencyMs", "expected 5");
            Check((long)lease["frozenAtMonotonicMs"]! >= (long)lease["capturedAtMonotonicMs"]!,
                "frozen after captured", "ordering violated");
            Check((bool)lease["overlayExcluded"]!, "overlayExcluded passthrough", "expected true");

            // 5. materialize produces an immutable PNG artifact, idempotently.
            monotonic = 1_010;
            JsonObject ready = Materialize(lease);
            string path = (string)ready["artifact"]!["path"]!;
            Check((int)ready["schemaVersion"]! == 1, "ready schema", "expected schemaVersion 1");
            Check(File.Exists(path), "artifact file exists", path);
            Check(path.StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase),
                "artifact inside root", path);
            byte[] png = File.ReadAllBytes(path);
            byte[] signature = { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };
            Check(png.Take(8).SequenceEqual(signature), "PNG signature", "header mismatch");
            uint width = (uint)((png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19]);
            uint height = (uint)((png[20] << 24) | (png[21] << 16) | (png[22] << 8) | png[23]);
            Check(width == 320 && height == 200, "PNG dimensions", $"{width}x{height}");
            Check(png[25] == 6, "PNG color type RGBA", $"color type {png[25]}");
            string expectedHash = "sha256:" + Convert.ToHexString(SHA256.HashData(png)).ToLowerInvariant();
            Check((string)ready["contentHash"]! == expectedHash, "content hash", "hash mismatch");
            JsonObject readyAgain = Materialize(lease);
            Check((string)readyAgain["artifact"]!["path"]! == path, "materialize idempotent", "path changed");
            Check((string)readyAgain["contentHash"]! == (string)ready["contentHash"]!, "idempotent hash", "hash changed");

            // 6. a cutoff before the first frame yields no eligible frame.
            Arm("epoch-2");
            service.TickCaptureForTest();
            Check(FailsWith(() => service.Handle("commit", new JsonObject
            {
                ["epochId"] = "epoch-2",
                ["committedAtUtcMs"] = utc - 1,
                ["gesture"] = new JsonObject { ["coordinateSpace"] = "physical_screen_pixels", ["strokes"] = new JsonArray() },
            }), "frame_unavailable"), "cutoff before frame", "expected frame_unavailable");

            // 7. cancel ends the epoch; commit on it fails closed.
            Arm("epoch-3");
            service.Handle("cancel", new JsonObject { ["epochId"] = "epoch-3" });
            Check(FailsWith(() => Commit("epoch-3"), "epoch_not_armed"), "cancel invalidates epoch",
                "expected epoch_not_armed");

            // 8. release drops native ownership and blocks materialization.
            Arm("epoch-4");
            service.TickCaptureForTest();
            JsonObject lease4 = Commit("epoch-4");
            service.Handle("release", new JsonObject { ["frameLeaseId"] = (string)lease4["frameLeaseId"]! });
            Check(FailsWith(() => Materialize(lease4), "artifact_released"), "release blocks materialize",
                "expected artifact_released");

            // 9. TTL expiry blocks materialization.
            Arm("epoch-5", leaseTtlMs: 10);
            service.TickCaptureForTest();
            JsonObject lease5 = Commit("epoch-5");
            utc += 20;
            Check(FailsWith(() => Materialize(lease5), "lease_expired"), "ttl expiry", "expected lease_expired");

            // 10. a foreign host instance cannot materialize.
            Check(FailsWith(() => service.Handle("materialize", new JsonObject
            {
                ["frameLeaseId"] = (string)lease["frameLeaseId"]!,
                ["frozenArtifactId"] = (string)lease["frozenArtifact"]!["frozenArtifactId"]!,
                ["hostInstanceId"] = "other-host",
            }), "artifact_host_generation_expired"), "foreign host instance", "expected generation expired");

            // 11. WgcFrameBuffer: latest wins and drains.
            var buffer = new WgcFrameBuffer();
            buffer.Push(new byte[64], 1, 1, 4, 1000, 1_700_000_000_000);
            buffer.Push(new byte[64], 1, 1, 4, 1016, 1_700_000_000_016);
            TimedRawFrame? latest = buffer.TryTake();
            Check(latest is not null && latest.CapturedAtMonotonicMs == 1016, "buffer latest wins", "expected newer frame");
            Check(buffer.TryTake() is null, "buffer drains", "expected empty after take");

            // 12. WgcFrameBuffer: content-size change bumps the generation once.
            var resized = new WgcFrameBuffer();
            resized.Push(new byte[4 * 2 * 2], 2, 2, 8, 1, 1);
            resized.Push(new byte[4 * 3 * 3], 3, 3, 12, 2, 2);
            Check(resized.SizeGeneration == 2, "resize bumps generation", $"gen={resized.SizeGeneration}");
            resized.Push(new byte[4 * 3 * 3], 3, 3, 12, 3, 3);
            Check(resized.SizeGeneration == 2, "same size keeps generation", $"gen={resized.SizeGeneration}");

            // 13. Fake WGC backend drives the service: no frame yet fails closed at commit.
            var fake = new WgcCaptureBackend.FakeWgcCaptureBackend();
            var wgcService = new WindowsHostService(
                fake,
                root,
                captureIntervalMs: 0,
                leaseTtlMs: 60_000,
                monotonicMs: () => monotonic,
                utcMs: () => utc);
            wgcService.Handle("arm", new JsonObject
            {
                ["epochId"] = "wgc-1",
                ["targetWindow"] = new JsonObject
                {
                    ["hwnd"] = 42,
                    ["processId"] = 7,
                    ["processName"] = "demo.exe",
                    ["title"] = "Demo",
                },
                ["surfaceBoundsPx"] = new JsonArray { 0, 0, 320, 200 },
                ["displayId"] = "display-1",
                ["scaleFactor"] = 1.0,
                ["overlayExcluded"] = true,
                ["captureIntervalMs"] = 0,
                ["leaseTtlMs"] = 60000,
            });
            Check(fake.Armed, "fake wgc armed", "expected arm through backend");
            wgcService.TickCaptureForTest();
            Check(FailsWith(() => wgcService.Handle("commit", new JsonObject
            {
                ["epochId"] = "wgc-1",
                ["committedAtUtcMs"] = utc,
                ["gesture"] = new JsonObject { ["coordinateSpace"] = "physical_screen_pixels", ["strokes"] = new JsonArray() },
            }), "frame_unavailable"), "wgc no frame yet", "expected frame_unavailable");

            // 14. Fake WGC backend: a delivered frame freezes into a wgc-window v2 lease.
            fake.Enqueue(MakeFrame(320, 200, 7, monotonic, utc));
            wgcService.TickCaptureForTest();
            JsonObject leaseW = wgcService.Handle("commit", new JsonObject
            {
                ["epochId"] = "wgc-1",
                ["committedAtUtcMs"] = utc,
                ["gesture"] = new JsonObject { ["coordinateSpace"] = "physical_screen_pixels", ["strokes"] = new JsonArray() },
            });
            Check((string)leaseW["source"]! == "wgc-window", "wgc source in lease", "expected wgc-window");
            Check((int)leaseW["frozenArtifact"]!["width"]! == 320, "wgc frame width", "expected 320");
            Check(!fake.Armed, "wgc disarmed after commit", "expected disarm");

            // 11b. shutdown is idempotent-safe and closes the service.
            service.Handle("shutdown", null);
            Check(FailsWith(() => service.Handle("ping", null), "host_closed"), "closed host rejects", "expected host_closed");
            wgcService.Handle("shutdown", null);
        }
        catch (Exception exc)
        {
            failures.Add("unexpected");
            Console.WriteLine($"FAIL unexpected: {exc.GetType().Name}: {exc.Message}");
        }
        finally
        {
            try
            {
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, recursive: true);
                }
            }
            catch (IOException)
            {
                // Best-effort cleanup only.
            }
        }

        Console.WriteLine($"{{\"selftest\":{{\"passed\":{passed},\"failed\":{failures.Count}}}}}");
        return failures.Count == 0 ? 0 : 1;
    }
}
