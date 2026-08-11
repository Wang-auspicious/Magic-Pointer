"""Real-window headless smoke: broker against live windows (no Electron UI)."""
import sys
import time

sys.path.insert(0, ".")

from app.adapters.registry import default_adapter_registry
from app.grounding.perception_broker import PerceptionBroker
from app.system_context import enable_dpi_awareness, list_visible_windows

enable_dpi_awareness()
windows = [
    w
    for w in list_visible_windows()
    if str(w.get("title") or "") not in ("Magic Pointer Overlay", "Magic Pointer Panel", "Magic Pointer Stage")
]
print("visible windows:", len(windows))
for w in windows[:6]:
    print(" -", w.get("title"), w.get("class_name"), w.get("hwnd"))

target = next(
    (
        w
        for w in windows
        if "记事本" in str(w.get("title") or "") or "Notepad" in str(w.get("title") or "")
    ),
    None,
)
if target is None and windows:
    target = windows[0]
if target is None:
    print("NO WINDOWS")
    sys.exit(0)
print("target:", target.get("title"), target.get("hwnd"))

broker = PerceptionBroker(registry=default_adapter_registry(), default_deadline_ms=3000)
started = time.monotonic()
bundle = broker.compile(target, selection_bbox=[0, 0, 2000, 1000])
elapsed = (time.monotonic() - started) * 1000
print(f"compile {elapsed:.0f}ms, evidence:")
for c in bundle.evidence:
    content_len = len(c.content or "")
    print(
        f"  {c.provider:40s} {c.status:12s} {c.reason:32s} "
        f"lat={c.latency_ms:.0f}ms selected={c.selected} content={content_len}ch"
    )
print("trace:", bundle.trace["selectedLayer"], bundle.trace["fallbackReason"])
