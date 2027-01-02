# Quill

An AI-powered fanfic co-writing studio. You direct the story, the AI writes the prose.

## Features

- **AI story generation** — streaming, multi-provider (OpenRouter, NVIDIA NIM, LM Studio, Ollama, ComfyUI)
- **Branching narratives** — fork timelines from any message, switch between branches, rewind
- **Context cards** — character, relationship, plot, world, arc tracking with auto-extraction
- **Comic creation** — vertical scroll panel grid with captions, speech bubbles, per-panel aspect ratios, and image generation
- **Scene → comic panels** — pick a story passage (or paste a scene) and break it into a few ordered sub-panels with dialogue, captions and visual prompts; compose them into a manhwa-style **page layout** (hero + two, 2×2 grid, tall-left asymmetric, triptych, webtoon flow, etc.) or standalone vertical panels. Includes a manhwa / manga / western comic director layer with explicit shot/composition anchors to prevent random crops, and supports explicit scenes end-to-end
- **Character reference images** — reference images on character cards are sent to vision-capable planning models and feed the visual style prompt injected into every panel
- **Scene visualization** — generate images for any passage using NVIDIA NIM or ComfyUI
- **Content sanitization** — gated API support with uncensored rewrite pipeline
- **PWA** — installable, offline-capable

## Getting Started

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

## LLM Setup

Quill needs an OpenAI-compatible API. Options:

1. **Local** — Run [Ollama](https://ollama.ai) or [LM Studio](https://lmstudio.ai), then use the `start-llm.sh` script to start the server and optionally expose it via Cloudflare tunnel:

   ```bash
   ./start-llm.sh
   ```

2. **Cloud** — Add an OpenRouter or NVIDIA NIM connection in Settings → API Manager.

## Local CORS Bridge (ComfyUI + NVIDIA NIM)

Quill talks to image providers directly from your browser. ComfyUI rejects cross-origin requests by default, and NVIDIA's hosted NIM API sends no CORS headers at all, so a tiny local bridge is included:

```bash
node comfy-proxy.mjs
# or: npm run comfy-proxy
```

This listens on `http://localhost:8189` and proxies:

- `/…` → ComfyUI on `http://127.0.0.1:8188` (override with `COMFY_URL`)
- `/nim/…` → NVIDIA NIM on `https://ai.api.nvidia.com/v1` (override with `NIM_URL`)

Other options: `PORT`, `HOST`, `ALLOWED_HOSTS`, and `COMFY_BRIDGE_TOKEN`.

**ComfyUI:** in **Settings → API Manager → Add → ComfyUI**, set Host `localhost`, Port `8189`, and pick one of your installed checkpoints. If you already launched ComfyUI with `--enable-cors-header "*"`, you can use port `8188` directly; Quill also tries the bridge automatically when a direct `localhost:8188` request is blocked.

**NVIDIA NIM:** in **Settings → API Manager → Add → NVIDIA NIM**, paste your `nvapi-…` key and choose a current image model (e.g. `black-forest-labs/flux-3-image-klein` or `black-forest-labs/flux.2-klein-4b`). Quill automatically retries through `http://localhost:8189/nim` when the direct browser request is blocked by CORS. Leave **Bridge URL** blank for local use on the same machine, or set it to a tunnel URL for phone/PWA access. The retired `flux.1-dev` / `flux.1-schnell` endpoints are mapped to the current default model.

## ComfyUI Setup (Comic Panels)

You need at least one checkpoint in ComfyUI's `models/checkpoints` folder. Checkpoint discovery will list what's installed.

### Recommended checkpoints for anime / manhwa comics on 6 GB VRAM

Download `.safetensors` from [CivitAI](https://civitai.com) or Hugging Face and drop it into `/home/jeffin/ComfyUI-Shared/models/checkpoints` (restart ComfyUI Desktop afterwards):

| Model | Why | Notes |
| --- | --- | --- |
| **WAI-illustrious-SDXL** (v17+) | Best single-file starting point: strong anime/manhwa look, character recognition, NSFW via Danbooru rating tags, integrated VAE | ~6.8 GB; Illustrious ecosystem LoRAs |
| **NoobAI-XL** (v-pred or eps) | Deepest character knowledge and prompt adherence, trained on Danbooru + e621 (uncensored) | ~6.5 GB; v-pred works with Quill's Euler sampler; non-commercial licence |
| **Animagine XL 4.0 Opt / Opt Clear** | Cleanest modern anime out of the box, needs less tag engineering | ~6.5 GB; smaller character/LoRA library |
| **Pony Diffusion V6 XL** | Huge LoRA library, broad cartoon/furry coverage, explicit `rating_explicit` tag | ~6.9 GB + external VAE; uses `score_9, score_8_up, score_7_up` prompting |
| **Anything V5** (SD 1.5) | Fast, comfortable fallback if SDXL is too slow/OOM on 6 GB | ~2 GB, 512–768px, huge LoRA library |

The built-in sampler defaults (**Steps 25, CFG 7, Clip skip -2, Euler/normal**, ~768×1024 portraits) suit Illustrious / NoobAI / Pony checkpoints and keep memory use in check on an RTX 3050 6 GB. You can tune steps, CFG, clip skip and the negative prompt anytime in **Settings → API Manager → Defaults**. If a checkpoint runs out of memory, launch ComfyUI with `--lowvram` or `--medvram`, or pick an SD 1.5 model.

**Prompt format** — Booru-trained checkpoints respond best to comma-separated Danbooru tags. With **Comic prompt format** set to `booru` (default), the comic planner produces editable per-panel tags (plus `placements` for two-character blocking), and Quill combines them with shot/craft tags, splits long prompts into CLIP-sized chunks, and applies per-character regional conditioning in ComfyUI so designs do not bleed together. Character cards can also extract compact design tags from a reference image via a vision-capable model. Switch to `prose` if you use a natural-language image model instead.

### Using comic generation from your phone

Your phone cannot reach `localhost`, and an HTTPS PWA cannot call plain `http://<LAN-IP>:8189` (mixed content), so expose the **bridge over HTTPS** rather than raw ComfyUI:

1. **Private tailnet (recommended)** — install [Tailscale](https://tailscale.com) on the desktop and phone, then on the desktop run `tailscale serve --bg 8189`. In Quill's ComfyUI connection, paste the full `https://<host>.<tailnet>.ts.net` URL into the Host field (leave Port blank).
2. **Public quick tunnel** — run `cloudflared tunnel --url http://localhost:8189` and paste the generated `https://<name>.trycloudflare.com` URL into Host. Because this URL is public, protect the bridge with a token:

   ```bash
   COMFY_BRIDGE_TOKEN='a-long-random-secret' node comfy-proxy.mjs
   ```

   and enter the same secret in the ComfyUI connection's **Bridge token** field.

Restart the bridge whenever you change `COMFY_BRIDGE_TOKEN`.

For explicit panels, image prompts are sent straight to your local ComfyUI model without filtering. *Script planning* (breaking a scene into panels) uses whichever text model is routed for **Prompts & Comic Script** — OpenRouter, LM Studio, Ollama, etc.; there is no local-only requirement. If the chosen model refuses, Quill falls back to a configured local text model when one is available.

**Direction craft:** the **Direction** selector in the scene modal defaults to *Manhwa / Webtoon* and applies a built-in artist/director prompt (varied shot grammar, blocking/eyelines, character-consistency anchors, movement continuity, ink/cel-shading craft, and adult manhwa framing for sensual/explicit scenes). *Manga* and *Western comic* presets are also available.

**Page layouts & framing anchors:** **Page format** defaults to *Manhwa page*, where the planner picks a sub-panel arrangement suited to the panel count and assigns each sub-panel a `shotType`, `composition`, and `mustShow` list. Those anchors are injected into the final ComfyUI prompt and paired with anti-crop negative terms so a whole beat doesn't collapse into a random isolated eye or hand. Each sub-panel is generated individually and arranged in the browser with comic gutters. Planning also applies Comfy's `comfy-director` principles: a causality test between cuts and verbatim character/wardrobe/lighting continuity lines in every sub-panel prompt. **Tip (hero still first):** choose *Plan only*, generate just the first sub-panel with 🎨 to approve the character look, then use *Illustrate all* for the rest — avoids re-rendering the whole page if the design is off.

**Reference images:** character card reference images are passed to vision-capable planning models (with a text-only fallback) and used when generating each character's reusable `stylePrompt`. ComfyUI generation itself is text-conditioned for now; direct image conditioning (IP-Adapter / PuLID / ControlNet) would require installing those custom nodes and models in ComfyUI.

## Build

```bash
npm run build
npm run preview
```

## Deployment

Push to `main` to deploy to GitHub Pages via GitHub Actions. The workflow builds the static site and deploys it to `https://<username>.github.io/Quill/`.

## Tech Stack

- [SvelteKit 2](https://kit.svelte.dev) + [Svelte 5](https://svelte.dev)
- [Tailwind CSS v4](https://tailwindcss.com)
- [TypeScript 6](https://www.typescriptlang.org)
- [Lucide Icons](https://lucide.dev)
- IndexedDB for local storage

## License

MIT
