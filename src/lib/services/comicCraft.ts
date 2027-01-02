/* ══════════════════════════════════════════
   Quill — Comic Direction Craft
   Turns an LLM from "generic single-shot
   illustrator" into a panel-aware manhwa /
   manga / western comic director.
   ══════════════════════════════════════════ */

import type { ComicContentMode } from './comicEngine';

export type ComicDirection = 'manhwa' | 'manga' | 'western';

export const DIRECTION_OPTIONS: { id: ComicDirection; label: string; hint: string }[] = [
	{
		id: 'manhwa',
		label: 'Manhwa / Webtoon',
		hint: 'Polished digital ink, cinematic framing, expressive sensual pacing'
	},
	{
		id: 'manga',
		label: 'Manga',
		hint: 'High-contrast ink, screentones, dramatic speed lines'
	},
	{
		id: 'western',
		label: 'Western comic',
		hint: 'Painterly color, bold silhouettes, graphic novel framing'
	}
];

export interface PageLayout {
	id: string;
	label: string;
	description: string;
	minPanels: number;
	maxPanels: number;
	/** Tailwind grid/flex classes for the page container. */
	gridClass: string;
	/** Per-panel placement classes (index-aligned). */
	panelClasses: string[];
	/** Per-panel aspect classes used inside composed pages instead of panel.aspectRatio. */
	cellAspectClasses?: string[];
	/** When true, cells are sized by the grid rows and panels fill their height. */
	fixedRowHeight?: boolean;
}

export const PAGE_LAYOUTS: PageLayout[] = [
	{
		id: 'single',
		label: 'Single full panel',
		description: 'one full-width panel',
		minPanels: 1,
		maxPanels: 1,
		gridClass: 'grid grid-cols-1',
		panelClasses: ['']
	},
	{
		id: 'split-vertical',
		label: 'Vertical split',
		description: 'two tall sub-panels side by side',
		minPanels: 2,
		maxPanels: 2,
		gridClass: 'grid grid-cols-2 gap-1.5',
		panelClasses: ['', ''],
		cellAspectClasses: ['aspect-[3/4]', 'aspect-[3/4]']
	},
	{
		id: 'split-horizontal',
		label: 'Horizontal split',
		description: 'two wide sub-panels stacked top and bottom',
		minPanels: 2,
		maxPanels: 2,
		gridClass: 'grid grid-cols-1 gap-1.5',
		panelClasses: ['', ''],
		cellAspectClasses: ['aspect-[16/9]', 'aspect-[16/9]']
	},
	{
		id: 'hero-and-two',
		label: 'Hero + two below',
		description: 'a wide establishing sub-panel across the top, two smaller sub-panels below',
		minPanels: 3,
		maxPanels: 3,
		gridClass: 'grid grid-cols-2 gap-1.5',
		panelClasses: ['col-span-2', '', ''],
		cellAspectClasses: ['aspect-[16/9]', 'aspect-[4/3]', 'aspect-[4/3]']
	},
	{
		id: 'asymmetric',
		label: 'Tall left + two right',
		description: 'one tall full-height sub-panel on the left, two stacked sub-panels on the right',
		minPanels: 3,
		maxPanels: 3,
		gridClass: 'grid grid-cols-[1.1fr_0.9fr] gap-1.5',
		panelClasses: ['row-span-2', '', ''],
		cellAspectClasses: ['aspect-[4/5]', 'aspect-[4/3]', 'aspect-[4/3]']
	},
	{
		id: 'triptych',
		label: 'Three-column strip',
		description: 'three tall narrow sub-panels in a horizontal strip',
		minPanels: 3,
		maxPanels: 3,
		gridClass: 'grid grid-cols-3 gap-1.5',
		panelClasses: ['', '', ''],
		cellAspectClasses: ['aspect-[2/3]', 'aspect-[2/3]', 'aspect-[2/3]']
	},
	{
		id: 'grid-2x2',
		label: '2×2 grid',
		description: 'four sub-panels in a two-by-two grid',
		minPanels: 4,
		maxPanels: 4,
		gridClass: 'grid grid-cols-2 gap-1.5',
		panelClasses: ['', '', '', ''],
		cellAspectClasses: ['aspect-[4/3]', 'aspect-[4/3]', 'aspect-[4/3]', 'aspect-[4/3]']
	},
	{
		id: 'grid-2x3',
		label: '2×3 grid',
		description: 'six sub-panels in a two-column by three-row grid',
		minPanels: 5,
		maxPanels: 6,
		gridClass: 'grid grid-cols-2 gap-1.5',
		panelClasses: ['', '', '', '', '', ''],
		cellAspectClasses: Array(6).fill('aspect-[4/3]')
	},
	{
		id: 'webtoon-stack',
		label: 'Webtoon flow',
		description:
			'full-width panels stacked vertically with alternating narrower offset panels, for a scrolling webtoon rhythm',
		minPanels: 2,
		maxPanels: 6,
		gridClass: 'flex flex-col gap-1.5',
		panelClasses: [
			'w-full',
			'w-[88%] self-end',
			'w-[92%]',
			'w-[85%] self-end',
			'w-full',
			'w-[90%] self-start'
		]
	}
];

