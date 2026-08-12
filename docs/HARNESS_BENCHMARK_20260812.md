# Harness 工程源码基准调研（Hermes / Pi / Kimi Code / OpenHuman 对照 Magic Pointer）

> 日期：2026-08-12。调研方式：对本地源码逐文件精确盘点（行数精确到文件末行），全部证据带 `文件:行号`。
> 上一读：`docs/HANDOFF_20260812.md` → 本文件 → 设计总纲 `docs/design/MAGIC_POINTER_HARNESS_20260811.md`（§15 分阶段、§18 账本、§19 教训、§20 下一步）。
> 本文件回答三个问题：**所有 harness 是不是同一套大纲流程？我们在哪一层领先、哪一层落后？后几层复制谁的最优解、避开谁的坏习惯？**

---

## 0. 一句话结论

harness 工程本质上是同一套大纲流程：**感知 → 意图理解 → agent loop（工具/动作）→ 验证/回执 → 记忆/自改进**。四个开源项目无一例外。

Magic Pointer 的独占优势在第一、二层：**冻结帧并发证据融合**（感知）与**手势编译意图**（意图）——别人的感知要么是"每步新截图 + 序列回退"（OpenHuman/clicky 系），要么干脆没有屏幕感知（Pi/Kimi Code 核心零 GUI 依赖）。后几层我们现在**落后或持平**：没有自己的 agent loop（Hermes 5.6k 行、Pi 792 行、Kimi 1.2k 行、OpenHuman 租 tinyagents），验证/记忆只有基础版。策略：**前两层打牢护城河，第三层起复制各项目的最优模块（经 Reuse Gate），禁止把它们的坏习惯（god-file、三套注册并存、未接线双轨、规模失控）带进来**。

---

## 1. 大纲流程骨架：四项目共性

| 层 | Hermes | Pi | Kimi Code | OpenHuman | Magic Pointer |
|---|---|---|---|---|---|
| 感知 | 浏览器无障碍树 + 截图 + cua-driver 桌面（**无 OCR、无 Windows UIA**） | **无屏幕感知**（文件/终端/网络工具即感知） | 核心零 GUI 感知；Computer Use 外置闭源 runtime 经 MCP 插件接入 | macOS-only AX + 截图 + Apple Vision OCR 管线（不可移植） | **冻结帧 + DOM/COM/UIA/OCR 并发融合（Phase A+B 已建成）** |
| 意图 | 纯模型；仅 intent-ack 规则 + clarify 工具 | 纯模型，无路由 | 无显式意图层；goal/task 工具纪律 | trigger triage 小模型分流 | **手势编译（划线=THIS/THAT）+ L0/L1/L2 三层路由** |
| 执行 | conversation_loop 5562 行；**三套工具注册并存（弱点）** | **agent.ts 577 + agent-loop.ts 792（最干净）**；双队列 steer/followUp、并行保序、截断 fail-all | loopService 1221 行；**loop 事件即转录单一数据源**；ToolAccesses 冲突矩阵调度；Capability 检测-安装-回滚注册表 | 租 tinyagents crate 的 AgentHarness；中间件栈 + 双层停止 | 单 recipe 执行 + 外部 Agent 网关（Phase E 前保持现状） |
| 验证 | 被动验证证据台账 SQLite（非门禁） | 无 | 无（仅 prompt 层约定） | delegation review 节点 + max_revisions | ActionLease 重获 + 写回读回校验（**已优于三者**） |
| 记忆 | 冻结快照保 prompt cache + FTS5 会话搜索 + 技能自改进 | 增量 compaction + 分支摘要 + 文件操作清单（**最成熟**） | contextMemory + fullCompaction（0.85 触发、block turn） | 记忆树 + 编排图 | P3 基础记忆层（弱项） |

**结论**：执行层之前（感知/意图）每个项目都薄且单一；执行层之后（loop/工具/验证/记忆）每个项目都厚且成熟。这正好验证用户的判断——**后几层复制别人最优即可，感知+意图是我们必须自己打牢的差异化层**。

---

## 2. Hermes Agent（D:\AI_Agents\HermesAgent，Python，v0.18.2）

### 2.1 关键文件精确行数

