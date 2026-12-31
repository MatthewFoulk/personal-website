// Phase 4: pulling a book off the 3D shelf, opening it, and turning its pages.
//
// On phones held upright the open book is shown one page at a time; see wantsSinglePage().
//
// When a book is clicked, its shelf box is swapped (in the same frame, so you never see it) for an
// identical-looking book made of parts: a page block, a front cover on a hinge at the spine, and one
// loose page ("leaf") used for page-turn animations. A GSAP timeline slides it out, carries it to the
// middle of the screen while turning it to show the cover, and swings the cover open.
//
// The timeline is never just "played": it's always scrubbed to a moment with tweenTo().
//   0          the book on the shelf           (closing = tween back to here)
//   COVER_TIME the book closed, cover facing you  (the "Cover" button)
//   the end    the book open, details showing  (opening / "Open book")
//
// The text on the pages is HTML laid over the 3D spread. It's split into pages by measuring what
// fits, so nothing has to scroll: spread k shows pages 2k (left) and 2k+1 (right).

import * as THREE from 'three';
import gsap from 'gsap';
import type { ShelfBook } from './bookshelf3d';

const COVER_THICKNESS = 0.025;
const LEAF_THICKNESS = 0.004;
const PAPER = '#f3ead8';
const COVER_TIME = 0.95; // the moment in the timeline when the book is centered, closed, cover forward

// What the shelf stores on each book mesh (mesh.userData), so the opener can rebuild it.
export type BookMeshData = {
	book: ShelfBook;
	width: number;
	height: number;
	depth: number;
	spineTexture: THREE.Texture;
	restZ: number;
	targetZ: number;
};

// ---------------------------------------------------------------------------
// Cover textures: the real cover image, or a generated one for books without
// ---------------------------------------------------------------------------

const coverCache = new Map<string, THREE.Texture>();

// A plain cover for books with no image: the spine color, a frame, the title and author.
function drawGeneratedCover(book: ShelfBook) {
	const canvas = document.createElement('canvas');
	canvas.width = 400;
	canvas.height = 600;
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = book.color;
	ctx.fillRect(0, 0, 400, 600);
	ctx.fillStyle = book.textColor;
	ctx.textAlign = 'center';

	// Split text into lines no wider than the cover allows.
	const wrap = (text: string) => {
		const lines: string[] = [];
		let line = '';
		for (const word of text.split(' ')) {
			const candidate = line ? `${line} ${word}` : word;
			if (ctx.measureText(candidate).width > 320 && line) {
				lines.push(line);
				line = word;
			} else line = candidate;
		}
		lines.push(line);
		return lines;
	};

	// Just the title (subtitle smaller, underneath) and the author.
	const [title, ...rest] = book.title.split(':');
	const subtitle = rest.join(':').trim();
	let y = 190;
	ctx.font = "bold 42px Georgia, 'Times New Roman', serif";
	for (const line of wrap(title.trim())) {
		ctx.fillText(line, 200, y);
		y += 52;
	}
	if (subtitle) {
		ctx.font = "italic 24px Georgia, 'Times New Roman', serif";
		y += 6;
		for (const line of wrap(subtitle)) {
			ctx.fillText(line, 200, y);
			y += 32;
		}
	}
	ctx.font = "26px Georgia, 'Times New Roman', serif";
	ctx.fillText(book.author, 200, 520);
	return canvas;
}

function coverTexture(book: ShelfBook, onReady: (texture: THREE.Texture) => void) {
	const cached = coverCache.get(book.id);
	if (cached) return onReady(cached);
	if (!book.cover) {
		const texture = new THREE.CanvasTexture(drawGeneratedCover(book));
		texture.colorSpace = THREE.SRGBColorSpace;
		coverCache.set(book.id, texture);
		return onReady(texture);
	}
	new THREE.TextureLoader().load(book.cover, (texture) => {
		texture.colorSpace = THREE.SRGBColorSpace;
		coverCache.set(book.id, texture);
		onReady(texture);
	});
}

// Start loading a cover early (on hover), so it's ready by the time the book turns around.
export function preloadCover(book: ShelfBook) {
	coverTexture(book, () => {});
}

// ---------------------------------------------------------------------------
// The openable book
// ---------------------------------------------------------------------------

