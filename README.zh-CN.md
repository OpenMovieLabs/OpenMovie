<div align="center">

<img src="apps/desktop/resources/icon.png" width="88" alt="OpenMovie 标志" />

# OpenMovie

### 像开发软件一样制作电影。

开源 AI 电影创作工作台：从一个创意出发，用你选择的 AI Agent 和模型，完成故事、角色、分镜与成片，让每一步创作都有据可查、可以迭代。

[English](./README.md) · [简体中文](./README.zh-CN.md)

[![CI](https://github.com/OpenMovieLabs/OpenMovie/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenMovieLabs/OpenMovie/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-d5f26a.svg)](./LICENSE)
![Platforms](https://img.shields.io/badge/Desktop-macOS%20%7C%20Windows-202020)
![Status](https://img.shields.io/badge/Status-Pre--release-e9bb71)

[快速开始](#快速开始) · [核心功能](#核心功能) · [文档](./docs/README.md) · [参与贡献](./CONTRIBUTING.md)

</div>

![OpenMovie 最新工程的三栏工作台与已生成分镜故事板](./docs/images/storyboard-workspace.jpg)

_2026 年 9 月 8 日真实应用截图：工程结构、创作对话与分镜资源同屏展示。图中为用户创作的《原神》同人示例工程，OpenMovie 是独立工具。_

## 为什么做 OpenMovie？

制作一部 AI 电影，需要让人物在不同镜头里保持一致，让场景属于同一个世界，让对白适应片长，也需要在修改一个片段时保留其他已经满意的成果。

OpenMovie 把这些工作放进一个本地电影工程：故事、角色、场景、镜头和时间线都是结构化源文件；生成素材保留来源；创作变更形成可以检查和恢复的版本。

**描述创意，建立世界，导演镜头，逐步打磨成片。**

## 核心功能

### 🎬 从创意到成片的九阶段制作流程

背景设定 → 剧情结构 → 角色圣经 → 分段剧本 → 场景视觉设定 → 核心物品视觉设定 → 角色视觉设定 → 分镜故事板 → 视频成片。各阶段展示资源与完成情况，既可以逐阶段推进，也可以一次完成剩余流程；补齐缺失资源时保留已有成果。

### 🧬 用统一设定支撑跨镜头连续性

把世界规则、视觉语言、人物外观、服装、声线、场景与关键道具作为后续生成的共同依据。角色设定图、场景参考图和已审查分镜进入视频生成请求；景别、运镜、光线、动作、情绪、对白与声音都有明确的镜头级描述，帮助不同模型围绕同一部电影工作。

### 💬 在对话中导演你的电影

左侧管理电影结构，中间表达创作意图，右侧查看资源与版本。将资源引用到对话，提出局部修改，再检查生成结果。每个工程拥有独立后台会话，一个工程生成期间，可以切换到另一个工程继续创作。

### 🤖 接入你习惯的 Agent 与模型

使用本机安装的 **Codex**、**Claude Code**，或直接配置 API Provider。适配路径覆盖 OpenAI-compatible Chat、Responses、Images 和异步 HTTP 视频任务；文本、图片和视频可以选用不同服务。内置 **Fake Provider** 免费、离线、结果确定，方便先熟悉流程再连接真实模型。

### 📝 创意审查与结构化版本记录

一般创作修改会经过独立审查步骤，检查并修复叙事逻辑、连续性、视觉语言和情绪推进；限定范围的制作阶段则直接校验并应用对应计划。Core 将接受的结构化变更原子提交为 Revision，Agent 不直接写入 Movie IR。查看变更、比较历史，将旧快照恢复为新版本，保留完整修改轨迹。

### 🎞️ 从分镜延续到视频的镜头设计

分镜与视频方向共享已编写的切镜和对白时间。对白超出片段容量时，可拆分过载片段并保留原有顺序；多参考图请求将人物、场景、道具和故事板绑定到目标镜头。每次生成保存为独立不可变的 **Take**，记录提示词、Provider、模型和请求哈希，方便追溯与比较。

### 🔎 检查质量，精修具体时刻

技术评估检查媒体属性、生成来源及相对旧 Take 的回归。图片可交给视觉模型分析，视频可先在本地提取关键帧再分析。反馈支持时间范围，便于围绕某个片段发起局部修改。AI 审查辅助创作，最终审美判断由你掌握。

### 📽️ 组装、预览和导出当前成片

使用选中的 Take 构建时间线，通过 FFmpeg 渲染标准化 MP4，在工作台直接预览并下载。每次渲染记录源版本、时间线版本、时长与内容哈希，让最终成片能够追溯到对应工程状态。

### 🗂️ 本地工程、可移植文件与恢复能力

Movie IR 使用可读 YAML，媒体存入按内容哈希寻址的对象库，运行历史保存在 SQLite。Project Doctor 检查结构、引用、选中 Take、数据库和素材哈希；支持完整工程导出备份、外部 YAML 修改检测，以及数据库丢失后的当前源文件状态恢复。

### 🔌 为创作者和开发者开放

桌面端、CLI 与独立 MCP Server 共用工程引擎。外部 Agent 可以读取工程并执行结构化操作，开发者可以通过 Plugin SDK 探索扩展。桌面界面支持简体中文与英文。

<details>
<summary><strong>查看制作流程与角色圣经截图</strong></summary>

![九阶段创作流程与各阶段完成数量](./docs/images/production-workflow.jpg)

_从背景设定到视频成片，按依赖顺序推进制作。_

![角色资源详情中的人物设定](./docs/images/character-bible.jpg)

_人物身份、动机、声线、外观与服装，作为可检查的工程资源保存。_

</details>

## 快速开始

OpenMovie 当前处于 **预发布阶段**，面向 macOS 和 Windows。建议从源码启动。真实生成质量与 API 兼容性取决于所选 Provider 和模型；Fake Provider 生成测试素材，不生成真实创意影片。

### 1. 安装并启动

需要 **Node.js 22.22.x**（`>=22.22.0 <23`）和 **pnpm 11.23.0**。本地视频分析与渲染还需要 `PATH` 中有 FFmpeg 和 FFprobe；自定义路径配置见[开发指南](./docs/DEVELOPMENT.md)。

```bash
git clone https://github.com/OpenMovieLabs/OpenMovie.git
cd OpenMovie
pnpm install --frozen-lockfile
pnpm dev
```

### 2. 制作第一部电影

1. 点击 **新建电影**，填写标题与创作描述，选择工程目录。
2. 在 **设置** 中选择本地 Agent，或配置 Provider、模型与 API Key；也可以先用 Fake Provider 体验本地流程。
3. 通过对话或制作阶段入口，逐步完善世界观、剧情、角色和分段剧本。
4. 生成视觉设定与分镜，检查资源，然后生成镜头视频。
5. 组装时间线并渲染成片，按需继续修改局部镜头。

Provider API Key 由 Electron Main 使用操作系统提供的机制加密保存，不进入 Movie IR 或工程导出。工程级远程数据策略支持 **上传前确认 / 允许 / 禁止**。用量账本和已报告费用上限帮助跟踪支出；未定价调用会明确展示，无法纳入绝对费用硬上限。本地 Agent CLI 自行管理登录，也可能访问其自身的远程服务。

## 工作原理

```text
桌面端 / CLI / MCP
        │
   OpenMovie Core
        ├── Movie IR + 版本历史 + 工程存储
        ├── 任务 + 评估 + 媒体引擎
        ├── Agent Gateway → Codex / Claude Code
        └── Provider Gateway → 文本 / 图片 / 视频 API
```

**Movie IR 保存创作源文件，媒体是生成产物，Revision 记录变更，Evaluation 让结果可检查。**

版本历史是线性的，恢复快照会追加新版本。完整备份需要同时保留数据库、媒体对象和 YAML；仅恢复源文件无法找回历史 Take、任务、反馈与版本。

### CLI 与 MCP

```bash
# 创建维护中的三镜头示例
pnpm cli example /absolute/path/to/three-shot-continuity --json

# 查看工程摘要并进行深度检查
pnpm cli summary /absolute/path/to/MyMovie --json
pnpm cli doctor /absolute/path/to/MyMovie --deep

# 导出完整备份
pnpm cli export /absolute/path/to/MyMovie /absolute/path/to/MyMovie-export

# 工程未在桌面端打开时，启动 stdio MCP Server
pnpm mcp --project /absolute/path/to/MyMovie
```

## 开发与验证

```bash
pnpm check                       # 格式、Lint、类型检查与测试
pnpm test:coverage               # 后端覆盖率门槛
pnpm build                       # 构建桌面端、Core、CLI 与 MCP
pnpm smoke:desktop               # Electron/Core/Fake Provider 集成测试
pnpm perf:baseline -- --enforce   # 本地性能预算
```

默认测试使用离线 fixture，CI 覆盖 macOS 与 Windows。完整开发流程和签名要求见[开发指南](./docs/DEVELOPMENT.md)、[贡献指南](./CONTRIBUTING.md)及[发布指南](./docs/RELEASING.md)。

## 文档导航

| 你想了解       | 文档                                                                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| 产品与制作流程 | [产品定义](./PRODUCT.md) · [制作流程](./docs/PRODUCTION_WORKFLOW.md)                                        |
| 使用与排错     | [中文用户手册](./docs/USER_GUIDE.zh-CN.md) · [故障排查](./docs/TROUBLESHOOTING.md)                          |
| 技术与工程格式 | [技术设计](./docs/TECHNICAL_DESIGN.md) · [工程格式](./docs/PROJECT_FORMAT.md) · [协议](./docs/PROTOCOLS.md) |
| 扩展与贡献     | [插件开发](./docs/PLUGIN_DEVELOPMENT.md) · [架构决策](./docs/adr/README.md) · [文档索引](./docs/README.md)  |
| 安全           | [安全设计](./docs/SECURITY.md) · [漏洞报告](./SECURITY.md)                                                  |

欢迎提交 Bug、模型兼容性报告、创作流程反馈、翻译与聚焦的 PR。请先阅读[贡献指南](./CONTRIBUTING.md)，或到 [Issues](https://github.com/OpenMovieLabs/OpenMovie/issues) 交流。

## 开源协议

OpenMovie 源代码采用 [MIT 协议](./LICENSE)。第三方依赖及示例截图中的第三方角色、美术素材保留各自权利；代码许可证不授予这些素材的使用权。