| 文件 | 行数 | harness 角色 |
|---|---|---|
| `cli.py` | 16455 | 全层 CLI（`class HermesCLI` L3657-15939 约 1.2 万行单体） |
| `run_agent.py` | 6247 | 执行层入口门面（主体已抽走，剩 6000 行 forwarder，反模式） |
| `hermes_state.py` | 7424 | 会话 SQLite 层（SessionDB L971-7408） |
| `hermes_constants.py` | 1219 | 路径/时区/推理配置 |
| `model_tools.py` | 1381 | 工具 schema 选择 + 调用分发编排（`handle_function_call` L1025） |
| `toolsets.py` | 973 | 工具集定义/组合解析（TOOLSETS L96-584） |
| `trajectory_compressor.py` | 1574 | 轨迹压缩 |
| `mcp_serve.py` | 990 | MCP server（会话桥） |
| `agent/conversation_loop.py` | 5562 | **agent loop 本体**（主 while L657） |
| `agent/memory_manager.py` | 1195 | 记忆编排 |
| `tools/memory_tool.py` | 1152 | MEMORY.md/USER.md 双文件、**冻结快照注入 system prompt 保 prompt cache**（L11-14） |
| `tools/browser_tool.py` | 4803 | 浏览器感知（ariaSnapshot 无障碍树 L1836；截图+视觉 L3890-4123） |
| `tools/vision_tools.py` | 1897 | 视觉分析（`vision_analyze_tool` L1063） |
| `tools/transcription_tools.py` | 1893 | 语音感知 |
| `tools/computer_use/` 包 | tool.py 945 + cua_backend.py 2335 + backend.py 185 | 桌面 cua-driver 后台控制，不抢焦点（tool.py:29-31）；CaptureResult/screenshot_png_b64（cua_backend.py:959-969） |
| `tools/registry.py` | ~800 | ToolRegistry L217、AST 自发现 L67、check_fn TTL 缓存 L154 |
| `hermes_cli/plugins.py` | 2466 | **四源插件运行时加载器**（bundled/user/project/pip，L5-21，plugin.yaml+register(ctx)） |
| `agent/verification_evidence.py` | 618 | **验证证据台账**（SQLite verification_events L84-98，被动记录不阻塞） |
| `agent/credential_pool.py` | ~115 | 负缓存体系（DEAD/EXHAUSTED 凭据 TTL 冷却 L61-115） |
| `agent/auxiliary_client.py` | ~2900 | provider unhealthy 缓存 600s（L2835-2894） |

### 2.2 分层估算

| 层 | 约行数/文件数 |
|---|---|
| 感知 | ≈17,000 行 / 15 文件（vision + computer_use + browser + transcription；**无 OCR、无 Windows UIA**） |
| 意图 | ≈500 行 / 2 文件（agent_runtime_helpers.py:2729-2868 intent-ack 规则 + clarify_tool 191 行） |
| 执行 | ≈75,000 行 / 100+ 文件 |
| 验证 | ≈2,000 行 / 6 文件 |
| 记忆 | ≈8,000 行 / 15 文件 |

### 2.3 亮点（可借鉴）
1. **Prompt-cache 神圣性工程**：冻结记忆快照（memory_tool.py:11-14）+ 消息序列修复器保证 byte-stable（agent_runtime_helpers.py:2550-2584）——与我们"冻结帧"哲学同构。
2. **四源插件运行时加载器**（plugins.py:5-21）：契约校验/disposer/错误边界/重入守卫。
3. **负缓存体系**：凭据 DEAD/EXHAUSTED TTL 冷却（credential_pool.py:61-115）——同类思路可移植到 UIA 探针/目标窗口的"已知死目标"。
4. **验证证据台账**（verification_evidence.py:1-100）：被动 SQLite ledger，区别于主动 verify——适合我们的审计层。
5. **tool_search 渐进披露**（model_tools.py:537-565）：工具数超阈值折叠为桥工具，防上下文烧毁。

### 2.4 弱点（必须规避）
1. **巨型单体**：cli.py 16455 行（HermesCLI 1.2 万行）、hermes_state.py SessionDB 6400 行——AGENTS.md:65-70 自认 god-file。
2. **工具注册三套并存**：静态 TOOLSETS（toolsets.py:96）+ registry（registry.py:217）+ _LEGACY_TOOLSET_MAP（model_tools.py:228-243）。
3. **缓存叠罗汉**：model_tools.py:261-353 的 memo 缓存 + registry check_fn TTL 缓存（registry.py:154）+ model_metadata 多层 TTL。
4. 轨迹转换逻辑三处重复（mini_swe_runner.py:298-406 / batch_runner.py:358-362 / trajectory_compressor.py:525-536）。

