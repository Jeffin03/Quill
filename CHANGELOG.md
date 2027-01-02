# Changelog

All notable changes to Quill will be documented in this file.

Based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Booru-tag prompting for tag-trained checkpoints — the comic planner emits per-panel Danbooru-style `tags` (validated and normalised), which are editable in the panel editor before generation; a **Comic prompt format** setting switches between `booru` (default) and labeled `prose` prompts, and character cards can extract compact design tags from their reference image using a vision model
- Regional two-character conditioning — planned panels carry per-character `placements` (left/right/foreground/background), and ComfyUI combines per-character `ConditioningSetAreaPercentage` prompts with the shared scene prompt so hair/eye/outfit tags no longer bleed between characters
- Long prompt handling for ComfyUI — prompts are split on comma boundaries into ~55-word chunks and combined with `ConditioningConcat` to work around SDXL CLIP's 77-token limit, keeping late framing/craft anchors from being truncated
- Manhwa page layouts — compose a scene into sub-panels arranged in a grid or asymmetric page (hero + two, vertical/horizontal split, tall-left asymmetric, triptych, 2×2 / 2×3 grid, webtoon flow) with comic gutters; each sub-panel is generated separately and placed by the browser
- Deterministic framing anchors — planned panels now carry `shotType`, `composition`, and `mustShow`, injected into the final image prompt with anti-crop negative terms so a scene does not collapse into an isolated eye or random detail; planning applies causality-between-cuts and verbatim continuity-glue rules inspired by Comfy's `comfy-director` skill
- Comic direction craft — per-comic *Manhwa / Webtoon*, *Manga*, or *Western comic* director layer covering shot variety, blocking/eyelines/hand placement, character-consistency anchors, movement continuity, line/tone craft, and adult manhwa framing; applied to both panel planning and the final ComfyUI image prompt
- Character card reference images are now sent to vision-capable scene-planning models (with text-only fallback) and actually analyzed when generating character style prompts, instead of only being displayed
- Scene → comic panel planning — choose a passage from the active branch (or click **Comic** on any passage / paste a custom scene), pick 1–6 panels, content mode (faithful / suggestive / explicit), art style and director's notes; an LLM breaks it into ordered panels with captions, dialogue, visual prompts, aspect ratios, and matched character cards
- "Plan & illustrate" and sequential "Illustrate all" generation with progress and a Stop button; panels store captions and per-panel aspect ratios, and share character style prompts from context cards
- `comfy-proxy.mjs` (`npm run comfy-proxy`) — local CORS bridge on port 8189 so the browser-installed PWA can talk to ComfyUI on 8188 despite ComfyUI's Host/Origin restrictions; Quill automatically falls back to it when a direct 8188 request is blocked. Supports optional `COMFY_BRIDGE_TOKEN` auth and full HTTPS tunnel URLs (Tailscale / Cloudflare Tunnel) for phone access.
- ComfyUI checkpoint discovery in the API Manager, 6 GB VRAM-friendly aspect-ratio dimensions, CLIP skip node, editable sampler defaults (steps / CFG / clip skip / negative prompt), readable ComfyUI validation/execution errors, and abortable 240s polling
- Explicit comic scenes — image prompts go untouched to local ComfyUI; scene planning uses whichever text model is routed for "Prompts & Comic Script" (OpenRouter or local) with optional local fallback only on refusal

### Changed

- ComicView now uses story character cards (with style prompts and reference images) instead of the unused legacy `characters` store
- "Prompts" routing is now labelled "Prompts & Comic Script" and drives comic panel planning

- Per-model context windows — auto-detected from OpenRouter, NIM, LM Studio, and Ollama during model discovery, with a manual override in the API manager
- Token-budgeted history — requests now reserve output tokens and trim old turns to fit the active model instead of sending a fixed 20-message slice
- Rolling story recap — the existing card-extraction call now also maintains a compact "Story so far" summary; dropped turns fall back to a deterministic compressed recap when extraction fails
- Context-safe failover — endpoints too small for the current payload are skipped, and local rewrite/fallback paths rebuild context for the local model's window

