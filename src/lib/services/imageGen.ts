/* ══════════════════════════════════════════
   Quill — Image Generation Service
   Ported from docs/js/imageGen.js.
   Any OpenAI-compatible image API (NVIDIA NIM,
   ComfyUI) with feature-routing resolution.
   ══════════════════════════════════════════ */

import type { APIEntry } from '$lib/types';
import { getConfig, type AppConfig } from './db';
import * as llm from './llm';

export const NIM_MODELS: { id: string; name: string }[] = [
	{
		id: 'black-forest-labs/flux-3-image-klein',
		name: 'FLUX.3 Image Klein (Recommended)'
	},
	{ id: 'black-forest-labs/flux.2-klein-4b', name: 'FLUX.2 Klein 4B (Fast)' }
];

const DEFAULT_NIM_MODEL = NIM_MODELS[0].id;
const NIM_BASE = 'https://ai.api.nvidia.com/v1';
const NIM_BRIDGE_PORT = '8189';

/** Hosted endpoints that reached end-of-life or were removed from the NVIDIA API. */
const RETIRED_NIM_MODELS = new Set([
	'black-forest-labs/flux.1-dev',
	'black-forest-labs/flux.1-schnell',
	'black-forest-labs/flux.1-kontext-dev',
	'stabilityai/stable-diffusion-3.5-large',
	'qwen/qwen-image'
]);

// Hosted NIM image endpoints only accept these pixel dimensions.
const NIM_ALLOWED_DIMENSIONS = [768, 832, 896, 960, 1024, 1088, 1152, 1216, 1280, 1344];

export const NIM_ASPECT_RATIO_DIMENSIONS: Record<string, { width: number; height: number }> = {
	'3:4': { width: 960, height: 1280 },
	'4:5': { width: 768, height: 960 },
	'2:3': { width: 768, height: 1152 },
	'1:1': { width: 1024, height: 1024 },
	'4:3': { width: 1024, height: 768 },
	'3:2': { width: 1152, height: 768 },
	'16:9': { width: 1344, height: 768 }
};

function snapNimDimension(value: number | undefined, fallback: number): number {
	if (!value || !Number.isFinite(value)) return fallback;
	return NIM_ALLOWED_DIMENSIONS.reduce((best, candidate) =>
		Math.abs(candidate - value) < Math.abs(best - value) ? candidate : best
	);
}

export function getNimImageDimensions(opts: {
	aspectRatio?: string;
	width?: number;
	height?: number;
}): { width: number; height: number } {
	const ratio =
		NIM_ASPECT_RATIO_DIMENSIONS[opts.aspectRatio || '3:4'] ?? NIM_ASPECT_RATIO_DIMENSIONS['3:4'];
	return {
		width: snapNimDimension(opts.width, ratio.width),
		height: snapNimDimension(opts.height, ratio.height)
	};
}

// ── Entry Resolution ─────────────────────

/**
 * Get the image-capable entry for generation.
 */
export function getImageEntry(config: AppConfig): APIEntry | undefined {
	const entries = config.apiEntries || [];
	const routing = config.featureRouting || {};

	if (routing.image) {
		const routed = entries.find((e) => e.id === routing.image && e.capabilities?.image);
		if (routed) return routed;
	}

	return entries.find((e) => e.capabilities?.image);
}

// ── Generation ────────────────────────────

export interface GenerateImageOptions {
	prompt: string;
	negativePrompt?: string;
	/** Extra negative terms appended to the configured negative prompt. */
	extraNegativePrompt?: string;
	/** Aspect ratio such as "3:4", "1:1" or "16:9". Defaults to 3:4 for portraits. */
	aspectRatio?: string;
	/** Explicit pixel overrides (multiples of 8 recommended). */
	width?: number;
	height?: number;
	seed?: number;
	steps?: number;
	cfg?: number;
	/** CLIP skip as negative layer number (-2 = skip last layer, standard for anime SDXL). */
	clipSkip?: number;
	sampler?: string;
	scheduler?: string;
	/** Shared secret for a tunneled comfy-proxy.mjs (sent as X-Quill-Token). */
	authToken?: string;
	/** Optional per-character spatial regions for ComfyUI regional conditioning. */
	regions?: ImagePromptRegion[];
	signal?: AbortSignal;
}