---

## 3. Pi Agent（D:\AI_Agents\pi，TypeScript monorepo）

### 3.1 packages/agent 核心运行时（36 个源文件，约 10,368 行）

| 文件 | 行数 | 角色 |
|---|---|---|
| `agent.ts` | 577 | 有状态外壳：Agent 类 L171、PendingMessageQueue L123、subscribe L243、prompt L339、steer L276 / followUp L281（QueueMode "all"/"one-at-a-time"，types.ts:50）、abort L312、createLoopConfig L434、runWithLifecycle L471、processEvents L529、handleRunFailure L496（失败合成事件流） |
| `agent-loop.ts` | 792 | **无状态主循环**：runLoop L155-275 双层 while（内层 tool calls + steering，外层 follow-up 续跑 L262-268）；streamAssistantResponse L281；executeToolCalls L411；**截断 fail-all** L211-214/381-406；串行 L433 / 并行 L489-554（prepare 串行预检 + Promise.all 并发 + 按源顺序回报）；beforeToolCall L619-643 / afterToolCall L720-747（字段级覆盖） |
| `harness/agent-harness.ts` | 1185 | 完整单-lane AgentHarness（prompt L692/skill L708/steer L748/followUp L755/compact L783/navigateTree L842/abort L1123；on() hooks L1170）——**但全仓库无消费者**（coding-agent 用低层 Agent，server 不依赖 agent-core），处于"重写中、未接线" |
| `harness/types.ts` | 980 | 事件契约（harness 事件 L606-762，provider 事件 L285-326） |
| `compaction/compaction.ts` | 880 | token 估算 L287、shouldCompact L263、findCutPoint L396（保留 20k 近期）、增量 summary 双提示词 L446-520、split-turn 前缀摘要 L715、文件操作清单注入 L815 |
| `session/session.ts` | 528 | 会话树：append 串行化 L333-352、moveTo+branch_summary L497、compaction 变换 L61-92 |
| `session/jsonl-store.ts` | 438 | JSONL 持久化（version 3 头 L43，KeyedOperationQueue 限并发 L14） |
| `tools/edit-diff.ts` | 500 | 模糊匹配/统一补丁 |
| `tools/bash.ts` | 161 | bash 工具（节流更新 L74-105） |
| `env/nodejs.ts` | 675 | Node 环境适配 |

### 3.2 关键结论
- **无屏幕感知**（全仓库 grep screenshot/vision/computer_use/uia 仅命中剪贴板图片注释 clipboard-image.ts:158 与 macOS 文件名处理 path-utils.ts:17,71）——Pi 的"感知层 = 文件系统/终端/网络工具"。
- **无意图路由**（grep intent/classif/router 仅命中 OpenRouter 网关与 retry 分类器 ai/src/utils/retry.ts:94）。
- 工具 schema：TypeBox（types.ts:380-403 AgentTool；validateToolArguments ai/src/utils/validation.ts:278，Value.Convert 强转 + 编译缓存）；流式 JSON 解析 parseStreamingJson（ai/src/utils/json-parse.ts:104）。
- 文件写串行化：withFileMutationQueue（file-mutation-queue.ts:29，按 canonical path 排队）。

### 3.3 亮点（最干净的执行层，Phase E 首选模板）
1. **双层 loop + 双队列**（agent-loop.ts:170-272 + agent.ts:276-283）：steering 注入与 follow-up 续跑语义清晰。
2. **并行工具"prepare 串行预检 + 执行并发 + 按源顺序回报"**（agent-loop.ts:489-554）。
3. **截断消息 fail-all 保护**（agent-loop.ts:211-214,381-406）。
4. **事件契约 + 订阅者纳入 run 结算**（agent.ts:529-576）+ 失败合成事件流（:496-512）——UI 可完整还原状态。
5. **增量 compaction 工程化**（compaction.ts:446-520,815-816）。

### 3.4 弱点（规避）
1. **无屏幕感知、无意图路由**——这正是我们要补的层。
2. **双轨重复**：AgentHarness（agent-harness.ts）与 coding-agent AgentSession（3332 行）两套状态/队列/compaction 并存，且 harness 未接线。
3. **监听者串行 await**（agent.ts:573-575；emitHook agent-harness.ts:263-273）：慢监听者阻塞 run 结算。
4. 会话搜索线性扫描（search-backend.ts:23-30）；无内置权限系统（README.md:37-39）。

---