export function layoutsForCount(count: number): PageLayout[] {
	return PAGE_LAYOUTS.filter((l) => count >= l.minPanels && count <= l.maxPanels);
}

export function getPageLayout(id?: string): PageLayout | undefined {
	return PAGE_LAYOUTS.find((l) => l.id === id);
}

/**
 * Display aspect ratio (e.g. "4:5") of a cell in a composed page layout.
 * Returns undefined when the layout lets the panel decide its own ratio.
 */
export function getLayoutCellAspectRatio(
	layout: PageLayout | undefined,
	index: number
): string | undefined {
	const cls = layout?.cellAspectClasses?.[index];
	if (!cls) return undefined;
	const match = /aspect-\[(\d+)\/(\d+)\]/.exec(cls);
	return match ? `${match[1]}:${match[2]}` : undefined;
}

const MANHWA_CRAFT = `DIRECTOR'S CRAFT — KOREAN MANHWA / WEBTOON:
Think like a published manhwa artist and storyboard director, not a generic stock illustrator.
- Panel grammar: vary the camera deliberately across the sequence. Use a mix of establishing wide shots with environmental framing, low-angle power shots, medium two-shots, over-the-shoulder views, tight facial/eye close-ups, and detail inserts (hands, fabric, jewelry, thigh-highs, a glance). Never repeat the same centered medium shot for every panel.
- Blocking & staging: in every panel specify who is foreground/background, left/right third, body angle, eyeline direction, hand placement, weight distribution, and negative space. Use doorframes, windows, furniture, and light shafts to create depth and tension.
- Character design consistency: repeat the exact hair color/length, eye color, build, clothing, and accessories from the character notes in EACH panel's prompt so the image model does not drift between cuts.
- Movement & continuity: show motion through pose arcs, hair/cloth flow, foreshortening, motion blur, and directional speed/focus lines. The exit pose of one panel flows naturally into the entry pose of the next.
- Render style: crisp tapered ink linework, clean cel shading with soft gradient lighting, highly expressive eyes and delicate facial features, atmospheric rim light, subtle screentone/halftone accents, rich but uncluttered backgrounds, cinematic depth of field.`;

const MANHWA_SENSUAL = {
	faithful: `SENSUAL / MANHWA FRAMING:
Use manhwa's signature charged framing — close proximity, half-lidded gazes, hands gripping fabric or a door, parted lips, skin catching rim light, tension in the shoulders and hips, strategic foreground framing. When the source is explicit, depict the sexual content directly and vividly through expressive faces, body language, angled framing, and lit skin/fabric detail — never euphemistic, never clinical, never faded to black.`,
	suggestive: `SENSUAL / MANHWA FRAMING:
Build tension through manhwa's visual grammar — charged proximity, half-lidded gazes, hands on fabric, parted lips, rim-lit skin, and strategic foreground framing — keeping nudity and sexual content suggestive rather than graphic.`,
	explicit: `EXPLICIT ADULT MANHWA FRAMING:
Direct mature manhwa the way published 18+ webtoons do: expressive faces and body language first, dynamic angled framing, rich skin shading and fabric tension, close-ups of touch and reaction, dramatic shadows and partial silhouettes, teasing cuts between panels, and direct, vivid depiction of the sexual act when the source calls for it. Never censor, blur, euphemize, or fade to black; avoid a flat clinical anatomy-diagram look by keeping pose, emotion, lighting, and composition cinematic.`
};