export interface ImagePromptRegion {
	prompt: string;
	/** Normalised 0..1 frame coordinates (origin top-left). */
	x: number;
	y: number;
	width: number;
	height: number;
	strength?: number;
}

/**
 * 6 GB VRAM-friendly SDXL dimensions (multiples of 64, ~0.7-0.8 MP) keyed by
 * aspect ratio. Keeps panels sharp without exhausting an RTX 3050 6 GB.
 */
export const ASPECT_RATIO_DIMENSIONS: Record<string, { width: number; height: number }> = {
	'3:4': { width: 768, height: 1024 },
	'4:5': { width: 768, height: 960 },
	'2:3': { width: 704, height: 1056 },
	'1:1': { width: 896, height: 896 },
	'4:3': { width: 1024, height: 768 },
	'3:2': { width: 1056, height: 704 },
	'16:9': { width: 1024, height: 576 }
};

export const DEFAULT_NEGATIVE_PROMPT =
	'worst quality, low quality, worst detail, sketch, censor, bad anatomy, extra limbs, blurry, watermark, signature, logo, text, speech bubble, lettering, multiple panels, border, cropped';

export function getImageDimensions(opts: {
	aspectRatio?: string;
	width?: number;
	height?: number;
}): { width: number; height: number } {
	if (opts.width && opts.height) return { width: opts.width, height: opts.height };
	const dims = ASPECT_RATIO_DIMENSIONS[opts.aspectRatio || '3:4'] ?? ASPECT_RATIO_DIMENSIONS['3:4'];
	return { ...dims };
}

/**
 * Generate an image as a base64 PNG string.
 * Dispatches to the configured image provider (NIM or ComfyUI).
 */
export async function generateImage(options: GenerateImageOptions): Promise<string> {
	const config = await getConfig();
	const entry = getImageEntry(config);
	if (!entry) {
		throw new Error('No image-capable API configured. Add one in Settings → API Manager.');
	}

	if (entry.provider === 'nim') {
		// NIM has no regional conditioning, so fold per-character regions back
		// into the prompt as labelled prose to keep both designs described.
		const regions = (options.regions ?? []).filter((r) => r.prompt?.trim());
		const prompt = regions.length
			? [
					options.prompt,
					...regions.map((r) => {
						const side = r.x <= 0.34 ? 'left' : r.x >= 0.5 ? 'right' : 'center';
						return `Character on the ${side}: ${r.prompt.trim()}`;
					})
				].join('\n')
			: options.prompt;
		const requestedModel = entry.model?.trim() || DEFAULT_NIM_MODEL;
		const model = RETIRED_NIM_MODELS.has(requestedModel) ? DEFAULT_NIM_MODEL : requestedModel;
		if (model !== requestedModel) {
			console.warn(
				`[imageGen] NIM model "${requestedModel}" is retired; using "${model}" instead.`
			);
		}
		return generateNimImage(prompt, model, entry, options);
	}

	if (entry.provider === 'comfyui') {
		const effective: GenerateImageOptions = {
			steps: config.comfySteps ?? 25,
			cfg: config.comfyCfg ?? 7,
			clipSkip: config.comfyClipSkip ?? -2,
			negativePrompt: config.negativePrompt || undefined,
			...options
		};
		return generateComfyImage(
			effective,
			entry.model || '',
			entry.host || 'http://localhost:8188',
			entry.apiKey
		);
	}

	throw new Error(`Unknown image provider: ${entry.provider}`);
}

interface NimCandidate {
	url: string;
	viaBridge: boolean;
}