## 4. Kimi Code（%TEMP%\opencode\kimi-code，MoonshotAI，TypeScript monorepo）

### 4.1 结构

| 包 | 职责 | TS 规模 |
|---|---|---|
| packages/agent-core-v2 | **v2 统一 agent 引擎**（DI×Scope 四层生命周期 App/Workspace/Session/Agent，app/scopes.ts + L3 单元 Service/Fiber + Feature 缝） | 1131 文件 / 207,371 行 |
| packages/agent-core | v1 旧引擎（被 v2 取代中，双引擎并存） | 614 / 151,353 |
| packages/kap-server | 服务端（REST+WS /api/v1） | 211 / 53,526 |
| packages/klient | 客户端 SDK | 83 / 13,733 |
| packages/kosong | LLM/provider 抽象 | 32 / 7,946 |
| packages/kaos | 执行环境抽象 | 32 / 7,946 |
| apps/kimi-code | CLI/TUI 应用 | 496 / 100,980 |

### 4.2 Kimi Computer Use 接线（`packages/agent-core-v2/src/app/capability/entries/kimiCu.ts`，729 行）

- **detect 五层**（macOS L328-390）：plugin（IPluginService.listPlugins，要求 enabled+state='ok'+MCP 全开，L172-195）→ legacy-mcp 重复注册检测（L334-341）→ app（Info.plist 版本 L142-150）→ service（service-status 3s 超时 L280-286）→ permissions（xpc-ping 输出解析 L288-294，parsePermissionStatus L94-101）。Windows 两步骤并行（L622-631），runtime 用 doctor 命令（parseWindowsDoctorOutput L103-115）。
- **安装幂等**：先 detect 记 stepStates，只重做未满足层（mac L436-517；Windows L643-645）；装后强制 enable + 逐个启用 MCP server（L205-215）。
- **Windows setup**（L531-713）：PowerShell 5.1→pwsh7 探测（L62-69），下载官方 setup_windows.ps1（L672-679，180s 超时），EBUSY 转"重启"提示（L651-664）；签名验证/回滚由上游脚本承担。
- **更新回滚**（mac L460-489）：mkdtemp staging → 下载 → ditto 解包 → stopOldProcesses（L398-413）→ moveAppIntoPlace（L415-434，osascript 提权 L421-427）。

### 4.3 Capability 机制（`capability/capabilityService.ts`）

- **关闭注册表**：注册表硬编码（L61-64：kimi-cu、kimi-webbridge），安装源固定官方 CDN（capability.ts:5-7）。
- installCapability L76-120：持锁去重、内存进度（poll 型）、失败留在 progress 直到下次。
- statusOf L134-158 由步骤状态推导 ready/partial/not_installed；statusOfSafe L160-183 单 entry 探测失败降级不拖垮列表。

### 4.4 执行层（`agent/loop/loopService.ts` 1221 行）

- Turn FIFO + 每 Turn 独立 StepRequestQueue（L114-120）；run 主循环 L610-636；beginLoopStep L651-685（maxSteps 检查 L663-666）；executeLoopStep L802-846 = hooks → 流式 LLM → appendResponseContent → executeStepTools。
- **loop 事件即转录/记忆单一数据源**（appendLoopEvent L857-984）——压缩、回放、UI 都从它派生，无第二份真相。
- **工具资源冲突调度**（toolScheduler.ts 109 行，L36-61 无冲突并行、冲突排队）+ ToolAccesses 声明式冲突矩阵（toolContract.ts:137-187）——比固定并发窗口精细。
- 错误处理：首匹配 handler（L738-775）+ 显式 retry 回调（L751-762）；compaction 接住 CONTEXT_OVERFLOW 并 block turn（fullCompactionService.ts:475-531）。
- tool call 解析容错：JSON.parse 失败归 `{}` + parseFailed 标志（tool-args-parse.ts:10-30），与"模型发了空对象"区分。

### 4.5 弱点（规避）
1. **v1/v2 双引擎并存**（151k + 207k 行）迁移期成本高。
2. 单文件巨型服务：loopService 1221、goalService 1220、taskService 1322、kimiCu 729。
3. 意图层缺失：长程自治完全押注 prompt 与 goal 工具纪律，失败模式不可程序化干预。
4. 压缩策略依赖 token 估算，跨 provider 误差直接决定 0.85 阈值触发时机。

---

## 5. OpenHuman（D:\AI_Agents\OpenHuman，Rust + Tauri）