const MANGA_CRAFT = `DIRECTOR'S CRAFT — MANGA:
Black-and-white ink craft: bold varying-weight lineart, deep blacks, fine cross-hatching and screentone gradients, dramatic speed lines, impact frames, stark shadows, expressive eye close-ups, and strong panel-to-panel action continuity. Vary wide establishing shots, dynamic foreshortened action angles, and tight reaction cuts.`;

const WESTERN_CRAFT = `DIRECTOR'S CRAFT — WESTERN GRAPHIC NOVEL:
Painterly color and bold silhouettes, graphic novel page composition, strong value contrast, cinematic lighting, expressive anatomy, architectural framing, and varied camera angles (establishing wide, low-angle hero shot, over-the-shoulder, tight reaction). Maintain exact character appearance across every cut.`;

/** Detailed director guidance injected into the panel-planning system prompt. */
export function buildDirectorNotes(
	direction: ComicDirection,
	contentMode: ComicContentMode
): string {
	const base =
		direction === 'manga'
			? MANGA_CRAFT
			: direction === 'western'
				? WESTERN_CRAFT
				: MANHWA_CRAFT;
	const sensual = direction === 'manhwa' ? `\n\n${MANHWA_SENSUAL[contentMode]}` : '';
	return base + sensual;
}

/** Director notes for composing a multi-sub-panel page rather than isolated images. */
export function buildLayoutNotes(layout: PageLayout | undefined, count: number): string {
	if (!layout || layout.id === 'single' || count <= 1) {
		return `PAGE LAYOUT: a single full panel. Its shot must show the whole described beat clearly — never collapse the scene to an isolated eye, hand, or random body-part crop.`;
	}
	return `PAGE LAYOUT: one comic page composed of ${count} sub-panels in a "${layout.label}" arrangement (${layout.description}).
- Choose "layout": "${layout.id}".
- Fit each sub-panel's shot to its cell: wide/hero cells carry establishing or two-shot framing; tall narrow cells carry vertical figure shots; small cells carry reactions or deliberate detail inserts.
- Causality test (story first, pictures second): every cut must answer "and BECAUSE of that…", never "and then, somewhere else…". Beats that could be reordered without breaking the scene are a montage, not a comic page.
- Verbatim continuity glue: repeat the exact visual description of each appearing character, their clothing, the lighting direction, and key setting details verbatim in EVERY sub-panel's "prompt", so identity and atmosphere never drift between cells.
- Each sub-panel must show a distinct beat of the SAME continuous scene, matching the prior sub-panel's exit pose and position.
- In every sub-panel's "composition", state what is actually inside the frame (who is foreground/background, left/right, full body vs waist-up, background elements). In "mustShow", list the concrete elements that must be visible. The image prompt must obey this framing — do NOT collapse a beat into a random extreme close-up of an eye or isolated detail unless that sub-panel is explicitly a detail insert.`;
}

/**
 * Extra negative terms when a panel is not intentionally a detail/close-up,
 * to stop SDXL from drifting to a disconnected eye or body-part crop.
 */
export function antiCropNegative(shotType?: string): string {
	const s = (shotType || '').toLowerCase();
	if (/detail|insert|close-up|closeup|extreme|eye|hand|macro/.test(s)) return '';
	return 'extreme close-up, isolated eye, only an eye, disembodied body part, cropped face, only a hand, out of frame';
}

/**
 * Sanitize booru tags produced by an LLM (or the fallback translator) into a
 * clean, deduplicated list. Accepts a string, an array, or anything JSON-ish.
 */