// Build a book from parts that looks exactly like the shelf box.
// Local axes (same as the shelf box): x = thickness (front cover at +x), y = height, z = depth (spine at +z).
function buildOpenableBook(data: BookMeshData) {
	const { book, width: w, height: h, depth: d, spineTexture } = data;
	const t = COVER_THICKNESS;

	const colorMaterial = new THREE.MeshStandardMaterial({ color: book.color, roughness: 0.7 });
	const paper = new THREE.MeshStandardMaterial({ color: PAPER, roughness: 0.95 });

	// The spine picture is split between the page block (most of it) and the front cover's edge (the last strip),
	// so together they show the whole spine, just like the shelf box did.
	const spinePart = (from: number, to: number) => {
		const texture = spineTexture.clone();
		texture.repeat.x = to - from;
		texture.offset.x = from;
		texture.needsUpdate = true;
		return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.6 });
	};
	const split = (w - t) / w;

	// Page block + back cover + most of the spine. Box faces: +x, -x, +y, -y, +z, -z.
	const body = new THREE.Mesh(new THREE.BoxGeometry(w - t, h, d), [
		paper, // +x: the first page, seen when the cover opens (the right-hand page)
		colorMaterial, // -x: back cover
		paper,
		paper,
		spinePart(0, split), // +z: spine
		paper, // -z: page edges
	]);
	body.position.x = -t / 2;

	// The front cover: a thin slab inside a hinge group. The hinge sits on the spine edge,
	// so rotating the group around y swings the cover open like a real book.
	const coverFront = new THREE.MeshStandardMaterial({ color: book.color, roughness: 0.6 });
	coverTexture(book, (texture) => {
		coverFront.map = texture;
		coverFront.color.set('#ffffff'); // with a picture, don't tint it
		coverFront.needsUpdate = true;
	});
	const cover = new THREE.Mesh(new THREE.BoxGeometry(t, h, d), [
		coverFront, // +x: the cover picture
		paper, // -x: inside of the cover (the left-hand page once open)
		colorMaterial,
		colorMaterial,
		spinePart(split, 1), // +z: the last strip of the spine
		colorMaterial,
	]);
	cover.position.z = -d / 2; // the slab hangs from the hinge toward the page edges
	const hinge = new THREE.Group();
	hinge.position.set(w / 2 - t / 2, 0, d / 2);
	hinge.add(cover);

	// One loose page for page turns, hinged at the spine like the cover. Hidden until a page is turned.
	// It's a hair smaller than the pages, so its edges don't flicker against them.
	const leafMesh = new THREE.Mesh(new THREE.BoxGeometry(LEAF_THICKNESS, h * 0.99, d * 0.99), paper);
	leafMesh.position.z = (-d * 0.99) / 2;
	const leaf = new THREE.Group();
	leaf.position.z = d / 2;
	leaf.add(leafMesh);
	leaf.visible = false;

	const group = new THREE.Group();
	group.add(body, hinge, leaf);
	for (const mesh of [body, cover, leafMesh]) {
		mesh.castShadow = true;
		mesh.receiveShadow = true;
	}
	return { group, hinge, leaf };
}

// ---------------------------------------------------------------------------
// The text on the pages
// ---------------------------------------------------------------------------

function stars(rating: number) {
	const full = Math.floor(rating);
	return '★'.repeat(full) + (rating - full >= 0.25 ? '½' : '') + ` (${rating}/5)`;
}

function element(tag: string, className: string, text?: string) {
	const el = document.createElement(tag);
	if (className) el.className = className;
	if (text) el.textContent = text; // textContent (not innerHTML) so book text can never be read as HTML
	return el;
}