### Fixed

- Comic panel image fitting — generated images now match the aspect ratio of their composed manhwa page cell (including a new 4:5 ratio), the fixed-pixel asymmetric layout now scales responsively, and tapping/clicking any panel image opens a fullscreen uncropped viewer
- NVIDIA NIM image generation CORS failure — extended `comfy-proxy.mjs` to proxy `/nim/*` to `https://ai.api.nvidia.com/v1`, and Quill now retries NIM requests through the local bridge when the direct browser fetch is blocked. Added optional Bridge URL/token fields for NVIDIA NIM, switched the model list to the current hosted FLUX endpoints after the 2026-12-06 `flux.1-dev` / `flux.1-schnell` shutdown, sent NIM-compatible aspect-ratio dimensions and payloads (no rejected `seed` field), and surfaced `CONTENT_FILTERED` / retired-model errors instead of displaying a black placeholder image
- OpenRouter reasoning options — planner and character-design requests no longer send `effort` and `max_tokens` together (which OpenRouter rejects with HTTP 400), and transient 429/502/503/504 responses from shared free-model pools are retried with backoff
- Free-vision character design extraction — generous output budgets and hidden-reasoning caps prevent free reasoning models from returning empty tag lines
- Fallback booru translator false positives — "dress shoes" no longer emits `dress`, and "braced"/"embraced" no longer emits `bra`
- Generic "All API endpoints failed" errors — failover now reports the actual endpoint and provider message (429/403/404, etc.) and logs each failure to the console
- OpenRouter stream errors returned inside a 200 SSE response being silently ignored — error events now surface and stop failover once partial prose has already streamed
- Reasoning models consuming the entire card-extraction token budget — OpenRouter card calls now use low reasoning effort and a higher output allowance
- Reasoning-only story streams failing silently — if a model spends its whole output budget on hidden reasoning, the request now reports an actionable error and can fail over instead of saving an empty response

## [1.0.4] - 2026-10-21

### Fixed

