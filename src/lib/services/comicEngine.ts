/* ══════════════════════════════════════════
   Quill — Comic Panel Planning
   Turns a chosen story scene into a short,
   ordered set of comic panels with dialogue,
   captions and visual prompts. Explicit source
   material is preserved without euphemisms;
   image prompts go straight to the configured
   image backend (ComfyUI / NIM) untouched.
   ══════════════════════════════════════════ */

import type { AppConfig, PanelPlacement, PanelPosition } from './db';
import { getConfig } from './db';
import * as llm from './llm';
import * as sanitize from './sanitize';
import { repairJson } from './cardEngine';
import {
	antiCropNegative,
	buildBooruCraftTags,
	buildDirectorNotes,
	buildImageCraftSuffix,
	buildLayoutNotes,
	DIRECTION_OPTIONS,
	getLayoutCellAspectRatio,
	getPageLayout,
	layoutsForCount,
	normalizeBooruTags,
	PAGE_LAYOUTS,
	sceneToBooruTags,
	shotTypeToBooruTags,
	type ComicDirection
} from './comicCraft';

export type { ComicDirection };
export {
	DIRECTION_OPTIONS,
	PAGE_LAYOUTS,
	layoutsForCount,
	getLayoutCellAspectRatio,
	getPageLayout,
	antiCropNegative,
	normalizeBooruTags,
	sceneToBooruTags,
	shotTypeToBooruTags
};

export type ComicContentMode = 'faithful' | 'suggestive' | 'explicit';

export const PANEL_ASPECT_RATIOS = ['3:4', '4:5', '2:3', '1:1', '4:3', '3:2', '16:9'] as const;

export interface ComicCharacterRef {
	id: string;
	name: string;
	stylePrompt?: string;
	referenceImage?: string;
	description?: string;
}

export interface PlanComicPanelsOptions {
	sceneText: string;
	panelCount?: number;
	artStyle?: string;
	contentMode?: ComicContentMode;
	/** Comic directing style (manhwa / manga / western). Defaults to manhwa. */
	directionStyle?: ComicDirection;
	/** "manhwa-page" composes sub-panels in a page layout; "single" makes standalone panels. */
	layoutMode?: 'manhwa-page' | 'single';
	direction?: string;
	storyTitle?: string;
	storyTone?: string;
	characters?: ComicCharacterRef[];
}

export interface PlannedPanel {
	sceneDescription: string;
	dialogue: string;
	caption: string;
	shotType: string;
	composition: string;
	mustShow: string[];
	placements: PanelPlacement[];
	tags: string[];
	prompt: string;
	aspectRatio: string;
	characterIds: string[];
}

export interface PlannedScene {
	layout: string;
	panels: PlannedPanel[];
}

const REFUSAL_MESSAGE =
	'The comic planning model refused this scene. Try another model for "Prompts & Comic Script" in Settings → API Manager, toggle "Sanitize request", or add panels manually and generate their images directly with ComfyUI.';

const CONTENT_GUIDANCE: Record<ComicContentMode, string> = {
	faithful:
		'Adapt the source scene faithfully. If the scene contains adult, sensual or explicit material, preserve it directly in the panel descriptions and image prompts — no fading to black, euphemisms, or softening.',
	suggestive:
		'Frame the scene with sensual, teasing tension. Keep nudity and sexual content suggestive rather than graphic.',
	explicit:
		'This is an uncensored adult comic adaptation. Describe nudity, bodies, sexual activity, and sexual detail directly and vividly in the panel descriptions and image prompts whenever the scene calls for it. Never censor, blur, euphemize, or fade to black.'
};

function clampCount(value: number | undefined): number {
	if (!value || !Number.isFinite(value)) return 3;
	return Math.max(1, Math.min(8, Math.round(value)));
}

