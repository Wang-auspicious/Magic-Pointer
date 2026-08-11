from __future__ import annotations

import json
from pathlib import Path

import pytest

from scripts.frame_lease import FrameLeaseError, normalize_frame_lease


FIXTURE = Path("tests/fixtures/frame-lease-v1.json")


def _fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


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
        ({"schemaVersion": 2}, "schemaVersion"),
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
