from __future__ import annotations

from app.grounding.perception_cascade import (
    append_perception_attempt,
    context_has_usable_structure,
    perception_layer,
)


class _FakeAdapter:
    name = "fake"
    perception_layer = "uia"

    def __init__(self, content=None, error=None) -> None:
        self.content = content
        self.error = error

    def read_context(self, _window, **_kwargs):
        from app.adapters.base import AdapterReadContext

        return AdapterReadContext(
            adapter=self.name,
            app="fake",
            content=self.content,
            method="fake:read",
            error=self.error,
        )


def test_perception_layer_uses_explicit_attribute() -> None:
    adapter = _FakeAdapter()
    adapter.perception_layer = "dom"
    assert perception_layer(adapter) == "dom"


def test_perception_layer_infers_from_names() -> None:
    from types import SimpleNamespace

    assert perception_layer(SimpleNamespace(name="chrome_dom_reader", perception_layer="")) == "dom"
    assert perception_layer(SimpleNamespace(name="uia_text_selection", perception_layer="")) == "uia"
    assert perception_layer(SimpleNamespace(name="office", perception_layer="")) == "native_app"


def test_context_has_usable_structure() -> None:
    from app.adapters.base import AdapterReadContext

    assert context_has_usable_structure(AdapterReadContext(adapter="a", app="x", content="hi")) is True
    assert context_has_usable_structure(AdapterReadContext(adapter="a", app="x", content=None)) is False
    assert context_has_usable_structure(
        AdapterReadContext(adapter="a", app="x", error="boom")
    ) is False


def test_append_perception_attempt_selects_pixel_layer() -> None:
    trace = {
        "schemaVersion": 1,
        "selectedLayer": None,
        "selectedAdapter": None,
        "selectedMethod": None,
        "pixelFallbackUsed": False,
        "fallbackReason": None,
        "policyMode": None,
        "attempts": [],
    }
    updated = append_perception_attempt(
        trace,
        layer="screen_region",
        adapter="screen-capture",
        method="pointer:bounded-screen-region",
        status="succeeded",
        reason="bounded_visual_evidence",
        select=True,
    )
    assert updated["selectedLayer"] == "screen_region"
    assert updated["pixelFallbackUsed"] is True
    assert updated["fallbackReason"] == "bounded_visual_evidence"
    assert updated["attempts"][-1]["status"] == "succeeded"


def test_append_perception_attempt_keeps_structured_selection() -> None:
    trace = {
        "schemaVersion": 1,
        "selectedLayer": "uia",
        "selectedAdapter": "uia_text_selection",
        "selectedMethod": "uia:region-elements",
        "pixelFallbackUsed": False,
        "fallbackReason": None,
        "policyMode": None,
        "attempts": [],
    }
    updated = append_perception_attempt(
        trace,
        layer="screen_region",
        adapter="screen-capture",
        method="pointer:bounded-screen-region",
        status="succeeded",
        reason="bounded_visual_evidence",
        select=False,
    )
    assert updated["selectedLayer"] == "uia"
    assert updated["pixelFallbackUsed"] is False
    assert updated["fallbackReason"] is None
