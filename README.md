# Learning harness

[![Release](https://github.com/Wang-auspicious/Learning-harness/actions/workflows/release.yml/badge.svg)](https://github.com/Wang-auspicious/Learning-harness/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](.nvmrc)
[![Platform](https://img.shields.io/badge/platform-Windows-lightgrey)](README.md)
[![Contributor Covenant](https://img.shields.io/badge/Contributor%20Covenant-2.1-4baaaa.svg)](CODE_OF_CONDUCT.md)

学到一半，书里一句“显然”让你停住了。选中这句话，在侧栏问它到底省略了哪一步。原文留在手边，下一段冒出的疑问也能单独聊。

Learning harness 把一门课放进一个文件夹。讲义、收藏和对话留在一起，下次打开就能接着学。碰到难懂的公式，可以请它先拿几个小数算一遍，再生成一页能动手验证的 HTML 讲解。拖动参数，看看图和算式怎么变。

把 Obsidian 仓库接进来，两边就能读写同一份 Markdown 笔记。今天弄懂的那一步，明天还在你的笔记里。

[下载 Windows x64 安装包](https://github.com/Wang-auspicious/Learning-harness/releases/latest) · [使用指南](docs/USER_GUIDE.md) · [English](README.en.md)

## 课程工作台

项目制对话工作面，一个确定文件夹就是一个项目：

- 会话管理：重命名、分支、导出、删除，侧栏按项目分组；
- 文件 Inspector：懒加载文件树、文本预览、外部打开、Git changes、项目终端；
- 对话记录：完整会话的输入/模型/操作泳道，真实时间、并行区间、搜索、范围筛选和原消息定位；
- 我的一天：本地按键计数、应用活跃时间、文件变化、窗口样本与本地 OCR、每日小结和按需读取的个人活动记忆；
- 计划卡：多步任务先出计划，批准后转执行，计划未完成不许静默收工；
- 授权条：高风险动作三选，仅这一次、本会话总是允许、拒绝；
- 插件目录：读取本机 slash 与 skill 目录，点卡片即把命令插回输入框。

## Runtime 的长任务能力

- 同一条 loop 覆盖一轮改写与几十上百轮的长程作业，预算按有效轮次持续续期，没有固定轮次上限；
- 上下文压缩按 token 口径主动触发，超长工具输出全文落盘，模型按需分页回读；
- 中断后断点续跑，崩溃后从会话记录恢复现场；
- 运行中插话写入 durable inbox，下一轮立即携带；停止按钮先优雅取消再兜底，全过程有 Receipt；
- 子代理并行处理只读任务；跨会话记忆检索与技能自进化（save_skill）内建。

## 工具面

五十余个内置工具，命名统一，默认向模型暴露 32 个，低频工具按需加载：

- 桌面动作：Observe、Click、Type、SetValue、Wait 等按元素快照绑定执行，元素失效诚实报错，写后必须读回验证；
- 文件编辑：Read、Write、Edit、Patch 带未读先写门、多级容错匹配、批量编辑、checkpoint 与 /rewind 回滚；
- Shell：run_command 在会话内保持 cwd，后台任务完成自动推送，Grep 以 ripgrep 为主路；
- 其余：Web 搜索与抓取、跨会话记忆、Todo 计划、子代理委派、MCP 双向接入、技能目录。

## 感知

- FrameLease 冻结先于一切读取，感知读到的画面就是手势看到的画面；
- UIA 宿主常驻但空闲零活动，只在唤醒或明确任务后激活；
- 结构化读取与像素 OCR 并发融合，跨来源冲突显式呈现给模型，不静默择一；
- 自绘应用走 SurfaceAdapter：容器 UIA 可用就用语义读取，否则诚实使用像素锚点。

## 权限与安全

- 动作按效果分级：只读、可逆写、本地不可逆、外发、删除、购买，各档有独立确认语义，购买默认拒绝；
- 权限预设分只读、工作区写、完全访问，配会话级授权记忆；计划模式先出计划再执行；
- 会话是磁盘上的事件溯源 JSONL（哈希链），每次工具执行按 prepared、执行、settled 三段持久化；
- 审计与账单记录 provider、耗时、token 与结算结果，失败原因逐层透传到界面，不伪造成功。

## 模型接入

- 模型目录从网关拉取，密钥只存本机 secrets；
- 流式回答与思考流，缓存命中与 token 用量可见；
- 健康端点带重试倒计时，失败时界面显示真实原因、exit code 与耗时。

## 安装与启动

源码开发要求 Windows 10/11、Node.js 20–24 和 npm 10 及以上。安装包自带 Electron 的 Node Runtime，无需安装 Python。

```powershell
npm install
npm run overlay
```


构建 Windows 安装包（NSIS）：

```powershell
npm run dist:win
```

## 开发与验证

```powershell
npm test
npm run typecheck
npm run lint
```

`npm run verify` 集中执行 ESLint、全部 TypeScript 检查、构建及 Node 测试。真实应用验收另行记录，不用协议测试代替。

## 架构速览

- `electron/main.ts`：Electron 壳、手势生命周期、安全 IPC；
- `electron/wiggle_detector.ts`：晃动意图检测；
- `electron/renderer/studio.html` 与 `electron/studio_shell.ts`：Studio 工作台；
- `electron/runtime/worker.ts`：手势、对话、会话及动作的进程协议入口；
- `electron/runtime/index.ts`、`agent.ts`：自有 Runtime 装配与模型循环；
- `electron/runtime/session.ts`、`tools.ts`：持久会话、权限与工具调度；
- `electron/runtime/agent_plugins.ts`：插件生命周期与内置能力装配；
- `electron/runtime/desktop*.ts`：并发感知、历史帧、桌面动作及应用适配；
- `electron/runtime/context*.ts`、`artifacts.ts`、`actions*.ts`：来源、精确文档修改和产物；
- `native/macos/MagicPointerHost.swift`：macOS 宿主源码。

## 文档

- [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md)：安装、模型配置、桌面指向与工作台使用；
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)：源码结构、开发、验证和构建；
- [`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md)：当前平台、应用验收和交付边界；
- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)：第三方组件与许可证。

## 平台状态

- Windows：主要开发和验证平台；具体应用支持和验收范围见已知限制；
- macOS：Electron 与共享层源码就绪，Accessibility、Screen Recording、签名与公证尚未实机验证；
- Linux：共享 Runtime 与工具层使用 TypeScript / Node，系统级指针宿主尚未实现。

## 许可证

MIT，见 [`LICENSE`](LICENSE)。