- Content window going blank ("The page is yours") after a failed generation — rollback paths (API error, empty response, timeout, stop) now restore `activeBranchId` to the previous message instead of leaving it pointing at the removed direction
- Stale `activeBranchId` left behind by older sessions — self-heals on story load (falls back to the newest message) so old stories recover automatically
- Empty API responses failing silently — now shows an error toast and puts the typed direction back in the instruction box for retry
- Guardrail refusals being persisted as story content on error — refusals are now treated as a failed generation, not a partial save
- Reasoning/analysis text leaking into the story from reasoning-capable models (e.g. Minimax's chain-of-thought on sensitive scenes) — "Analysis:" preambles, `<thinking>` blocks, and special tokens are now filtered out of saved prose, with safety floors so a normal story is never modified

### Added

- Timeline keeps the last successful generation's chain expanded by default — the latest content is always visible without opening collapsed branches
- "Expand all" / "Reset view" toggle in the Timeline header
- Prompt recall queue: the last two submitted directions (even ones whose generation failed) can be re-filled into the instruction box with the ▲/▼ navigation buttons — cycles with wraparound and shows a live "1/2 · 2/2" counter

## [1.0.3] - 2026-10-21

### Added

- Collapsible branches in the timeline tree — chevron toggle with a hidden-item count on every branch node; the active path and top-level branches stay open by default, side branches fold on demand

### Changed

- Timeline tree rendering flattened — indentation now caps at 2 levels and folds into a fixed 40px column, so long stories no longer drift diagonally into unreadable territory (a 30-deep chain previously pushed text ~638px right)
- Tree hierarchy drawn with file-tree style guide rails and elbow connectors that terminate correctly (last-child semantics) at any depth, including past the indent fold
- Tree tab body splits 70% timeline / 30% passages, each with its own scroll region (falls back to full height when there are no passages)

### Fixed

- Passages section growing over the timeline as passages accumulate, hiding branch controls — the timeline now keeps a guaranteed share of the panel

## [1.0.2] - 2026-08-10

### Fixed

- Netlify 404 on page refresh — added `_redirects` to serve `index.html` for all routes (SPA fallback)
- Stream timeout killing active generation — changed from hard 60s cap to 90s inactivity timeout (resets on each chunk)
- Data loss on timeout/error — partial responses are now saved to IndexedDB instead of being rolled back
- User direction lost on page refresh during generation — user message now persists to IndexedDB immediately
- Stream continuing after navigating away — component now aborts active streams on unmount
- Ghost user message when no API configured — early return now properly rolls back the user message

### Changed

- Timeline tree headings now show a concise extracted label (first meaningful phrase) instead of raw direction text

## [1.0.1] - 2026-08-10

### Added

- PWA install banner — prompts users to add Quill to their home screen

### Fixed

- Infinite reload loop on mobile caused by service worker `skipWaiting()` + `clients.claim()` triggering `controllerchange` → `location.reload()` cycle
- Service worker now waits for existing tabs to close before activating updates
- Removed automatic page reload on service worker controller change — updates show a toast instead
- Added Netlify `_headers` to prevent caching of `service-worker.js` and `manifest.json`
- Mobile viewport auto-zoom on input focus (iOS/Android) — added `maximum-scale=1` and `viewport-fit=cover`
- Layout glitching on mobile browsers with dynamic chrome — replaced `h-screen`/`min-h-screen` with `100dvh` across all full-screen containers
- InstructionPanel compact textarea height conflict causing layout thrashing
- Continuous scroll glitching — removed overly aggressive `overscroll-behavior: none` on html/body and `touch-action: manipulation` on all elements that were fighting browser native scroll
- Modal interaction issues — same root cause as scroll glitching
- FAB and bottom tab bar hidden behind home indicator on modern phones — added `env(safe-area-inset-bottom)` padding
- Modal height units updated from `vh` to `dvh` for consistent sizing on mobile

## [1.0.0] - 2026-08-03

### Added

- Full SvelteKit 2 rewrite (Svelte 5, TypeScript 6, Tailwind CSS v4)
- AI-assisted story generation with real-time streaming (SSE)
- Branching narrative (DAG) — fork, switch, and rewind timelines
- Message editing and deletion with descendant collection
- Context cards (5 types) — auto-extraction, auto-generation from premise
- Character reference images and AI style prompt generation
- Inline scene visualization per message
- Scenes visual timeline tab
- Comic creation — panel grid, speech bubbles, character sidebar, panel image generation
- Multi-provider LLM support (OpenRouter, NVIDIA NIM, LM Studio, Ollama, ComfyUI)
- Feature routing — assign providers to story, cards, prompts, image generation
- Automatic failover across text-capable endpoints
- Content sanitization and guardrail detection for gated APIs
- Uncensored rewrite pipeline (remote generate + local rewrite)
- QR code scanner for local server URLs
- Local model auto-discovery (Ollama, LM Studio)
- Connection status heartbeat (15s ping)
- Smart scrolling — auto-scrolls during streaming only when near bottom
- IndexedDB v3 schema — stories, settings, characters, comics stores
- Cascade delete — deleting a story removes associated characters and comics
- Story management — create, edit settings, delete, import/export JSON
- Export prose as plain text
- PWA — service worker, manifest, offline app shell
- Responsive mobile layout with bottom tab navigation
- Toast notification system (success/error/info)
- Dark-only theme with amber/gold primary palette
- QR scanner in API settings for local server URLs
- GitHub Actions deployment to GitHub Pages

### Removed

- Original docs/ HTML/CSS/JS app (fully superseded)
- Quill-Figma/ React export (reference only)
- wiki/ documentation (outdated)
