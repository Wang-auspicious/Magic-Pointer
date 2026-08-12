# 当前状态

> 最后核实：2026-08-12。改了行为就回来改这里，别新建一份日期文件。
> **接手必读**：`docs/HANDOFF_20260812.md`（做什么/从哪继续/警告/Phase D 模板匹配决策）→ `docs/HARNESS_BENCHMARK_20260812.md`（四项目源码基准调研：Hermes/Pi/Kimi Code/OpenHuman，借鉴/规避清单）→ 设计总纲 `docs/design/MAGIC_POINTER_HARNESS_20260811.md`（§15 分阶段、§18 账本、§19 教训、§20 下一步）。

当前重构分支：`codex/frame-lease-foundation`，未推送。2026-08-12 最近验证：**Python 全量 1190 项全绿；Node 91 个源文件、133 项测试全绿；TypeScript strict 与 ESLint 全绿；原生宿主 selftest 41/41**。Phase A（画面冻结/捕获时序/WGC 计划 3-8）与 Phase B（并发识别融合）均已完成并通过全量复查；真实冒烟（无界面）：真实窗口 468ms、冻结帧+真实文字识别服务端到端冷 2531ms/温 922ms+562ms。四项目 harness 源码基准调研已完成（`docs/HARNESS_BENCHMARK_20260812.md`，2026-08-12）。真实 Electron 首轮验收已暴露并修复问题（路由/凭据/UIA 点读/动作卡/CSP，见 §2026-08-12 真实验收首轮与修复）；随后修复模型健康 400 误报 5xx、点选 txt 误走视觉、以及点中 MP 自身窗口被当目标读取（见下）。**修复后的 Electron 真机复验仍是当前门槛**，通过后才进入 Phase C 常驻 AccessibilityHost（扩展现有 C# 宿主 uia 服务模式）→ Phase D SurfaceAdapter SDK + 微信适配器 + 模板匹配证据提供者。

## 2026-08-11 FrameLease Phase A

