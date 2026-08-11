"""Versioned normalization for immutable desktop frame leases."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime
import math
from typing import Any


CAPTURE_SOURCES = {
    "wgc-window",
    "wgc-display",
    "dxgi-display",
    "gdi-fallback",
    "test",
}


class FrameLeaseError(ValueError):
    """Raised when a value does not satisfy the FrameLease v1 contract."""


def _record(value: Any, field: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise FrameLeaseError(f"{field} must be an object")
    return value


def _string(value: Any, field: str, *, non_empty: bool = True) -> str:
    if not isinstance(value, str) or (non_empty and not value.strip()):
        qualifier = "non-empty " if non_empty else ""
        raise FrameLeaseError(f"{field} must be a {qualifier}string")
    return value


def _number(value: Any, field: str, *, minimum: float | None = None) -> float | int:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise FrameLeaseError(f"{field} must be a finite number")
    if minimum is not None and value < minimum:
        raise FrameLeaseError(f"{field} must be >= {minimum}")
    return value


def _positive_integer(value: Any, field: str) -> int:
    number = _number(value, field, minimum=1)
    if not isinstance(number, int):
        raise FrameLeaseError(f"{field} must be an integer")
    return number


def _window_identity(value: Any) -> dict[str, Any]:
    source = _record(value, "targetWindow")
    hwnd = source.get("hwnd")
    valid_hwnd = (
        isinstance(hwnd, int) and not isinstance(hwnd, bool) and hwnd >= 0
    ) or (isinstance(hwnd, str) and bool(hwnd.strip()))
    if not valid_hwnd:
        raise FrameLeaseError("targetWindow.hwnd must be a non-negative integer or non-empty string")
    process_id = _number(source.get("processId"), "targetWindow.processId", minimum=0)
    if not isinstance(process_id, int):
        raise FrameLeaseError("targetWindow.processId must be an integer")
    return {
        "hwnd": hwnd,
        "processId": process_id,
        "processName": _string(source.get("processName"), "targetWindow.processName", non_empty=False),
        "title": _string(source.get("title"), "targetWindow.title", non_empty=False),
    }


def _bounds(value: Any) -> list[float | int]:
    if not isinstance(value, list) or len(value) != 4:
        raise FrameLeaseError("surfaceBoundsPx must contain [left, top, right, bottom]")
    bounds = [_number(item, f"surfaceBoundsPx[{index}]") for index, item in enumerate(value)]
    if bounds[2] <= bounds[0] or bounds[3] <= bounds[1]:
        raise FrameLeaseError("surfaceBoundsPx must have positive area")
    return bounds


def _gesture(value: Any) -> dict[str, Any]:
    source = _record(value, "gesture")
    if source.get("coordinateSpace") != "physical_screen_pixels":
        raise FrameLeaseError("gesture.coordinateSpace must be physical_screen_pixels")
    source_strokes = source.get("strokes")
    if not isinstance(source_strokes, list):
        raise FrameLeaseError("gesture.strokes must be an array")
    strokes: list[dict[str, Any]] = []
    for stroke_index, stroke_value in enumerate(source_strokes):
        stroke = _record(stroke_value, f"gesture.strokes[{stroke_index}]")
        source_points = stroke.get("points")
        if not isinstance(source_points, list):
            raise FrameLeaseError(f"gesture.strokes[{stroke_index}].points must be an array")
        points: list[dict[str, float | int]] = []
        for point_index, point_value in enumerate(source_points):
            point = _record(point_value, f"gesture.strokes[{stroke_index}].points[{point_index}]")
            normalized_point = {
                "x": _number(point.get("x"), f"gesture point {point_index}.x"),
                "y": _number(point.get("y"), f"gesture point {point_index}.y"),
            }
            if "t" in point:
                normalized_point["t"] = _number(
                    point["t"], f"gesture point {point_index}.t", minimum=0
                )
            points.append(normalized_point)
        strokes.append({"points": points})
    return {"coordinateSpace": "physical_screen_pixels", "strokes": strokes}


def _artifact(value: Any) -> dict[str, Any]:
    source = _record(value, "localArtifact")
    return {
        "path": _string(source.get("path"), "localArtifact.path"),
        "mimeType": _string(source.get("mimeType"), "localArtifact.mimeType"),
        "width": _positive_integer(source.get("width"), "localArtifact.width"),
        "height": _positive_integer(source.get("height"), "localArtifact.height"),
    }


def normalize_frame_lease(value: Any) -> dict[str, Any]:
    """Return a detached normalized FrameLease v1 dictionary."""

    source = _record(value, "FrameLease")
    if source.get("schemaVersion") != 1:
        raise FrameLeaseError("schemaVersion must be 1")
    captured_at_utc = _string(source.get("capturedAtUtc"), "capturedAtUtc")
    try:
        datetime.fromisoformat(captured_at_utc.replace("Z", "+00:00"))
    except ValueError as exc:
        raise FrameLeaseError("capturedAtUtc must be an ISO-compatible timestamp") from exc
    capture_source = source.get("source")
    if capture_source not in CAPTURE_SOURCES:
        raise FrameLeaseError("source is not a supported capture backend")
    overlay_excluded = source.get("overlayExcluded")
    if not isinstance(overlay_excluded, bool):
        raise FrameLeaseError("overlayExcluded must be a boolean")
    scale_factor = _number(source.get("scaleFactor"), "scaleFactor", minimum=0)
    if scale_factor <= 0:
        raise FrameLeaseError("scaleFactor must be > 0")

    normalized = {
        "schemaVersion": 1,
        "frameLeaseId": _string(source.get("frameLeaseId"), "frameLeaseId"),
        "epochId": _string(source.get("epochId"), "epochId"),
        "capturedAtMonotonicMs": _number(
            source.get("capturedAtMonotonicMs"), "capturedAtMonotonicMs", minimum=0
        ),
        "capturedAtUtc": captured_at_utc,
        "source": capture_source,
        "targetWindow": _window_identity(source.get("targetWindow")),
        "surfaceBoundsPx": _bounds(source.get("surfaceBoundsPx")),
        "displayId": _string(source.get("displayId"), "displayId"),
        "scaleFactor": scale_factor,
        "gesture": _gesture(source.get("gesture")),
        "localArtifact": _artifact(source.get("localArtifact")),
        "contentHash": _string(source.get("contentHash"), "contentHash"),
        "overlayExcluded": overlay_excluded,
        "captureLatencyMs": _number(
            source.get("captureLatencyMs"), "captureLatencyMs", minimum=0
        ),
    }
    return deepcopy(normalized)