export function normalizeBooruTags(input: unknown, max = 24): string[] {
	let raw: unknown[] = [];
	if (Array.isArray(input)) raw = input;
	else if (typeof input === 'string') raw = input.split(/[,\n;]+/);
	else if (input && typeof input === 'object') raw = Object.values(input as Record<string, unknown>);

	const seen = new Set<string>();
	const out: string[] = [];
	for (const item of raw) {
		if (typeof item !== 'string') continue;
		for (const piece of item.split(/[,\n;]+/)) {
			let tag = piece
				.replace(/^[\s\-*•]+/, '')
				.replace(/[.\s]+$/, '')
				.replace(/_{1,}/g, ' ')
				.replace(/\s+/g, ' ')
				.trim()
				.toLowerCase();
			// Canonicalise common colour synonyms so duplicated LLM tags collapse.
			tag = tag
				.replace(/\bviolet\b/g, 'purple')
				.replace(/\bgolden\b/g, 'yellow')
				.replace(/\bgrey\b/g, 'gray')
				.replace(/\bcrimson\b/g, 'red');
			if (!tag || tag.length > 60) continue;
			if (seen.has(tag)) continue;
			seen.add(tag);
			out.push(tag);
			if (out.length >= max) return out;
		}
	}
	return out;
}

/**
 * Heuristic fallback translator from prose scene → Danbooru-style tags.
 * The planner LLM is the primary translator; this fills gaps (or panels that
 * were hand-written without tags) and keeps prompts anchored on booru models.
 */