- 已建立 TypeScript/Python 共用的 FrameLease v1 契约、深冻结与输入副本隔离。
- 已建立一个进程复用的常驻捕获 worker；空闲不抓屏，arm 后只保留有界内存环，commit 只落盘一张不可变 PNG。
- pointerup 先记录跨进程可比较的 UTC 截止戳，再提交历史帧；Electron/Python 各自 monotonic 仍用于本进程耗时，避免错误比较不同进程的 `performance.now()` 与 `time.monotonic()`。
- Electron 已删除旧 34ms 晚截屏定时器；overlay 与 stage 使用同一捕获保护策略；只有 FrameLease commit 成功后才释放 overlay 并开始 selection session。
- Python selection bridge 会在结构化读取前验证 FrameLease 路径、尺寸和 SHA-256；无效 lease 明确返回 `invalid_frame_lease`，绝不回退到截取用户切换后的当前屏幕。
- 完整 `capture_bbox` 是 SurfaceFrame，`selection_bbox` 仍是手势语义范围，二者不再混用；`usedBackend` 保持真实的 `gdi-fallback`。
- 本机 1560×1040、20 轮 headless GDI 基准：20/20 成功，单 worker 复用；cold 302.047ms，warm p50 239.951ms，整轮 p95 264.832ms，max 302.047ms。此数据包含等待首帧与 PNG 落盘，证明时序链可用，也证明 GDI 不满足最终速度目标。
- WGC计划已写入 `docs/superpowers/plans/2026-08-11-wgc-freeze-materialization.md`。关键迁移是把“GPU/原始帧已冻结”与“PNG已编码并校验”拆成两个不可变事实，pointerup不再等待PNG。Everywhere源码受BSL 1.1竞品限制，仅用于理解API顺序，禁止复制。
- FrameLease v2与`FrameArtifactReady` v1的TypeScript/Python验证已落地：v2只携带host generation约束的BGRA8冻结引用，禁止混入v1的PNG/hash/旧延迟字段；物化记录校验Lease/Artifact身份、尺寸、SHA-256和目录边界。当前GDI provider仍发v1，原生provider尚未接线。
- `FrameArtifactMaterializer`已落地：相同冻结对象的并发消费者合并为一次物化；一个消费者取消不取消其他消费者；Host generation变化后旧引用失败关闭；超时或坏产物结构化报错且不触发新截图；原生持有在最后消费者释放或TTL到期时回收。
- 原始工具链审计时本机只有.NET 8运行时，没有系统级.NET SDK、MSBuild或MSVC；因此原生宿主统一使用仓库本地固定SDK，不能依赖开发者全局环境或提交未编译的伪完成代码。
- 原生工具链已推进：官方.NET 8.0.423 Windows x64 SDK按发布元数据SHA-512校验后安装在工作树`.tooling`（不提交、不改系统）；`MagicPointer.WindowsHost`已用隔离NuGet配置实际restore/publish为约99.3MB self-contained输出，EXE可运行且manifest SHA-256一致。当前仅是诚实骨架，`protocolReady:false`，尚不能冒充WGC后端。
- 原生宿主协议已完成（Task 4）：Windows Host 0.2.0 实现 bounded JSONL stdio 协议，`ping/arm/commit/materialize/release/cancel/shutdown`；每响应携带 request id + host instance id + host generation；确定性 `test` 后端零桌面依赖；epoch generation 随 arm 递增；commit 只冻结所有权（BGRA8 缓冲副本），PNG 由 materialize 幂等生成并 SHA-256 校验、原子发布在 artifact root 内；line 超 64KiB 与非法 JSON 结构化拒绝且连接存活；release/TTL/跨宿主 instance 均结构化失败，重启后旧 artifact 返回 `artifact_host_generation_expired` 且绝不重截屏；shutdown 确定性退出。零第三方包（csproj 无 PackageReference），PNG 用自带最小编码器（ZLibStream+CRC32）。`--selftest` 32/32 全绿；Python 子进程协议测试 11/11；工具链契约 17/17；TS materializer 6/6。`--version` 已诚实改为 `protocolReady:true`（test 后端），WGC 仍 `available:false, reason: wgc_backend_not_implemented`。
- clean-room WGC 后端（Task 5）已实现：D3D11 设备包装（`CreateDirect3D11DeviceFromDXGIDevice` 跨 OS 候选库探测：本机在 `d3d11.dll`，旧版在 `windows.graphics.directx.dll`）、`IGraphicsCaptureItemInterop` 窗口/显示器取帧、FreeThreaded frame pool、FrameArrived→BGRA 拷贝→latest-wins 缓冲、尺寸变化 generation 递增；后端接口重构为 Arm/Disarm/可空 Capture（事件驱动源就绪前返回 null，commit 报 `frame_unavailable`）。selftest 41/41（含 fake WGC 后端驱动服务的全链路断言）。
- **本机 WGC 像素回读被 OS 卡住（诚实记录）**：真实桌面冒烟已验证 arm/会话启动/帧到达/surface 描述都成功，但本机 Windows 11 24H2 (26100) 的 D3D11 COM 互操作异常——标准 vtable 调用返回垃圾、`windows.graphics.directx.dll` 不存在、设备上下文 QI 全失败；已用探针取证并记录。生产热路径继续走 GDI fallback（`gdi-fallback`），Electron 选择器在 WGC 不可用时结构化回退，路由安全。
- Electron 捕获提供者选择器（Task 6）已接入：`electron/capture_provider.ts` 纯决策 + manifest SHA-256 校验 + ping 探针；main.ts 启动异步探测并记日志；client 按决策选择原生宿主或 Python worker。本机自动 python-gdi。
- bridge v2 迁移（Task 7）已完成：`selection_snapshot_bridge` 接受 v2 FrameLease + `FrameArtifactReady`（校验身份/尺寸/SHA-256 后读像素，缺记录/哈希不符失败关闭，绝不晚截屏）；v1 继续可用。
- 冻结延迟门禁（Task 8 无桌面部分）：`--freeze-bench 200` 进程内实测 p50=0ms / p95=1ms / max=3ms，`native_host_freeze_gate_test.py` 固化 p95≤5ms 门禁。
- **Phase B 并发 PerceptionBroker 已完成**（2026-08-11）：统一 Provider 契约（deadline/取消/trace）、EvidenceCandidate、确定性融合评分（层权重+内容+几何覆盖，late/error 永不入选）、SelectionBundle/ObjectGraph（全部候选+融合上下文）；DOM/COM/UIA/OCR 并发竞速，墙钟=最慢提供者（冒烟 p50=110ms/p95=125ms）。OCR 走共享 `scripts/ocr_worker_client.py`（从 selection_bridge 提取，wire 语义不变）。生产 first-nonempty 全部删除（resolve_structured_perception/read_first_context 移除），snapshot/electron 桥接 broker，快照 context 带 `supplementary_evidence`；同快照 OCR 按 (路径,笔迹,选区) 记忆化，region+采样循环不重复 OCR。全量 Python 1155 / Node 133 / typecheck / lint 全绿。
- 真实冒烟（无 Electron UI）：① 真实窗口（记事本）broker 并发编译 468ms，UIA 探针诚实返回 empty；② 完整链路：真实 GDI 捕获→FrameLease→真实 OCR worker→broker 融合，capture_snapshot 2531ms，UIA 胜出（空白记事本无文档内容），OCR 冷启动首请求超时（诚实 timed_out，worker 常驻后生效）；③ 温 worker 两轮快照：OCR 均并发成功（922ms / 562ms）；④ 微信式场景（无结构化适配器+OCR 唯一证据）已有端到端测试：OCR 文本成主上下文、矩形入选择几何、pixelFallbackUsed 正确；⑤ UIA 胜出+OCR 佐证场景：supplementary_evidence 经 AdapterReadContext.from_dict 往返保留到命令桥。脚本：`scripts/smoke_real_window_broker.py`、`scripts/smoke_e2e_frozen_ocr.py`、`scripts/smoke_warm_ocr_two_rounds.py`。
- 尚未完成：WGC 像素回读在标准机器的复验（本机 26100 OS 行为异常）、真实 Electron 会话里的 overlay 排除/切屏验收。当前 GDI 是可替换 fallback，不是最终热路径。

