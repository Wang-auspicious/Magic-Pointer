<p align="center"><img src="./assets/app/icon.png" width="84" height="84" alt="Learning harness"></p>

<h1 align="center">Learning <em>harness</em></h1>

<p align="center"><strong>Ask about the sentence that stopped you.</strong></p>

<p align="center">
<a href="https://github.com/Wang-auspicious/Learning-harness/releases/latest">Download for Windows x64</a> ·
<a href="https://github.com/Wang-auspicious/Learning-harness/releases/download/v1.0.71/Learning-harness.mp4">Watch the 72-second demo</a> ·
<a href="./README.md">简体中文</a>
</p>

[![Find a saved diagram, ask about a passage and explore the training curve in Learning harness](./assets/showcase/learn.webp)](https://github.com/Wang-auspicious/Learning-harness/releases/download/v1.0.71/Learning-harness.mp4)

<p align="center"><sub>Select the silent preview for the full 1440p video with music and Chinese captions. The film uses sample course material, a prepared conversation and a stylized window frame.</sub></p>

## Follow a question through a course

Your notes say that doubling a model’s parameter count halves the number of tokens you can train on at a fixed compute budget. What if you double the budget too?

1. Open a local folder as a course. Filter the resource library by topic, open the original article and save its diagram to your vault.
2. Select the sentence. Follow up in a side chat while keeping the original passage in view.
3. Ask for an interactive HTML explanation. Try changing the compute budget and watch where the minimum of the loss curve moves.
4. Connect an Obsidian vault to read and write the same local Markdown files. Search across them and compare the new material with earlier notes.

## Get started

Download the [latest Windows x64 installer](https://github.com/Wang-auspicious/Learning-harness/releases/latest). Windows may show an unknown-publisher warning because the installer is unsigned. Configure a model in Preferences, then choose your course folder. When using a hosted model, your questions and relevant context go to the provider you select.

For a source build, use Windows 10 or 11, Node.js 20–24 and npm 10 or later.

```powershell
npm ci
npm run overlay
```

[Usage](./docs/USER_GUIDE.md) · [Development](./docs/DEVELOPMENT.md) · [Known limitations](./docs/KNOWN_LIMITATIONS.md) · [Contributing](./CONTRIBUTING.md) · [MIT license](./LICENSE)
