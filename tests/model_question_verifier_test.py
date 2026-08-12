from __future__ import annotations

from app.adapters.base import AdapterReadContext
from scripts.verify_model_question import evaluate_verdict


def _context() -> AdapterReadContext:
    return AdapterReadContext(
        adapter="uia_text_selection",
        app="application",
        content="full document\nMARKED LINE\nend",
        method="uia:document-range-from-point",
        artifacts={
            "marked_text": "MARKED LINE",
            "document_context": {
                "content_mode": "full",
                "content": "full document\nMARKED LINE\nend",
                "marked_text": "MARKED LINE",
                "gap_reason": None,
            },
        },
    )


def test_verifier_rejects_empty_or_timed_out_grounding() -> None:
    empty = AdapterReadContext(
        adapter="uia_text_selection",
        app="application",
        method="uia:text-pattern.selection",
        artifacts={"probe_error": "uia_probe_timeout_1200ms"},
        error="uia_probe_timeout_1200ms",
    )

    reasons = evaluate_verdict(empty, {"ok": True, "answer": "没有读到内容", "route": {"action": "model_answer"}})

    assert "grounded_content_missing" in reasons
    assert "grounding_error" in reasons


def test_verifier_rejects_model_error_or_failure_prose_even_with_ok_true() -> None:
    for answer in (
        "AI 调用失败：HTTP 500",
        "未读到任何文本层内容，无法总结。",
        "UIA 超时，未能提取文件内容。",
    ):
        reasons = evaluate_verdict(_context(), {"ok": True, "answer": answer, "route": {"action": "model_answer"}})
        assert "answer_reports_pipeline_failure" in reasons


def test_verifier_requires_compiled_document_mark_and_accepts_grounded_answer() -> None:
    missing_mark = AdapterReadContext(
        adapter="uia_text_selection",
        app="application",
        content="full document",
        artifacts={"document_context": {"content_mode": "full", "content": "full document"}},
    )
    assert "marked_text_missing" in evaluate_verdict(
        missing_mark,
        {"ok": True, "answer": "summary", "route": {"action": "model_answer"}},
        require_mark=True,
    )

    assert evaluate_verdict(
        _context(),
        {"ok": True, "answer": "summary of the file\n校验：MARKED LINE", "route": {"action": "model_answer"}},
        expected_mark="MARKED LINE",
    ) == []
