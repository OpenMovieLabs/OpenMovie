# OpenMovie Source of Truth and Production Workflow

OpenMovie treats the versioned Movie IR in a project folder as the film's source of truth. Chat is an authoring interface; it is not the canonical record. Every accepted creative change becomes a Revision, and every generated image, video, review, and cut remains traceable to that Revision and its generation prompt.

## Source-of-truth layers

1. **World bible** — premise, genres, tone, themes, world model, world rules, reusable location bibles, spatial layouts, atmosphere, practical lighting, and visual language.
2. **Plot structure** — main plot, setup, inciting incident, midpoint, climax, resolution, segment outlines, setups/payoffs, state changes, and continuity constraints.
3. **Character bibles** — identity, body, face, hair, distinguishing features, background, entrance, motivation, arc, wardrobe looks, footwear, headwear, accessories, materials, colors, props, state changes, and look-development prompts/assets.
4. **Segment scripts and scenes** — story goal, point of view, story beats, cast, setting, spatial layout, atmosphere, emotional arc, state changes, and ordered shots.
5. **Generation-ready shots** — story process, POV, character state, action, emotion transition, framing, angle, lens, focus, movement, lighting, composition, dialogue, sound, duration, final prompt, negative prompt, source references, and continuity notes.
6. **Media and provenance** — character sheets, storyboard Takes, video Takes, selected Takes, provider/model identity, request hash, prompts, review reports, analyses, and final timeline renders.

The structured fields live in YAML documents under `story/`, `characters/`, `scenes/`, `shots/`, and `timeline/`. Binary media lives in the content-addressed object store and is referenced from the project database and Movie IR.

## Production gates

The production flow is dependency ordered:

1. Establish the world bible.
2. Establish plot and dramatic structure.
3. Establish character bibles and continuity looks.
4. Write segment scripts and detailed scenes.
5. Generate environment design sheets (spatial layout, materials, palette, and lighting).
6. Generate visual references for story-critical props.
7. Generate character design sheets (full-body turnaround, wardrobe, expressions, poses).
8. Generate shot-level storyboards from all upstream source-of-truth context.
9. Generate shot video from reviewed storyboards and assemble the current cut.

General creative-change plans pass through a separate Creative Review Agent before they are written. Bounded world, plot, character, prop, and segment-script stages instead validate and apply their scoped plans directly; ordinary conversation does not mutate Movie IR. The reviewer checks narrative logic, completeness, setups/payoffs, character and wardrobe continuity, spatial logic, visual language, cinematic composition, emotional progression, and prompt completeness. It repairs actionable issues and the repaired plan is committed automatically as a new Revision. Remote-data approval remains a separate privacy control and is not a creative-change approval.

Generated media is stored together with deterministic technical and provenance evaluations. Evaluation reports are first-class resources in the right-hand Resources pane. Selecting any resource exposes actions to reference it in chat or request a reviewed revision.

## Local agents and direct LLM APIs

Codex and Claude Code are local harnesses. OpenMovie starts the installed CLI process and inherits its existing authenticated environment; the CLI owns sign-in, subscription/account state, and model access. OpenMovie neither prompts for that login nor stores those account tokens.

Direct LLM Providers use a separately configured API key, base URL, model, budget, and remote-data policy. To keep outcomes comparable across both routes, OpenMovie supplies the same Movie IR context, structured output schema, Creative Review rubric, automatic Revision application, and resource/provenance pipeline. Exact prose and images can still vary by model, but both routes operate on the same authoritative inputs and produce the same typed outputs.