### 5.1 结构

- 核心：React + Tauri v2 桌面壳 + Rust 核心进程（tokio task 进程内，RPC `http://127.0.0.1:<port>/rpc`，每次启动生成 256-bit bearer，core_process.rs:45-117）。
- `src/openhuman/`：**2268 文件 / 654k 行 / 170+ 域**（规模失控反模式，plan.md 是测试审计计划而非产品文档）。
- 执行：不自己写 loop，**租 tinyagents 1.7 crate 的 AgentHarness**（Cargo.toml:72-88），chat/channel/子代理三入口经 run_turn_via_tinyagents_shared 共用（agent-harness.md:145）。
- 感知：macOS 优先。accessibility/（AX/CGEvent/IOKit FFI，前景窗口/聚焦文本/截屏/权限检测）；screen_intelligence/ 截屏→3 段管线（Apple Vision OCR → 视觉 LLM → 合成 LLM）→ VisionSummary 入记忆，**V1 仅 macOS**、OCR 外置 swift 子进程、视觉依赖 Ollama（screen_intelligence/README.md:3,86-90）。
- 上限：max_tool_iterations 默认 10（factory.rs:1146）、max_model_calls=max_iterations、max_tool_calls=×8、max_depth=3（tinyagents/mod.rs:178-182）；review 受 max_revisions + RecursionPolicy 双保险（delegation.rs:123,463-464,603-604）；感知缓冲上限 120 帧（limits.rs）。

### 5.2 值得借鉴
1. **代数防污染缓存**（app/src/lib/composio/catalogCache.ts）：内存镜像 L33 + 24h TTL L22-23,77 + single-flight L31,99 + generation 代数 L42,100-112（飞行中失效的响应丢弃不写缓存）+ 过期回退 L120-126——可直接移植到我们的目录/MCP 缓存。
2. **Tauri capability 契约**：窗口/origin/命令白名单（capabilities/default.json:6-38），webview 第三方 origin 只授一条命令（webview-accounts.json:4-21）。
3. **双层停止 + 熔断阶梯**：策略 stop-hook 与用户 steering 分离，无进展 Nudge→Halt 根因上抛（middleware.rs；agent-harness.md:321-350,480-488）。

### 5.3 规避
1. 654k 行 Rust / 170+ 域规模失控。
2. 感知不可移植（macOS-only、swift 子进程 OCR、Ollama 依赖、TCC 重启生效）。
3. 架构漂移：agent_graph 引擎已删但文档保留为"历史"；vendored 子模块双重锁定升级。

---

## 6. Magic Pointer 现状盘点（同口径）

| 目录 | 文件数 | 行数 | harness 层 |
|---|---|---|---|
| app/grounding | 11 | 2007 | 感知融合（perception_broker.py 648 + ocr_provider.py 162 等，Phase B 新增） |
| app/adapters | 7 | 2934 | 感知源（uia_text_adapter 30879B / browser_devtools 58472B / office_adapter / registry 1930B） |
| app/fabric | 34 | 10095 | 意图/执行（39 recipe 数据驱动、三层意图路由、plan/engine/gateway） |
| electron | 73 | 21846 | 壳层（手势捕获、FrameLease 协调、stage 界面） |
| scripts | 62 | 14880 | 桥与 worker（selection_snapshot_bridge、frame_capture_worker、ocr_worker_client） |
| native/windows-host | 18 | — | 原生宿主（C#：冻结捕获协议 + WGC 后端 + selftest 41/41） |
| tests | 274 | 27153 | 全量测试（Python 1158 / Node 133） |

**对照结论**：我们整个产品 ≈ 其他项目执行层的 1/10 体量，但感知层密度（冻结帧契约 + 并发融合 + 诚实用例）是四者中唯一的完整实现。后几层（loop/compaction/capability 注册）我们尚未自建——这正是 Phase E/F 的输入。

---

## 7. 借鉴清单（各带 Reuse Gate 动作）