export function sceneToBooruTags(sceneText: string, charNames?: string[]): string {
	const tags: string[] = [];

	if (charNames?.length) {
		for (const name of charNames) {
			const tag = name.trim().toLowerCase().replace(/\s+/g, ' ');
			if (tag) tags.push(tag);
		}
	}

	const s = sceneText.toLowerCase();
	const has = (re: RegExp) => re.test(s);
	const add = (re: RegExp, ...out: string[]) => {
		if (re.test(s)) tags.push(...out);
	};

	// Hair / eyes / body
	for (const [re, color] of [
		[/pink hair|pink-haired/, 'pink hair'],
		[/silver hair|silver-haired|white hair/, 'silver hair'],
		[/black hair|black-haired|dark hair/, 'black hair'],
		[/blonde hair|blond hair|golden hair/, 'blonde hair'],
		[/red hair|auburn hair|crimson hair/, 'red hair'],
		[/blue hair/, 'blue hair'],
		[/violet hair|purple hair/, 'purple hair'],
		[/brown hair|chestnut hair/, 'brown hair']
	] as [RegExp, string][]) add(re, color);
	for (const [re, color] of [
		[/violet eyes?|purple eyes?/, 'purple eyes'],
		[/blue eyes?/, 'blue eyes'],
		[/green eyes?/, 'green eyes'],
		[/red eyes?|crimson eyes?/, 'red eyes'],
		[/golden eyes?|amber eyes?|yellow eyes?/, 'yellow eyes'],
		[/brown eyes?/, 'brown eyes'],
		[/gray eyes?|grey eyes?/, 'grey eyes']
	] as [RegExp, string][]) add(re, color);

	add(/long hair|flowing hair/, 'long hair');
	add(/short hair|bob cut/, 'short hair');
	add(/ponytail/, 'ponytail');
	add(/twin tails?|twintails?/, 'twintails');
	add(/braid(ed|s)?/, 'braid');
	add(/bangs|fringe/, 'bangs');
	add(/curvy|hourglass/, 'curvy female');
	add(/muscular|toned|broad-shouldered/, 'muscular male');
	add(/tall (man|woman|figure)/, 'tall');

	// Clothing & state
	add(/school uniform|uniform/, 'school uniform');
	add(/sailor (uniform|outfit)/, 'sailor uniform');
	add(/kimono|yukata/, 'kimono');
	if (/\bdress\b/.test(s) && !/dress shoes/.test(s)) tags.push('dress');
	add(/nightgown|nightdress/, 'nightgown');
	add(/shirt|blouse/, 'shirt');
	add(/jacket|coat|cloak|mantle/, 'jacket');
	add(/armor|armour/, 'armor');
	add(/gloves?/, 'gloves');
	add(/thigh ?highs?|stockings?/, 'thighhighs');
	add(/garter belt/, 'garter belt');
	add(/lingerie|lace underwear/, 'lingerie');
	add(/underwear|panties/, 'underwear');
	add(/\bbra\b|\bbrassiere\b/, 'bra');
	add(/naked|nude|nudity|undressed|bare skin/, 'nude');
	add(/topless|bare breast|breasts exposed/, 'topless');
	add(/bottomless/, 'bottomless');
	add(/skirt ?lift|raised skirt/, 'skirt lift');
	add(/cleavage/, 'cleavage');
	add(/bare shoulders/, 'bare shoulders');
	add(/wet (clothes|hair|skin)|rain-soaked/, 'wet');
	add(/glasses|spectacles/, 'glasses');
	add(/ribbon|bow/, 'ribbon');

	// Expression / emotion
	add(/blush(es|ing)?|flushed/, 'blush');
	add(/smil(e|es|ing)|grin/, 'smile');
	add(/laugh(s|ing)?|giggl/, 'laughing');
	add(/cry(ing)?|tears|weeping/, 'crying');
	add(/angry|furious|rage/, 'angry');
	add(/surprised|shocked|wide-eyed/, 'surprised');
	add(/expressionless|blank stare/, 'expressionless');
	add(/half-closed eyes|bedroom eyes|seductive look/, 'half-closed eyes');
	add(/parted lips|open mouth|gasping/, 'parted lips');
	add(/moan(s|ing)?|groan/, 'moaning');
	add(/tension|apprehensive|uneasy/, 'tension');
	add(/shy|timid|embarrassed/, 'embarrassed');
	add(/desire|lust|longing|passion/, 'desire');

	// Action / pose
	add(/kiss(es|ing)?/, 'kiss');
	add(/embrac(e|es|ing)|hug(s|ging)?/, 'hug');
	add(/holding hands?|clasped hands?/, 'holding hands');
	add(/intertwined|entwined|cuddling|spooning/, 'embracing');
	add(/lying (on|in) (the )?bed|on the bed/, 'lying on bed');
	add(/sitting/, 'sitting');
	add(/standing/, 'standing');
	add(/kneel(s|ing)?/, 'kneeling');
	add(/walking/, 'walking');
	add(/running/, 'running');
	add(/looking (at|into) (each other|her eyes|his eyes|their eyes)/, 'looking at another');
	add(/looking at viewer|gaze at viewer/, 'looking at viewer');
	add(/pinned|pressing (her|him|them) against/, 'pinned');
	add(/undress(ing)?|stripping|unbuttoning/, 'undressing');
	add(/intercourse|sex|penetrat/, 'intercourse');
	add(/caress(es|ing)?|stroking|fondl/, 'caressing');

	// Shot / framing
	add(/full[- ]body|head to toe/, 'full body');
	add(/upper body|waist-up|waist up/, 'upper body');
	add(/cowboy shot|thigh-up/, 'cowboy shot');
	add(/close[- ]?up|face shot|portrait/, 'close-up');
	add(/wide shot|establishing|long shot/, 'wide shot');
	add(/from (above|side|below)|high angle|low angle/, 'from side');
	add(/over[- ]the[- ]shoulder/, 'over-the-shoulder');
	add(/two[- ]shot|both (of them|characters)/, 'two-shot');

	// Setting / time / lighting
	add(/bedroom|chamber|boudoir/, 'bedroom');
	add(/door(way)?|threshold/, 'door');
	add(/window/, 'window');
	add(/moonlight|moonlit|under the moon/, 'moonlight');
	add(/candlelight|candle ?lit|candles/, 'candlelight');
	add(/sunset|dusk/, 'sunset');
	add(/night/, 'night');
	add(/rain(ing)?|storm/, 'rain');
	add(/forest|woods/, 'forest');
	add(/garden|meadow/, 'garden');
	add(/tavern|inn|bar/, 'tavern');
	add(/castle|throne room|palace/, 'castle');
	add(/classroom|school/, 'classroom');
	add(/library|study/, 'library');
	add(/forest|dungeon|cave/, 'cave');
	add(/dramatic (lighting|shadows)|chiaroscuro/, 'dramatic shadows');
	add(/rim ?light/, 'rim lighting');
	add(/backlit|backlight/, 'backlighting');
	add(/soft light|gentle light/, 'soft lighting');

	// Fallback for explicitly erotic prose when no matching tag hit.
	if (has(/sex|erotic|sen(se|sual)|pant(ing|ed)|thrust|climax|orgasm/)) {
		add(/sex|erotic|sen(se|sual)|pant(ing|ed)|thrust|climax|orgasm/, 'nsfw');
	}

	return normalizeBooruTags(tags, 16).join(', ');
}