function nimBridgeBase(host: string | undefined): string | null {
	const trimmed = host?.trim().replace(/\/+$/, '');
	if (!trimmed) return null;
	return trimmed.endsWith('/nim') ? trimmed : `${trimmed}/nim`;
}

function buildNimCandidates(entry: APIEntry, model: string): NimCandidate[] {
	const path = `/genai/${model}`;
	const direct: NimCandidate = { url: `${NIM_BASE}${path}`, viaBridge: false };
	const defaultBridge = `http://localhost:${NIM_BRIDGE_PORT}/nim${path}`;
	const configured = nimBridgeBase(entry.host);
	const candidates: NimCandidate[] = [];

	if (configured) {
		candidates.push({ url: `${configured}${path}`, viaBridge: true });
	}
	candidates.push(direct);
	candidates.push({ url: defaultBridge, viaBridge: true });
	return candidates;
}

/** Hosted FLUX.3 caps prompts at 2000 characters; FLUX.2 allows 10000. */
function fitNimPrompt(prompt: string, model: string): string {
	const limit = /flux-3/i.test(model) ? 2000 : 10000;
	if (prompt.length <= limit) return prompt;
	const clipped = prompt.slice(0, limit - 1);
	const lastBreak = Math.max(
		clipped.lastIndexOf('\n'),
		clipped.lastIndexOf('. '),
		clipped.lastIndexOf(' ')
	);
	return `${(lastBreak > limit * 0.5 ? clipped.slice(0, lastBreak) : clipped).trimEnd()}…`;
}

async function generateNimImage(
	prompt: string,
	model: string,
	entry: APIEntry,
	options: GenerateImageOptions
): Promise<string> {
	const { width, height } = getNimImageDimensions(options);
	const payload: Record<string, unknown> = {
		prompt: fitNimPrompt(prompt, model),
		width,
		height,
		steps: options.steps ?? 4
	};

	let response: Response | null = null;
	let lastError: unknown = null;
	for (const candidate of buildNimCandidates(entry, model)) {
		const headers: Record<string, string> = {
			'Content-Type': 'application/json',
			Accept: 'application/json',
			Authorization: `Bearer ${entry.apiKey}`
		};
		if (candidate.viaBridge && entry.bridgeToken) {
			headers['X-Quill-Token'] = entry.bridgeToken;
		}
		try {
			response = await fetch(candidate.url, {
				method: 'POST',
				headers,
				signal: options.signal,
				body: JSON.stringify(payload)
			});
			break;
		} catch (err) {
			if ((err as Error)?.name === 'AbortError') throw err;
			lastError = err;
		}
	}

	if (!response) {
		const detail = lastError instanceof Error && lastError.message ? ` (${lastError.message})` : '';
		throw new Error(
			`NVIDIA NIM blocked the browser request (CORS/network error)${detail}. Start the local bridge with \`node comfy-proxy.mjs\` (port ${NIM_BRIDGE_PORT}) or set a Bridge URL in Settings → API Manager → NVIDIA NIM.`
		);
	}

	if (!response.ok) {
		const text = await response.text().catch(() => 'Unknown error');
		if (response.status === 410) {
			throw new Error(
				`NVIDIA NIM model "${model}" is no longer available (HTTP 410). Choose a current model such as ${DEFAULT_NIM_MODEL}.`
			);
		}
		throw new Error(`NIM API error (${response.status}): ${text}`);
	}

	let data: { artifacts?: Array<{ base64?: string; finishReason?: string }> };
	try {
		data = await response.json();
	} catch {
		throw new Error('NVIDIA NIM returned an invalid response');
	}

	const artifact = data.artifacts?.[0];
	const finishReason = artifact?.finishReason;
	if (finishReason && finishReason !== 'SUCCESS') {
		const reason =
			finishReason === 'CONTENT_FILTERED'
				? 'NVIDIA NIM rejected the prompt with its content filter (finishReason: CONTENT_FILTERED). This hosted API filters romantic/NSFW prompts; try rewording, pick another model, or use ComfyUI for unfiltered scenes.'
				: `NVIDIA NIM image generation failed (finishReason: ${finishReason})`;
		throw new Error(reason);
	}
	const b64 = artifact?.base64;
	if (!b64) {
		throw new Error(
			`No image returned from NIM${finishReason ? ` (finishReason: ${finishReason})` : ''}. Try again, pick another model, or use ComfyUI.`
		);
	}
	return b64;
}