| 要拿的 | 来自 | 落地阶段 | Reuse Gate 动作 |
|---|---|---|---|
| agent-loop 双层循环 + steer/followUp 双队列 + abort + prepareNextTurn | Pi packages/agent（agent.ts/agent-loop.ts，本地 HEAD 稳定） | Phase E MPAgentRuntime | 固定已审计版本，走薄适配层，禁止绑定上游未完成的重写（agent-harness.ts 双轨） |
| 并行工具"prepare 预检+并发执行+按源顺序回报"+ 截断 fail-all | Pi agent-loop.ts:489-554,211-214 | Phase E | 移植逻辑，测试覆盖截断/中止/乱序 |
| loop 事件即转录/记忆单一数据源 | Kimi loopService.ts:857-984 | Phase E 起 | 我们的 bridge_progress/审计事件先行对齐 |
| ToolAccesses 冲突矩阵调度（只读并行/写串行） | Kimi toolScheduler.ts:36-61 + toolContract.ts:137-187 | Phase E | 与现有 InputOwnershipLock 对照合并 |
| Capability 检测-安装-回滚注册表 | Kimi capabilityService.ts + kimiCu.ts:172-195 | Phase D（SurfaceAdapter 注册）+ F（MCP/Skill） | 我们已有插件加载器基础，取其幂等分层安装 |
| 冻结快照注入保 prompt cache | Hermes memory_tool.py:11-14 | Phase G 记忆 | 与 FrameLease 冻结哲学同构 |
| 负缓存/已知死目标 | Hermes credential_pool.py:61-115 | Phase C（UIA 熔断） | 目标窗口挂死后直接跳过，不重试 |
| 验证证据台账（被动 SQLite） | Hermes verification_evidence.py | Phase E | 与 ActionLease/回执链合并 |
| 增量 compaction + 分支摘要 + 文件操作清单 | Pi compaction.ts:446-520,815-816 | Phase E/G | 短任务场景下按需裁剪 |
| 代数防污染缓存（generation 计数） | OpenHuman catalogCache.ts:42,100-112 | Phase F 目录缓存 | 直接移植模式 |
| 四源插件加载器（错误边界/disposer/重入守卫） | Hermes plugins.py:5-21 | Phase F | 我们已有插件目录基础，补契约校验 |
| tool_search 渐进披露（防上下文烧毁） | Hermes model_tools.py:537-565 | Phase F | 动态 3-8 工具预算 |

## 8. 规避清单（禁止复制）

1. **god-file**：Hermes cli.py 16455 行 / OpenHuman 654k 行单域——我们按模块切分，单文件不超过 ~1500 行。
2. **三套注册并存**：Hermes TOOLSETS + registry + legacy map——我们只有 broker Provider 注册表一个入口。
3. **未接线双轨**：Pi agent-harness.ts 完整但无消费者——任何新模块必须当天接入生产路径，禁止"写完没人用"。
4. **双引擎并存**：Kimi v1/v2——重写用迁移，不并行维护两套。
5. **感知不可移植**：OpenHuman macOS-only 管线——我们 Windows 优先，感知层统一走 SurfaceAdapter/Provider 契约。
6. **规模失控的测试审计依赖**：OpenHuman plan.md——我们的 plan 文档是设计驱动，不是审计驱动。

## 9. 对 Phase C/D/E/F 的落地映射

- **Phase C（常驻 AccessibilityHost）**：吸收 Hermes 负缓存思想做"已知零元件窗口跳过探针"（STATUS 已知未修 #4）；UIA 常驻协议参考 Everywhere 单进程 STA 思路（设计 §16.3）；性能目标按设计 §9.3。
- **Phase D（SurfaceAdapter SDK + 微信）**：注册机制参考 Kimi capabilityService 的关闭注册表 + 幂等分层；原件诚实等级维持我们现有 CF_HDROP→FILEDESCRIPTOR/FILECONTENTS 链。
- **Phase E（MPAgentRuntime）**：Pi agent.ts/agent-loop.ts 为执行层主模板；Kimi ToolAccesses 为工具调度；Kimi loop-event 单一数据源对齐审计。
- **Phase F（CapabilityBroker）**：Hermes 四源插件加载器 + tool_search 渐进披露 + OpenHuman 代数防污染缓存。
- **Phase G（DraftArtifact/记忆）**：Hermes 冻结快照 + Pi compaction 全套。

## 10. 调研方法与局限

- 方法：逐文件 Read 探测末行号；关键机制 grep 定位；结论全部带 文件:行号。
- 局限：未运行任何项目代码（只读）；Hermes/Pi 有 venv/node_modules，行数统计含部分生成物（已剔除明显生成物）；Kimi Code 是 `%TEMP%\opencode\kimi-code` 克隆（临时目录可能消失，关键事实已固化在本文件）。
- 后续维护：每次重大 Phase 决策前重读本文件对应章节；借到代码时必须先走设计总纲 §13 Reuse Gate。