function buildPlanMessages(
	opts: PlanComicPanelsOptions,
	count: number,
	includeRefs: boolean,
	booruTags: string = ''
): llm.ChatMessage[] {
	const characters = opts.characters ?? [];
	const directionStyle = opts.directionStyle ?? 'manhwa';
	const contentMode = opts.contentMode ?? 'faithful';
	const characterBlock = characters.length
		? characters
				.map((c) => {
					const details = [
						c.description ? `Description: ${c.description}` : '',
						c.stylePrompt ? `Visual: ${c.stylePrompt}` : '',
						includeRefs && c.referenceImage?.startsWith('data:image/') ? 'Reference image attached.' : ''
					]
						.filter(Boolean)
						.join(' | ');
					return `- ${c.name} (id: ${c.id})${details ? `: ${details}` : ''}`;
				})
				.join('\n')
		: '(no character cards listed — infer from the scene)';

	const allowedLayouts =
		opts.layoutMode === 'single'
			? [getPageLayout('single')!]
			: layoutsForCount(count);
	const chosenLayout =
		allowedLayouts.length === 1
			? allowedLayouts[0]
			: allowedLayouts.find((l) => l.id === 'hero-and-two') ?? allowedLayouts[0];

	const system = `You are a published ${directionStyle} artist and comic director adapting a prose scene into a sequence of comic sub-panels on a page.
Return ONLY a valid JSON object in this exact shape:
{"layout":"${chosenLayout.id}","panels":[{"sceneDescription":"...","shotType":"...","composition":"...","mustShow":["..."],"placements":[{"character":"...","position":"left"}],"tags":["..."],"caption":"...","dialogue":"...","prompt":"...","aspectRatio":"3:4","characters":["..."]}]}

${buildDirectorNotes(directionStyle, contentMode)}

${buildLayoutNotes(chosenLayout, count)}
Allowed "layout" values for ${count} panels: ${allowedLayouts.map((l) => `"${l.id}"`).join(', ')}.

Rules:
- Produce exactly ${count} panel${count === 1 ? '' : 's'} in chronological reading order, staying faithful to the source scene. Do not invent new subplots.
- "shotType" is a short camera/framing label (e.g. "establishing wide", "medium two-shot", "low-angle hero shot", "over-the-shoulder", "facial close-up", "detail insert"). Vary shot types across panels; use "detail insert" ONLY when a deliberate close detail is genuinely the beat.
- "composition" states exactly what is inside the frame: who is foreground/background, left/right placement, body angle, eyeline, hand placement, how much of the body is visible, and background elements. "mustShow" is a short array of concrete elements that MUST be visible in the rendered image.
- "tags" is an array of 10–20 Danbooru/booru-style tags describing this exact panel for a tag-trained anime checkpoint: subject count tags (e.g. "1girl", "1boy", "2girls", "multiple boys"), each visible character's hair/eye/outfit/body-colour tags, pose, expression, action, clothing state (including explicit nudity/sex tags when the scene calls for them), setting, time of day, lighting, and camera/framing tags ("wide shot", "upper body", "close-up", "from below"). Use lowercase comma-free tag phrases, no sentences, no prefixes like "tags:". The tags must agree with "shotType", "composition", "mustShow" and the visible characters; never add a character who is not in the frame.
- "placements" lists each clearly placed visible character with their position in the frame. Allowed positions: left, right, center, foreground-left, foreground-right, background, top, bottom. For two-character shots assign one character to left and the other to right according to the composition. Leave "placements": [] for detail inserts that show only hands/objects or when a character is not clearly placed.
- Each panel is ONE still image. The app overlays captions and speech bubbles, so never draw text, lettering, borders, or speech bubbles inside the image prompt.
- Each "prompt" must obey "shotType", "composition" and "mustShow" exactly, and repeat each visible character's appearance from the character notes, plus pose/action, setting, lighting and mood. Never substitute an isolated eye, hand, or random close-up for the specified framing. ("prompt" is the prose fallback for prose-style models; "tags" is the booru prompt for Illustrious/NoobAI/Pony checkpoints.)
- "caption" is optional narration only; "dialogue" is optional spoken lines only (e.g. "Name: line"). Use "" when not needed.
- "aspectRatio" must be one of: ${PANEL_ASPECT_RATIOS.join(', ')}. Default to "3:4" unless a wide shot calls for "16:9" or "3:2".
- "characters" lists the exact names (or ids) of the listed characters visible in this panel.
- Content direction: ${CONTENT_GUIDANCE[contentMode]}
- Do not include commentary, apologies, or markdown fences — JSON only.`;

	const userText = [
		opts.storyTitle ? `Story: ${opts.storyTitle}` : '',
		opts.storyTone ? `Tone: ${opts.storyTone}` : '',
		`Art style: ${opts.artStyle?.trim() || (directionStyle === 'manhwa' ? 'Korean manhwa / webtoon' : directionStyle)}`,
		`Characters:\n${characterBlock}`,
		opts.direction?.trim() ? `Director's notes: ${opts.direction.trim()}` : '',
		`Scene to adapt:\n<<<SCENE\n${opts.sceneText.trim()}\nSCENE>>>`,
		booruTags ? `Draft booru tags from the scene (reference only — refine and expand per panel): ${booruTags}` : ''
	]
		.filter(Boolean)
		.join('\n\n');

	const refImages = includeRefs
		? characters
				.map((c) => c.referenceImage)
				.filter((r): r is string => !!r?.startsWith('data:image/'))
		: [];

	return [
		{ role: 'system', content: system },
		{
			role: 'user',
			content: refImages.length
				? [
						{ type: 'text', text: userText },
						...refImages.map((url) => ({ type: 'image_url', image_url: { url } }))
					]
				: userText
		}
	];
}

