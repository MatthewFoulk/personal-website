// Phase 4: pulling a book off the 3D shelf and opening it.
//
// When a book is clicked, its shelf box is swapped (in the same frame, so you never see it) for an
// identical-looking book made of parts: a page block plus a front cover on a hinge at the spine.
// A GSAP timeline then slides it out, carries it to the middle of the screen while turning it to
// show the cover, and swings the cover open. The book's details fade in on the open pages (as HTML
// laid over the 3D spread). Playing the same timeline backwards puts the book back.

import * as THREE from 'three';
import gsap from 'gsap';
import type { ShelfBook } from './bookshelf3d';

const COVER_THICKNESS = 0.025;
const PAPER = '#f3ead8';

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
	ctx.strokeStyle = book.textColor;
	ctx.globalAlpha = 0.5;
	ctx.lineWidth = 3;
	ctx.strokeRect(24, 24, 352, 552);
	ctx.globalAlpha = 1;
	ctx.fillStyle = book.textColor;
	ctx.textAlign = 'center';

	// Title, wrapped onto as many lines as it needs.
	ctx.font = "bold 40px Georgia, 'Times New Roman', serif";
	const words = book.title.split(':')[0].split(' ');
	const lines: string[] = [];
	let line = '';
	for (const word of words) {
		const candidate = line ? `${line} ${word}` : word;
		if (ctx.measureText(candidate).width > 310 && line) {
			lines.push(line);
			line = word;
		} else line = candidate;
	}
	lines.push(line);
	lines.forEach((l, i) => ctx.fillText(l, 200, 200 + i * 50));

	ctx.font = "24px Georgia, 'Times New Roman', serif";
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
		paper, // +x: the first page, seen when the cover opens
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
		paper, // -x: inside of the cover (the left page once open)
		colorMaterial,
		colorMaterial,
		spinePart(split, 1), // +z: the last strip of the spine
		colorMaterial,
	]);
	cover.position.z = -d / 2; // the slab hangs from the hinge toward the page edges
	const hinge = new THREE.Group();
	hinge.position.set(w / 2 - t / 2, 0, d / 2);
	hinge.add(cover);

	const group = new THREE.Group();
	group.add(body, hinge);
	for (const mesh of [body, cover]) {
		mesh.castShadow = true;
		mesh.receiveShadow = true;
	}
	return { group, hinge };
}

// ---------------------------------------------------------------------------
// The details shown on the open pages (HTML laid over the 3D spread)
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

