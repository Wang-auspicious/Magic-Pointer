from __future__ import annotations

import json
from pathlib import Path

import pytest

from scripts.frame_lease import (
    FrameLeaseError,
    normalize_frame_artifact_ready,
    normalize_frame_lease,
)


FIXTURE = Path("tests/fixtures/frame-lease-v1.json")
V2_FIXTURE = Path("tests/fixtures/frame-lease-v2.json")
ARTIFACT_FIXTURE = Path("tests/fixtures/frame-artifact-ready-v1.json")


def _fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def _json_fixture(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_python_accepts_and_copies_the_shared_v1_fixture() -> None:
    source = _fixture()
    lease = normalize_frame_lease(source)

    source["targetWindow"]["title"] = "Changed later"
    source["surfaceBoundsPx"][2] = 1

    assert lease["frameLeaseId"] == "frame-1"
    assert lease["targetWindow"]["title"] == "Demo"
    assert lease["surfaceBoundsPx"] == [0, 0, 1920, 1080]


def test_python_rejects_a_missing_artifact() -> None:
    value = _fixture()
    value.pop("localArtifact")
    with pytest.raises(FrameLeaseError, match="localArtifact"):
        normalize_frame_lease(value)


@pytest.mark.parametrize(
    ("patch", "message"),
    [
        ({"schemaVersion": 3}, "schemaVersion"),
        ({"source": "imagegrab"}, "source"),
        ({"surfaceBoundsPx": [0, 0, 0, 100]}, "surfaceBoundsPx"),
        ({"captureLatencyMs": -1}, "captureLatencyMs"),
    ],
)
def test_python_rejects_invalid_contract_fields(patch: dict, message: str) -> None:
    value = _fixture()
    value.update(patch)
    with pytest.raises(FrameLeaseError, match=message):
        normalize_frame_lease(value)


def test_python_rejects_non_physical_gesture_coordinates() -> None:
    value = _fixture()
    value["gesture"]["coordinateSpace"] = "electron_dip"
    with pytest.raises(FrameLeaseError, match="physical_screen_pixels"):
        normalize_frame_lease(value)


def test_python_accepts_and_copies_v2_frozen_artifact() -> None:
    source = _json_fixture(V2_FIXTURE)
    lease = normalize_frame_lease(source)

    source["frozenArtifact"]["hostGeneration"] = 99

    assert lease["schemaVersion"] == 2
    assert lease["frozenArtifact"]["storage"] == "native-host"
    assert lease["frozenArtifact"]["hostGeneration"] == 3


@pytest.mark.parametrize(
    "patch",
    [
        {"localArtifact": _fixture()["localArtifact"]},
        {"contentHash": _fixture()["contentHash"]},
        {"captureLatencyMs": 1},
    ],
)
def test_python_rejects_v1_artifact_fields_on_v2(patch: dict) -> None:
    value = _json_fixture(V2_FIXTURE)
    value.update(patch)
    with pytest.raises(FrameLeaseError, match="localArtifact|contentHash|captureLatencyMs"):
        normalize_frame_lease(value)


def test_python_rejects_impossible_v2_row_pitch_and_generation() -> None:
    value = _json_fixture(V2_FIXTURE)
    value["frozenArtifact"]["rowPitch"] = 7679
    with pytest.raises(FrameLeaseError, match="rowPitch"):
        normalize_frame_lease(value)

    value = _json_fixture(V2_FIXTURE)
    value["frozenArtifact"]["hostGeneration"] = 0
    with pytest.raises(FrameLeaseError, match="hostGeneration"):
        normalize_frame_lease(value)


def test_python_validates_materialized_artifact_inside_root() -> None:
    ready = normalize_frame_artifact_ready(
        _json_fixture(ARTIFACT_FIXTURE),
        artifact_root=Path("D:/tmp/frame-leases"),
    )

    assert ready["frameLeaseId"] == "frame-2"
    assert ready["artifact"]["mimeType"] == "image/png"


def test_python_rejects_escaped_or_mismatched_materialized_artifact() -> None:
    value = _json_fixture(ARTIFACT_FIXTURE)
    value["artifact"]["path"] = "D:/tmp/escape.png"
    with pytest.raises(FrameLeaseError, match="artifact.path"):
        normalize_frame_artifact_ready(value, artifact_root=Path("D:/tmp/frame-leases"))

    value = _json_fixture(ARTIFACT_FIXTURE)
    value["frozenArtifactId"] = "wrong"
    with pytest.raises(FrameLeaseError, match="frozenArtifactId"):
        normalize_frame_artifact_ready(
            value,
            artifact_root=Path("D:/tmp/frame-leases"),
            expected={"frameLeaseId": "frame-2", "frozenArtifactId": "frozen-2"},
        )

    value = _json_fixture(ARTIFACT_FIXTURE)
    with pytest.raises(FrameLeaseError, match="artifact.width"):
        normalize_frame_artifact_ready(
            value,
            artifact_root=Path("D:/tmp/frame-leases"),
            expected={
                "frameLeaseId": "frame-2",
                "frozenArtifactId": "frozen-2",
                "width": 1280,
                "height": 1080,
            },
        )
