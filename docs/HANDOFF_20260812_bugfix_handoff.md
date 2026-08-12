# 交接摘要（2026-08-12，给下一个接手 AI）

> 分支：`codex/frame-lease-foundation`（工作树 `<repository>\.worktrees\codex-frame-lease-foundation`，未推送）。最新 HEAD：`911382d`。
> 完整对话历史：`%USERPROFILE%\.local\share\opencode\opencode.db`（SQLite，含本会话全部消息与证据）。

## 接手必读（按顺序）
1. `docs/HANDOFF_20260812.md`（做什么/从哪继续/警告/模板匹配决策，含 §7 真实验收首轮发现）
2. `docs/HARNESS_BENCHMARK_20260812.md`（Hermes/Pi/Kimi Code/OpenHuman 四开源 harness 源码逐文件盘点，借鉴/规避清单）
3. `docs/design/MAGIC_POINTER_HARNESS_20260811.md`（§18 账本 / §19 教训 / §20 下一步）
4. `docs/STATUS.md`（当前真实现状）

## 本轮已完成（全部有测试，提交共 7 轮）
1. 四项目 harness 源码基准调研（精确到文件:行号）。
2. 真实 Electron 首轮验收暴露问题全部修复：裸"总结"误路由到写 Recipe（只读问答优先，有目的地才写）；git worktree 自动读主仓库 secrets；Notepad 点读从空容器改为 `RangeFromPoint` 行读 + 文件问题读 `DocumentRange`（34,660 字）；确认动作独立生命周期（不再开第二轮/卡片不乱移/成功收起/失败一次性报错）；卡片进度 CSP-safe class；模型健康 400 被误报"5xx"且全局短路（改为 unauthorized/bad_request 正确分类 + 按端点隔离短路 + 视觉失败交回文本）。
3. **最终根因**：点选 txt 问概况时，`scripts/selection_bridge.py` 的 `_local_image_file_answer` 选区 ROI 兜底**无条件调视觉模型**（选区能裁剪就"看图"），视觉端点失败就显示"看图失败"。已修复：仅明确看图意图（命令含 图片/截图/看图/图里/image 等）才调视觉；文本/文件问题一律走文件读取 + 文本模型。回归测试锁死（非看图命令视觉零调用）。

## 验证现状
全量绿：Python 1172 / Node 133 / typecheck / lint / 原生 selftest 41/41。真实端到端复现 PASS：`python scripts/verify_model_question.py`（真实 UIA 点读当前 Notepad + 真实模型，"200字概况这里的内容"返回真实概况）。

## 未完成与用户红线
- 修复后的真实 Electron 复验仍是前置门槛（用户需重启 UI 验证），未通过前不要开始 Phase C（常驻 AccessibilityHost）与 Phase D（微信适配器）。
- **用户红线**：①任何模态 API 调用失败都不允许作为最终回答出现（要本地兜底或明确可执行提示，不得把模型错误文案上屏）；②点选/划线文本必须走文件读取与文本模型，不得因选区可裁剪就转视觉；③新功能必须配真实场景验证（不能只靠 fake 单测）。