// ── ComfyUI ───────────────────────────────

const COMFY_BRIDGE_PORT = '8189';
const comfyRouteCache = new Map<string, string>();

function normalizeComfyHost(baseUrl: string): string {
	return (baseUrl || 'http://localhost:8188').replace(/\/+$/, '');
}

function isLoopbackHost(hostname: string): boolean {
	return (
		hostname === 'localhost' ||
		hostname === '127.0.0.1' ||
		hostname === '::1' ||
		hostname === '[::1]'
	);
}

/**
 * ComfyUI rejects cross-origin browser requests whose Host/Origin ports differ
 * (and blocks cross-site fetches entirely). When talking to a direct localhost:8188
 * address we transparently fall back to the optional local bridge on port 8189.
 */
function comfyCandidates(baseUrl: string): string[] {
	const normalized = normalizeComfyHost(baseUrl);
	const candidates = [normalized];
	try {
		const url = new URL(normalized);
		if (isLoopbackHost(url.hostname) && url.port === '8188') {
			const bridge = new URL(url);
			bridge.port = COMFY_BRIDGE_PORT;
			candidates.push(bridge.toString().replace(/\/+$/, ''));
		}
	} catch {
		// Not a URL; use as-is.
	}
	return candidates;
}

async function comfyFetch(
	baseUrl: string,
	path: string,
	init: RequestInit = {},
	authToken?: string
): Promise<{ response: Response; base: string }> {
	const normalized = normalizeComfyHost(baseUrl);
	const cached = comfyRouteCache.get(normalized);
	const all = comfyCandidates(normalized);
	const candidates = cached ? [cached, ...all.filter((c) => c !== cached)] : all;
	const headers = new Headers(init.headers);
	if (authToken) headers.set('X-Quill-Token', authToken);
	let lastError: unknown = null;
	let saw403 = false;

	for (const base of candidates) {
		try {
			const response = await fetch(`${base}${path}`, { ...init, headers });
			if (response.status === 403) {
				saw403 = true;
				continue;
			}
			comfyRouteCache.set(normalized, base);
			return { response, base };
		} catch (err) {
			if ((err as Error)?.name === 'AbortError') throw err;
			lastError = err;
		}
	}

	if (saw403 || (candidates.length > 1 && lastError instanceof TypeError)) {
		throw new Error(
			'ComfyUI blocked the browser request (CORS/origin 403). Start the local bridge with `node comfy-proxy.mjs` (port 8189), set the ComfyUI host to http://localhost:8189, or launch ComfyUI with `--enable-cors-header "*"`.'
		);
	}
	const detail = lastError instanceof Error ? lastError.message : '';
	throw new Error(
		`Cannot reach ComfyUI at ${normalized}${detail ? ` (${detail})` : ''}. Make sure ComfyUI is running.`
	);
}