async function requestPlan(
	entry: Parameters<typeof llm.chatWithEntry>[0],
	config: AppConfig,
	messages: llm.ChatMessage[],
	count: number,
	textOnlyMessages: llm.ChatMessage[]
): Promise<string> {
	const localFallback = (config.apiEntries ?? []).find(
		(e) =>
			e.id !== entry.id &&
			e.capabilities?.text &&
			(e.provider === 'lmstudio' || e.provider === 'ollama')
	);

	const options: llm.ChatOptions = {
		maxTokens: Math.min(8192, 1800 + count * 900),
		temperature: 0.7,
		// Cap hidden reasoning so reasoning models leave room for the JSON answer.
		// OpenRouter rejects specifying both effort and max_tokens together.
		...(entry.provider === 'openrouter' ? { reasoning: { max_tokens: 512 } } : {})
	};

	const shouldSanitize =
		sanitize.isGatedProvider(entry.provider) && config.sanitizeEnabled !== false;

	const attempt = async (msgs: llm.ChatMessage[], opts: llm.ChatOptions): Promise<string> => {
		if (shouldSanitize) {
			sanitize.reset();
			let text = await llm.chatWithEntry(
				entry,
				sanitize.sanitizeMessages(msgs as { role: string; content: string }[]),
				opts
			);
			if (sanitize.isGuardrailRefusal(text)) {
				if (!localFallback) throw new Error(REFUSAL_MESSAGE);
				text = await llm.chatWithEntry(localFallback, msgs, opts);
			}
			return sanitize.restoreText(sanitize.stripReasoningLeak(text));
		}
		let text = sanitize.stripReasoningLeak(await llm.chatWithEntry(entry, msgs, opts));
		if (sanitize.isGuardrailRefusal(text)) {
			if (!localFallback) throw new Error(REFUSAL_MESSAGE);
			text = await llm.chatWithEntry(localFallback, msgs, opts);
		}
		return text;
	};

	let content: string;
	try {
		content = await attempt(messages, options);
	} catch (err) {
		const msg = (err as Error).message || '';
		// Vision model rejected the reference images — retry text-only.
		if (messages !== textOnlyMessages && /400|403|404|image|vision|unsupported|multimodal/i.test(msg)) {
			content = await attempt(textOnlyMessages, options);
		} else if (
			entry.provider === 'openrouter' &&
			/reasoning|token limit|output budget/i.test(msg)
		) {
			// If a reasoning model still consumed the whole budget, retry once with
			// reasoning disabled and a larger output allowance.
			content = await attempt(textOnlyMessages, {
				...options,
				maxTokens: Math.min(8192, (options.maxTokens || 3000) * 2),
				reasoning: { effort: 'none' }
			});
		} else {
			throw err;
		}
	}

	if (sanitize.isGuardrailRefusal(content)) throw new Error(REFUSAL_MESSAGE);
	return content;
}

