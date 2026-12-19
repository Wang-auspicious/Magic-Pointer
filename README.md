<p align="center">
  <img src="./assets/app/icon.png" width="84" height="84" alt="Learning harness">
</p>

<h1 align="center">Learning <em>harness</em></h1>

<p align="center"><strong>读到哪一句，就从那一句问下去。</strong></p>

<p align="center">
  <a href="https://github.com/Wang-auspicious/Learning-harness/releases/latest"><strong>下载 Windows 版</strong></a> ·
  <a href="https://github.com/Wang-auspicious/Learning-harness/releases/download/v1.0.71/Learning-harness.mp4">72 秒演示</a> ·
  <a href="./docs/USER_GUIDE.md">指南</a> ·
  <a href="./README.en.md">English</a>
</p>

[![Learning harness 操作演示，从资源库找到笔记，选中一句追问，拖动训练曲线验证答案](./assets/showcase/learn.webp)](https://github.com/Wang-auspicious/Learning-harness/releases/download/v1.0.71/Learning-harness.mp4)

<p align="center"><sub>点击预览获取 1440p · 60 fps 有声原片。片中使用示例课程和预置对话，三色窗控为后期合成。</sub></p>

## 用一门课试试

假设你正在学大模型训练。讲义说，算力固定时，参数量翻一倍，能读的数据就少一半。你想知道，**那把算力也翻一倍呢？**

在 Learning harness 里，一门课对应一个本地文件夹。把讲义、实验和对话放在一起，一个问题就能从原文一直追到实验结果。

`00:05`　**资源库**<br>
在资源库按「算力」筛选，打开原文，把值得留下的图解存进知识库。

`00:21`　**侧栏追问**<br>
选中那句让你停下来的话，带着引用去侧栏追问。正文留在原处，读到下一段还可以再问。

`00:30`　**HTML 讲解**<br>
打开对话里的 HTML 讲解。先看假设和具体数字，再顺着目录查证据。

`00:44`　**交互实验**<br>
点开训练流程图，对照不同模型的做法。拖动算力滑块，看看损失曲线的最低点移到了哪里。

`01:02`　**Obsidian**<br>
连接 Obsidian 仓库后，两边读写同一份 Markdown。搜「算力」，把刚存下的内容和以前的笔记放在一起看。

### 一段可以直接试的提问

> 训练一个 10 亿参数的模型，预算够它读 200 亿个词元。把模型和算力都翻倍，还能读多少？先写清近似公式和假设，用这组数算一遍。再做一页能拖动参数的 HTML 讲解，标明哪些结论来自原文，哪些是推算。

## 开始使用

1. 从 [最新版发布页](https://github.com/Wang-auspicious/Learning-harness/releases/latest) 下载 x64 安装器。当前 Windows 安装包未签名，系统可能提示发布者未知。
2. 在偏好设置中配置模型连接。新建课程，选择存放讲义的文件夹。
3. 在资源库添加资料，或从课程中打开对话。已有 Obsidian 笔记的读者可以在知识库里连接仓库目录。

课程文件和笔记保存在本机。使用在线模型时，提交的问题和相关上下文会发送到你配置的服务。请先确认资料的使用范围。

[使用指南](./docs/USER_GUIDE.md)　·　[已知限制](./docs/KNOWN_LIMITATIONS.md)　·　[安全反馈](./SECURITY.md)

## 开发

Windows 10 或 11，Node.js 20–24，npm 10 及以上。安装包已包含运行环境，下面的命令只用于从源码开发。

```powershell
npm ci
npm run overlay
```

<details>
<summary><strong>构建、测试与平台支持</strong></summary>

```powershell
npm test
npm run typecheck
npm run lint
npm run dist:win
```

`npm run verify` 汇总静态检查、构建和测试。真实应用中的操作效果还需要实机验收。

Windows 是主要开发和验证平台。macOS 的辅助功能、录屏权限、签名与公证尚未完成实机验证。Linux 的系统级桌面宿主尚未实现。

</details>

<details>
<summary><strong>运行时、工具与源码索引</strong></summary>

### 任务如何运行

- 工作台按课程组织对话。文件面板支持浏览目录、查看改动和打开项目终端。
- 短问答和跨会话任务共享同一个运行时。长对话按上下文预算压缩，完整工具结果可以分页读回。
- 运行中的补充指令会进入待处理队列。用户可以中断任务，也可以从保存的事件和检查点继续。
- 工具包括文件读写与补丁、Shell、网页搜索、资料检索和 MCP。桌面操作会在执行后重新读取目标状态。
- 工具权限按操作影响区分。用户可以限制为只读、允许写入工作区，或对单次操作授权。会话事件和执行结果保存在本地。

### 源码索引

| 模块 | 文件 |
| --- | --- |
| 桌面入口与窗口 | [main.ts](./electron/main.ts) |
| 工作台与会话界面 | [studio.html](./electron/renderer/studio.html) · [studio.ts](./electron/renderer/studio.ts) |
| 资源库与笔记 | [resource_library.ts](./electron/renderer/resource_library.ts) · [vault_workspace.ts](./electron/vault_workspace.ts) |
| 运行时和模型调用 | [index.ts](./electron/runtime/index.ts) · [agent.ts](./electron/runtime/agent.ts) |
| 会话恢复与工具注册 | [session.ts](./electron/runtime/session.ts) · [tools.ts](./electron/runtime/tools.ts) |
| 作品与历史版本 | [artifacts.ts](./electron/runtime/artifacts.ts) |
| macOS 宿主 | [MagicPointerHost.swift](./native/macos/MagicPointerHost.swift) |

</details>

[开发与构建](./docs/DEVELOPMENT.md)　·　[贡献指南](./CONTRIBUTING.md)　·　[MIT 许可证](./LICENSE)