/** List checkpoint filenames installed in ComfyUI. */
export async function discoverComfyCheckpoints(
	baseUrl: string,
	signal?: AbortSignal,
	authToken?: string
): Promise<string[]> {
	if (!baseUrl) return [];
	try {
		const { response } = await comfyFetch(baseUrl, '/models/checkpoints', { signal }, authToken);
		if (response.ok) {
			const data = await response.json();
			if (Array.isArray(data)) {
				return data.filter((x): x is string => typeof x === 'string');
			}
		}
	} catch (err) {
		if ((err as Error)?.name === 'AbortError') throw err;
		// Fall through to object_info below.
	}

	const { response } = await comfyFetch(
		baseUrl,
		'/object_info/CheckpointLoaderSimple',
		{ signal },
		authToken
	);
	if (!response.ok) {
		throw new Error(`ComfyUI returned ${response.status} while listing checkpoints`);
	}
	const data = await response.json();
	const choices = data?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
	return Array.isArray(choices) ? choices.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * SDXL's CLIP tokenizer caps each CLIPTextEncode at 77 tokens (~55 words).
 * Splitting long director prompts into chunks and joining them with
 * ConditioningConcat keeps composition anchors and craft details from being
 * silently truncated.
 */
function splitPromptChunks(text: string, maxWords = 55): string[] {
	const clean = text.trim().replace(/\s+/g, ' ');
	if (!clean) return [''];
	const words = clean.split(' ');
	const chunks: string[] = [];

	// Prefer splitting on comma boundaries so booru tag phrases are not cut in
	// half. Pack consecutive tags into chunks under the word budget.
	if (clean.includes(',')) {
		let current: string[] = [];
		let currentWords = 0;
		const flush = () => {
			if (current.length) {
				chunks.push(current.join(', '));
				current = [];
				currentWords = 0;
			}
		};
		for (const rawPart of clean.split(',')) {
			const part = rawPart.trim();
			if (!part) continue;
			const partWords = part.split(' ').length;
			if (partWords > maxWords) {
				flush();
				for (let i = 0; i < partWords; i += maxWords) {
					const slice = part
						.split(' ')
						.slice(i, i + maxWords)
						.join(' ');
					if (slice) chunks.push(slice);
				}
				continue;
			}
			if (currentWords + partWords > maxWords) flush();
			current.push(part);
			currentWords += partWords;
		}
		flush();
		if (chunks.length) return chunks;
	}

	for (let i = 0; i < words.length; i += maxWords) {
		chunks.push(words.slice(i, i + maxWords).join(' '));
	}
	return chunks;
}

interface ComfyNode {
	class_type: string;
	inputs: Record<string, unknown>;
}

function addConditioningChunks(
	workflow: Record<string, ComfyNode>,
	chunks: string[],
	clipRef: [string, number],
	nextId: () => string
): [string, number] {
	const encoders: string[] = [];
	for (const chunk of chunks) {
		const id = nextId();
		workflow[id] = {
			class_type: 'CLIPTextEncode',
			inputs: { text: chunk, clip: clipRef }
		};
		encoders.push(id);
	}
	let last = encoders[0];
	for (let i = 1; i < encoders.length; i++) {
		const id = nextId();
		workflow[id] = {
			class_type: 'ConditioningConcat',
			inputs: {
				conditioning_to: [last, 0],
				conditioning_from: [encoders[i], 0]
			}
		};
		last = id;
	}
	return [last, 0];
}

function buildComfyWorkflow(options: GenerateImageOptions, model: string) {
	const { width, height } = getImageDimensions(options);
	const clipNode = options.clipSkip && options.clipSkip < -1 ? '10' : '4';
	const clipRef: [string, number] = [clipNode, clipNode === '10' ? 0 : 1];
	const negative = [
		options.negativePrompt?.trim() || DEFAULT_NEGATIVE_PROMPT,
		options.extraNegativePrompt?.trim()
	]
		.filter(Boolean)
		.join(', ');

	const workflow: Record<string, ComfyNode> = {
		3: {
			class_type: 'KSampler',
			inputs: {
				seed: options.seed ?? Math.floor(Math.random() * 2 ** 32),
				steps: options.steps ?? 25,
				cfg: options.cfg ?? 7.0,
				sampler_name: options.sampler || 'euler',
				scheduler: options.scheduler || 'normal',
				denoise: 1.0,
				model: ['4', 0],
				positive: ['20', 0],
				negative: ['40', 0],
				latent_image: ['5', 0]
			}
		},
		4: {
			class_type: 'CheckpointLoaderSimple',
			inputs: {
				ckpt_name: model
			}
		},
		5: {
			class_type: 'EmptyLatentImage',
			inputs: {
				width,
				height,
				batch_size: 1
			}
		},
		8: {
			class_type: 'VAEDecode',
			inputs: {
				samples: ['3', 0],
				vae: ['4', 2]
			}
		},
		9: {
			class_type: 'SaveImage',
			inputs: {
				filename_prefix: 'quill',
				images: ['8', 0]
			}
		},
		...(clipNode === '10'
			? {
					10: {
						class_type: 'CLIPSetLastLayer',
						inputs: {
							clip: ['4', 1],
							stop_at_clip_layer: options.clipSkip ?? -2
						}
					}
				}
			: {})
	};

	let nextNodeId = 20;
	const allocId = () => String(nextNodeId++);
	let positive = addConditioningChunks(
		workflow,
		splitPromptChunks(options.prompt),
		clipRef,
		allocId
	);

	// Regional conditioning: each character is encoded in its own prompt and
	// restricted to a frame region, then combined with the global scene
	// conditioning. This prevents hair/eye/outfit tags bleeding between people.
	for (const region of options.regions ?? []) {
		if (!region.prompt?.trim() || region.width <= 0 || region.height <= 0) continue;
		const regionConditioning = addConditioningChunks(
			workflow,
			splitPromptChunks(region.prompt),
			clipRef,
			allocId
		);
		const areaId = allocId();
		workflow[areaId] = {
			class_type: 'ConditioningSetAreaPercentage',
			inputs: {
				conditioning: regionConditioning,
				width: Math.min(1, Math.max(0, region.width)),
				height: Math.min(1, Math.max(0, region.height)),
				x: Math.min(1, Math.max(0, region.x)),
				y: Math.min(1, Math.max(0, region.y)),
				strength: region.strength ?? 1.0
			}
		};
		const combineId = allocId();
		workflow[combineId] = {
			class_type: 'ConditioningCombine',
			inputs: {
				conditioning_1: positive,
				conditioning_2: [areaId, 0]
			}
		};
		positive = [combineId, 0];
	}

	workflow['3'].inputs.positive = positive;
	workflow['3'].inputs.negative = addConditioningChunks(
		workflow,
		splitPromptChunks(negative),
		clipRef,
		allocId
	);
	return workflow;
}

function formatComfySubmitError(status: number, body: string): string {
	try {
		const parsed = JSON.parse(body) as {
			error?: { message?: string; details?: string };
			node_errors?: Record<
				string,
				{
					class_type?: string;
					errors?: Array<{
						message?: string;
						details?: string;
						extra_info?: {
							received_value?: unknown;
							input_name?: string;
							input_config?: unknown;
						};
					}>;
				}
			>;
		};
		const parts: string[] = [];
		if (parsed.error?.message) parts.push(parsed.error.message);
		if (parsed.error?.details) parts.push(parsed.error.details);

		for (const [nodeId, node] of Object.entries(parsed.node_errors ?? {})) {
			for (const err of node.errors ?? []) {
				const field = err.extra_info?.input_name;
				const received = err.extra_info?.received_value;
				let detail = err.details || err.message || 'validation failed';
				if (field && received !== undefined) {
					detail = `${field} = "${String(received)}": ${detail}`;
				}
				parts.push(`${node.class_type || `Node ${nodeId}`}: ${detail}`);

				if (field === 'ckpt_name') {
					const cfg = err.extra_info?.input_config;
					const choices = Array.isArray(cfg) ? cfg[0] : undefined;
					if (Array.isArray(choices)) {
						parts.push(
							choices.length
								? `Available checkpoints: ${choices.join(', ')}`
								: 'No checkpoints installed in ComfyUI — add a model to ComfyUI/models/checkpoints first.'
						);
					}
				}
			}
		}
		if (parts.length) return parts.join(' — ');
	} catch {
		// Not JSON; use raw body.
	}
	return body.trim() || `HTTP ${status}`;
}

function formatComfyHistoryError(status: unknown): string {
	if (!status || typeof status !== 'object') return 'unknown error';
	const messages: string[] = [];
	const messagesList = (status as { messages?: unknown[][] }).messages ?? [];
	for (const item of messagesList) {
		if (Array.isArray(item) && item[0] === 'execution_error') {
			const data = item[1] as
				{ exception_message?: string; node_type?: string; node_id?: string } | undefined;
			if (data?.exception_message) {
				messages.push(
					`${data.node_type ?? `node ${data.node_id ?? '?'}`}: ${data.exception_message.trim()}`
				);
			}
		}
	}
	return messages.join('; ') || 'unknown error';
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DOMException('Aborted', 'AbortError'));
			return;
		}
		const onAbort = () => {
			clearTimeout(timer);
			reject(new DOMException('Aborted', 'AbortError'));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

async function generateComfyImage(
	options: GenerateImageOptions,
	model: string,
	baseUrl: string,
	authToken?: string
): Promise<string> {
	const signal = options.signal;
	const token = authToken || options.authToken;
	if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

	let ckpt = model.trim();
	if (!ckpt) {
		let checkpoints: string[] = [];
		try {
			checkpoints = await discoverComfyCheckpoints(baseUrl, signal, token);
		} catch (err) {
			if ((err as Error)?.name === 'AbortError') throw err;
		}
		if (checkpoints.length === 0) {
			throw new Error(
				'No checkpoint selected for ComfyUI and none are installed. Add a model file to ComfyUI/models/checkpoints, then pick it in Settings → API Manager.'
			);
		}
		ckpt = checkpoints[0];
	}

	const workflow = buildComfyWorkflow(options, ckpt);
	const { response: submitResp } = await comfyFetch(
		baseUrl,
		'/prompt',
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			signal,
			body: JSON.stringify({
				prompt: workflow,
				client_id: `quill-${Math.random().toString(36).slice(2)}`
			})
		},
		token
	);
	if (!submitResp.ok) {
		const text = await submitResp.text().catch(() => '');
		throw new Error(
			`ComfyUI submit error (${submitResp.status}): ${formatComfySubmitError(submitResp.status, text)}`
		);
	}
	const payload = await submitResp.json();
	const promptId: string | undefined = payload.prompt_id;
	if (!promptId) throw new Error('No prompt_id returned from ComfyUI');

	const startTime = Date.now();
	const timeout = 240_000;
	while (Date.now() - startTime < timeout) {
		if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
		await sleep(1000, signal);

		const { response: historyResp, base } = await comfyFetch(
			baseUrl,
			`/history/${promptId}`,
			{ signal },
			token
		);
		if (!historyResp.ok) continue;
		const history = await historyResp.json();
		const entry = history[promptId];
		if (!entry) continue;

		if (entry.status?.status_str === 'error') {
			throw new Error(`ComfyUI execution failed: ${formatComfyHistoryError(entry.status)}`);
		}
		if (!entry.outputs) continue;

		for (const nodeId of Object.keys(entry.outputs)) {
			const nodeOutput = entry.outputs[nodeId];
			if (nodeOutput.images && nodeOutput.images.length > 0) {
				const img = nodeOutput.images[0];
				const { response: imgResp } = await comfyFetch(
					base,
					`/view?filename=${encodeURIComponent(img.filename)}&subfolder=${encodeURIComponent(img.subfolder || '')}&type=${encodeURIComponent(img.type || 'output')}`,
					{ signal },
					token
				);
				if (!imgResp.ok) {
					throw new Error(`Failed to fetch generated image (${imgResp.status})`);
				}
				const blob = await imgResp.blob();
				return await blobToBase64(blob);
			}
		}
	}
	throw new Error('ComfyUI generation timed out (240s)');
}