function sliceBetween(text: string, open: string, close: string): string {
	const start = text.indexOf(open);
	const end = text.lastIndexOf(close);
	if (start === -1 || end === -1 || end <= start) return '';
	return text.slice(start, end + 1);
}

function extractJson(raw: string): unknown {
	if (!raw?.trim()) {
		throw new Error(
			'The planning model returned no text (it likely spent its output budget on reasoning). Raise Max Tokens in Settings → API Manager or try a different model.'
		);
	}
	const cleaned = raw
		.replace(/```(?:json)?\s*/gi, '')
		.replace(/```/g, '')
		.trim();

	const candidates = [
		cleaned,
		sliceBetween(cleaned, '{', '}'),
		sliceBetween(cleaned, '[', ']')
	].filter(Boolean);

	for (const candidate of candidates) {
		for (const attempt of [candidate, repairJson(candidate)]) {
			try {
				return JSON.parse(attempt);
			} catch {
				// Try the next candidate.
			}
		}
	}

	throw new Error('The planning model did not return valid JSON. Try again with a different model.');
}

function asString(value: unknown, fallback = ''): string {
	if (typeof value === 'string') return value.trim();
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return fallback;
}

function normalizeRatio(value: unknown): string {
	const ratio = asString(value, '3:4').replace(/\s+/g, '').replace('/', ':');
	return (PANEL_ASPECT_RATIOS as readonly string[]).includes(ratio) ? ratio : '3:4';
}

const VALID_POSITIONS: PanelPosition[] = [
	'left',
	'right',
	'center',
	'foreground-left',
	'foreground-right',
	'background',
	'top',
	'bottom'
];

function parsePlacements(
	raw: unknown,
	characters: ComicCharacterRef[],
	characterIds: string[]
): PanelPlacement[] {
	if (!Array.isArray(raw)) return [];
	const present = new Set(characterIds);
	const out: PanelPlacement[] = [];
	for (const item of raw) {
		let name = '';
		let position = '';
		if (typeof item === 'string') {
			const colon = item.indexOf(':');
			if (colon >= 0) {
				name = item.slice(0, colon);
				position = item.slice(colon + 1);
			} else {
				// Only split on an en/em dash so "foreground-left" stays intact.
				const parts = item.split(/[–—]/);
				name = parts[0] ?? '';
				position = parts[1] ?? '';
			}
		} else if (item && typeof item === 'object') {
			const obj = item as Record<string, unknown>;
			name = asString(obj.character ?? obj.name ?? obj.characterId ?? obj.character_id);
			position = asString(obj.position ?? obj.region ?? obj.side);
		}
		const pos = position
			.trim()
			.toLowerCase()
			.replace(/[\s_]+/g, '-') as PanelPosition;
		if (!VALID_POSITIONS.includes(pos)) continue;
		const id = resolveCharacterIds([name], characters, name)[0];
		if (!id || !present.has(id)) continue;
		if (out.some((p) => p.characterId === id)) continue;
		out.push({ characterId: id, position: pos });
	}
	return out;
}

function resolveCharacterIds(
	raw: unknown,
	characters: ComicCharacterRef[],
	fallbackText: string
): string[] {
	const tokens: string[] = [];
	if (Array.isArray(raw)) {
		tokens.push(...raw.map((v) => asString(v)));
	} else if (typeof raw === 'string') {
		tokens.push(...raw.split(/[,;/]/));
	}

	const matched = new Set<string>();
	for (const token of tokens) {
		const clean = token.trim().toLowerCase();
		if (!clean) continue;
		const found = characters.find(
			(c) =>
				c.id.toLowerCase() === clean ||
				c.name.toLowerCase() === clean ||
				c.name.toLowerCase().replace(/\s+/g, '') === clean
		);
		if (found) matched.add(found.id);
	}

	if (matched.size === 0) {
		const lower = fallbackText.toLowerCase();
		for (const c of characters) {
			const name = c.name.trim().toLowerCase();
			if (!name) continue;
			const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) matched.add(c.id);
		}
	}
	return [...matched];
}

