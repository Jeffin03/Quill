<script lang="ts">
	import type { Story, Message } from '$lib/types';
	import type { Comic, ComicPanel } from '$lib/services/db';
	import * as api from '$lib/services/api';
	import * as db from '$lib/services/db';
	import * as imageGen from '$lib/services/imageGen';
	import * as comicEngine from '$lib/services/comicEngine';
	import { addToast } from '$lib/stores';
	import { escapeHtml, truncate, uuid } from '$lib/utils';
	import {
		X,
		Plus,
		Pencil,
		Trash2,
		LoaderCircle,
		Images,
		ChevronLeft,
		Wand2,
		Play,
		CircleStop,
		BookOpen
	} from '@lucide/svelte';

	let {
		story,
		onclose,
		initialSceneId = null
	}: {
		story: Story;
		onclose: () => void;
		initialSceneId?: string | null;
	} = $props();

	let comics = $state<Comic[]>([]);
	let comic = $state<Comic | null>(null);
	let defaultArtStyle = $state('');
	let promptStyle = $state<'booru' | 'prose'>('booru');
	let pendingScene = $state<string | null>(null);

	/** Character cards from the story — the single source of truth for appearance. */
	let characters = $derived(
		(story.cards ?? [])
			.filter((c) => c.type === 'character')
			.map((c) => ({
				id: c.id,
				name: c.title,
				stylePrompt: c.fields?.stylePrompt || '',
				referenceImage: c.fields?.referenceImage || '',
				description: Object.entries(c.fields ?? {})
					.filter(([k]) => k !== 'stylePrompt' && k !== 'referenceImage')
					.map(([k, v]) => `${k}: ${v}`)
					.join(', ')
			}))
	);

	let generatingPanelId = $state<string | null>(null);
	let generatingAll = $state(false);
	let progress = $state({ done: 0, total: 0 });
	let abortController: AbortController | null = null;

	// Panel modal state
	let showPanelModal = $state(false);
	let editingPanel = $state<ComicPanel | null>(null);
	let expandedPanel = $state<ComicPanel | null>(null);
	let panelScene = $state('');
	let panelCaption = $state('');
	let panelShotType = $state('');
	let panelComposition = $state('');
	let panelDialogue = $state('');
	let panelTags = $state('');
	let panelPrompt = $state('');
	let panelAspect = $state('3:4');
	let panelCharacterIds = $state<string[]>([]);

	// New comic modal
	let showNewComicModal = $state(false);
	let newComicTitle = $state('');
	let newComicArtStyle = $state('');

	// Scene → panels modal
	let showSceneModal = $state(false);
	let passages = $state<Message[]>([]);
	let sceneMessageId = $state('');
	let sceneText = $state('');
	let sceneCount = $state(3);
	let sceneLayoutMode = $state<'manhwa-page' | 'single'>('manhwa-page');
	let sceneContentMode = $state<comicEngine.ComicContentMode>('faithful');
	let sceneDirectionStyle = $state<comicEngine.ComicDirection>('manhwa');
	let sceneDirection = $state('');
	let sceneArtStyle = $state('');
	let sceneReplace = $state(false);
	let sceneError = $state('');
	let planningPanels = $state(false);

	let missingCount = $derived(comic ? comic.panels.filter((p) => !p.imageBase64).length : 0);
	let pagedIds = $derived(new Set((comic?.pages ?? []).flatMap((p) => p.panelIds)));
	let standalonePanels = $derived(
		comic
			? comic.panels
					.map((panel, i) => ({ panel, i }))
					.filter(({ panel }) => !pagedIds.has(panel.id))
			: []
	);

	// Load comics
	async function init() {
		const [config, list] = await Promise.all([db.getConfig(), api.listComics(story.id)]);
		defaultArtStyle = config.artStyle || '';
		promptStyle = config.comfyPromptStyle === 'prose' ? 'prose' : 'booru';
		comics = list;
		if (initialSceneId) {
			const source = story.messages.find((m) => m.id === initialSceneId);
			if (source) pendingScene = source.content;
		}
		if (list.length > 0) {
			comic = await api.getComic(list[0].id);
			if (pendingScene) await openSceneModal(pendingScene);
		} else {
			comic = null;
			showNewComicModal = true;
		}
	}

	$effect(() => {
		init();
	});

	async function refreshComic() {
		if (!comic) return;
		comic = await api.getComic(comic.id);
		comics = await api.listComics(story.id);
	}

	// ── Comic CRUD ───────────────────────

	function openNewComic() {
		newComicTitle = '';
		newComicArtStyle = comic?.artStyle || defaultArtStyle;
		showNewComicModal = true;
	}

	async function createComic() {
		if (!newComicTitle.trim()) return;
		comic = await api.createComic({
			storyId: story.id,
			title: newComicTitle.trim(),
			artStyle: newComicArtStyle.trim()
		});
		comics = await api.listComics(story.id);
		showNewComicModal = false;
		newComicTitle = '';
		addToast('Comic created', 'success');
		if (pendingScene) await openSceneModal(pendingScene);
	}

	async function switchComic(id: string) {
		if (comic?.id === id) return;
		comic = await api.getComic(id);
	}

	async function saveComicTitle(e: Event) {
		if (!comic) return;
		const el = e.currentTarget as HTMLInputElement;
		const title = el.value.trim() || 'Untitled Comic';
		if (title !== comic.title) {
			comic.title = title;
			await api.updateComic(comic.id, { title });
			comics = await api.listComics(story.id);
		}
	}

	async function saveComicArtStyle(value: string) {
		if (!comic) return;
		const style = value.trim();
		if (style !== (comic.artStyle || '')) {
			comic.artStyle = style;
			await api.updateComic(comic.id, { artStyle: style });
		}
	}

	// ── Panel CRUD ───────────────────────

	function openAddPanel() {
		editingPanel = null;
		panelScene = '';
		panelCaption = '';
		panelShotType = '';
		panelComposition = '';
		panelDialogue = '';
		panelTags = '';
		panelPrompt = '';
		panelAspect = '3:4';
		panelCharacterIds = [];
		showPanelModal = true;
	}

	function openEditPanel(panel: ComicPanel) {
		editingPanel = panel;
		panelScene = panel.sceneDescription;
		panelCaption = panel.caption ?? '';
		panelShotType = panel.shotType ?? '';
		panelComposition = panel.composition ?? '';
		panelDialogue = panel.dialogue;
		panelTags = (panel.tags ?? []).join(', ');
		panelPrompt = panel.prompt;
		panelAspect = getPanelAspectRatio(panel);
		panelCharacterIds = [...(panel.characterIds ?? [])];
		showPanelModal = true;
	}

	async function savePanel() {
		if (!comic || !panelScene.trim()) {
			addToast('Scene description is required', 'error');
			return;
		}

		const data = {
			sceneDescription: panelScene.trim(),
			caption: panelCaption.trim(),
			shotType: panelShotType.trim(),
			composition: panelComposition.trim(),
			dialogue: panelDialogue.trim(),
			tags: comicEngine.normalizeBooruTags(panelTags),
			prompt: panelPrompt.trim(),
			aspectRatio: panelAspect,
			characterIds: panelCharacterIds
		};

		if (editingPanel) {
			await api.updatePanel(comic.id, editingPanel.id, data);
		} else {
			await api.addPanel(comic.id, data);
		}

		await refreshComic();
		showPanelModal = false;
		addToast(editingPanel ? 'Panel updated' : 'Panel added', 'success');
	}

	async function deletePanel(panelId: string) {
		if (!comic || !confirm('Delete this panel?')) return;
		await api.deletePanel(comic.id, panelId);
		await refreshComic();
		addToast('Panel deleted', 'success');
	}

	function togglePanelCharacter(id: string) {
		panelCharacterIds = panelCharacterIds.includes(id)
			? panelCharacterIds.filter((c) => c !== id)
			: [...panelCharacterIds, id];
	}

	// ── Scene → Panels ───────────────────

	async function openSceneModal(preset?: string) {
		pendingScene = null;
		const validLeaf = story.messages.some((m) => m.id === story.activeBranchId)
			? story.activeBranchId
			: null;
		const branch = await api.getBranchMessages(story.id, validLeaf, story);
		passages = branch.filter((m) => m.role === 'assistant');
		const latest = passages[passages.length - 1];
		const matched = initialSceneId ? passages.find((m) => m.id === initialSceneId) : undefined;
		sceneMessageId = matched?.id ?? (preset ? '' : (latest?.id ?? ''));
		sceneText = preset ?? matched?.content ?? latest?.content ?? '';
		sceneCount = 3;
		sceneLayoutMode = 'manhwa-page';
		sceneContentMode = (comic?.contentMode as comicEngine.ComicContentMode) || 'faithful';
		sceneDirectionStyle =
			(comic?.directionStyle as comicEngine.ComicDirection) || 'manhwa';
		sceneDirection = '';
		sceneArtStyle = comic?.artStyle || defaultArtStyle;
		sceneReplace = false;
		sceneError = '';
		showSceneModal = true;
	}

	function onPassageChange(e: Event) {
		const id = (e.currentTarget as HTMLSelectElement).value;
		sceneMessageId = id;
		const found = passages.find((m) => m.id === id);
		sceneText = found?.content ?? '';
	}

	async function submitScene(illustrate: boolean) {
		if (!comic || planningPanels) return;
		if (!sceneText.trim()) {
			sceneError = 'Select a passage or paste a scene to adapt.';
			return;
		}

		planningPanels = true;
		sceneError = '';
		try {
			const style = sceneArtStyle.trim();
			if (
				style !== (comic.artStyle || '') ||
				sceneDirectionStyle !== (comic.directionStyle || 'manhwa') ||
				sceneContentMode !== (comic.contentMode || 'faithful')
			) {
				await api.updateComic(comic.id, {
					artStyle: style,
					directionStyle: sceneDirectionStyle,
					contentMode: sceneContentMode
				});
				comic.artStyle = style;
				comic.directionStyle = sceneDirectionStyle;
				comic.contentMode = sceneContentMode;
			}

			const planned = await comicEngine.planComicPanels({
				sceneText: sceneText.trim(),
				panelCount: sceneCount,
				artStyle: style || defaultArtStyle,
				contentMode: sceneContentMode,
				directionStyle: sceneDirectionStyle,
				layoutMode: sceneLayoutMode,
				direction: sceneDirection.trim() || undefined,
				storyTitle: story.title,
				storyTone: story.settings?.tone,
				characters
			});

			if (sceneReplace) {
				await api.updateComic(comic.id, { panels: [], pages: [] });
			}
			const added: ComicPanel[] = [];
			for (const p of planned.panels) {
				added.push(
					await api.addPanel(comic.id, {
						sceneDescription: p.sceneDescription,
						caption: p.caption,
						shotType: p.shotType,
						composition: p.composition,
						mustShow: p.mustShow,
						placements: p.placements,
						tags: p.tags,
						dialogue: p.dialogue,
						prompt: p.prompt,
						aspectRatio: p.aspectRatio,
						characterIds: p.characterIds
					})
				);
			}
			const pages = sceneReplace ? [] : [...(comic.pages ?? [])];
			if (
				sceneLayoutMode === 'manhwa-page' &&
				planned.layout !== 'single' &&
				added.length > 1 &&
				comicEngine.getPageLayout(planned.layout)
			) {
				pages.push({
					id: uuid(),
					layout: planned.layout,
					panelIds: added.map((p) => p.id),
					createdAt: new Date().toISOString()
				});
			}
			await api.updateComic(comic.id, { pages });
			await refreshComic();
			showSceneModal = false;
			addToast(`${added.length} panel${added.length === 1 ? '' : 's'} planned`, 'success');

			if (illustrate && comic) {
				const ids = new Set(added.map((p) => p.id));
				await generatePanels(comic.panels.filter((p) => ids.has(p.id)));
			}
		} catch (err) {
			sceneError = (err as Error).message;
			addToast('Comic planning failed: ' + (err as Error).message, 'error');
		} finally {
			planningPanels = false;
		}
	}

	// ── Image Generation ─────────────────

	async function renderPanelImage(panel: ComicPanel, signal?: AbortSignal) {
		if (!comic) return;
		const panelChars = characters.filter((c) => (panel.characterIds ?? []).includes(c.id));
		const bundle = comicEngine.buildPanelPromptBundle({
			scenePrompt: panel.prompt || panel.sceneDescription,
			artStyle: comic.artStyle || defaultArtStyle,
			characters: panelChars,
			directionStyle: (comic.directionStyle as comicEngine.ComicDirection) || 'manhwa',
			contentMode: (comic.contentMode as comicEngine.ComicContentMode) || 'faithful',
			shotType: panel.shotType,
			composition: panel.composition,
			mustShow: panel.mustShow,
			placements: panel.placements,
			tags: panel.tags,
			promptStyle
		});

		const imageBase64 = await imageGen.generateImage({
			prompt: bundle.prompt,
			regions: bundle.regions,
			extraNegativePrompt: comicEngine.antiCropNegative(panel.shotType),
			aspectRatio: getPanelAspectRatio(panel),
			signal
		});
		if (!imageBase64) throw new Error('No image returned from provider');

		await api.updatePanel(comic.id, panel.id, { imageBase64 });
		await refreshComic();
	}

	async function generatePanelImage(panel: ComicPanel) {
		if (generatingPanelId || generatingAll) return;
		generatingPanelId = panel.id;
		try {
			await renderPanelImage(panel);
			addToast('Panel image generated', 'success');
		} catch (err) {
			if ((err as Error).name !== 'AbortError') {
				addToast('Image generation failed: ' + (err as Error).message, 'error');
			}
		} finally {
			generatingPanelId = null;
		}
	}

	async function generatePanels(targets?: ComicPanel[]) {
		if (!comic || generatingPanelId || generatingAll) return;
		const list = targets ?? comic.panels.filter((p) => !p.imageBase64);
		if (list.length === 0) {
			addToast('All panels already have images', 'info');
			return;
		}

		generatingAll = true;
		const controller = new AbortController();
		abortController = controller;
		progress = { done: 0, total: list.length };
		let done = 0;
		let failed = 0;

		for (const panel of list) {
			if (controller.signal.aborted) break;
			generatingPanelId = panel.id;
			try {
				await renderPanelImage(panel, controller.signal);
				done++;
			} catch (err) {
				if ((err as Error).name === 'AbortError' || controller.signal.aborted) break;
				failed++;
				console.error('[ComicView] Panel generation failed:', err);
				addToast(`Panel ${panel.order + 1} failed: ${(err as Error).message}`, 'error');
			} finally {
				generatingPanelId = null;
				progress = { done, total: list.length };
			}
		}

		generatingAll = false;
		abortController = null;
		if (controller.signal.aborted) addToast('Image generation stopped', 'info');
		else if (failed === 0) addToast(`Generated ${done} panel image${done === 1 ? '' : 's'}`, 'success');
	}

	function stopGeneration() {
		abortController?.abort();
	}

	function isLandscape(ratio: string) {
		const [w, h] = ratio.split(':').map(Number);
		return w > h;
	}

	/**
	 * Ratio an image will be displayed at. Composed manhwa pages force each
	 * cell's aspect ratio, so generation must match the cell instead of the
	 * panel's original ratio.
	 */
	function getPanelAspectRatio(panel: ComicPanel): string {
		for (const page of comic?.pages ?? []) {
			const idx = page.panelIds.indexOf(panel.id);
			if (idx === -1) continue;
			const layout = comicEngine.getPageLayout(page.layout);
			const ratio = comicEngine.getLayoutCellAspectRatio(layout, idx);
			if (ratio) return ratio;
		}
		return panel.aspectRatio || '3:4';
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') expandedPanel = null;
	}}
