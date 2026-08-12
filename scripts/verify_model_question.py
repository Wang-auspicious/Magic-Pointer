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


def _pick_window(title_contains: str) -> dict:
    for item in list_visible_windows():
        title = str(item.get("title") or "")
        if title_contains.casefold() in title.casefold():
            return dict(item)
    raise SystemExit(f"no visible window whose title contains {title_contains!r}")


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
    parser.add_argument("--command", default="这个文件里读到了啥。概况总结。")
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
    print(f"route       : {json.dumps(out.get('route'), ensure_ascii=False)}")
    print(f"proposals   : {len(out.get('actionProposals') or [])}")
    print(f"answer      : {answer[:400]}")
    failed = str(answer).startswith("AI 调用失败") or out.get("ok") is not True
    print("VERDICT     : FAIL" if failed else "VERDICT     : PASS")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
