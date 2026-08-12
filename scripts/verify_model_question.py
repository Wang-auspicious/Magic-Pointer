"""Headless verification of the full bubble answer chain without launching Electron.

Replays what the stage does for a marked-text question: real UIA point read of
the current Notepad-like window -> selection_bridge (real model call) -> verdict.
Used for the "you verify it yourself in the background" loop. Read-only apart
from the normal runtime artifacts the bridges already write.

Usage:
    python scripts/verify_model_question.py [--title-contains Notepad] [--command "..."]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.adapters.uia_text_adapter import UiaTextSelectionAdapter  # noqa: E402
from app.system_context import list_visible_windows  # noqa: E402

DEFAULT_COMMAND = "概况总结我点中的这个完整文件，并说明它主要在讨论什么。"
_FAILURE_ANSWER_MARKERS = (
    "AI 调用失败",
    "未读到任何文本",
    "没有从",
    "未能提取",
    "无法读取",
    "uia_probe_timeout",
    "UIA 超时",
)


def evaluate_verdict(
    context: object,
    output: dict,
    *,
    expected_mark: str = "",
    require_mark: bool = False,
) -> list[str]:
    """Return machine-checkable reasons why a live answer is not acceptable."""
    reasons: list[str] = []
    content = str(getattr(context, "content", None) or "").strip()
    error = str(getattr(context, "error", None) or "").strip()
    artifacts = dict(getattr(context, "artifacts", None) or {})
    document_context = artifacts.get("document_context")
    marked_text = ""
    if isinstance(document_context, dict):
        marked_text = str(document_context.get("marked_text") or "").strip()
        if document_context.get("content_mode") not in {"full", "focused_window"}:
            reasons.append("document_scope_incomplete")
    if not content:
        reasons.append("grounded_content_missing")
    if error or artifacts.get("probe_error"):
        reasons.append("grounding_error")
    if require_mark and isinstance(document_context, dict) and not marked_text:
        reasons.append("marked_text_missing")
    if output.get("ok") is not True:
        reasons.append("bridge_not_ok")
    answer = str(output.get("answer") or "").strip()
    if not answer:
        reasons.append("answer_missing")
    if any(marker.casefold() in answer.casefold() for marker in _FAILURE_ANSWER_MARKERS):
        reasons.append("answer_reports_pipeline_failure")
    route = output.get("route")
    if isinstance(route, dict):
        if route.get("action") not in {None, "model_answer"}:
            reasons.append("wrong_answer_route")
        if route.get("reason") == "local_image_file":
            reasons.append("wrong_modality")
    if expected_mark and expected_mark not in answer:
        reasons.append("answer_mark_canary_missing")
    return list(dict.fromkeys(reasons))


def _pick_window(title_contains: str) -> dict:
    from app.adapters.uia_text_adapter import MAGIC_WINDOW_TITLES
    for item in list_visible_windows():
        title = str(item.get("title") or "")
        if title in MAGIC_WINDOW_TITLES:
            continue
        if title_contains.casefold() not in title.casefold():
            continue
        bbox = item.get("bbox") or []
        if len(bbox) == 4:
            left, top, right, bottom = (int(v) for v in bbox)
            # Minimised windows keep a negative off-screen rect yet still report
            # IsWindowVisible; a probe there reads nothing and fails the check.
            if left < 0 or top < 0 or right - left < 200 or bottom - top < 100:
                continue
        return dict(item)
    raise SystemExit(f"no readable visible window whose title contains {title_contains!r}")


def _read_context(window: dict) -> tuple:
    bbox = window.get("bbox") or [0, 0, 100, 100]
    point = {
        "x": int(bbox[0]) + int(bbox[2] - bbox[0]) // 2,
        "y": int(bbox[1]) + max(120, int(bbox[3] - bbox[1]) // 3),
    }
    context = UiaTextSelectionAdapter().read_context(
        window,
        target_point=point,
        command=COMMAND,
    )
    return context, point


def main() -> int:
    global COMMAND
    parser = argparse.ArgumentParser()
    parser.add_argument("--title-contains", default="Notepad")
    parser.add_argument("--command", default=DEFAULT_COMMAND)
    args = parser.parse_args()
    COMMAND = str(args.command)

    window = _pick_window(str(args.title_contains))
    context, point = _read_context(window)
    print(f"window      : {window.get('title')} hwnd={window.get('hwnd')} bbox={window.get('bbox')}")
    print(f"point       : {point}")
    print(f"UIA method  : {context.method} content_chars={len(context.content or '')}")
    if context.content:
        print(f"UIA preview : {context.content[:120]!r}")

    snapshot = {
        "snapshot_id": f"verify-{datetime.now(timezone.utc).strftime('%H%M%S')}",
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat(),
        "status": "ready",
        "source_kind": "native_selection",
        "source_window": window,
        "context": context.to_dict(),
        "selection_bbox": [point["x"] - 8, point["y"] - 8, 16, 16],
        "selection_gesture": None,
        "capture_path": None,
        "annotated_path": None,
        "perception_trace": {
            "selectedLayer": "uia",
            "selectedAdapter": "uia_text_selection",
            "selectedMethod": context.method,
        },
    }
    payload = {
        "command": COMMAND,
        "selectionSessionId": "verify-session-1",
        "selectionSnapshot": snapshot,
        "workspaceRoot": str(ROOT),
    }
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "selection_bridge.py")],
        input=json.dumps(payload, ensure_ascii=False) + "\n",
        text=True,
        capture_output=True,
        timeout=90,
    )
    try:
        out = json.loads(result.stdout)
    except (ValueError, json.JSONDecodeError):
        print("bridge stdout was not JSON:", result.stdout[:500])
        print("bridge stderr:", result.stderr[-500:])
        return 1

    answer = str(out.get("answer") or "")
    print(f"ok          : {out.get('ok')}")
    if out.get("ok") is not True:
        print(f"error       : {out.get('error')}")
    print(f"route       : {json.dumps(out.get('route'), ensure_ascii=False)}")
    print(f"proposals   : {len(out.get('actionProposals') or [])}")
    print(f"answer      : {answer[:400]}")
    reasons = evaluate_verdict(context, out)
    print(f"verdict why : {', '.join(reasons) if reasons else 'grounded document + answer'}")
    print("VERDICT     : FAIL" if reasons else "VERDICT     : PASS")
    return 1 if reasons else 0


if __name__ == "__main__":
    raise SystemExit(main())