function normalizePlannedScene(
	raw: unknown,
	opts: PlanComicPanelsOptions,
	count: number
): PlannedScene {
	const root = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const parsed = Array.isArray(raw) ? raw : root.panels;
	if (!Array.isArray(parsed) || parsed.length === 0) {
		throw new Error('The planning model returned no panels. Try rephrasing the scene.');
	}

	const allowed = opts.layoutMode === 'single' ? ['single'] : layoutsForCount(count).map((l) => l.id);
	const requestedLayout = asString(root.layout, '').toLowerCase();
	const layout = allowed.includes(requestedLayout)
		? requestedLayout
		: (allowed[0] ?? 'single');

	const characters = opts.characters ?? [];
	const pageLayout = getPageLayout(layout);
	const panels = parsed.slice(0, count).map((item: unknown, index: number) => {
		const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
		const sceneDescription = asString(
			obj.sceneDescription ?? obj.description ?? obj.scene ?? obj.action
		);
		const dialogue = asString(obj.dialogue ?? obj.speech ?? obj.line);
		const caption = asString(obj.caption ?? obj.narration);
		const shotType = asString(obj.shotType ?? obj.shot ?? obj.camera);
		const composition = asString(obj.composition ?? obj.framing ?? obj.blocking);
		let mustShow: string[] = [];
		if (Array.isArray(obj.mustShow)) {
			mustShow = obj.mustShow.map((x) => asString(x)).filter(Boolean);
		} else if (typeof obj.mustShow === 'string') {
			mustShow = obj.mustShow.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
		}
		const prompt =
			asString(obj.prompt ?? obj.imagePrompt ?? obj.visualPrompt ?? obj.image_prompt) ||
			sceneDescription;
		// Composed page cells dictate their own ratio; match the generated image to the cell.
		const aspectRatio =
			getLayoutCellAspectRatio(pageLayout, index) ??
			normalizeRatio(obj.aspectRatio ?? obj.ratio);
		const characterIds = resolveCharacterIds(
			obj.characters ?? obj.characterIds ?? obj.character_names,
			characters,
			`${sceneDescription} ${dialogue} ${caption} ${prompt}`
		);
		let tags = normalizeBooruTags(obj.tags ?? obj.booruTags ?? obj.booru_tags);
		if (tags.length === 0) {
			const names = characters.filter((c) => characterIds.includes(c.id)).map((c) => c.name);
			tags = normalizeBooruTags(sceneToBooruTags(`${sceneDescription} ${composition} ${prompt}`, names));
		}
		const placements = parsePlacements(
			obj.placements ?? obj.characterPlacements ?? obj.character_positions,
			characters,
			characterIds
		);
		return {
			sceneDescription: sceneDescription || prompt,
			dialogue,
			caption,
			shotType,
			composition,
			mustShow,
			placements,
			prompt,
			aspectRatio,
			characterIds,
			tags
		};
	});
	return { layout: opts.layoutMode === 'single' ? 'single' : layout, panels };
}

/**
 * Break a story scene into a short sequence of comic panels using the
 * configured "Prompts & Comic Script" LLM route.
 */
