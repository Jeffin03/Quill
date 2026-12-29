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
