from __future__ import annotations

from app.adapters.base import AdapterReadContext, format_adapter_context
from app.grounding.document_context import (
    FOCUSED_CONTENT_LIMIT,
    FULL_CONTENT_LIMIT,
    compile_document_context,
    format_document_context,
)


def test_small_document_preserves_full_content_and_separate_mark() -> None:
    document = "alpha\nMARKED LINE\nomega"

    context = compile_document_context(
        document_text=document,
        marked_text="MARKED LINE",
        document_truncated=False,
        mark_geometry=[[10, 20, 120, 24]],
        source_ref={"kind": "document", "title": "notes.txt"},
        read_method="uia:document-range-from-point",
    )

    assert context["content_mode"] == "full"
    assert context["content"] == document
    assert context["marked_text"] == "MARKED LINE"
    assert context["marked_span"] == [6, 17]
    assert context["mark_geometry"] == [[10, 20, 120, 24]]
    rendered = format_document_context(context)
    assert "COMPLETE DOCUMENT" in rendered
    assert "USER-MARKED TEXT" in rendered


def test_large_document_uses_nearby_window_instead_of_prefix() -> None:
    before = "A" * (FULL_CONTENT_LIMIT + 5000)
    after = "Z" * (FULL_CONTENT_LIMIT + 5000)
    document = before + "MARKED LINE" + after

    context = compile_document_context(
        document_text=document,
        marked_text="MARKED LINE",
        document_truncated=True,
        nearby_text="near-before\nMARKED LINE\nnear-after",
        source_ref={"kind": "document", "title": "huge.txt"},
    )

    assert context["content_mode"] == "focused_window"
    assert context["content"] == "near-before\nMARKED LINE\nnear-after"
    assert context["truncated"] is True
    assert len(context["content"]) <= FOCUSED_CONTENT_LIMIT
    assert context["marked_span"] == [12, 23]
    assert "A" * 200 not in context["content"]


def test_marked_only_and_unavailable_are_explicit() -> None:
    marked = compile_document_context(document_text="", marked_text="just this line")
    missing = compile_document_context(document_text="", marked_text="")

    assert marked["content_mode"] == "marked_only"
    assert marked["gap_reason"] == "document_scope_unavailable"
    assert missing["content_mode"] == "unavailable"
    assert missing["gap_reason"] == "no_text_evidence"


def test_full_document_boundary_is_not_small() -> None:
    assert FULL_CONTENT_LIMIT >= 60_000
    assert FOCUSED_CONTENT_LIMIT >= 24_000


def test_adapter_wire_context_does_not_duplicate_document_body() -> None:
    document = "line\n" * 10_000
    compiled = compile_document_context(document_text=document, marked_text="line")
    original = AdapterReadContext(
        adapter="uia_text_selection",
        app="notepad",
        content=compiled["content"],
        artifacts={"document_context": compiled},
    )

    wire = original.to_dict()

    assert wire["content"] is None
    assert AdapterReadContext.from_dict(wire).content == compiled["content"]


def test_formatted_prompt_emits_document_once_and_mark_as_annotation() -> None:
    compiled = compile_document_context(
        document_text="WHOLE_SENTINEL\nMARK_SENTINEL",
        marked_text="MARK_SENTINEL",
    )
    context = AdapterReadContext(
        adapter="uia_text_selection",
        app="notepad",
        content=compiled["content"],
        artifacts={"document_context": compiled},
    )

    rendered = format_adapter_context(context)

    assert rendered.count("WHOLE_SENTINEL") == 1
    assert rendered.count("MARK_SENTINEL") == 2