/** Map a planner shotType label onto compact booru framing tags. */
export function shotTypeToBooruTags(shotType?: string): string[] {
	const s = (shotType || '').toLowerCase();
	if (!s) return [];
	const tags: string[] = [];
	if (/establish|wide|long shot|scenery/.test(s)) tags.push('wide shot', 'scenery');
	if (/two[- ]?shot|three[- ]?shot|group shot/.test(s)) tags.push(s.includes('three') ? 'three-shot' : 'two-shot');
	if (/medium/.test(s)) tags.push('medium shot');
	if (/cowboy|thigh/.test(s)) tags.push('cowboy shot');
	if (/full[- ]?body|head to toe/.test(s)) tags.push('full body');
	if (/upper[- ]?body|bust|waist/.test(s)) tags.push('upper body');
	if (/close[- ]?up|closeup|face shot|portrait|facial/.test(s)) tags.push('close-up', 'face focus');
	if (/detail|insert|macro/.test(s)) tags.push('close-up', 'focus');
	if (/low[- ]?angle|from below|worm/.test(s)) tags.push('from below');
	if (/high[- ]?angle|from above|bird/.test(s)) tags.push('from above');
	if (/over[- ]?the[- ]?shoulder|ots/.test(s)) tags.push('over-the-shoulder');
	if (/pov|point of view/.test(s)) tags.push('pov');
	if (/dutch|tilt/.test(s)) tags.push('dutch angle');
	if (/profile|side view/.test(s)) tags.push('from side');
	if (/back view|from behind/.test(s)) tags.push('from behind');
	if (/eye|hand|mouth|detail/.test(s)) tags.push('focused');
	if (tags.length === 0) tags.push(s.replace(/\s+/g, ' '));
	return tags;
}

/** Booru-tag counterpart to buildImageCraftSuffix for tag-trained checkpoints. */
export function buildBooruCraftTags(direction: ComicDirection, contentMode: ComicContentMode): string[] {
	const common = ['single panel', 'no text', 'no speech bubble', 'no border'];
	if (direction === 'manga') {
		return ['manga', 'monochrome', 'ink', 'screentone', 'high contrast', 'speed lines', 'detailed lineart', ...common];
	}
	if (direction === 'western') {
		return ['western comic', 'painterly', 'bold colors', 'graphic novel', 'dynamic composition', 'dramatic lighting', ...common];
	}
	const tags = [
		'korean manhwa',
		'webtoon',
		'detailed lineart',
		'cel shading',
		'soft gradient lighting',
		'expressive eyes',
		'cinematic composition',
		'atmospheric depth of field',
		...common
	];
	if (contentMode === 'explicit') tags.unshift('nsfw', 'explicit', 'uncensored', 'mature adult');
	else if (contentMode === 'suggestive') tags.unshift('suggestive', 'sensual');
	return tags;
}

/**
 * Craft layer appended to the final prompt sent to ComfyUI/NIM so even a
 * sparse or generic LLM prompt renders as a composed comic panel.
 */
export function buildImageCraftSuffix(
	direction: ComicDirection,
	contentMode: ComicContentMode
): string {
	if (direction === 'manga') {
		return (
			'manga illustration, high-contrast black ink lineart, screentone shading, dramatic speed lines, ' +
			'expressive eyes, dynamic panel composition, single panel, no panel border, no text, no speech bubbles, no lettering'
		);
	}
	if (direction === 'western') {
		return (
			'western graphic novel panel, painterly color, bold silhouettes, cinematic lighting, dynamic composition, ' +
			'single panel, no panel border, no text, no speech bubbles, no lettering'
		);
	}
	const mood = contentMode === 'explicit' ? 'mature adult manhwa illustration, rich skin shading and fabric tension, ' : '';
	return (
		mood +
		'Korean manhwa / webtoon illustration, crisp tapered ink linework, clean cel shading with soft gradient lighting, ' +
		'expressive detailed eyes, deliberate cinematic framing, dynamic foreshortening, subtle screentone accents, ' +
		'atmospheric depth of field, single panel, no panel border, no text, no speech bubbles, no lettering'
	);
}