/>

{#if showNewComicModal}
	<div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
		<button
			type="button"
			aria-label="Close"
			class="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
			onclick={() => (comic ? (showNewComicModal = false) : onclose())}
		></button>
		<div
			class="relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-popover border border-border shadow-2xl flex flex-col overflow-hidden"
		>
			<div class="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
				<div class="flex items-center gap-2">
					<div
						class="w-7 h-7 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center"
					>
						<Images size={14} class="text-primary" />
					</div>
					<h2 class="text-foreground">New Comic</h2>
				</div>
				<button
					onclick={() => (comic ? (showNewComicModal = false) : onclose())}
					class="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/6 transition-colors"
				>
					<X size={18} />
				</button>
			</div>
			<div class="px-5 py-4 space-y-3">
				<div>
					<label for="comic-title-input" class="text-xs text-muted-foreground block mb-1.5"
						>Title</label
					>
					<input
						id="comic-title-input"
						bind:value={newComicTitle}
						placeholder="My Comic"
						onkeydown={(e) => {
							if (e.key === 'Enter') createComic();
						}}
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40"
					/>
				</div>
				<div>
					<label for="comic-style-input" class="text-xs text-muted-foreground block mb-1.5"
						>Art style (optional)</label
					>
					<input
						id="comic-style-input"
						bind:value={newComicArtStyle}
						placeholder="e.g. manhwa, ink illustration, dark fantasy…"
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40"
					/>
				</div>
			</div>
			<div class="px-5 py-4 border-t border-border flex gap-3">
				<button
					onclick={() => (comic ? (showNewComicModal = false) : onclose())}
					class="flex-1 py-2.5 rounded-xl bg-white/5 border border-border text-muted-foreground hover:text-foreground hover:bg-white/8 text-sm transition-colors"
				>
					Cancel
				</button>
				<button
					onclick={createComic}
					disabled={!newComicTitle.trim()}
					class="flex-1 py-2.5 rounded-xl bg-primary hover:bg-[#d4a853] text-primary-foreground text-sm disabled:opacity-30 transition-colors"
				>
					Create
				</button>
			</div>
		</div>
	</div>
{/if}

{#if showSceneModal}
	<div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
		<button
			type="button"
			aria-label="Close"
			class="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
			onclick={() => (showSceneModal = false)}
		></button>
		<div
			class="relative w-full sm:max-w-xl h-[92dvh] sm:h-[86dvh] rounded-t-2xl sm:rounded-2xl bg-popover border border-border shadow-2xl flex flex-col overflow-hidden"
		>
			<div class="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
				<div class="flex items-center gap-2">
					<Wand2 size={16} class="text-primary" />
					<h2 class="text-foreground">Adapt a Scene into Comic Panels</h2>
				</div>
				<button
					onclick={() => (showSceneModal = false)}
					class="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/6 transition-colors"
				>
					<X size={18} />
				</button>
			</div>

			<div class="flex-1 overflow-y-auto px-5 py-4 space-y-4">
				<div>
					<label for="scene-passage" class="text-xs text-muted-foreground block mb-1.5">
						Story passage
					</label>
					<select
						id="scene-passage"
						value={sceneMessageId}
						onchange={onPassageChange}
						class="w-full bg-input-background border border-border text-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40"
					>
						<option value="">— Custom scene (edit below) —</option>
						{#each passages as m, i (m.id)}
							<option value={m.id}>
								Passage {i + 1} · {truncate(m.content.replace(/\s+/g, ' '), 72)}
							</option>
						{/each}
					</select>
				</div>

				<div>
					<label for="scene-text" class="text-xs text-muted-foreground block mb-1.5">
						Scene to adapt *
					</label>
					<textarea
						id="scene-text"
						bind:value={sceneText}
						rows={6}
						placeholder="Paste a scene, or choose a passage above…"
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40 resize-y leading-relaxed"
					></textarea>
				</div>

				<div>
					<label for="scene-layout-mode" class="text-xs text-muted-foreground block mb-1.5"
						>Page format</label
					>
					<select
						id="scene-layout-mode"
						bind:value={sceneLayoutMode}
						class="w-full bg-input-background border border-border text-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40"
					>
						<option value="manhwa-page">Manhwa page — sub-panels in a grid / arrangement</option>
						<option value="single">Single full panels — vertical scroll</option>
					</select>
				</div>

				<div class="grid grid-cols-3 gap-2">
					<div>
						<label for="scene-count" class="text-xs text-muted-foreground block mb-1.5"
							>Panels</label
						>
						<select
							id="scene-count"
							bind:value={sceneCount}
							class="w-full bg-input-background border border-border text-foreground rounded-lg px-2.5 py-2 text-sm outline-none focus:border-primary/40"
						>
							{#each [1, 2, 3, 4, 5, 6] as n (n)}
								<option value={n}>{n} panel{n === 1 ? '' : 's'}</option>
							{/each}
						</select>
					</div>
					<div>
						<label for="scene-mode" class="text-xs text-muted-foreground block mb-1.5"
							>Content</label
						>
						<select
							id="scene-mode"
							bind:value={sceneContentMode}
							class="w-full bg-input-background border border-border text-foreground rounded-lg px-2.5 py-2 text-sm outline-none focus:border-primary/40"
						>
							<option value="faithful">Faithful</option>
							<option value="suggestive">Suggestive</option>
							<option value="explicit">Explicit</option>
						</select>
					</div>
					<div>
						<label for="scene-direction" class="text-xs text-muted-foreground block mb-1.5"
							>Direction</label
						>
						<select
							id="scene-direction"
							bind:value={sceneDirectionStyle}
							class="w-full bg-input-background border border-border text-foreground rounded-lg px-2.5 py-2 text-sm outline-none focus:border-primary/40"
						>
							{#each comicEngine.DIRECTION_OPTIONS as d (d.id)}
								<option value={d.id}>{d.label}</option>
							{/each}
						</select>
					</div>
				</div>
				<p class="text-[10px] text-muted-foreground/70 leading-relaxed -mt-2">
					{comicEngine.DIRECTION_OPTIONS.find((d) => d.id === sceneDirectionStyle)?.hint} — varies
					shot types, blocking, eyelines, character consistency and movement across sub-panels.
					{#if sceneLayoutMode === 'manhwa-page'}
						Available arrangements for {sceneCount} panels:
						{comicEngine.layoutsForCount(sceneCount)
							.map((l) => l.label)
							.join(', ')}.
					{/if}
					{#if characters.some((c) => c.referenceImage)}
						Character reference images are attached when your planning model supports vision.
					{/if}
				</p>

				{#if sceneContentMode === 'explicit'}
					<p class="text-[11px] text-amber-300/80 leading-relaxed -mt-2">
						Explicit prompts are passed directly to your ComfyUI model without filtering. Script
						planning uses whichever text model is routed for “Prompts &amp; Comic Script” (OpenRouter,
						LM Studio, Ollama, etc.) — change it in Settings → API Manager if one model refuses.
					</p>
				{/if}

				<div>
					<label for="scene-art-style" class="text-xs text-muted-foreground block mb-1.5"
						>Art style</label
					>
					<input
						id="scene-art-style"
						bind:value={sceneArtStyle}
						placeholder={defaultArtStyle ? `Default: ${defaultArtStyle}` : 'e.g. manhwa, dark ink…'}
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40"
					/>
				</div>

				<div>
					<label for="scene-direction" class="text-xs text-muted-foreground block mb-1.5"
						>Director's notes (optional)</label
					>
					<textarea
						id="scene-direction"
						bind:value={sceneDirection}
						rows={2}
						placeholder="Camera angles, pacing, what to emphasize…"
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40 resize-none"
					></textarea>
				</div>

				{#if comic && comic.panels.length > 0}
					<label class="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
						<input
							type="checkbox"
							bind:checked={sceneReplace}
							class="accent-[#d4a853]"
						/>
						Replace the {comic.panels.length} existing panel{comic.panels.length === 1 ? '' : 's'}
						in this comic
					</label>
				{/if}

				{#if sceneError}
					<div
						class="p-3 rounded-xl bg-red-400/8 border border-red-400/25 text-xs text-red-300 leading-relaxed"
					>
						{sceneError}
					</div>
				{/if}
			</div>

			<div class="px-5 py-4 border-t border-border flex flex-wrap gap-2 shrink-0">
				<button
					onclick={() => (showSceneModal = false)}
					class="flex-1 py-2.5 rounded-xl bg-white/5 border border-border text-muted-foreground hover:text-foreground hover:bg-white/8 text-sm transition-colors"
				>
					Cancel
				</button>
				<button
					onclick={() => submitScene(false)}
					disabled={planningPanels || !sceneText.trim()}
					class="flex-1 py-2.5 rounded-xl bg-white/6 border border-primary/30 text-[#d4a853] hover:bg-primary/10 disabled:opacity-30 text-sm transition-colors"
				>
					{planningPanels ? 'Planning…' : 'Plan only'}
				</button>
				<button
					onclick={() => submitScene(true)}
					disabled={planningPanels || !sceneText.trim()}
					class="flex-1 py-2.5 rounded-xl bg-primary hover:bg-[#d4a853] text-primary-foreground disabled:opacity-30 text-sm transition-colors flex items-center justify-center gap-1.5"
				>
					{#if planningPanels}
						<LoaderCircle size={14} class="animate-spin" />
						Planning…
					{:else}
						<Wand2 size={14} />
						Plan &amp; illustrate
					{/if}
				</button>
			</div>
		</div>
	</div>
{/if}

{#if showPanelModal}
	<div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
		<button
			type="button"
			aria-label="Close"
			class="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
			onclick={() => (showPanelModal = false)}
		></button>
		<div
			class="relative w-full sm:max-w-lg h-[85dvh] sm:h-[80dvh] rounded-t-2xl sm:rounded-2xl bg-popover border border-border shadow-2xl flex flex-col overflow-hidden"
		>
			<div class="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
				<h2 class="text-foreground">{editingPanel ? 'Edit Panel' : 'Add Panel'}</h2>
				<button
					onclick={() => (showPanelModal = false)}
					class="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/6 transition-colors"
				>
					<X size={18} />
				</button>
			</div>
			<div class="flex-1 overflow-y-auto px-5 py-4 space-y-4">
				<div>
					<label for="panel-scene" class="text-xs text-muted-foreground block mb-1.5"
						>Scene Description *</label
					>
					<textarea
						id="panel-scene"
						bind:value={panelScene}
						placeholder="What happens in this panel..."
						rows={3}
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40 resize-none"
					></textarea>
				</div>
				<div>
					<label for="panel-caption" class="text-xs text-muted-foreground block mb-1.5"
						>Caption / Narration</label
					>
					<input
						id="panel-caption"
						bind:value={panelCaption}
						placeholder="Optional narration box..."
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40"
					/>
				</div>
				<div class="grid grid-cols-2 gap-2">
					<div>
						<label for="panel-shot" class="text-xs text-muted-foreground block mb-1.5"
							>Shot type</label
						>
						<input
							id="panel-shot"
							bind:value={panelShotType}
							placeholder="e.g. medium two-shot"
							class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40"
						/>
					</div>
					<div>
						<label for="panel-aspect" class="text-xs text-muted-foreground block mb-1.5"
							>Panel Aspect Ratio</label
						>
						<select
							id="panel-aspect"
							bind:value={panelAspect}
							class="w-full bg-input-background border border-border text-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40"
						>
							{#each comicEngine.PANEL_ASPECT_RATIOS as ratio (ratio)}
								<option value={ratio}>{ratio}</option>
							{/each}
						</select>
					</div>
				</div>
				<div>
					<label for="panel-composition" class="text-xs text-muted-foreground block mb-1.5"
						>Composition / Framing anchor</label
					>
					<textarea
						id="panel-composition"
						bind:value={panelComposition}
						placeholder="Who is foreground/background, left/right, how much of the body is visible, background elements..."
						rows={2}
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40 resize-none"
					></textarea>
				</div>
				<div>
					<label for="panel-tags" class="text-xs text-muted-foreground block mb-1.5">
						Booru tags (editable before generation — used for tag-trained checkpoints)
					</label>
					<textarea
						id="panel-tags"
						bind:value={panelTags}
						placeholder="e.g. 2girls, pink hair, long hair, school uniform, bedroom, wide shot, upper body"
						rows={3}
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40 resize-none"
					></textarea>
					<p class="text-[10px] text-muted-foreground/60 mt-1">
						Comma-separated Danbooru-style tags. The planner fills these for every panel; edit
						or remove tags here before generating.
					</p>
				</div>
				<div>
					<label for="panel-dialogue" class="text-xs text-muted-foreground block mb-1.5"
						>Dialogue / Speech Bubble</label
					>
					<textarea
						id="panel-dialogue"
						bind:value={panelDialogue}
						placeholder="What the character says..."
						rows={2}
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40 resize-none"
					></textarea>
				</div>
				<div>
					<label for="panel-prompt" class="text-xs text-muted-foreground block mb-1.5"
						>Image Prompt (optional — auto-built from scene + characters if blank)</label
					>
					<textarea
						id="panel-prompt"
						bind:value={panelPrompt}
						placeholder="Override the auto-generated image prompt..."
						rows={2}
						class="w-full bg-input-background border border-border text-foreground placeholder:text-muted-foreground rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/40 resize-none"
					></textarea>
				</div>
				{#if characters.length > 0}
					<div>
						<div class="text-xs text-muted-foreground mb-2">Characters in this panel</div>
						<div class="flex flex-wrap gap-1.5">
							{#each characters as c (c.id)}
								<button
									onclick={() => togglePanelCharacter(c.id)}
									class="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs border transition-all
										{panelCharacterIds.includes(c.id)
										? 'bg-primary/12 border-primary/35 text-[#d4a853]'
										: 'bg-white/4 border-border text-muted-foreground hover:border-white/14'}"
								>
									{c.name}
								</button>
							{/each}
						</div>
					</div>
				{/if}
				{#if editingPanel?.imageBase64}
					<div>
						<div class="text-xs text-muted-foreground mb-2">Current Image</div>
						<img
							src="data:image/png;base64,{editingPanel.imageBase64}"
							alt="Panel preview"
							class="w-full max-h-48 object-contain rounded-xl border border-border"
						/>
					</div>
				{/if}
			</div>
			<div class="px-5 py-4 border-t border-border flex gap-3 shrink-0">
				<button
					onclick={() => (showPanelModal = false)}
					class="flex-1 py-2.5 rounded-xl bg-white/5 border border-border text-muted-foreground hover:text-foreground hover:bg-white/8 text-sm transition-colors"
				>
					Cancel
				</button>
				<button
					onclick={savePanel}
					class="flex-1 py-2.5 rounded-xl bg-primary hover:bg-[#d4a853] text-primary-foreground text-sm transition-colors"
				>
					{editingPanel ? 'Save Changes' : 'Add Panel'}
				</button>
			</div>
		</div>
	</div>
{/if}

{#if expandedPanel}
	<div class="fixed inset-0 z-[60] flex flex-col bg-black/95">
		<button
			type="button"
			aria-label="Close"
			class="absolute inset-0 cursor-zoom-out"
			onclick={() => (expandedPanel = null)}
		></button>
		<div class="relative z-10 flex items-center justify-between px-4 py-3 bg-black/60 shrink-0">
			<span class="text-xs uppercase tracking-widest text-white/70">
				{expandedPanel.shotType || 'Panel image'}
			</span>
			<button
				type="button"
				onclick={() => (expandedPanel = null)}
				class="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors"
				aria-label="Close full image"
			>
				<X size={18} />
			</button>
		</div>
		<div class="relative z-10 flex-1 min-h-0 flex items-center justify-center p-3 pointer-events-none">
			<img
				src="data:image/png;base64,{expandedPanel.imageBase64}"
				alt={expandedPanel.sceneDescription || 'Panel image'}
				class="max-w-full max-h-full object-contain rounded-lg shadow-2xl pointer-events-auto"
			/>
		</div>
	</div>
{/if}

{#snippet panelTile(
	panel: ComicPanel,
	i: number,
	inPage: boolean,
	tileClass: string,
	cellAspect: string | undefined,
	fixedRow: boolean
)}
	{@const ratio = panel.aspectRatio || '3:4'}
	<div class="{tileClass} relative group">
		<div
			class="relative w-full overflow-hidden bg-card {inPage
				? 'border-2 border-black/90'
				: 'rounded-lg border border-border shadow-lg shadow-black/30'} {cellAspect ?? ''} {fixedRow
				? 'h-full'
				: ''}"
			style={cellAspect || fixedRow ? '' : `aspect-ratio: ${ratio.replace(':', ' / ')};`}
		>
			{#if panel.imageBase64}
				<button
					type="button"
					onclick={() => (expandedPanel = panel)}
					title="View full image"
					aria-label="View panel {i + 1} full size"
					class="block w-full h-full cursor-zoom-in"
				>
					<img
						src="data:image/png;base64,{panel.imageBase64}"
						alt="Panel {i + 1}"
						class="w-full h-full object-cover"
					/>
				</button>
			{:else}
				<div class="w-full h-full flex items-center justify-center p-4 text-center">
					{#if generatingPanelId === panel.id}
						<div class="flex items-center gap-2 text-xs text-muted-foreground">
							<LoaderCircle size={16} class="animate-spin text-primary" />
							Generating…
						</div>
					{:else}
						<div class="space-y-2">
							{#if panel.shotType}
								<div class="text-[10px] uppercase tracking-wider text-primary/70">
									{panel.shotType}
								</div>
							{/if}
							<p class="text-xs text-muted-foreground/80 line-clamp-4 leading-relaxed">
								{panel.sceneDescription}
							</p>
							<p class="text-[10px] text-primary/60">Click 🎨 to illustrate</p>
						</div>
					{/if}
				</div>
			{/if}

			{#if panel.caption}
				<div class="absolute top-0 inset-x-0 flex p-3 pointer-events-none">
					<div
						class="bg-black/80 text-[#f3e7d0] border-l-2 border-primary/70 px-3 py-2 rounded-r-lg text-[12px] italic leading-relaxed max-w-[85%] pointer-events-auto"
					>
						<!-- eslint-disable-next-line svelte/no-at-html-tags -- escapeHtml prevents XSS -->
						{@html escapeHtml(panel.caption)}
					</div>
				</div>
			{/if}

			{#if panel.dialogue}
				<div class="absolute inset-0 flex flex-col justify-end p-3 pointer-events-none">
					<div
						class="bg-black/75 text-white px-3.5 py-2 rounded-xl text-[13px] leading-relaxed max-w-[85%] pointer-events-auto
							{i % 2 === 0 ? 'self-start rounded-bl-sm' : 'self-end rounded-br-sm'}"
					>
						<!-- eslint-disable-next-line svelte/no-at-html-tags -- escapeHtml prevents XSS -->
						{@html escapeHtml(panel.dialogue)}
					</div>
				</div>
			{/if}

			<div class="hover-reveal-actions absolute top-2 right-2 flex gap-1">
				<button
					onclick={() => openEditPanel(panel)}
					title="Edit panel"
					class="p-1.5 rounded-md bg-black/60 backdrop-blur text-white hover:bg-black/80 transition-colors"
				>
					<Pencil size={13} />
				</button>
				<button
					onclick={() => generatePanelImage(panel)}
					disabled={generatingPanelId !== null || generatingAll}
					title="Generate image"
					class="p-1.5 rounded-md bg-black/60 backdrop-blur text-white hover:bg-black/80 disabled:opacity-30 disabled:pointer-events-none transition-colors"
				>
					{#if generatingPanelId === panel.id}
						<LoaderCircle size={13} class="animate-spin" />
					{:else}
						🎨
					{/if}
				</button>
				<button
					onclick={() => deletePanel(panel.id)}
					title="Delete panel"
					class="p-1.5 rounded-md bg-black/60 backdrop-blur text-white hover:bg-red-400/80 transition-colors"
				>
					<Trash2 size={13} />
				</button>
			</div>
		</div>
	</div>
{/snippet}

<!-- Main comic layout -->
<div class="h-dvh flex flex-col bg-background overflow-hidden">
	<header class="shrink-0 flex items-center gap-2 px-3 py-2.5 border-b border-border bg-sidebar">
		<button
			onclick={onclose}
			class="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/6 transition-colors"
			title="Back to story"
		>
			<ChevronLeft size={17} />
		</button>

		{#if comic}
			{#if comics.length > 1}
				<select
					value={comic.id}
					onchange={(e) => switchComic(e.currentTarget.value)}
					disabled={generatingAll}
					title="Switch comic"
					class="shrink-0 max-w-[120px] bg-input-background border border-border text-muted-foreground text-[11px] rounded-lg px-2 py-1 outline-none focus:border-primary/40 disabled:opacity-40"
				>
					{#each comics as c (c.id)}
						<option value={c.id}>{c.title}</option>
					{/each}
				</select>
			{/if}
			<input
				value={comic.title}
				onblur={saveComicTitle}
				onkeydown={(e) => {
					if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
				}}
				class="flex-1 min-w-0 bg-transparent border-none text-foreground truncate font-serif text-lg outline-none cursor-text hover:text-[#d4a853] transition-colors"
			/>
			<span class="text-[10px] text-muted-foreground shrink-0">
				{comic.panels.length} panel{comic.panels.length === 1 ? '' : 's'}
			</span>
			<button
				onclick={openNewComic}
				disabled={generatingAll}
				title="New comic"
				class="p-1.5 rounded-lg text-muted-foreground hover:text-[#d4a853] hover:bg-white/6 disabled:opacity-30 transition-colors"
			>
				<Plus size={16} />
			</button>
		{/if}
	</header>

	{#if comic}
		<div class="flex flex-1 min-h-0">
			<!-- Character sidebar -->
			<div
				class="w-56 shrink-0 border-r border-border bg-sidebar flex flex-col overflow-y-auto max-md:hidden"
			>
				<div class="px-3 pt-3 pb-2 flex items-center gap-1.5">
					<BookOpen size={11} class="text-primary/70" />
					<div class="text-[10px] text-muted-foreground uppercase tracking-widest">
						Character Cards
					</div>
				</div>
				<div class="flex-1 overflow-y-auto px-2 pb-2 space-y-1">
					{#if characters.length === 0}
						<p class="text-xs text-muted-foreground text-center py-6 px-2 leading-relaxed">
							Add character cards in the Cards tab to keep their appearance consistent across panels.
						</p>
					{:else}
						{#each characters as c (c.id)}
							<div class="flex items-center gap-2 p-2 rounded-lg bg-card border border-border">
								<div
									class="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-xs font-bold bg-primary/15 text-primary border border-primary/30 overflow-hidden"
								>
									{#if c.referenceImage}
										<img
											src={c.referenceImage}
											alt={c.name}
											class="w-full h-full rounded-full object-cover"
										/>
									{:else}
										{c.name.charAt(0).toUpperCase()}
									{/if}
								</div>
								<div class="flex-1 min-w-0">
									<div class="text-xs text-foreground truncate">{c.name}</div>
									{#if c.stylePrompt}
										<div class="text-[10px] text-muted-foreground truncate leading-snug mt-0.5">
											{c.stylePrompt}
										</div>
									{/if}
								</div>
							</div>
						{/each}
					{/if}
				</div>
			</div>

			<!-- Panel grid -->
			<div class="flex-1 overflow-y-auto">
				<div class="flex flex-col items-center gap-6 py-5 px-4 pb-24">
					<!-- Scene / generation toolbar -->
					<div class="w-full max-w-[560px] space-y-2">
						<div class="flex flex-wrap items-center gap-2">
							<button
								onclick={() => openSceneModal()}
								disabled={generatingAll}
								class="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary/15 border border-primary/35 text-[#d4a853] hover:bg-primary/25 disabled:opacity-30 text-xs transition-colors"
							>
								<Wand2 size={13} />
								From scene
							</button>
							{#if missingCount > 0 && !generatingAll}
								<button
									onclick={() => generatePanels()}
									class="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 border border-border text-muted-foreground hover:text-foreground hover:bg-white/8 text-xs transition-colors"
								>
									<Play size={12} />
									Illustrate all ({missingCount})
								</button>
							{/if}
							{#if generatingAll}
								<div
									class="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/5 border border-border text-xs text-muted-foreground"
								>
									<LoaderCircle size={13} class="animate-spin text-primary" />
									<span>Generating {progress.done}/{progress.total}…</span>
									<button
										onclick={stopGeneration}
										title="Stop generation"
										class="p-0.5 text-red-400 hover:text-red-300 transition-colors"
									>
										<CircleStop size={14} />
									</button>
								</div>
							{/if}
							<button
								onclick={openAddPanel}
								disabled={generatingAll}
								class="ml-auto flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white/5 border border-border text-muted-foreground hover:text-foreground hover:bg-white/8 text-xs disabled:opacity-30 transition-colors"
							>
								<Plus size={13} />
								Panel
							</button>
						</div>
						<input
							value={comic.artStyle}
							onchange={(e) => saveComicArtStyle(e.currentTarget.value)}
							placeholder={defaultArtStyle ? `Art style: ${defaultArtStyle}` : 'Art style for this comic…'}
							title="Applied to every generated panel (leave blank to use the default art style)"
							class="w-full bg-input-background/60 border border-border text-foreground placeholder:text-muted-foreground/60 rounded-lg px-3 py-1.5 text-[11px] outline-none focus:border-primary/40"
						/>
					</div>

					{#if comic.panels.length === 0}
						<div class="flex flex-col items-center justify-center py-16 text-center">
							<div
								class="w-14 h-14 rounded-2xl bg-secondary border border-border flex items-center justify-center mb-4"
							>
								<Images size={24} class="text-primary/40" />
							</div>
							<p class="text-foreground mb-1 font-serif text-lg">No panels yet</p>
							<p class="text-sm text-muted-foreground mb-6 max-w-xs leading-relaxed">
								Pick a passage from your story to break into comic panels, or add a single panel by hand.
							</p>
							<div class="flex flex-wrap justify-center gap-2">
								<button
									onclick={() => openSceneModal()}
									class="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary hover:bg-[#d4a853] text-primary-foreground transition-colors text-sm"
								>
									<Wand2 size={15} />
									From scene
								</button>
								<button
									onclick={openAddPanel}
									class="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/5 border border-border text-muted-foreground hover:text-foreground transition-colors text-sm"
								>
									<Plus size={15} />
									Add First Panel
								</button>
							</div>
						</div>
					{:else}
						<!-- Composed manhwa pages (sub-panel grid arrangements) -->
						{#each comic.pages ?? [] as page (page.id)}
							{@const layout = comicEngine.getPageLayout(page.layout)}
							{#if layout}
								<div class="w-full max-w-[640px] space-y-1.5">
									<div class="flex items-center justify-between px-1">
										<span class="text-[10px] uppercase tracking-widest text-muted-foreground">
											{layout.label}
										</span>
									</div>
									<div class="bg-black p-2 rounded-xl border border-border shadow-2xl">
										<div class={layout.gridClass}>
											{#each page.panelIds as pid, idx (pid)}
												{@const panel = comic!.panels.find((p) => p.id === pid)}
												{@const globalIdx = comic!.panels.findIndex((p) => p.id === pid)}
												{#if panel}
													{@render panelTile(
														panel,
														globalIdx,
														true,
														layout.panelClasses[idx] ?? '',
														layout.cellAspectClasses?.[idx],
														!!layout.fixedRowHeight
													)}
												{/if}
											{/each}
										</div>
									</div>
								</div>
							{/if}
						{/each}

						<!-- Standalone / flat panels -->
						{#each standalonePanels as { panel, i } (panel.id)}
							{@const ratio = panel.aspectRatio || '3:4'}
							<div class="w-full flex flex-col items-center">
								{@render panelTile(
									panel,
									i,
									false,
									isLandscape(ratio) ? 'max-w-[520px]' : 'max-w-[360px]',
									undefined,
									false
								)}
								<div class="text-center mt-2">
									<span class="text-[10px] text-muted-foreground">
										Panel {i + 1}{panel.shotType ? ` · ${panel.shotType}` : ''}
									</span>
								</div>
							</div>
						{/each}

						<!-- Add panel button -->
						<button
							onclick={openAddPanel}
							class="w-full max-w-[360px] py-8 rounded-lg border-2 border-dashed border-border text-muted-foreground hover:text-primary hover:border-primary/30 transition-colors flex items-center justify-center gap-2 text-sm"
						>
							<Plus size={16} />
							Add Panel
						</button>
					{/if}
				</div>
			</div>
		</div>
	{/if}
</div>