function fillPanel(panel: HTMLElement, book: ShelfBook) {
	const leftPage = panel.querySelector<HTMLElement>('.page-left')!;
	const rightPage = panel.querySelector<HTMLElement>('.page-right')!;
	leftPage.replaceChildren();
	rightPage.replaceChildren();

	leftPage.append(element('h2', 'book-title', book.title));
	if (book.series) {
		leftPage.append(element('p', 'book-series', `${book.series}${book.seriesNumber != null ? ` #${book.seriesNumber}` : ''}`));
	}
	leftPage.append(element('p', 'book-author', `by ${book.author}`));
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
	leftPage.append(facts);

	if (book.summary) {
		rightPage.append(element('h3', '', 'Summary'));
		for (const paragraph of book.summary.split(/\n\s*\n/)) rightPage.append(element('p', '', paragraph));
	}
	if (book.review) {
		rightPage.append(element('h3', '', 'My review'));
		for (const paragraph of book.review.split(/\n\s*\n/)) rightPage.append(element('p', '', paragraph));
	}
	if (!book.summary && !book.review) rightPage.append(element('p', 'empty', 'No summary yet.'));
	const link = element('a', 'full-page', 'Full page →') as HTMLAnchorElement;
	link.href = `/shelves/books/${book.id}`;
	rightPage.append(link);
}

// ---------------------------------------------------------------------------
// The opener: one book open at a time
// ---------------------------------------------------------------------------

export function createBookOpener(options: {
	scene: THREE.Scene;
	camera: THREE.PerspectiveCamera;
	panel: HTMLElement;
	frontOfShelf: number; // z of the shelf's front edge; the dimming layer sits just in front of it
}) {
	const { scene, camera, panel, frontOfShelf } = options;
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
		timeline: gsap.core.Timeline;
		closing: boolean;
	} | null = null;
	const panelState = { opacity: 0 };
	const originalTitle = document.title;

	function open(mesh: THREE.Mesh, viewCenterY: number) {
		if (current) return;
		const data = mesh.userData as BookMeshData;
		const { book, width: w, height: h, depth: d } = data;

		// Swap the shelf box for the openable book, at exactly the same spot and tilt.
		const { group, hinge } = buildOpenableBook(data);
		group.position.copy(mesh.position);
		group.rotation.z = mesh.rotation.z;
		mesh.visible = false;
		scene.add(group);
		fillPanel(panel, book);

		// Where the book ends up: centered, close enough that the open spread (2 × depth wide)
		// fills about 85% of the screen width, or 80% of its height, whichever comes first.
		const viewHeightAt1 = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); // visible height 1 unit away
		const distance = Math.max((2 * d) / (0.85 * viewHeightAt1 * camera.aspect), h / (0.8 * viewHeightAt1));
		const target = new THREE.Vector3(0, viewCenterY, camera.position.z - distance - w / 2);

		dim.visible = true;
		dim.position.y = viewCenterY;

		const timeline = gsap.timeline({
			paused: true,
			defaults: { ease: 'power2.inOut' },
			onUpdate: () => (panel.style.opacity = String(panelState.opacity)),
			onReverseComplete: finishClosing,
		});
		timeline
			// 1. Slide straight out of the shelf (and stand up straight, if it was leaning).
			.to(group.position, { z: mesh.position.z + 1.3, duration: 0.35, ease: 'power2.out' }, 0)
			.to(group.rotation, { z: 0, duration: 0.35, ease: 'power2.out' }, 0)
			// 2. Travel to the middle, turning a quarter turn to show the front cover; dim the shelf.
			.to(group.position, { x: target.x, y: target.y, z: target.z, duration: 0.6 }, 0.35)
			.to(group.rotation, { y: -Math.PI / 2, duration: 0.6 }, 0.35)
			.to(dim.material, { opacity: 0.7, duration: 0.6 }, 0.45)
			// 3. Swing the cover open, sliding over so the spine ends up in the middle of the screen.
			.to(hinge.rotation, { y: -Math.PI, duration: 0.65 }, 0.95)
			.to(group.position, { x: target.x + d / 2, duration: 0.65 }, 0.95)
			// 4. Fade in the details on the pages.
			.to(panelState, { opacity: 1, duration: 0.25, ease: 'none' }, 1.55);
		if (reducedMotion) timeline.timeScale(6);

		current = { mesh, data, group, timeline, closing: false };
		panel.hidden = false;
		panel.style.opacity = '0';
		document.documentElement.style.overflow = 'hidden'; // no scrolling the shelf while a book is open
		document.title = `${book.title} · Bookshelf`;
		history.pushState({ openBook: book.id }, '', `/shelves/books/${book.id}`);
		timeline.play();
	}

	// Start closing: play the timeline backwards. (Called when the address goes back; see below.)
	function reverse() {
		if (!current || current.closing) return;
		current.closing = true;
		current.timeline.reverse();
	}

	// The timeline has played all the way back: put the real shelf book back and tidy up.
	function finishClosing() {
		if (!current) return;
		const { mesh, data, group } = current;
		mesh.visible = true;
		data.targetZ = data.restZ; // ease back into the shelf
		scene.remove(group);
		dim.visible = false;
		panel.hidden = true;
		document.documentElement.style.overflow = '';
		document.title = originalTitle;
		current = null;
	}

	// Closing goes through the browser history, so Escape, the close button and the Back button all
	// behave the same: going back to the shelf's address triggers `popstate`, which plays the reverse.
	function close() {
		if (!current || current.closing) return;
		if (history.state?.openBook) history.back();
		else reverse();
	}
	window.addEventListener('popstate', reverse);
	window.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') close();
	});
	panel.querySelector('.close')?.addEventListener('click', close);

	// Every frame while a book is open: keep the HTML panel lined up with the 3D spread.
	// The spread's corners (in the book's own coordinates) are projected onto the screen.
	const corner = new THREE.Vector3();
	function update() {
		if (!current) return;
		const { group, data } = current;
		const { width: w, height: h, depth: d } = data;
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		for (const [z, y] of [[-d / 2, h / 2], [-d / 2, -h / 2], [1.5 * d, h / 2], [1.5 * d, -h / 2]]) {
			corner.set(w / 2, y, z);
			group.localToWorld(corner).project(camera); // -> screen coordinates from -1 to 1
			const sx = ((corner.x + 1) / 2) * window.innerWidth;
			const sy = ((1 - corner.y) / 2) * window.innerHeight;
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
	}

	return {
		open,
		close,
		update,
		isActive: () => current !== null,
	};
}
