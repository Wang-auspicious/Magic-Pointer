"""Versioned normalization for immutable desktop frame leases."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime
import math
import ntpath
import os
from pathlib import Path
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


def _frozen_artifact(value: Any) -> dict[str, Any]:
    source = _record(value, "frozenArtifact")
    if source.get("storage") != "native-host":
        raise FrameLeaseError("frozenArtifact.storage must be native-host")
    if source.get("pixelFormat") != "bgra8":
        raise FrameLeaseError("frozenArtifact.pixelFormat must be bgra8")
    width = _positive_integer(source.get("width"), "frozenArtifact.width")
    height = _positive_integer(source.get("height"), "frozenArtifact.height")
    row_pitch = _positive_integer(source.get("rowPitch"), "frozenArtifact.rowPitch")
    if row_pitch < width * 4 or row_pitch % 4:
        raise FrameLeaseError("frozenArtifact.rowPitch must hold one aligned BGRA8 row")
    return {
        "frozenArtifactId": _string(
            source.get("frozenArtifactId"), "frozenArtifact.frozenArtifactId"
        ),
        "storage": "native-host",
        "pixelFormat": "bgra8",
        "width": width,
        "height": height,
        "rowPitch": row_pitch,
        "hostInstanceId": _string(
            source.get("hostInstanceId"), "frozenArtifact.hostInstanceId"
        ),
        "hostGeneration": _positive_integer(
            source.get("hostGeneration"), "frozenArtifact.hostGeneration"
        ),
    }


def _timestamp(value: Any, field: str) -> str:
    timestamp = _string(value, field)
    try:
        datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except ValueError as exc:
        raise FrameLeaseError(f"{field} must be an ISO-compatible timestamp") from exc
    return timestamp


def _artifact_path_inside_root(candidate: str, artifact_root: str | Path) -> None:
    root_text = os.fspath(artifact_root)
    windows_paths = bool(ntpath.splitdrive(root_text)[0] or ntpath.splitdrive(candidate)[0])
    path_module = ntpath if windows_paths else os.path
    if not path_module.isabs(root_text):
        raise FrameLeaseError("artifact_root must be absolute")
    if not path_module.isabs(candidate):
        raise FrameLeaseError("artifact.path must be absolute")
    root = path_module.normcase(path_module.abspath(root_text))
    target = path_module.normcase(path_module.abspath(candidate))
    try:
        common = path_module.commonpath([root, target])
    except ValueError as exc:
        raise FrameLeaseError("artifact.path must stay inside artifact_root") from exc
    if common != root or target == root:
        raise FrameLeaseError("artifact.path must stay inside artifact_root")


def normalize_frame_lease(value: Any) -> dict[str, Any]:
    """Return a detached normalized FrameLease v1 or v2 dictionary."""

    source = _record(value, "FrameLease")
    schema_version = source.get("schemaVersion")
    if schema_version not in (1, 2):
        raise FrameLeaseError("schemaVersion must be 1 or 2")
    captured_at_utc = _timestamp(source.get("capturedAtUtc"), "capturedAtUtc")
    capture_source = source.get("source")
    if capture_source not in CAPTURE_SOURCES:
        raise FrameLeaseError("source is not a supported capture backend")
    overlay_excluded = source.get("overlayExcluded")
    if not isinstance(overlay_excluded, bool):
        raise FrameLeaseError("overlayExcluded must be a boolean")
    scale_factor = _number(source.get("scaleFactor"), "scaleFactor", minimum=0)
    if scale_factor <= 0:
        raise FrameLeaseError("scaleFactor must be > 0")

    common = {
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
        "overlayExcluded": overlay_excluded,
    }
    if schema_version == 1:
        normalized = {
            "schemaVersion": 1,
            **common,
            "localArtifact": _artifact(source.get("localArtifact")),
            "contentHash": _string(source.get("contentHash"), "contentHash"),
            "captureLatencyMs": _number(
                source.get("captureLatencyMs"), "captureLatencyMs", minimum=0
            ),
        }
        return deepcopy(normalized)
    if "localArtifact" in source:
        raise FrameLeaseError("localArtifact is forbidden in FrameLease v2")
    if "contentHash" in source:
        raise FrameLeaseError("contentHash is forbidden in FrameLease v2")
    if "captureLatencyMs" in source:
        raise FrameLeaseError(
            "captureLatencyMs is forbidden in FrameLease v2; use freezeLatencyMs"
        )
    frozen_at = _number(
        source.get("frozenAtMonotonicMs"), "frozenAtMonotonicMs", minimum=0
    )
    if frozen_at < common["capturedAtMonotonicMs"]:
        raise FrameLeaseError("frozenAtMonotonicMs cannot precede capturedAtMonotonicMs")
    normalized = {
        "schemaVersion": 2,
        **common,
        "frozenArtifact": _frozen_artifact(source.get("frozenArtifact")),
        "frozenAtMonotonicMs": frozen_at,
        "freezeLatencyMs": _number(
            source.get("freezeLatencyMs"), "freezeLatencyMs", minimum=0
        ),
    }
    return deepcopy(normalized)


def normalize_frame_artifact_ready(
    value: Any,
    *,
    artifact_root: str | Path,
    expected: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Validate a detached PNG materialization fact for a frozen v2 lease."""

    source = _record(value, "FrameArtifactReady")
    if source.get("schemaVersion") != 1:
        raise FrameLeaseError("schemaVersion must be 1")
    frame_lease_id = _string(source.get("frameLeaseId"), "frameLeaseId")
    frozen_artifact_id = _string(source.get("frozenArtifactId"), "frozenArtifactId")
    if expected is not None:
        if expected.get("frameLeaseId") != frame_lease_id:
            raise FrameLeaseError("frameLeaseId does not match the requested lease")
        if expected.get("frozenArtifactId") != frozen_artifact_id:
            raise FrameLeaseError("frozenArtifactId does not match the requested artifact")
    artifact = _artifact(source.get("artifact"))
    if artifact["mimeType"] != "image/png":
        raise FrameLeaseError("artifact.mimeType must be image/png")
    _artifact_path_inside_root(artifact["path"], artifact_root)
    if expected is not None:
        if "width" in expected and expected["width"] != artifact["width"]:
            raise FrameLeaseError("artifact.width does not match the frozen artifact")
        if "height" in expected and expected["height"] != artifact["height"]:
            raise FrameLeaseError("artifact.height does not match the frozen artifact")
    content_hash = _string(source.get("contentHash"), "contentHash")
    digest = content_hash.removeprefix("sha256:")
    if not content_hash.startswith("sha256:") or len(digest) != 64 or any(
        character not in "0123456789abcdef" for character in digest
    ):
        raise FrameLeaseError("contentHash must be a lowercase SHA-256 digest")
    return deepcopy(
        {
            "schemaVersion": 1,
            "frameLeaseId": frame_lease_id,
            "frozenArtifactId": frozen_artifact_id,
            "artifact": artifact,
            "contentHash": content_hash,
            "materializedAtUtc": _timestamp(
                source.get("materializedAtUtc"), "materializedAtUtc"
            ),
            "materializationLatencyMs": _number(
                source.get("materializationLatencyMs"),
                "materializationLatencyMs",
                minimum=0,
            ),
        }
    )