## 2026-08-12 真实验收首轮与修复

- 真实 Electron 首轮证据：`data/runtime/electron.log`、`data/runtime/frame-leases/frame-08a3e85caa7b416998ebfae4e3967cbd.png`、`data/runtime/artifacts/19b4f171-38ac-4b6f-ac24-2f2c785ad25b-context-packet.json`。用户命令是「这个文件里读到了啥。概况总结。」但旧路由命中 `text.summarize_route`，provider 降级为 `agent.task`，错误要求确认执行并因 worktree 没找到 key 失败。
- 已修复：裸「总结/概况/摘要」无目标时强制进入只读模型回答；只有明确「放到/写入/保存到」才进入摘要写入 Recipe。git worktree 自动沿 `.git` 指针读取主仓库同一份用户 secrets，并支持 `MAGIC_POINTER_SECRETS_DIR` 显式覆盖。
- 已修复 UI 动作生命周期：确认动作不再新增第二轮对话；动作处理中保持原卡坐标、隐藏重复胶囊；验证成功收起舞台；失败回到原卡显示一次性错误，不重复显示确认按钮。
- 已修复 Notepad/Win32 文档点读：UIA 先按手势点调用 `RangeFromPoint` 定位文档对象，再读取同一 `DocumentRange`；采集不再依赖用户命令里是否出现“文件/概况”。点按只绑定完整文件，划线才另存 `marked_text` 与几何，不再把空 `point_region` 容器或光标下字符伪装成选择。真实 HWND 回放已读出 34,660 字并生成文件级摘要。
- 已修复舞台卡片 CSP：determinate 进度不再注入 `style="--p"`，改为 CSP 安全的离散进度 class；首轮日志中的 inline-style CSP 警告不再由卡片渲染产生。
- **模型健康状态误报修复（第二轮）**：视觉端点（gemini）一次 400 "Please pass a valid API key" 被 `state_for_status` 归入 `server_error`，文案谎称"5xx"，且全局短路让文本模型也被跳过——用户看到"AI 调用失败：模型端点正在报错（5xx）"但两个端点实际都可用。已修复：①400 且 detail 含 api key/invalid → `unauthorized`，其余 400 → 新增 `bad_request`（不再谎称 5xx）；②`short_circuit_message(current_base_url=...)` 按端点隔离，视觉网关故障不再阻断文本网关；③非指点问答里视觉失败（"AI 调用失败" 开头）交回文本路径，不再把错误文案当最终回答。真实回放：文本端点 probe 200、`route=model_answer`、返回真实文件摘要。
- **点选 txt 被误送"看图"修复（第三轮根因，第四轮完成架构纠偏）**：原 `_local_image_file_answer` 把选区 ROI 当成本地图片，命令词又决定是否走视觉；两者都已删除。现在模态只来自解析后的对象证据：`document_context`/文本/本地非图片 SourceRef → 文本，已解析本地图片 SourceRef → 视觉，未解析屏幕区域才允许屏幕视觉。文件内容在意图识别前读取，不用 command if/else。自动验证脚本 `python scripts/verify_model_question.py` 会真实调用 UIA 与文本模型，并拒绝空 grounding、错误模态、API 失败文案及空回答。
- **点中 MP 自身窗口被当目标读取（第五轮根因）**：MP 主窗口（studio，title="Magic Pointer"）不在旧排除集合里（只有 Overlay/Panel/Stage 三个精确 title）。用户点击坐标落在 MP 主窗口上（studio 时间线显示着历史消息文本，看起来像真实内容）时，快照桥把 MP 主窗口选为目标，UIA 读回 MP 自己的界面（"Opus 5" 模型选择器等 studio UI 文本），模型答成"这是Magic Pointer应用中的一处界面区域"。铁证：冻结帧 OCR（`frame-367e5c2...` 里 studio 侧栏+历史消息）+ screen-memory `windowTitle="Magic Pointer"`。已修复：①三处排除集合统一补全 MP 主窗口 title（快照桥/适配器/element probe）；②快照桥在候选全被过滤且点落在 MP 窗口上时标记 `magic_pointer_own_surface`，摘要显示"Magic Pointer 自身界面"，绝不读取自己的 UI 文本；③验证脚本跳过最小化（负坐标）与 MP 自身窗口。回归测试：MP 主窗口在候选/点包含命中时被排除、仅剩 MP 窗口时返回空、快照标记 own-surface。真实回放：`verify_model_question.py` PASS（真实 UIA 点读 34,660 字 + 真实模型摘要 + 交付门通过）。
- **Phase A/B 审计结论（2026-08-12）**：A 的历史帧所有权/失败关闭实现是成立的，但 WGC 标准机回读、真实 Electron overlay/切屏/多屏尚未验收，所以不是“完美完成”；B 的并发 provider、deadline、融合与 trace 内核成立，但此前遗漏了文档范围编译、桥接容量、正文重复和最终交付门，不能把整个意图识别层算完成。本轮新增 `DocumentContext`（全文上限 60,000 字；超大文件取标记附近 24,000 字并保留 SourceRef）、256KiB 有界 selection payload、wire/prompt 去重和交付失败门。真实 Notepad 34,660 字链路已 PASS；修复后的 Electron UI 复验仍是 Phase C 前置门槛。
- 本轮状态：**headless 全量已通过；修复后的真实 Electron 交互尚未复验**。复验前不开始 Phase C。