// The first page: title, author and facts.
function detailsPage(book: ShelfBook) {
	const nodes: HTMLElement[] = [element('h2', 'book-title', book.title)];
	if (book.series) {
		nodes.push(element('p', 'book-series', `${book.series}${book.seriesNumber != null ? ` #${book.seriesNumber}` : ''}`));
	}
	nodes.push(element('p', 'book-author', `by ${book.author}`));
	const facts = element('ul', 'book-facts');
	const fact = (label: string, value: string) => {
		const li = element('li', '');
		li.append(element('span', 'fact-label', label), element('span', '', value));
		facts.append(li);
	};
	if (book.rating) fact('My rating', stars(book.rating));
	if (book.finished) {
		const date = new Date(`${book.finished}T00:00:00`);
		fact('Finished', date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));
	}
	if (book.pages) fact('Pages', String(book.pages));
	if (book.published) fact('Published', String(book.published));
	nodes.push(facts);
	return nodes;
}

// Everything after the first page, as a list of blocks (headings, paragraphs, quotes) to flow onto pages.
type Block = { tag: 'h3' | 'p' | 'blockquote' | 'a'; text: string; className?: string; href?: string };

function flowingBlocks(book: ShelfBook) {
	const blocks: Block[] = [];
	const section = (heading: string, text: string) => {
		blocks.push({ tag: 'h3', text: heading });
		for (const paragraph of text.split(/\n\s*\n/)) blocks.push({ tag: 'p', text: paragraph.trim() });
	};
	if (book.summary) section('Summary', book.summary);
	if (book.review) section('My review', book.review);
	if (book.quotes?.length) {
		blocks.push({ tag: 'h3', text: 'Quotes' });
		for (const quote of book.quotes) blocks.push({ tag: 'blockquote', text: quote });
	}
	if (!book.summary && !book.review) blocks.push({ tag: 'p', text: 'No summary yet.', className: 'empty' });
	blocks.push({ tag: 'a', text: 'Full page →', className: 'full-page', href: `/shelves/books/${book.id}` });
	return blocks;
}

function blockElement(block: Block) {
	const el = element(block.tag, block.className ?? '', block.text);
	if (block.href) (el as HTMLAnchorElement).href = block.href;
	return el;
}

// Pour the blocks onto pages. `measure` is an invisible page, exactly the size of a real one:
// each block is put in it, and if the page now overflows, it moves to the next page instead.
// A paragraph too long for the space left is split between sentences (or, failing that, words).
function paginate(blocks: Block[], measure: HTMLElement) {
	const pages: HTMLElement[][] = [];
	let page: HTMLElement[] = [];
	const overflows = () => measure.scrollHeight > measure.clientHeight + 1;
	const startNewPage = () => {
		if (page.length) pages.push(page);
		page = [];
		measure.replaceChildren();
	};

	// Fit as much of a paragraph's text as possible on this page; return the rest as a new block.
	const fitPart = (block: Block, splitter: RegExp) => {
		const pieces = block.text.split(splitter);
		if (pieces.length < 2) return null;
		const el = blockElement(block);
		measure.append(el);
		let count = 0;
		for (let i = 1; i < pieces.length; i++) {
			el.textContent = pieces.slice(0, i).join(' ');
			if (overflows()) break;
			count = i;
		}
		if (count === 0) {
			el.remove();
			return null;
		}
		el.textContent = pieces.slice(0, count).join(' ');
		return { el, rest: { ...block, text: pieces.slice(count).join(' ') } };
	};
	const sentences = /(?<=[.!?…]["”’)]?)\s+/; // a space after . ! ? or … (and maybe a closing quote)
	const words = /\s+/;

	measure.replaceChildren();
	const queue = [...blocks];
	while (queue.length) {
		const block = queue.shift()!;
		const el = blockElement(block);
		measure.append(el);
		if (!overflows()) {
			page.push(el);
			continue;
		}
		el.remove();

		if (block.tag === 'p' || block.tag === 'blockquote') {
			const part = fitPart(block, sentences) ?? (page.length === 0 ? fitPart(block, words) : null);
			if (part) {
				page.push(part.el);
				startNewPage();
				queue.unshift(part.rest);
				continue;
			}
		}
		if (page.length === 0) {
			// Too big even for an empty page, and can't be split: it gets a page to itself (and is cut off).
			measure.append(el);
			page.push(el);
			startNewPage();
			continue;
		}
		// Don't leave a heading stranded at the bottom of a page: carry it over with its text.
		const heading = page.length > 1 && page[page.length - 1].tagName === 'H3' ? page.pop()! : null;
		startNewPage();
		if (heading) {
			measure.append(heading);
			page.push(heading);
		}
		queue.unshift(block);
	}
	startNewPage();
	measure.replaceChildren();
	return pages;
}

// ---------------------------------------------------------------------------
// The opener: one book open at a time
// ---------------------------------------------------------------------------

type View = 'opening' | 'open' | 'to-cover' | 'cover' | 'closing';

// Narrow, upright screens (phones held normally) show one page at a time: the camera zooms in so a single
// page fills the screen, and the book slides over to show the left or right page. Everything else shows the
// whole spread, like a desktop: including a phone turned sideways, where both pages fit side by side.
const SINGLE_PAGE_BELOW = 760; // px of window width
export function wantsSinglePage() {
	return window.innerWidth < SINGLE_PAGE_BELOW && window.innerHeight > window.innerWidth;
}

export function createBookOpener(options: {
	scene: THREE.Scene;
	camera: THREE.PerspectiveCamera;
	canvas: HTMLCanvasElement; // the 3D canvas, so the panel can be lined up with it on the screen
	panel: HTMLElement; // the two HTML pages laid over the spread
	closeButton: HTMLElement; // the Close button in the top-right corner
	frontOfShelf: number; // z of the shelf's front edge; the dimming layer sits just in front of it
}) {
	const { scene, camera, canvas, panel, closeButton, frontOfShelf } = options;
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	const pageLeft = panel.querySelector<HTMLElement>('.page-left')!;
	const pageRight = panel.querySelector<HTMLElement>('.page-right')!;

	// Faint arrows at the outer edges of the page(s), like an e-reader's side buttons: a hint that
	// there are more pages that way. Clicking one turns the page.
	const arrow = (direction: 1 | -1) => {
		const button = element('button', `page-arrow ${direction === 1 ? 'next' : 'prev'}`, direction === 1 ? '›' : '‹');
		button.setAttribute('type', 'button');
		button.setAttribute('aria-label', direction === 1 ? 'Next page' : 'Previous page');
		button.addEventListener('click', () => turn(direction));
		panel.append(button);
		return button;
	};
	const prevArrow = arrow(-1);
	const nextArrow = arrow(1);

	// The invisible page used for measuring. It lives in the panel so it gets the same font size.
	const measure = element('div', 'page page-measure');
	measure.setAttribute('aria-hidden', 'true');
	panel.append(measure);

	// A dark see-through layer between the shelf and the open book, faded in to dim the shelf.
	const dim = new THREE.Mesh(
		new THREE.PlaneGeometry(200, 200),
		new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0, depthWrite: false }),
	);
	dim.position.z = frontOfShelf + 1.6;
	dim.visible = false;
	scene.add(dim);

	let current: {
		mesh: THREE.Mesh;
		data: BookMeshData;
		group: THREE.Group;
		slider: THREE.Group; // holds the book; slid sideways in single-page mode to show the left or right page
		leaf: THREE.Group;
		timeline: gsap.core.Timeline;
		scrub: gsap.core.Tween | null; // the tweenTo() currently moving the timeline, if any
		view: View;
		blocks: Block[];
		pages: HTMLElement[][];
		pagesFor: string; // the page size the pages were measured for, e.g. "412x530"
		spread: number;
		single: boolean; // one page at a time (phones)
		distance: number; // how far from the camera the open book was placed (for the screen shape it opened on)
		aspect: number; // the screen shape (width / height) its layout is fitted to now
		zoomZ: number; // extra nudge toward the camera, when the screen changed shape after opening
		side: 0 | 1; // single-page mode: showing the left (0) or right (1) page of the spread
		turning: gsap.core.Animation | null; // a page turn (or slide) in progress
	} | null = null;
	const panelState = { opacity: 0 };
	const originalTitle = document.title;

	// Where the slider should be: in single-page mode, shifted so the page being read is centered
	// (the left page is centered when the book moves right by half a page width, and vice versa).
	// Otherwise, and whenever the book is closed, not shifted at all.
	function slideX(c: NonNullable<typeof current>) {
		const closed = c.view === 'cover' || c.view === 'to-cover' || c.view === 'closing';
		if (!c.single || closed) return 0;
		return c.side === 0 ? c.data.depth / 2 : -c.data.depth / 2;
	}

	// And how far toward the camera: the re-fit after the screen changed shape (see adjustToScreen), but
	// only while the book is open. The opening and closing animations happen at its original distance.
	function slideZ(c: NonNullable<typeof current>) {
		const closed = c.view === 'cover' || c.view === 'to-cover' || c.view === 'closing';
		return closed ? 0 : c.zoomZ;
	}

	// How far from the camera an open book should be so it fits the screen: the open spread (2 × depth wide)
	// fills about 85% of the screen width, or 80% of its height, whichever comes first. In single-page mode
	// it's one page (1 × depth) that should fill the width.
	function fitDistance(single: boolean, data: BookMeshData) {
		const viewHeightAt1 = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); // visible height 1 unit away
		const fitWidth = single ? data.depth / 0.92 : (2 * data.depth) / 0.85;
		return Math.max(fitWidth / (viewHeightAt1 * camera.aspect), data.height / (0.8 * viewHeightAt1));
	}

	// Move the timeline to a moment (smoothly), then call `done`. The slider moves along with it.
	function scrubTo(time: number, view: View, done: () => void) {
		if (!current) return;
		const c = current;
		c.scrub?.kill();
		const from = c.timeline.time();
		c.view = view;
		updateControls();
		c.scrub = c.timeline.tweenTo(time, {
			ease: 'none',
			onComplete: () => {
				c.scrub = null;
				done();
			},
		});
		// When opening, slide while the cover swings open (not while the book is still flying over).
		const delay = time > COVER_TIME && from < COVER_TIME ? (COVER_TIME - from) / c.timeline.timeScale() : 0;
		gsap.killTweensOf(c.slider.position);
		gsap.to(c.slider.position, {
			x: slideX(c),
			z: slideZ(c),
			duration: Math.max(0.01, c.scrub.duration() - delay),
			delay,
			ease: 'power2.inOut',
		});
	}

	function open(mesh: THREE.Mesh, viewCenterY: number) {
		if (current) return;
		const data = mesh.userData as BookMeshData;
		const { book, width: w, height: h, depth: d } = data;
		const single = wantsSinglePage();

		// Swap the shelf box for the openable book, at exactly the same spot and tilt.
		const { group, hinge, leaf } = buildOpenableBook(data);
		group.position.copy(mesh.position);
		group.rotation.z = mesh.rotation.z;
		mesh.visible = false;
		const slider = new THREE.Group(); // at the origin, so the book's position is still in world units
		slider.add(group);
		scene.add(slider);

		// Where the book ends up: centered, at the distance where it fits the screen.
		const distance = fitDistance(single, data);
		const target = new THREE.Vector3(0, viewCenterY, camera.position.z - distance - w / 2);

		dim.visible = true;
		dim.position.y = viewCenterY;

		const timeline = gsap.timeline({
			paused: true,
			defaults: { ease: 'power2.inOut' },
			onUpdate: () => {
				panel.style.opacity = String(panelState.opacity);
				// While the text is invisible (e.g. looking at the cover), clicks go through to the book.
				panel.style.visibility = panelState.opacity > 0.01 ? 'visible' : 'hidden';
			},
		});
		timeline
			// 1. Slide straight out of the shelf (and stand up straight, if it was leaning).
			.to(group.position, { z: mesh.position.z + 1.3, duration: 0.35, ease: 'power2.out' }, 0)
			.to(group.rotation, { z: 0, duration: 0.35, ease: 'power2.out' }, 0)
			// 2. Travel to the middle, turning a quarter turn to show the front cover; dim the shelf.
			.to(group.position, { x: target.x, y: target.y, z: target.z, duration: 0.6 }, 0.35)
			.to(group.rotation, { y: -Math.PI / 2, duration: 0.6 }, 0.35)
			.to(dim.material, { opacity: 0.7, duration: 0.5 }, 0.45)
			// (COVER_TIME = 0.95: the book is centered and closed, showing its cover.)
			// 3. Swing the cover open, sliding over so the spine ends up in the middle of the screen.
			.to(hinge.rotation, { y: -Math.PI, duration: 0.65 }, COVER_TIME)
			.to(group.position, { x: target.x + d / 2, duration: 0.65 }, COVER_TIME)
			// 4. Fade in the text on the pages.
			.to(panelState, { opacity: 1, duration: 0.25, ease: 'none' }, 1.55);
		if (reducedMotion) timeline.timeScale(6);

		current = {
			mesh, data, group, slider, leaf, timeline,
			scrub: null,
			view: 'opening',
			blocks: flowingBlocks(book),
			pages: [],
			pagesFor: '',
			spread: 0,
			single,
			side: 0,
			distance,
			aspect: camera.aspect,
			zoomZ: 0,
			turning: null,
		};
		panel.hidden = false;
		panel.style.opacity = '0';
		panel.style.visibility = 'hidden';
		closeButton.hidden = false;
		document.documentElement.style.overflow = 'hidden'; // no scrolling the shelf while a book is open
		document.title = `${book.title} · Bookshelf`;
		history.pushState({ openBook: book.id }, '', `/shelves/books/${book.id}`);
		scrubTo(timeline.duration(), 'opening', () => setView('open'));
	}

	function setView(view: View) {
		if (!current) return;
		current.view = view;
		updateControls();
	}

	// --- Cover view: back to the closed book, and open again.
	function showCover() {
		if (!current || current.turning || !['open', 'opening'].includes(current.view)) return;
		scrubTo(COVER_TIME, 'to-cover', () => setView('cover'));
	}
	function openFromCover() {
		if (!current || !['cover', 'to-cover'].includes(current.view)) return;
		scrubTo(current.timeline.duration(), 'opening', () => setView('open'));
	}

	// --- Turning pages.
	const pageCount = () => (current?.pages.length ?? 0) + 1; // + 1 for the details page
	const spreadCount = () => Math.ceil(pageCount() / 2);

	// Put spread k's two pages into the left and right HTML pages.
	function showSpread() {
		if (!current) return;
		const { pages, spread } = current;
		const fill = (pageEl: HTMLElement, index: number) => {
			// Page 0 is the details page; the flowing pages come after it.
			const nodes = index === 0 ? detailsPage(current!.data.book) : (pages[index - 1] ?? []);
			pageEl.replaceChildren(...nodes);
			pageEl.classList.toggle('is-details', index === 0);
			if (index > 0 && nodes.length) pageEl.append(element('span', 'page-number', String(index + 1)));
		};
		fill(pageLeft, spread * 2);
		fill(pageRight, spread * 2 + 1);
		updateControls();
	}

	// Single-page mode, within one spread: slide the book to show its other page. No page turns.
	function slideTo(side: 0 | 1) {
		const c = current!;
		c.side = side;
		c.turning = gsap.to(c.slider.position, {
			x: slideX(c),
			duration: 0.45,
			ease: 'power2.inOut',
			onComplete: () => (c.turning = null),
		});
		if (reducedMotion) c.turning.timeScale(4);
		updateControls();
	}

	function turn(direction: 1 | -1) {
		if (!current) return;
		const c = current;
		if (c.view === 'cover' || c.view === 'to-cover') {
			if (direction === 1) openFromCover();
			return;
		}
		// Going back from the first page means "show me the cover", which works even while it's still opening.
		if (direction === -1 && c.spread === 0 && c.side === 0 && c.view === 'opening') return showCover();
		if (c.view !== 'open' || c.turning) return;

		if (c.single) {
			// Left page -> right page of the same spread (if there is one), or back: just slide.
			if (direction === 1 && c.side === 0) {
				if (c.spread * 2 + 1 < pageCount()) slideTo(1);
				return;
			}
			if (direction === -1 && c.side === 1) return slideTo(0);
		}
		const next = c.spread + direction;
		if (next < 0) return showCover();
		if (next >= spreadCount()) return;

		const { leaf, data } = c;
		// The right-hand page's surface is the top of the page block, at x = w/2 - t; the left-hand page
		// is the inside of the open cover, at x = w/2. The leaf rides from one to the other as it turns.
		const rightX = data.width / 2 - COVER_THICKNESS + LEAF_THICKNESS / 2 + 0.002;
		const leftX = data.width / 2 + LEAF_THICKNESS / 2 + 0.002;
		const forward = direction === 1;
		const pageEls = [pageLeft, pageRight];
		// Single-page mode: follow the turning page over (forward lands on a left page, back on a right one).
		if (c.single) c.side = forward ? 0 : 1;
		prevArrow.classList.add('off'); // hidden mid-turn; showSpread() brings back the right ones
		nextArrow.classList.add('off');

		const turning = gsap.timeline({
			onComplete: () => {
				c.turning = null;
				leaf.visible = false;
				if (current === c) repaginateIfNeeded(); // in case the window was resized mid-turn
			},
		});
		c.turning = turning;
		turning
			.to(pageEls, { opacity: 0, duration: 0.12, ease: 'none' })
			.call(() => {
				leaf.visible = true;
				leaf.position.x = forward ? rightX : leftX;
				leaf.rotation.y = forward ? 0 : -Math.PI;
			})
			.to(leaf.rotation, { y: forward ? -Math.PI : 0, duration: 0.55, ease: 'power1.inOut' })
			.to(leaf.position, { x: forward ? leftX : rightX, duration: 0.55, ease: 'power1.inOut' }, '<')
			.to(c.slider.position, { x: slideX(c), duration: 0.55, ease: 'power2.inOut' }, '<')
			.call(() => {
				c.spread = next;
				showSpread();
			})
			.to(pageEls, { opacity: 1, duration: 0.15, ease: 'none' });
		if (reducedMotion) turning.timeScale(4);
	}

	// Show whether each page can be clicked (the cursor turns into an arrow): the left page always can
	// (back a spread, or to the cover); the right page unless this is the last spread.
	function updateControls() {
		if (!current) return;
		const { spread, side, single, view } = current;
		pageLeft.classList.add('can-turn');
		pageRight.classList.toggle('can-turn', spread < spreadCount() - 1);

		// The arrows only point where there's another page (not back to the cover, not past the end).
		const reading = view === 'open' || view === 'opening';
		const page = single ? spread * 2 + side : spread * 2 + 1; // the last page on screen
		const firstOnScreen = single ? page : spread * 2;
		prevArrow.classList.toggle('off', !reading || firstOnScreen === 0);
		nextArrow.classList.toggle('off', !reading || page >= pageCount() - 1);
		// Single-page mode: the arrows sit at the edges of whichever page is showing.
		panel.classList.toggle('single', single);
		panel.classList.toggle('side-1', single && side === 1);
	}

	// Measure the pages again if the page size changed (first time the book opens, or the window was resized).
	let pageWidth = 0, pageHeight = 0;
	function repaginateIfNeeded() {
		if (!current || current.turning) return;
		const key = `${Math.round(pageWidth)}x${Math.round(pageHeight)}`;
		if (key === current.pagesFor) return;
		measure.style.width = `${pageWidth}px`;
		measure.style.height = `${pageHeight}px`;
		current.pages = paginate(current.blocks, measure);
		current.pagesFor = key;
		current.spread = Math.min(current.spread, spreadCount() - 1);
		if (current.spread * 2 + current.side >= pageCount()) current.side = 0;
		showSpread();
	}

	// --- Closing goes through the browser history, so Escape, the close button and the Back button all
	// behave the same: going back to the shelf's address triggers `popstate`, which plays it in reverse.
	function reverse() {
		if (!current || current.view === 'closing') return;
		const c = current;
		c.turning?.kill();
		c.turning = null;
		c.leaf.visible = false;
		gsap.set([pageLeft, pageRight], { opacity: 1 });
		closeButton.hidden = true;
		scrubTo(0, 'closing', () => finishClosing(c));
	}

	// The timeline is all the way back at the start: put the real shelf book back and tidy up.
	function finishClosing(c: NonNullable<typeof current>) {
		if (current !== c) return;
		const { mesh, data, slider } = c;
		mesh.visible = true;
		data.targetZ = data.restZ; // ease back into the shelf
		scene.remove(slider);
		dim.visible = false;
		panel.hidden = true;
		closeButton.hidden = true;
		document.documentElement.style.overflow = '';
		document.title = originalTitle;
		current = null;
	}

	function close() {
		if (!current || current.view === 'closing') return;
		if (history.state?.openBook) history.back();
		else reverse();
	}

	window.addEventListener('popstate', reverse);
	window.addEventListener('keydown', (event) => {
		if (!current) return;
		if (event.key === 'Escape') close();
		else if (event.key === 'ArrowRight') turn(1);
		else if (event.key === 'ArrowLeft') turn(-1);
		else return;
		event.preventDefault();
	});
	closeButton.addEventListener('click', close);

	// Clicking the pages. Spread view: the left page goes back (from the first spread, to the cover), the
	// right page goes on. Single-page view: tapping the left edge of the screen goes back, anywhere else on.
	// Not when clicking a link, when the click ends a text selection, or right after a swipe.
	let swiped = false;
	const pageClick = (direction: 1 | -1) => (event: MouseEvent) => {
		if (swiped || (event.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return;
		if (current?.single) direction = event.clientX < window.innerWidth * 0.3 ? -1 : 1;
		turn(direction);
	};
	pageLeft.addEventListener('click', pageClick(-1));
	pageRight.addEventListener('click', pageClick(1));

	// Swiping (touch): swipe left for the next page, right for the previous one.
	let swipeStart: { x: number; y: number } | null = null;
	panel.addEventListener('pointerdown', (event) => {
		swiped = false;
		swipeStart = event.pointerType === 'touch' ? { x: event.clientX, y: event.clientY } : null;
	});
	panel.addEventListener('pointerup', (event) => {
		if (!swipeStart) return;
		const dx = event.clientX - swipeStart.x;
		const dy = event.clientY - swipeStart.y;
		swipeStart = null;
		if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
			swiped = true; // so the click that follows doesn't also turn a page
			turn(dx < 0 ? 1 : -1);
		}
	});

	// A click on the 3D scene while a book is open: on the closed book, open it; off the book, close it.
	function handleClick(raycaster: THREE.Raycaster) {
		if (!current) return;
		const onBook = raycaster.intersectObject(current.group, true).length > 0;
		if (!onBook) close();
		else if (current.view === 'cover' || current.view === 'to-cover') openFromCover();
	}

	// Turned the phone (or the window changed shape a lot) while a book is open: move it nearer or farther so
	// it fits again, and switch between one page and two if the new shape wants the other. Only when the
	// book is fully open and nothing's moving (not mid-page-turn, not opening, closing or on the cover);
	// until then this just waits, and it's checked again every frame. The text then re-flows to the new
	// page size by itself (see repaginateIfNeeded), staying on the same spread.
	function adjustToScreen() {
		const c = current!;
		const shapeChanged = Math.abs(Math.log(camera.aspect / c.aspect)) > Math.log(1.25); // 25% or more
		const single = wantsSinglePage();
		if (!shapeChanged && single === c.single) return;
		if (c.view !== 'open' || c.turning || c.scrub) return;
		c.single = single;
		c.side = 0;
		c.aspect = camera.aspect;
		c.zoomZ = c.distance - fitDistance(single, c.data);
		gsap.killTweensOf(c.slider.position);
		c.turning = gsap.to(c.slider.position, {
			x: slideX(c),
			z: c.zoomZ,
			duration: 0.45,
			ease: 'power2.inOut',
			onComplete: () => (c.turning = null),
		});
		updateControls();
	}

	// Every frame while a book is open: keep the HTML panel lined up with the 3D spread.
	// The spread's corners (in the book's own coordinates) are projected onto the screen.
	const corner = new THREE.Vector3();
	function update() {
		if (!current) return;
		adjustToScreen();
		const { group, data, timeline } = current;
		const { width: w, height: h, depth: d } = data;
		group.updateWorldMatrix(true, false); // use this frame's position (incl. the slider), not last frame's
		const rect = canvas.getBoundingClientRect(); // where the canvas is on the screen
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		for (const [z, y] of [[-d / 2, h / 2], [-d / 2, -h / 2], [1.5 * d, h / 2], [1.5 * d, -h / 2]]) {
			corner.set(w / 2, y, z);
			group.localToWorld(corner).project(camera); // -> screen coordinates from -1 to 1
			const sx = rect.left + ((corner.x + 1) / 2) * rect.width;
			const sy = rect.top + ((1 - corner.y) / 2) * rect.height;
			minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
			minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
		}
		Object.assign(panel.style, {
			left: `${minX}px`,
			top: `${minY}px`,
			width: `${maxX - minX}px`,
			height: `${maxY - minY}px`,
			fontSize: `${Math.max(11, (maxX - minX) / 62)}px`, // text scales with the size of the book
		});
		pageWidth = (maxX - minX) / 2;
		pageHeight = maxY - minY;
		// From COVER_TIME on, the book is at its final distance, so its pages are their final size.
		if (timeline.time() >= COVER_TIME - 0.001 && current.view !== 'closing') repaginateIfNeeded();
	}

	return {
		open,
		close,
		update,
		handleClick,
		isActive: () => current !== null,
	};
}
