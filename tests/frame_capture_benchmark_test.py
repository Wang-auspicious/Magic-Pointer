from scripts.benchmark_frame_capture import format_benchmark_report


def test_report_keeps_failures_in_denominator_and_all_required_dimensions() -> None:
    report = format_benchmark_report(
        rounds=[
            {"ok": True, "latencyMs": 30.0},
            {"ok": True, "latencyMs": 10.0},
            {"ok": False, "error": "frame_unavailable"},
            {"ok": True, "latencyMs": 20.0},
        ],
        backend="gdi-fallback",
        frame_dimensions=[1920, 1080],
        process_reuse_count=1,
    )

    assert report["rounds"] == 4
    assert report["successes"] == 3
    assert report["errors"] == {"frame_unavailable": 1}
    assert report["successRate"] == 0.75
    assert report["coldMs"] == 30.0
    assert report["warm"]["p50Ms"] == 15.0
    assert report["all"]["p50Ms"] == 20.0
    assert report["all"]["p95Ms"] == 29.0
    assert report["all"]["maxMs"] == 30.0
    assert report["backend"] == "gdi-fallback"
    assert report["frameDimensions"] == [1920, 1080]
    assert report["processReuseCount"] == 1