## 一句话

结构化应用（记事本、Edge、Office、终端）的划线读取链路已经可用；自绘应用（微信 4.x、Qt、Flutter）还缺"首笔手势直接给出像素候选框"这条生产链路。**不能宣称"任意 Windows 软件里随手一划都能稳定理解完整对象"。**

## 能用

| 能力 | 状态 |
|---|---|
| 晃动唤醒 → 划线圈选 → 气泡问答 | 可用 |
| 39 个 Recipe（数据驱动，`data/recipes/builtin.recipes.json`） | 可用，插件目录可加载 |
| 三层意图路由（L0 关键词 / L1 分类 / L2 工具调用兜底） | 可用 |
| 结构化读取：UIA / Chrome DevTools DOM / Office COM | 可用 |
| 像素读取：常驻 OCR worker + 视觉元件框 | 可用 |
| 证据高亮带（蓝＝结构层，琥珀＝像素） | 可用 |
| 「填入」把气泡答案写进别的应用输入框 | 可用，自适应找当前输入框并在写入后读回校验 |
| 回答框两种形态（要送出去 / 自己看） | 判定与界面可用，**未实机验证**，见下 |
| 在回答里划中一段就地展开 | 渲染层 + 桥可用，**未实机验证** |
| Dashboard 设置 / 权限 / 审计 / 诊断 | 可用 |
| Agent 集成（Codex/Pi/Claude/Gemini/Cursor/OpenCode/Aider） | 可用 |
| MCP 双向（我们既是 server 也是 client） | 可用 |
| 语音（SenseVoice 默认，Whisper 兜底） | 可用，但默认输入是**打字** |
| Windows 安装包 + 自动更新 | 可用 |