function blobToBase64(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			const base64 = (reader.result as string).split(',')[1];
			resolve(base64);
		};
		reader.onerror = reject;
		reader.readAsDataURL(blob);
	});
}

// ── Style Prompt Generation ───────────────

export interface StylePromptOptions {
	name?: string;
	description?: string;
	referenceImage?: string | null;
}

/**
 * Ask a text LLM to write a visual character-design prompt
 * from a description and optional reference image.
 */
export async function generateCharacterStylePrompt(opts: StylePromptOptions): Promise<string> {
	const config = await getConfig();
	const entry = llm.getPromptEntry(config) || llm.getTextEntry(config);
	if (!entry) {
		throw new Error('No text-capable API configured. Add one in Settings → API Manager.');
	}

	const hasRef = !!opts.referenceImage?.startsWith('data:image/');
	const systemContent = hasRef
		? 'You are an expert anime/manhwa character designer and Danbooru tagger. Analyze the attached reference image carefully and extract the character’s exact, reusable visual design. Return ONLY one compact comma-separated line of lowercase Danbooru-style booru tags — no sentences, no labels, no markdown. Include: subject type (1girl/1boy), hair color, length and style, eye color and shape, skin tone, body build, outfit pieces with colors, accessories, and distinctive marks. Do NOT include background, pose, lighting or mood unless they define the character itself.'
		: 'You are an expert anime/manhwa character designer and Danbooru tagger. Convert the description into one compact comma-separated line of lowercase Danbooru-style booru tags — no sentences, no labels, no markdown. Include: subject type (1girl/1boy), hair color, length and style, eye color and shape, skin tone, body build, outfit pieces with colors, accessories, and distinctive marks.';
	const userText = `Extract the reusable character design tags for an anime/manhwa image generator from ${
		hasRef ? 'this description and the attached reference image' : 'this description'
	}. Keep the tags consistent across comic panels. Output booru tags only, comma-separated, under 60 tags.\n\nName: ${opts.name || 'A character'}\nDescription: ${opts.description || (hasRef ? 'A character based on the reference image' : '')}`;

	const messages: llm.ChatMessage[] = [
		{ role: 'system', content: systemContent },
		{
			role: 'user',
			content: hasRef
				? [
						{ type: 'text', text: userText },
						{ type: 'image_url', image_url: { url: opts.referenceImage } }
					]
				: userText
		}
	];
	// Generous budget: free reasoning models may spend several hundred tokens
	// on hidden reasoning before emitting the tag line.
	const options: llm.ChatOptions = {
		maxTokens: 1200,
		temperature: 0.35,
		...(entry.provider === 'openrouter' ? { reasoning: { max_tokens: 256 } } : {})
	};

	let content: string;
	try {
		content = await llm.chatWithEntry(entry, messages, options);
	} catch (err) {
		// Vision-capable model required, or the image was rejected — fall back to text.
		if (hasRef && /400|403|404|image|vision|unsupported|multimodal/i.test((err as Error).message)) {
			content = await llm.chatWithEntry(
				entry,
				[
					{
						role: 'system',
						content:
							'You are an expert anime/manhwa character designer and Danbooru tagger. Convert the description into one compact comma-separated line of lowercase Danbooru-style booru tags — no sentences, no labels, no markdown.'
					},
					{
						role: 'user',
						content: userText.replace(
							' from this description and the attached reference image',
							' from this description'
						)
					}
				],
				options
			);
		} else {
			throw err;
		}
	}

	return content
		.replace(/```(?:text|tags)?/gi, '')
		.replace(/```/g, '')
		.replace(/^\s*(?:tags|booru tags|design)\s*:\s*/i, '')
		.replace(/[\r\n]+/g, ', ')
		.replace(/^["']|["']$/g, '')
		.replace(/\s*,\s*/g, ', ')
		.trim();
}