export async function planComicPanels(opts: PlanComicPanelsOptions): Promise<PlannedScene> {
	if (!opts.sceneText?.trim()) throw new Error('Select or paste a scene first.');

	const config = await getConfig();
	const entry = llm.getPromptEntry(config) || llm.getTextEntry(config);
	if (!entry) {
		throw new Error('No text-capable API configured. Add one in Settings → API Manager.');
	}

	const count = clampCount(opts.panelCount);
	const shouldSanitize =
		sanitize.isGatedProvider(entry.provider) && config.sanitizeEnabled !== false;
	// Reference images are only attached on the unsanitized path; sanitize works on text.
	const includeRefs =
		!shouldSanitize &&
		(opts.characters ?? []).some((c) => c.referenceImage?.startsWith('data:image/'));
	// Heuristic scene tags are passed as a draft; the planner LLM returns the
	// final per-panel booru tags, which are validated by normalizeBooruTags.
	const booruTags = sceneToBooruTags(
		opts.sceneText ?? '',
		opts.characters?.map((c) => c.name) ?? []
	);
	const messages = buildPlanMessages(opts, count, includeRefs, booruTags);
	const textOnlyMessages = includeRefs ? buildPlanMessages(opts, count, false, booruTags) : messages;
	const raw = await requestPlan(entry, config, messages, count, textOnlyMessages);
	return normalizePlannedScene(extractJson(raw), opts, count);
}

export interface PanelPromptRegion {
	prompt: string;
	x: number;
	y: number;
	width: number;
	height: number;
	strength?: number;
}

export interface PanelPromptBundle {
	prompt: string;
	regions: PanelPromptRegion[];
}

export interface BuildPanelPromptOptions {
	scenePrompt: string;
	artStyle?: string;
	characters?: ComicCharacterRef[];
	directionStyle?: ComicDirection;
	contentMode?: ComicContentMode;
	shotType?: string;
	composition?: string;
	mustShow?: string[];
	/** Per-character frame positions for regional conditioning. */
	placements?: PanelPlacement[];
	/** Validated booru tags from the planner (or hand-edited by the user). */
	tags?: string[];
	/** "booru" emits comma-separated Danbooru tags; "prose" emits labeled sentences. */
	promptStyle?: 'booru' | 'prose';
}

const POSITION_RECTS: Record<
	PanelPosition,
	{ x: number; y: number; width: number; height: number }
> = {
	left: { x: 0, y: 0, width: 0.5, height: 1 },
	right: { x: 0.5, y: 0, width: 0.5, height: 1 },
	center: { x: 0.15, y: 0, width: 0.7, height: 1 },
	'foreground-left': { x: 0, y: 0, width: 0.56, height: 1 },
	'foreground-right': { x: 0.44, y: 0, width: 0.56, height: 1 },
	background: { x: 0.12, y: 0, width: 0.76, height: 0.85 },
	top: { x: 0, y: 0, width: 1, height: 0.55 },
	bottom: { x: 0, y: 0.45, width: 1, height: 0.55 }
};

const SUBJECT_SHEET_TAG =
	/^(?:solo|\d+girls?|\d+boys?|\d+others?|multiple (?:girls|boys|others)|(?:male|female) focus|couple)$/;

/** Drop generic appearance tags when a more specific tag already covers them. */
function pruneAppearanceTags(tags: string[]): string[] {
	return tags.filter((tag, i) => {
		const tagWords = tag.split(' ');
		return !tags.some((other, j) => {
			if (i === j || other.length <= tag.length) return false;
			if (other.endsWith(` ${tag}`)) return true;
			if (tagWords.length > 1) {
				const otherWords = other.split(' ');
				return tagWords.every((w) => otherWords.includes(w));
			}
			return false;
		});
	});
}

/**
 * Compose the final prompt sent to ComfyUI/NIM for one sub-panel.
 * Deterministic framing anchors (shotType / composition / mustShow) keep the
 * image model from wandering off into an isolated eye or random crop.
 *
 * For two-character panels the returned bundle also carries per-character
 * regions so ComfyUI can apply regional conditioning and stop hair/eye tags
 * from bleeding from one character into the other.
 */