桌面运行时已经收敛为 **Electron 单壳**。旧 `app/main.py` Tkinter 应用、它的三个直接启动批处理和 Python 摇鼠标测试已删除；`start_electron_overlay.bat` 不再静默回退旧 UI，缺 Electron 依赖时明确失败并提示先安装依赖。

TypeScript 迁移基础设施可用：`npm run build:electron` 生成 `build/electron`，`npm run typecheck` 执行 strict 检查，`npm test` 能在独立进程直接加载迁移中的 `.ts`；开发启动与打包都先构建再运行编译产物。当前已迁移路径解析，以及激活、鼠标/指针策略、renderer readiness、手势配置、route、命中区、标题栏、主动提议规则/once store、bridge progress、IPC surface、应用生命周期、Python runtime、提交门、凭据存储、会话时间线、运行快照、听写纠错、语音焦点守卫、选区会话、可观测性、抖动可靠性证据、内部动作白名单、结果表面策略、Python bridge runner、后台任务观察、对话存储、首启 bootstrap runner、自动更新管理、pass-through 手势捕获共 33 个 Electron 模块；构建器、测试编排器和 electron-builder 包装器 3 个核心 Node 工具也已进入 strict 检查。

源码直接启动兼容已恢复：`npx --no-install electron electron/main.js` 会在源码树按需注册 `tsx/cjs`，真实 Electron dashboard-capture smoke 已通过；`build/electron` 与安装包因不存在源码 `.ts` 不加载该 devDependency。

Windows 唤醒后的光标/划线回归已修复：gesture 态使用原生 `armed-cursor.cur`（非 Windows 保留 SVG fallback），不再创建 renderer DOM 假光标，也不再通过 DOM/20ms IPC 追踪鼠标，因此没有软件光标落后硬件光标的问题。源码入口真机拖动验证中，按下、移动、释放五个采样点保持同一非零 Windows cursor handle，蓝带可见，释放后 194ms 出现输入框。Clicky 三角不随唤醒常驻，只在结果含 `[POINT]` 时临时启动；飞行使用单个持久 SVG DOM 节点更新 `transform`，不向透明 Canvas 连续重画带模糊的位图，停留结束后单独关闭引导 overlay。

Vida 参考下的舞台临时界面已完成第二轮收口：过程/结果面板会按目标应用两侧真实空位自适应贴左或贴右（8 DIP 间距，同一会话保持侧边稳定）；全屏/两侧不足时贴屏幕边缘并避开选区焦点。处理态删除绿橙粉蓝彩带，改为石墨色单点轨道 + 浅灰 ink wash；结果按 406/420/560/840 DIP 四档内容宽度呈现，写回审批并入 `TASK FINISHED` 底栏。九宫格参考图只用于学习质感，不再改变或截断真实文件提案数据。左右停靠、全屏回退、稳定侧边和超宽钳制有纯策略测试；DOM 视觉场景只使用明确标注的通用示例，**截图只验证版式，不代替真机交互验收**。

`PromptRescue.mp4` 的完成转场已按 60fps 实测逐帧重切：过程面板从靠应用一侧的 4.5% 细缝展开；完成时先落近白外壳/动作区，44ms 后正文从 2.5px 模糊变清，190ms 后 `TASK FINISHED` 最后出现。完成卡接管追问/审批，旁边不再保留重复输入胶囊。未知进度卡取消长轨道，改为单个中性轨道点；有真实百分比时仍保留 determinate 进度。动画只动 transform/opacity/filter，`prefers-reduced-motion` 下全部立即稳定。

活跃 Stage 已恢复 Explorer 真实文件链路：划线命中文件行后冻结由 COM/UIA/PowerShell Explorer grounder 返回的绝对路径；文件问题读取真实文本、PDF、DOCX、HTML、ZIP 或目录内容并送入普通回答和 Agent Prompt，上限 60,000 字且显式标注截断/错误。图片直接把原文件交给视觉模型。路径不从 OCR 文件名猜测，也不会搜索同名文件。

