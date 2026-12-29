/* ══════════════════════════════════════════
   Quill — Comic Panel Planning
   Turns a chosen story scene into a short,
   ordered set of comic panels with dialogue,
   captions and visual prompts. Explicit source
   material is preserved without euphemisms;
   image prompts go straight to the configured
   image backend (ComfyUI / NIM) untouched.
   ══════════════════════════════════════════ */

import type { AppConfig } from './db';
import { getConfig } from './db';
import * as llm from './llm';
import * as sanitize from './sanitize';
import { repairJson } from './cardEngine';
import {
	buildDirectorNotes,
	buildImageCraftSuffix,
	DIRECTION_OPTIONS,
	type ComicDirection
} from './comicCraft';

export type { ComicDirection };
export { DIRECTION_OPTIONS };

export type ComicContentMode = 'faithful' | 'suggestive' | 'explicit';

export const PANEL_ASPECT_RATIOS = ['3:4', '2:3', '1:1', '4:3', '3:2', '16:9'] as const;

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
	direction?: string;
	storyTitle?: string;
	storyTone?: string;
	characters?: ComicCharacterRef[];
}

export interface PlannedPanel {
	sceneDescription: string;
	dialogue: string;
	caption: string;
	prompt: string;
	aspectRatio: string;
	characterIds: string[];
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
	includeRefs: boolean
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

	const system = `You are a published ${directionStyle} artist and comic director adapting a prose scene into a short sequence of comic panels.
Return ONLY a valid JSON object in this exact shape:
{"panels":[{"sceneDescription":"...","caption":"...","dialogue":"...","prompt":"...","aspectRatio":"3:4","characters":["..."]}]}

${buildDirectorNotes(directionStyle, contentMode)}

Rules:
- Produce exactly ${count} panel${count === 1 ? '' : 's'} in chronological reading order, staying faithful to the source scene. Do not invent new subplots.
- Deliberately vary framing and shot type across the sequence (establishing wide, low-angle / over-the-shoulder, medium two-shot, facial close-up, detail insert). Never repeat the same centered medium shot for every panel. Each "prompt" must state the exact shot type, who is foreground/background, left/right placement, eyeline, hand placement, and lighting.
- Each panel is ONE still image. The app overlays captions and speech bubbles, so never draw text, lettering, borders, or speech bubbles inside the image prompt.
- Each "prompt" must be a self-contained image-generation prompt: repeat each visible character's exact appearance from the character notes, then pose/action, camera framing, setting, lighting, mood, and any visual detail from the scene.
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
		`Scene to adapt:\n<<<SCENE\n${opts.sceneText.trim()}\nSCENE>>>`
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
		...(entry.provider === 'openrouter'
			? { reasoning: { effort: 'low' as const, max_tokens: 512 } }
			: {})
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

function normalizePlannedPanels(raw: unknown, opts: PlanComicPanelsOptions, count: number): PlannedPanel[] {
	const parsed = Array.isArray(raw) ? raw : (raw as { panels?: unknown } | null)?.panels;
	if (!Array.isArray(parsed) || parsed.length === 0) {
		throw new Error('The planning model returned no panels. Try rephrasing the scene.');
	}

	const characters = opts.characters ?? [];
	return parsed.slice(0, count).map((item: unknown) => {
		const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
		const sceneDescription = asString(
			obj.sceneDescription ?? obj.description ?? obj.scene ?? obj.action
		);
		const dialogue = asString(obj.dialogue ?? obj.speech ?? obj.line);
		const caption = asString(obj.caption ?? obj.narration);
		const prompt =
			asString(obj.prompt ?? obj.imagePrompt ?? obj.visualPrompt ?? obj.image_prompt) ||
			sceneDescription;
		const aspectRatio = normalizeRatio(obj.aspectRatio ?? obj.ratio);
		const characterIds = resolveCharacterIds(
			obj.characters ?? obj.characterIds ?? obj.character_names,
			characters,
			`${sceneDescription} ${dialogue} ${caption} ${prompt}`
		);
		return {
			sceneDescription: sceneDescription || prompt,
			dialogue,
			caption,
			prompt,
			aspectRatio,
			characterIds
		};
	});
}

/**
 * Break a story scene into a short sequence of comic panels using the
 * configured "Prompts & Comic Script" LLM route.
 */
export async function planComicPanels(opts: PlanComicPanelsOptions): Promise<PlannedPanel[]> {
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
	const messages = buildPlanMessages(opts, count, includeRefs);
	const textOnlyMessages = includeRefs ? buildPlanMessages(opts, count, false) : messages;
	const raw = await requestPlan(entry, config, messages, count, textOnlyMessages);
	return normalizePlannedPanels(extractJson(raw), opts, count);
}

/**
 * Compose the final prompt sent to ComfyUI/NIM for one panel.
 * Keeps character appearance, comic art style, and panel-direction craft
 * consistent across every panel.
 */
export function buildPanelImagePrompt(opts: {
	scenePrompt: string;
	artStyle?: string;
	characters?: ComicCharacterRef[];
	directionStyle?: ComicDirection;
	contentMode?: ComicContentMode;
}): string {
	const parts: string[] = [];
	if (opts.artStyle?.trim()) parts.push(`Style: ${opts.artStyle.trim()}`);
	for (const c of opts.characters ?? []) {
		if (c.stylePrompt?.trim()) parts.push(`Character ${c.name}: ${c.stylePrompt.trim()}`);
	}
	const scene = opts.scenePrompt.trim();
	if (scene) parts.push(`Panel: ${scene}`);
	parts.push(
		buildImageCraftSuffix(opts.directionStyle ?? 'manhwa', opts.contentMode ?? 'faithful')
	);
	return parts.join('\n');
}
