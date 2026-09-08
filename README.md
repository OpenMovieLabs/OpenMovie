<div align="center">

<img src="apps/desktop/resources/icon.png" width="88" alt="OpenMovie logo" />

# OpenMovie

### Make films the way you build software.

An open-source desktop studio for turning ideas into structured stories, consistent characters, storyboards, and a finished cut—with AI agents and the models you choose.

[English](./README.md) · [简体中文](./README.zh-CN.md)

[![CI](https://github.com/OpenMovieLabs/OpenMovie/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenMovieLabs/OpenMovie/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-d5f26a.svg)](./LICENSE)
![Platforms](https://img.shields.io/badge/Desktop-macOS%20%7C%20Windows-202020)
![Status](https://img.shields.io/badge/Status-Pre--release-e9bb71)

[Get started](#get-started) · [Features](#features) · [Documentation](./docs/README.md) · [Contribute](./CONTRIBUTING.md)

</div>

![OpenMovie's three-pane workspace with the latest project's generated storyboards](./docs/images/storyboard-workspace.jpg)

_Real application capture, September 8, 2026: project structure, a creative conversation, and generated storyboards in one workspace. The illustrated project is a user-created Genshin Impact fan project; OpenMovie is an independent tool._

## Why OpenMovie?

An AI film needs more than a good prompt. It needs characters who remain recognizable, shots that belong to the same world, dialogue that fits the runtime, and a way to change one scene without losing everything else.

OpenMovie brings those pieces into a single local project. Your story, characters, scenes, shots, and timeline are structured source files. Generated media becomes traceable output. Creative changes become revisions you can inspect and restore.

**Describe the film. Develop its world. Direct the shots. Iterate toward a cut.**

## Features

### 🎬 A production workflow from premise to final cut

Move through nine connected stages: world building, plot structure, character bibles, segment scripts, environment design, key prop design, character design, storyboards, and video production. Stage controls show what is complete and let you generate missing resources while preserving existing work. Run the remaining workflow from one place or work stage by stage.

### 🧬 Continuity starts with a shared source of truth

Carry world rules, visual language, character appearance, wardrobe, voice, locations, and key props into downstream generation. Character sheets, environment references, and reviewed storyboards inform video requests. Shot direction includes framing, camera movement, lighting, action, emotional transitions, dialogue, and sound—giving each model concrete instructions grounded in the same film.

### 💬 Direct your film through conversation

Use a three-pane workspace: project structure on the left, your creative conversation in the center, and resources or revision history on the right. Reference a resource in chat, ask for a focused revision, inspect the result, and keep working. Independent project sessions let one film generate in the background while you work on another.

### 🤖 Bring your agents and models

Use locally installed **Codex** or **Claude Code**, or configure a direct API provider. Supported adapter routes include OpenAI-compatible Chat, Responses, Images, and asynchronous HTTP video jobs. Text, image, and video tasks can use different providers. The built-in **Fake Provider** offers a free, deterministic, offline way to explore the workflow before connecting real models.

### 📝 Creative review and structured revisions

General creative-change requests pass through a separate review step that checks and repairs narrative logic, continuity, visual language, and emotional progression. Bounded production stages validate and apply their scoped plans directly. Core commits accepted structured changes as atomic revisions; agents do not write Movie IR directly. Inspect history, compare changes, and restore an earlier snapshot as a new revision.

### 🎞️ Storyboards that carry through to video

Keep authored camera cuts and dialogue timing aligned across storyboard and video direction. Dialogue budgeting can split overloaded segments while preserving their order. Multi-reference video requests bind characters, environments, props, and storyboard references to the intended shot. Each generation creates an immutable **Take**, with the prompt, provider, model, and request hash retained for inspection.

### 🔎 Inspect quality and refine specific moments

Technical evaluations check media properties and provenance, with regression checks against earlier Takes. Analyze images with a vision-capable provider; analyze video through locally extracted keyframes. Attach timecoded feedback and use it to request a targeted shot revision. AI review helps the process; final creative judgment stays with you.

### 📽️ Assemble and preview your current cut

Build a timeline from selected Takes and render a normalized MP4 using FFmpeg. Preview the result in the desktop workspace and download the cut. Render records retain the source revision, timeline revision, duration, and content hash, so you can trace a film back to its inputs.

### 🗂️ Local projects, portable files, recoverable work

Movie IR lives in readable YAML; media lives in a content-addressed object store; runtime history lives in SQLite. Project Doctor checks schemas, references, selected Takes, database integrity, and media hashes. Export complete project backups, inspect external YAML edits, and recover the current source state if the runtime database is lost.

### 🔌 Built for creators who also build tools

Use the same project engine through the desktop app, CLI, or standalone MCP server. Connect an external agent for project inspection and structured operations, or explore the plugin SDK for development integrations. The desktop interface supports English and Simplified Chinese.

<details>
<summary><strong>See the production workflow and character bible</strong></summary>

![The nine-stage production workflow with completion counts](./docs/images/production-workflow.jpg)

_Dependency-ordered production, from world building to video._

![A structured character bible in the resource inspector](./docs/images/character-bible.jpg)

_Character identity, motivation, voice, appearance, and wardrobe remain inspectable project resources._

</details>

## Get started

OpenMovie is **pre-release software** for macOS and Windows. Running from source is the documented starting point. Real media quality and API compatibility depend on your provider and model; the Fake Provider produces test fixtures, not creative footage.

### 1. Install and launch

Requires **Node.js 22.22.x** (`>=22.22.0 <23`) and **pnpm 11.23.0**. Install FFmpeg and FFprobe on `PATH` for local video analysis and rendering; see the [development guide](./docs/DEVELOPMENT.md) for path overrides.

```bash
git clone https://github.com/OpenMovieLabs/OpenMovie.git
cd OpenMovie
pnpm install --frozen-lockfile
pnpm dev
```

### 2. Create your first movie

1. Choose **New movie**, give it a title and creative brief, and select a project folder.
2. Open **Settings** to choose an installed agent or configure your provider, model, and API key. Use the Fake Provider to try the local workflow first.
3. Develop the world, plot, characters, and segment scripts through chat or the production-stage controls.
4. Generate visual references and storyboards, inspect your resources, then generate shot videos.
5. Assemble the timeline, render the current cut, and refine individual shots as needed.

Provider API keys are encrypted by Electron Main using the operating system's facilities and are excluded from Movie IR and project exports. Project-level remote-data policies offer **confirm**, **allow**, or **deny**. Reported-cost limits and the usage ledger help track spending; unpriced calls are shown explicitly and cannot be covered by an absolute cost cap. Local agent CLIs manage their own authentication and may communicate with their own services.

## How it works

```text
Desktop / CLI / MCP
        │
   OpenMovie Core
        ├── Movie IR + Revisions + Project Store
        ├── Tasks + Evaluations + Media Engine
        ├── Agent Gateway → Codex / Claude Code
        └── Provider Gateway → Text / Image / Video APIs
```

**Movie IR is the source. Media is the output. Revisions record change. Evaluations make results inspectable.**

History is linear: restoring a snapshot adds a new revision. Complete backups must include the database and media objects as well as YAML; source-only recovery cannot restore historical Takes, tasks, feedback, or revisions.

### CLI and MCP

```bash
# Create the maintained three-shot example
pnpm cli example /absolute/path/to/three-shot-continuity --json

# Inspect and validate a project
pnpm cli summary /absolute/path/to/MyMovie --json
pnpm cli doctor /absolute/path/to/MyMovie --deep

# Export a complete backup
pnpm cli export /absolute/path/to/MyMovie /absolute/path/to/MyMovie-export

# Start the stdio MCP server while this project is closed in Desktop
pnpm mcp --project /absolute/path/to/MyMovie
```

## Development

```bash
pnpm check                       # Formatting, lint, typechecks, and tests
pnpm test:coverage               # Backend coverage gates
pnpm build                       # Build desktop, Core, CLI, and MCP
pnpm smoke:desktop               # Electron/Core/Fake Provider integration
pnpm perf:baseline -- --enforce   # Local performance budgets
```

The default test suite uses offline fixtures. CI verifies macOS and Windows. See [Development](./docs/DEVELOPMENT.md), [Contributing](./CONTRIBUTING.md), and [Releasing](./docs/RELEASING.md) for the full workflow and signing requirements.

## Documentation

| Explore                  | Read                                                                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Product and workflow     | [Product definition](./PRODUCT.md) · [Production workflow](./docs/PRODUCTION_WORKFLOW.md)                                                     |
| Use the app              | [中文用户手册](./docs/USER_GUIDE.zh-CN.md) · [Troubleshooting](./docs/TROUBLESHOOTING.md)                                                     |
| Understand the internals | [Technical design](./docs/TECHNICAL_DESIGN.md) · [Project format](./docs/PROJECT_FORMAT.md) · [Protocols](./docs/PROTOCOLS.md)                |
| Extend and contribute    | [Plugin development](./docs/PLUGIN_DEVELOPMENT.md) · [Architecture decisions](./docs/adr/README.md) · [Documentation index](./docs/README.md) |
| Security                 | [Security design](./docs/SECURITY.md) · [Report a vulnerability](./SECURITY.md)                                                               |

Bug reports, provider compatibility reports, workflow feedback, translations, and focused pull requests are welcome. Start with [Contributing](./CONTRIBUTING.md) or [open an issue](https://github.com/OpenMovieLabs/OpenMovie/issues).

## License

OpenMovie's source code is licensed under [MIT](./LICENSE). Third-party dependencies and third-party characters or artwork shown in example screenshots retain their respective rights; the code license does not grant rights to those materials.