「填入」不再无条件抢“此刻前台”后只检查一次 `FocusedElement`。主进程只提供自己持有的稳定窗口提示，原生 UIA writer 在同一个进程内依次检查：已聚焦可编辑框、鼠标所在外部应用、最后稳定前台、实时前台、原始选区应用；窗口里没有现成焦点时按鼠标/窗口中心寻找最佳可编辑控件。Magic Pointer 自身窗口、密码框、禁用控件、失效 HWND/PID、不可读回写入继续拒绝，且永不代用户发送。没有增加第二次探针或桥接往返。
原生 writer 已在本机重新编译，协议/执行器/桥接回归通过；当前自动化 shell 处于不可交互桌面会话，临时 Notepad/WinForms 窗口均拿不到前台 HWND，因此新的自适应优先级仍需在真实 Magic Pointer 会话里人工点一次「填入」确认，不能把编译通过写成真机交互通过。

选区追问的 120 秒假卡死已修复：日志证实第二次请求 20.5 秒完成，但结果到达时已超过选区创建 TTL，被 `stage result ignored stale` 丢弃。现在已受理请求在执行期间不会被 TTL 清理，完成后从完成时刻重新续期；回归测试覆盖请求跨越多个 TTL 后仍可交付、空闲会话仍会正常过期。

未接入生产入口的 `voice_residency.js` 旧状态机、`panel_position.js` 旧面板定位算法及其自循环单元测试已删除；现役语音生命周期唯一实现是 `voice_resident_runtime.js` + `voice_worker_client.js`，现役定位走 stage anchor/命中区/主进程 placement 链。

2026-08-09 用编译入口完成真实 first-run onboarding：取消不写 marker、9 项 preflight、success、进入 `studio.html`、后台二次启动不重复 preflight 均通过；证据在 `data/runtime/first-run-onboarding-20260730/evidence.json`。构建器会校验所有未迁移 `.js` 在源码与产物间字节一致，classic renderer 不经过 CommonJS 转换。

P3 十二项能力做完十项：图转提示词、选区拉伸把手、点选追问、悬浮翻译、[POINT] 指点、记忆层、剪贴板历史、插件加载器、MCP client、零元件窗口视觉框选。

## 不能用 / 有条件

- **微信 4.x、Qt、Flutter、GPU 合成的 Electron**：UIA 只给容器，`PrintWindow` 抓不到帧，两条读取路同时断。目前靠合成截图 + OCR + 视觉分组兜过去，但**首笔手势拿不到候选框**，只能事后点选。
- **视觉已配独立模型**。文本默认 `deepseek-v4-flash`（无视觉），视觉走 `secrets/vision_model.txt` = `qwen3.7-plus`（messages 协议，`secrets/vision_api_mode.txt`），已实测读图正确。仍要遵守：**"请求成功"不等于"视觉可用"**，能力以实测为准。
- **浏览器结构化读取依赖 `--remote-debugging-port`**。端口不可用时目前不回落 UIA（证据显示 UIA 树完全够用）。
- **P3 剩一项**：选中动作条。它需要一个**常驻文本选中监听**——没有会话时也在后台观察，是新的常驻组件，不是现有链路的延伸。Clicky 已按产品场景收敛为 `[POINT]` 按需引导，不做常驻指针陪伴，也不需要 selection-hook。
- **macOS**：代码在（`native/macos/MagicPointerHost.swift`），没有实机验过权限、多屏坐标、签名公证。
- **Linux**：Fabric / MCP / Agent 层可用，没有系统级 pointer host。

## 模型后端

网关已切到 **OpenCode Go**（套餐额度，推理仍在本产品内）：`secrets/openai_base_url.txt` = `https://opencode.ai/zen/go/v1`、`openai_key.txt` = Go key、`model.txt` = `deepseek-v4-flash`（chat-completions，协议按 base_url 自动识别，不要再建 `model_api_mode.txt`）。视觉独立配置：`vision_model.txt` = `qwen3.7-plus` + `vision_api_mode.txt` = `messages` + 可选 `vision_base_url.txt`（独立网关，如切回国内直连）。环境变量同名覆盖：`MAGIC_POINTER_VISION_MODEL` / `MAGIC_POINTER_VISION_API_MODE` / `MAGIC_POINTER_VISION_BASE_URL`。**文本/视觉/网关三者可各自独立配置，代码同一套逻辑**——海外或国内模型只是改配置，不改代码。