export function buildPanelPromptBundle(opts: BuildPanelPromptOptions): PanelPromptBundle {
	const directionStyle = opts.directionStyle ?? 'manhwa';
	const contentMode = opts.contentMode ?? 'faithful';

	if (opts.promptStyle !== 'prose') {
		const panelTags = normalizeBooruTags(opts.tags);
		const shotTags = shotTypeToBooruTags(opts.shotType);
		const mustShowTags = normalizeBooruTags(opts.mustShow ?? []);
		const proseNotes: string[] = [];
		const detailInsert = /detail|insert|macro/i.test(opts.shotType || '');

		interface CharInfo {
			id: string;
			name: string;
			subject?: '1girl' | '1boy';
			tags: string[];
			proseNote?: string;
		}
		const infos: CharInfo[] = [];
		const allCharTags = new Set<string>();
		const charWords = new Set<string>();
		const charNames = new Set<string>();
		let girls = 0;
		let boys = 0;
		let others = 0;

		for (const c of opts.characters ?? []) {
			const style = c.stylePrompt?.trim() ?? '';
			const description = c.description?.trim() ?? '';
			const source = style || description;
			const low = `${style} ${description}`.toLowerCase();
			const subject = /\b1girl\b|\b(?:woman|girl|female|lady|she|her)\b/.test(low)
				? ('1girl' as const)
				: /\b1boy\b|\b(?:man|boy|male|gentleman|he|him)\b/.test(low)
					? ('1boy' as const)
					: undefined;
			if (subject === '1girl') girls++;
			else if (subject === '1boy') boys++;
			else others++;
			if (c.name?.trim()) charNames.add(c.name.trim().toLowerCase());

			const looksTaggy = !!style && !/[.!?]\s/.test(style) && !/\b(is|has|with)\b/i.test(style);
			let rawTags: string[];
			let proseNote: string | undefined;
			if (looksTaggy) {
				rawTags = normalizeBooruTags(style, 40);
			} else if (source) {
				rawTags = normalizeBooruTags(sceneToBooruTags(source, [c.name]), 30);
				if (source !== description) proseNote = `${c.name}: ${style.replace(/\s+/g, ' ')}`;
			} else {
				rawTags = [];
			}
			const designTags = rawTags.filter((t) => !SUBJECT_SHEET_TAG.test(t));
			for (const t of designTags) {
				allCharTags.add(t);
				for (const w of t.split(/[\s-]+/)) if (w.length > 2) charWords.add(w);
			}
			const tags = pruneAppearanceTags(designTags).slice(0, 20);
			infos.push({ id: c.id, name: c.name, subject, tags, proseNote });
		}

		// Regional conditioning for multi-character panels (disabled for detail
		// inserts such as a close-up of hands).
		let regions: PanelPromptRegion[] = [];
		if (!detailInsert && infos.length >= 2) {
			const placementMap = new Map<string, PanelPosition>();
			for (const p of opts.placements ?? []) {
				if (POSITION_RECTS[p.position] && infos.some((c) => c.id === p.characterId)) {
					placementMap.set(p.characterId, p.position);
				}
			}
			if (placementMap.size < 2) {
				const fallback: PanelPosition[] = ['left', 'right', 'center', 'background'];
				infos.forEach((info, i) => {
					if (!placementMap.has(info.id)) {
						placementMap.set(info.id, fallback[Math.min(i, fallback.length - 1)]);
					}
				});
			}
			regions = infos
				.filter((info) => placementMap.has(info.id))
				.map((info) => {
					const rect = POSITION_RECTS[placementMap.get(info.id)!];
					const prompt = [info.subject, info.name, ...info.tags, info.proseNote]
						.filter(Boolean)
						.join(', ');
					return { prompt, ...rect, strength: 1.0 };
				});
		}

		// Ensure subject-count tags match the characters actually in the panel.
		// The planner's own count tags can disagree (e.g. "multiple boys" for a
		// one-man/one-woman shot), so recompute from the cast when we have one.
		let effectivePanelTags = panelTags;
		if (infos.length > 0 && !detailInsert) {
			effectivePanelTags = effectivePanelTags.filter((t) => !SUBJECT_SHEET_TAG.test(t));
		}
		// When regions are active, character appearance tags live in their
		// spatial region prompt so they cannot bleed into the other character.
		// Strip duplicate design tags from the shared panel prompt.
		if (regions.length > 0) {
			effectivePanelTags = effectivePanelTags.filter((t) => {
				if (allCharTags.has(t) || charNames.has(t)) return false;
				const words = t.split(/[\s-]+/).filter(Boolean);
				// Drop compound variants such as "black long coat" when every
				// word already appears in a character's design tags.
				return !(words.length > 0 && words.every((w) => charWords.has(w)));
			});
		}
		const inferredCounts: string[] = [];
		if (infos.length > 0 && !detailInsert) {
			if (girls > 0) inferredCounts.push(girls === 1 ? '1girl' : `${girls}girls`);
			if (boys > 0) inferredCounts.push(boys === 1 ? '1boy' : `${boys}boys`);
			if (others > 0) inferredCounts.push(others === 1 ? '1other' : `${others}others`);
		}

		const includeCharTags = regions.length === 0 && !detailInsert;
		const charTags = includeCharTags ? infos.flatMap((info) => [info.name, ...info.tags]) : [];
		if (!includeCharTags && !detailInsert) {
			for (const info of infos) if (info.proseNote) proseNotes.push(info.proseNote);
		}

		// Order by importance: rating/quality → panel action & setting → framing
		// → character design → style/craft. Panel-specific tags must never be
		// crowded out by long character sheets.
		const tags: string[] = [];
		if (contentMode === 'explicit') tags.push('nsfw', 'explicit', 'uncensored');
		else if (contentMode === 'suggestive') tags.push('suggestive');
		tags.push(
			'masterpiece',
			'best quality',
			'amazing quality',
			'very aesthetic',
			'absurdres',
			'highres'
		);
		tags.push(...inferredCounts, ...effectivePanelTags);
		if (effectivePanelTags.length < 8 && regions.length === 0) {
			tags.push(...normalizeBooruTags(sceneToBooruTags(opts.scenePrompt)));
		}
		tags.push(...shotTags, ...mustShowTags);
		tags.push(...charTags);
		if (opts.artStyle?.trim()) tags.push(...normalizeBooruTags(opts.artStyle));
		tags.push(...buildBooruCraftTags(directionStyle, contentMode));

		const unique = normalizeBooruTags(tags, 65);
		if (opts.composition?.trim()) {
			// Keep the full framing instruction once, appended after the tag block.
			proseNotes.push(`framing: ${opts.composition.trim().replace(/\s+/g, ' ')}`);
		}
		return { prompt: [unique.join(', '), ...proseNotes].join('\n'), regions };
	}

	const parts: string[] = [];
	if (opts.artStyle?.trim()) parts.push(`Style: ${opts.artStyle.trim()}`);
	for (const c of opts.characters ?? []) {
		if (c.stylePrompt?.trim()) parts.push(`Character ${c.name}: ${c.stylePrompt.trim()}`);
	}
	if (opts.tags?.length) parts.push(`Booru tags: ${opts.tags.join(', ')}`);
	if (opts.shotType?.trim()) parts.push(`Shot: ${opts.shotType.trim()}`);
	if (opts.composition?.trim()) parts.push(`Composition: ${opts.composition.trim()}`);
	if (opts.mustShow?.length) parts.push(`Must clearly show: ${opts.mustShow.join('; ')}`);
	const scene = opts.scenePrompt.trim();
	if (scene) parts.push(`Action: ${scene}`);
	parts.push(
		'Frame the entire described composition; do not crop to an isolated eye, hand, or random single detail unless this is explicitly a detail insert.'
	);
	parts.push(buildImageCraftSuffix(directionStyle, contentMode));
	return { prompt: parts.join('\n'), regions: [] };
}

/** Compose the final prompt string sent to ComfyUI/NIM for one sub-panel. */
export function buildPanelImagePrompt(opts: BuildPanelPromptOptions): string {
	return buildPanelPromptBundle(opts).prompt;
}