纯文本模型黑名单分类器 `app/ai_client.py:classify_vision_capability`（移植自 `external/claude-code-vision-skill`）：已知纯文本模型（deepseek / glm-4.x / glm-5.x 非 v 线 / kimi-k2- / hy3 / qwen3-coder）在 `ask_vision_model` 中**诚实拒绝**（不发请求、气泡明示如何配视觉模型）；未知模型不拦截。测试钉子 `tests/vision_capability_test.py`。

Go 视觉能力实测（2026-08-07，探针 `data/runtime/probe_go_vision.py`）：**kimi-k3、qwen3.7-plus 有视觉；glm-5.1/5.2、hy3、deepseek-v4-flash、mimo-v2-omni 无视觉或不可用；grok-4.5 端点 503**。qwen3.7-plus 走 `/messages` 且必须 `x-api-key` 头（`_completion_headers` 的 messages 分支已兼容）。真实图验收（`D:\Desktop\参考\1d9473e9adbf41e3bbbf0b59ef4dc480.jpg`，1079×809）：完整读出仪表盘结构与基金代码，区域追问 6.8s 返回。

文本实测约 3–6 秒。**不是流式**。

## 已知未修

1. **回答框两种形态只做到界面这一层，链路还是断的**（2026-08-07 新增，四条一起看）：
   - **Python 侧的系统提示词还没禁 markdown。** 渲染层对 `deliver` 已经不解析了，但模型照样吐 `**`，用户看到的是字面量星号——比渲染成粗体更难看。这条不补，"纯文本"就只是半句话。
   - **桥还不回 `answerShape` 字段。** 现在完全靠 `answer_shape_policy.ts` 猜命令动词。桥知道自己走的是哪条 recipe，该它说了算；策略里那条 `result.answerShape` 分支是为它留的，只是没人填。
   - **回答区还不能直接手改。** 需求里明写了「可以自己修改」，现在只能靠追问让模型改。
   - **贴目标窗口右侧的坐标换算没在真机上验过。** `stageWindowRect` 走的是和选区矩形同一对函数（`physicalRectToDip` + `relativeRect`），但这台机器 200% 缩放，只有实机能确认框没飞到屏幕外。
2. **MCP 嵌入界面只有渲染层。** `card_render.ts` 的 `slot` 卡（沙盒 iframe）和 `cards.css` 的样式都在了，但**桥不会产出这种卡**——地图、播放器这类目前出不来。
3. **舞台的屏幕→窗口坐标换算在高 DPI 下存疑**：`stageOriginX/Y` 把物理像素的 `screenX` 减去 DIP 的 `x`。证据高亮带**刻意沿用了同一套换算**以保持一致——要改就两处一起改。
4. 微信首次点选 4.4 秒里，明知读不到的 UIA 探针仍白跑约 0.3 秒。已知零元件的窗口应该直接跳过探针。
5. 终端能用 `TextPattern.RangeFromPoint` 拿精确文本 + 行矩形（已验证），但生产探针的 region 模式走 `TryRegionElements` 就返回了。修完终端不需要 OCR。
6. token 热力图**没有数据**：审计事件里零个 token 字段。要做得先让 `ask_text_model` 把 usage 写进审计日志。
7. OCR worker 忙时可能返回空。忙碌不等于"屏幕上没有文字"，应该排队或明确报 `worker_busy`。
8. 真实麦克风、中文口音、噪声环境还没做人工验收。自动化通过不能替代真人语音体验。
9. 诊断页还得靠人翻 `data/runtime/electron.log`。打点数据（`bridge_progress.py`）已经在记，画出来就是页。
10. **工作室的设置面板一条都存不下来**（2026-08-09 新增，实测）。`settings.ts` 的 `writeSetting` 发的补丁用的是自造键名（`act.wiggle`、`voice.resident`、`cap.mode`），和 `app/fabric/settings.py` 的 schema（`activation.wiggle_enabled`、`interaction.voice_resident_enabled`、`privacy.default_capture_mode`）对不上，也不带 `schema_version`；`FabricSettings.from_dict` 于是抛 `SettingsError`，`saveFabricSettings` 又是 `ipcRenderer.send` 的单向调用，主进程只在 `ok === true` 时才动作——**每次拨开关都静默失败，界面上却已经拨过去了**。同时它也从不回填：面板显示的永远是 `SETTINGS` 数组里写死的 `v:`，不是磁盘上真正生效的值。
11. **`settings.save` 是整体替换，不是合并**（2026-08-09 实测）。`fabric_bridge.py` 收到补丁后直接 `FabricSettings.from_dict(payload)` 再 `store.save`，缺席的分支一律取默认值——实测先存 `activation.sensitivity=0.9`，再发一个只含 `appearance.theme` 的补丁，`sensitivity` 被冲回 `0.55`。**修第 10 条时不能只给补丁补上 `schema_version`**：那样验证就过了，于是每拨一个开关会把其余所有设置清成默认，比现在静默失败更糟。要么渲染层发完整设置对象，要么桥改成深合并。
12. **旧 dashboard 的约 100 个设置控件没有等价物**（2026-08-09）。工作室的 `settings.ts` 覆盖 96 个键，但是另一套语义，且与上面两条一起决定了它目前不通链路。已随死界面删除、需要重建的包括：唤醒与手势参数（`wiggle-sensitivity` / `gesture-arm-delay` / `gesture-timeout` / `multi-stroke-submit` / `gesture-interaction-mode`）、选区视觉全套（`selection-visual` + `sweep-*` + `capsule-*`）、语音驻留（`voice-resident-enabled` / `voice-memory-limit-mb` / `voice-idle-unload-seconds`）、语音文本规整（`voice-punctuation` / `voice-script` / `voice-mixed-spacing` / `voice-start-strategy`）、模型档案、权限范围、隐私留存天数、诊断页（`session-timeline` 容器）。settings_store 里对应的校验和默认值都还在，缺的只是界面。

## 真机验收怎么跑

```bash
python -m pytest tests/ -q --basetemp=data/runtime/pytest-tmp-verify   # 不指定 basetemp 会因系统 temp 权限报 PermissionError，是环境问题
tsx scripts/run-node-tests.ts
git grep -n "sk-"                                                     # 期望无输出

python scripts/uia_tree_dump.py --title-contains "Notepad" --all      # UIA 真相复验（只读）
python scripts/verify_marked_line_answer.py --title-contains "微信" --y <某条消息的屏幕Y>
```

划线端到端看四个字段：`source_kind`、`covers_mark`、`gap_reason`、`selection_bbox`。微信上应当是 `screen_region` / `False` / `no_structured_text`，且 `selection_bbox` **等于你画的那一笔**，不是整窗。

人眼必看两条：读到的每一块外围有跑动的亮带且**按来源分色**；气泡**不能出现在** `data/runtime/selection-captures/*.png` 里，同时气泡本身**不能发黑**（透明窗口开 display affinity 在某些 GPU 上会整窗变黑，任一条失败就把 `CAPSULE_CONTENT_PROTECTED` 翻成 false）。

### 两种回答框怎么验（2026-08-07 新增，全部未跑过）

界面版式可以用 `npx electron scripts/capture_stage.ts <out.png>` 离线看——但那是**用 DOM 摆出来的**，不经过桥、不经过锚定，**不能当验收**。真机四条：

1. 微信里划中一条消息 → 说「帮我回复一下」。框应当贴在**微信窗口右侧外沿**（右边放不下换左边），正文**没有任何 markdown 标记**，问题框下面出现「拒绝 / 同意」且写着写回哪个应用。
2. 按「同意」→ 那段话进微信输入框；按「拒绝」→ 什么都不发生，框留着还能继续改。
3. 随便划一段问「这是什么」。框挂在选区旁边，**没有**「拒绝 / 同意」，markdown 正常渲染。
4. 在回答里划中一句 → 冒出「展开讲讲」→ 点它。那一句被换成更长的、黄一下再褪掉，**底栏轮次数字不变**（它不是第二轮）。
