// The 3D bookshelf (phase 3 of the graphic bookshelf).
// Runs in the browser. Builds a Three.js scene: a wooden bookcase with every book as a 3D box,
// its spine drawn onto a canvas texture. Scrolling the page moves the camera down the bookcase;
// hovering a book slides it forward; clicking opens its page.
//
// Units: 1 scene unit = 100px of the flat spines page, so a 230px-tall spine is 2.3 units tall.

import * as THREE from 'three';
import gsap from 'gsap';
import { hashOf } from '../lib/spines';
import { createBookOpener, preloadCover, type BookMeshData } from './openBook';
import { groupOf, type SortMode } from '../lib/shelfOrder';
import { warmUp, whenIdle } from './warmUp';

// Repeatable "random" numbers between 0 and 1: the same seed always gives the same sequence,
// so the shelf looks identical on every visit.
function seededRandom(seed: number) {
	let s = (seed % 2147483646) + 1;
	const next = () => (s = (s * 16807) % 2147483647) / 2147483647;
	// With a small seed (like 42) the first few numbers come out tiny, so throw them away.
	for (let i = 0; i < 5; i++) next();
	return next;
}

export type ShelfBook = {
	id: string;
	title: string;
	author: string;
	series?: string;
	width: number; // spine width in px
	height: number; // spine height in px
	color: string; // spine color (hex or hsl)
	textColor: string;
	// Details shown when the book is opened (phase 4):
	cover?: string;
	seriesNumber?: number;
	rating?: number;
	finished?: string; // "2026-10-26"
	pages?: number;
	published?: number;
	summary?: string;
	review?: string;
	quotes?: string[];
};

// ---------------------------------------------------------------------------
// Layout numbers (scene units)
// ---------------------------------------------------------------------------
const WIDE_SHELF = 11; // inside width of the bookcase (1100px, like the flat page)
const NARROW_SHELF = 3.8; // on phones: about a third as wide, so the books (and spine titles) show big enough to read
const NARROW_BELOW = 700; // px of window width
const ROW_HEIGHT = 2.9; // floor-to-floor height of one shelf
const BOARD = 0.14; // shelf board thickness
// Each board has a taller strip of wood along its front edge (a rail), hanging a little below the board,
// so a brass plate on it is big enough to read. The tallest books (2.55) still clear it.
const RAIL = 0.34;
const SIDE = 0.3; // side panel thickness
const CASE_DEPTH = 1.9;
const BOOK_GAP = 0.025; // space between books
const HOVER_PULL = 0.45; // how far a hovered book slides forward
const PX = 1 / 100; // px -> scene units

// ---------------------------------------------------------------------------
// Textures drawn on canvases
// ---------------------------------------------------------------------------

// Split text into lines that each fit `maxWidth` (measured with the canvas's real font metrics).
function wrapWords(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
	const lines: string[] = [];
	let line = '';
	for (const word of text.split(' ')) {
		const candidate = line ? `${line} ${word}` : word;
		if (ctx.measureText(candidate).width <= maxWidth || !line) line = candidate;
		else {
			lines.push(line);
			line = word;
		}
	}
	if (line) lines.push(line);
	return lines;
}

// Draw one spine: color, rounded-looking shading, two bands, title and author written sideways.
// Same layout idea as the flat page, but here the canvas can measure text exactly.
function drawSpine(book: ShelfBook, scale: number) {
	const w = Math.round(book.width * scale);
	const h = Math.round(book.height * scale);
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d')!;

	ctx.fillStyle = book.color;
	ctx.fillRect(0, 0, w, h);

	// Shading across the spine: darker edges and a soft highlight make it look round.
	const shade = ctx.createLinearGradient(0, 0, w, 0);
	shade.addColorStop(0, 'rgba(0,0,0,0.38)');
	shade.addColorStop(0.25, 'rgba(255,255,255,0.13)');
	shade.addColorStop(0.55, 'rgba(255,255,255,0)');
	shade.addColorStop(1, 'rgba(0,0,0,0.32)');
	ctx.fillStyle = shade;
	ctx.fillRect(0, 0, w, h);

	// Decorative bands, different for each book so they don't line up across the shelf.
	// The style and positions come from the title, so a book always looks the same.
	const random = seededRandom(hashOf(book.title));
	const style = random();
	const thin = Math.max(1, scale * 0.8);
	const bandAt = (y: number, thickness: number, alpha: number) => {
		ctx.globalAlpha = alpha;
		ctx.fillStyle = book.textColor;
		ctx.fillRect(0, h * y, w, thickness);
		ctx.globalAlpha = 1;
	};
	const topY = 0.025 + random() * 0.06; // where the top decoration sits (2.5–8.5% down)
	const bottomY = 0.9 + random() * 0.07;
	if (style < 0.4) {
		// no bands at all
	} else if (style < 0.65) {
		bandAt(topY, thin, 0.4); // one thin line at each end
		bandAt(bottomY, thin, 0.4);
	} else if (style < 0.85) {
		bandAt(topY, thin, 0.35); // pairs of thin lines
		bandAt(topY + 0.015, thin, 0.35);
		bandAt(bottomY, thin, 0.35);
		bandAt(bottomY + 0.015, thin, 0.35);
	} else {
		bandAt(topY, h * (0.025 + random() * 0.03), 0.22); // a thicker block of color near the top only
	}
	const titleTop = style < 0.4 ? 0.05 : Math.min(0.12, topY + 0.04); // keep the title clear of the bands

	// Rotate a quarter turn clockwise so text runs top to bottom. After this, x runs down the spine (0 to h)
	// and y runs across it from the right edge (0) to the left edge (w).
	ctx.save();
	ctx.translate(w, 0);
	ctx.rotate(Math.PI / 2);
	ctx.fillStyle = book.textColor;
	ctx.textBaseline = 'middle';

	const across = w - 6 * scale; // usable width across the spine
	const top = titleTop * h; // start below the top decoration
	const bottom = (style < 0.4 || style >= 0.85 ? 0.95 : bottomY - 0.012) * h; // end above the bottom decoration

	// Author's last name at the bottom end.
	const lastName = book.author.split(' ').at(-1) ?? book.author;
	const authorSize = Math.max(7, Math.min(10, (across / scale) * 0.45)) * scale;
	ctx.font = `${authorSize}px Georgia, 'Times New Roman', serif`;
	const authorLength = Math.min(ctx.measureText(lastName).width, (bottom - top) * 0.35);
	ctx.globalAlpha = 0.85;
	ctx.textAlign = 'right';
	ctx.fillText(lastName, bottom, w / 2, authorLength);
	ctx.globalAlpha = 1;

	// Title (before any colon) in the space that's left: biggest font that fits in up to 3 lines.
	const mainTitle = book.title.split(':')[0].trim();
	const titleLength = bottom - top - authorLength - 10 * scale;
	let size = Math.min(15 * scale, across / 1.15);
	let lines: string[] = [];
	for (; size >= 8 * scale; size -= 0.5 * scale) {
		ctx.font = `bold ${size}px Georgia, 'Times New Roman', serif`;
		lines = wrapWords(ctx, mainTitle, titleLength);
		const fitsAcross = lines.length * size * 1.15 <= across;
		const fitsAlong = lines.every((l) => ctx.measureText(l).width <= titleLength);
		if (fitsAcross && fitsAlong && lines.length <= 3) break;
	}
	const maxLines = Math.max(1, Math.floor(across / (size * 1.15)));
	lines = lines.slice(0, maxLines);
	const blockWidth = lines.length * size * 1.15;
	ctx.textAlign = 'left';
	lines.forEach((line, i) => {
		const y = (w - blockWidth) / 2 + size * 1.15 * (i + 0.5); // first line on the right, like the flat page
		ctx.fillText(line, top, y, titleLength); // maxWidth squeezes anything that still doesn't fit
	});
	ctx.restore();

	return canvas;
}

// A simple wood texture: base color plus wavy darker grain lines. Seeded so it looks the same every load.
function drawWood(base: string, grain: string, size = 512, seed = 7) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d')!;
	const random = seededRandom(seed);

	ctx.fillStyle = base;
	ctx.fillRect(0, 0, size, size);
	ctx.strokeStyle = grain;
	for (let i = 0; i < 70; i++) {
		const y0 = random() * size;
		const wavelength = 40 + random() * 30; // chosen once per line, so each grain line is a smooth wave
		ctx.globalAlpha = 0.08 + random() * 0.18;
		ctx.lineWidth = 0.5 + random() * 2.5;
		ctx.beginPath();
		for (let x = 0; x <= size; x += 8) {
			const y = y0 + Math.sin(x / wavelength + i) * 3;
			if (x === 0) ctx.moveTo(x, y);
			else ctx.lineTo(x, y);
		}
		ctx.stroke();
	}
	ctx.globalAlpha = 1;
	return canvas;
}

// A brass plate for the front of a shelf, engraved with a group's name ("★★★★½", "2023", "1990s", "A").
// Sized to its text. Returns the canvas; its width ÷ height gives the plate's shape.
const PLATE_FONT = 'bold 64px Georgia, "Times New Roman", serif';
function drawPlate(text: string) {
	const height = 96;
	const measure = document.createElement('canvas').getContext('2d')!;
	measure.font = PLATE_FONT;
	const width = Math.ceil(measure.measureText(text).width + 70);
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d')!;
	// Brushed brass: a warm gradient, lighter across the middle, with fine horizontal streaks.
	const brass = ctx.createLinearGradient(0, 0, 0, height);
	brass.addColorStop(0, '#8a6a2c');
	brass.addColorStop(0.35, '#e0c077');
	brass.addColorStop(0.55, '#c9a35a');
	brass.addColorStop(1, '#6e5220');
	ctx.fillStyle = brass;
	ctx.beginPath();
	ctx.roundRect(0, 0, width, height, 10);
	ctx.fill();
	for (let y = 4; y < height - 4; y += 3) {
		ctx.fillStyle = `rgb(255 240 200 / ${0.05 + ((y * 37) % 7) / 100})`;
		ctx.fillRect(6, y, width - 12, 1);
	}
	// A bevelled edge, and a screw at each end.
	ctx.strokeStyle = 'rgb(60 40 10 / 0.6)';
	ctx.lineWidth = 4;
	ctx.beginPath();
	ctx.roundRect(4, 4, width - 8, height - 8, 8);
	ctx.stroke();
	for (const x of [18, width - 18]) {
		ctx.beginPath();
		ctx.arc(x, height / 2, 6, 0, Math.PI * 2);
		ctx.fillStyle = '#5a4218';
		ctx.fill();
	}
	// Engraved letters: dark, with a light edge below them.
	ctx.font = PLATE_FONT;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = 'rgb(255 235 180 / 0.55)';
	ctx.fillText(text, width / 2, height / 2 + 5);
	ctx.fillStyle = '#2e1f08';
	ctx.fillText(text, width / 2, height / 2 + 3);
	return canvas;
}

function canvasTexture(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer) {
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = renderer.capabilities.getMaxAnisotropy(); // keeps text sharp when seen at an angle
	return texture;
}

// ---------------------------------------------------------------------------
// The scene
// ---------------------------------------------------------------------------

export function createBookshelf(
	canvas: HTMLCanvasElement,
	spacer: HTMLElement,
	ui: { panel: HTMLElement; closeButton: HTMLElement },
	books: ShelfBook[],
) {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFSoftShadowMap;
	// Drawing only when the picture changes (see frame()): anything that changes it without moving the camera
	// or running a GSAP animation (a picture arriving, the bookcase rebuilt, the window resized) sets this.
	let dirty = true;
	renderer.toneMapping = THREE.ACESFilmicToneMapping; // softer, film-like highlights
	renderer.toneMappingExposure = 1.1;

	// Narrow shelf on phones, wide otherwise. Chosen again when the window changes size (turning a phone
	// sideways), and then the bookcase is rebuilt at the new width: see resize().
	let narrow = window.innerWidth < NARROW_BELOW;
	let SHELF_WIDTH = narrow ? NARROW_SHELF : WIDE_SHELF;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color('#1c0c0d'); // same as --oxblood-dark in ShelvesLayout.astro

	const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);

	// --- Lights: warm sky/ground fill, plus a key light (with shadows) that follows the camera down.
	scene.add(new THREE.HemisphereLight('#ffe9cc', '#4a3020', 1.6));
	const key = new THREE.DirectionalLight('#ffd9a8', 2.4);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	key.shadow.camera.left = -8;
	key.shadow.camera.right = 8;
	key.shadow.camera.top = 7;
	key.shadow.camera.bottom = -7;
	// The light sits about 12 units from what it lights: a shadow camera reaching only that far keeps its depth
	// precise. (The default reaches 500 units, and the bias below is a share of that reach: it pushed every shadow
	// about 0.25 units away from the thing casting it, leaving a gap under each one.)
	key.shadow.camera.near = 1;
	key.shadow.camera.far = 30;
	key.shadow.bias = -0.0003; // about 0.01 units: just enough to stop surfaces shadowing themselves in stripes
	key.shadow.normalBias = 0.01;
	scene.add(key, key.target);

	// --- Lay books out in rows. Not every shelf is packed: each row gets its own fill and gap style,
	// chosen from a seeded random sequence (so the layout is the same on every visit):
	//   "full"   (40%): packed edge to edge
	//   "end"    (25%): 60–95% full, gap at the right; the last book leans left onto its neighbor
	//   "start"  (15%): 60–95% full, gap at the left; the first book leans right onto its neighbor
	//   "middle" (20%): two groups with a gap between; the book on one or both sides of the gap leans
	// `x` is a book's center (from the shelf's left edge), `y` its center above the board, `lean` its tilt.
	// This runs again whenever the sort changes, with the books in their new order. The random sequence
	// starts over each time, so the same order always gives the same layout.
	type Placed = { book: ShelfBook; row: number; x: number; y: number; lean: number };
	const widthOf = (group: ShelfBook[]) => group.reduce((sum, b) => sum + b.width * PX + BOOK_GAP, -BOOK_GAP);

	function layoutBooks(order: ShelfBook[]) {
	const placed: Placed[] = [];
	// How full each shelf is and how its books stand (all upright, one leaning at an end, a gap in the middle…).
	// Plain Math.random, so every layout (each sort, filter, or new visit) gets different shelves.
	// (It used to be a fixed seed, which gave shelf 1, 2, 3… the same pattern every time, whatever books were on it.)
	const rowRandom = Math.random;

	// Upright books, left to right from `start`. Returns where the last one ends.
	const standLeftToRight = (group: ShelfBook[], row: number, start: number) => {
		let x = start;
		for (const book of group) {
			const w = book.width * PX;
			placed.push({ book, row, x: x + w / 2, y: (book.height * PX) / 2, lean: 0 });
			x += w + BOOK_GAP;
		}
		return x - BOOK_GAP;
	};

	// A book tipped `angle` radians to one side, its top resting on the neighbor it leans toward.
	// It pivots on its bottom edge on the far side: the top corner swings toward the neighbor by
	// height × sin(angle), so the pivot sits that far away from the neighbor.
	// `limit` is how far the book may reach on the open side; the angle shrinks if there isn't room.
	//   leanLeft:  neighbor ends at `neighborEdge` on the left, the book reaches right toward `limit`
	//   leanRight: neighbor starts at `neighborEdge` on the right, the book reaches left toward `limit`
	const lean = (book: ShelfBook, row: number, side: 'left' | 'right', neighborEdge: number, wanted: number, limit: number) => {
		const w = book.width * PX;
		const h = book.height * PX;
		const room = (Math.abs(limit - neighborEdge) - w) / h; // roughly: leaning pushes it away by h × sin(angle)
		const angle = Math.min(wanted, Math.asin(Math.max(0, Math.min(1, room))));
		const sin = Math.sin(angle);
		const cos = Math.cos(angle);
		const direction = side === 'left' ? 1 : -1; // mirror everything for a right lean
		const pivot = neighborEdge + direction * h * sin;
		placed.push({
			book,
			row,
			x: pivot + direction * ((w / 2) * cos - (h / 2) * sin),
			y: (w / 2) * sin + (h / 2) * cos,
			lean: direction * angle, // three.js: positive z rotation tips the top to the left
		});
	};

	// Fill the shelves in the sort order, one row at a time.
	let next = 0; // index of the next book to place
	let row = 0;
	while (next < order.length) {
		const roll = rowRandom();
		const mode = roll < 0.4 ? 'full' : roll < 0.65 ? 'end' : roll < 0.8 ? 'start' : 'middle';
		const fill = mode === 'full' ? 1 : 0.6 + rowRandom() * 0.35;
		const angle = THREE.MathUtils.degToRad(8 + rowRandom() * 7); // 8–15° lean

		// Take books until the row's share of the width is used up (always at least one).
		const rowBooks: ShelfBook[] = [];
		let used = 0;
		while (next < order.length) {
			const w = order[next].width * PX + (rowBooks.length ? BOOK_GAP : 0);
			if (rowBooks.length && used + w > SHELF_WIDTH * fill) break;
			rowBooks.push(order[next]);
			used += w;
			next++;
		}

		if (mode === 'full' || rowBooks.length < 4) {
			standLeftToRight(rowBooks, row, 0);
		} else if (mode === 'end') {
			const end = standLeftToRight(rowBooks.slice(0, -1), row, 0);
			lean(rowBooks.at(-1)!, row, 'left', end, angle, SHELF_WIDTH - 0.05);
		} else if (mode === 'start') {
			const rest = rowBooks.slice(1);
			const restStart = SHELF_WIDTH - widthOf(rest);
			standLeftToRight(rest, row, restStart);
			lean(rowBooks[0], row, 'right', restStart, angle, 0.05);
		} else {
			// Two groups: the first from the left end, the second pushed to the right end.
			// Which side of the gap leans: the left group's last book, the right group's first, or both.
			// Split somewhere 30–70% along.
			const split = Math.floor(rowBooks.length * (0.3 + rowRandom() * 0.4));
			const which = rowRandom();
			const leanFirst = which < 0.6; // 60% (incl. "both")
			const leanSecond = which >= 0.4; // 60% (incl. "both")
			const first = rowBooks.slice(0, split);
			const second = rowBooks.slice(split);
			const secondUpright = leanSecond ? second.slice(1) : second;
			const secondStart = SHELF_WIDTH - widthOf(secondUpright);
			const firstUpright = leanFirst ? first.slice(0, -1) : first;
			const firstEnd = standLeftToRight(firstUpright, row, 0);
			standLeftToRight(secondUpright, row, secondStart);
			// Each leaning book may use up to half of the gap between the groups.
			const middle = (firstEnd + secondStart) / 2;
			if (leanFirst) lean(first.at(-1)!, row, 'left', firstEnd, angle, leanSecond ? middle - 0.05 : secondStart - 0.15);
			if (leanSecond) lean(second[0], row, 'right', secondStart, angle, leanFirst ? middle + 0.05 : firstEnd + 0.15);
		}
		row++;
	}
	return { placed, rowCount: Math.max(1, row) }; // at least one (empty) shelf, even when nothing matches
	}

	const caseTop = 0; // the bookcase hangs down from y = 0
	let left = -SHELF_WIDTH / 2;
	let outerWidth = SHELF_WIDTH + 2 * SIDE;
	// Set by buildCase(): how many shelves the bookcase has, and its height. Sorting can change the count
	// (books pack differently), so the bookcase is rebuilt when it does.
	let rowCount = 0;
	let caseHeight = 0;

	// --- The bookcase: back panel, two sides, top, and one board under each row.
	const wood = new THREE.MeshStandardMaterial({
		map: canvasTexture(drawWood('#7a4b2a', '#3b2212'), renderer),
		roughness: 0.75,
	});
	// The back and sides are very tall (the whole bookcase), so their wood would be squashed if the
	// texture were stretched over them once. Instead it repeats: about once every 3 units of height.
	// The side panels get vertical grain (the texture turned a quarter turn), like real upright boards.
	const tallWood = (base: string, grain: string, seed: number, vertical: boolean) => {
		const texture = canvasTexture(drawWood(base, grain, 512, seed), renderer);
		texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
		if (vertical) {
			texture.center.set(0.5, 0.5);
			texture.rotation = Math.PI / 2;
		}
		return texture;
	};
	const backWood = new THREE.MeshStandardMaterial({ map: tallWood('#5a3820', '#2a170b', 3, false), roughness: 0.9 });
	const sideWood = new THREE.MeshStandardMaterial({ map: tallWood('#7a4b2a', '#3b2212', 11, true), roughness: 0.75 });
	const addBox = (w: number, h: number, d: number, px: number, py: number, pz: number, material: THREE.Material) => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
		mesh.position.set(px, py, pz);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		scene.add(mesh);
		return mesh;
	};
	// Build (or rebuild) the bookcase for a number of shelves. The old boards and panels are removed first.
	const caseParts: THREE.Mesh[] = [];
	// The middle of the rail along the top of shelf `row` (its top lines up with the top of the wood above).
	const railMiddle = (row: number) =>
		row === 0 ? caseTop + BOARD * 1.5 - RAIL / 2 : caseTop - row * ROW_HEIGHT - RAIL / 2;
	function buildCase(rows: number) {
		dirty = true;
		for (const part of caseParts) {
			scene.remove(part);
			part.geometry.dispose();
		}
		caseParts.length = 0;
		rowCount = rows;
		caseHeight = rows * ROW_HEIGHT + BOARD;
		backWood.map!.repeat.set(outerWidth / 4, caseHeight / 3);
		sideWood.map!.repeat.set(caseHeight / 3, 1); // rotated, so the first number runs along the height
		caseParts.push(
			addBox(outerWidth, caseHeight + BOARD, 0.08, 0, caseTop - caseHeight / 2, -CASE_DEPTH / 2, backWood), // back
			addBox(SIDE, caseHeight + BOARD, CASE_DEPTH, left - SIDE / 2, caseTop - caseHeight / 2, 0, sideWood), // left side
			addBox(SIDE, caseHeight + BOARD, CASE_DEPTH, -left + SIDE / 2, caseTop - caseHeight / 2, 0, sideWood), // right side
			addBox(outerWidth, BOARD * 1.5, CASE_DEPTH, 0, caseTop + BOARD * 0.75, 0, wood), // top
			addBox(SHELF_WIDTH, RAIL, 0.05, 0, railMiddle(0), CASE_DEPTH / 2 - 0.025, wood), // rail under the top
		);
		for (let r = 0; r < rows; r++) {
			const boardY = caseTop - (r + 1) * ROW_HEIGHT; // board under row r
			caseParts.push(addBox(SHELF_WIDTH, BOARD, CASE_DEPTH, 0, boardY - BOARD / 2, 0, wood));
			// The rail along the top of the next shelf down (the bottom board has no shelf under it, so no rail).
			if (r + 1 < rows) caseParts.push(addBox(SHELF_WIDTH, RAIL, 0.05, 0, railMiddle(r + 1), CASE_DEPTH / 2 - 0.025, wood));
		}
	}

	// --- Brass plates, on the rail along the top of a shelf, naming the groups that start on it under the
	// current sort (see groupOf() in src/lib/shelfOrder.ts): "★★★★★", "2023", or "A – C" when several start
	// there. Each group is named once, on the shelf where it begins (like the signs on the movie wall), so a
	// shelf that only carries on the group above has no plate. Random has no groups, so no plates.
	// A plate fits inside the rail: no taller than it, no wider than the shelf.
	const PLATE_H = RAIL * 0.86;
	const plateMaterial = (canvas: HTMLCanvasElement) =>
		new THREE.MeshStandardMaterial({ map: canvasTexture(canvas, renderer), roughness: 0.35, metalness: 0.35 });
	const plates = new THREE.Group();
	scene.add(plates);
	// What the plate on each shelf says ('' for no plate).
	function plateTexts(rows: ShelfBook[][], mode: SortMode) {
		let previous = ''; // the group the last shelf ended on
		return rows.map((books) => {
			const groups: string[] = [];
			for (const book of books ?? []) {
				const group = groupOf(book, mode);
				if (group && group !== groups.at(-1)) groups.push(group);
			}
			if (groups[0] === previous) groups.shift(); // carried on from the shelf above
			if (books?.length) previous = groupOf(books.at(-1)!, mode);
			if (!groups.length) return '';
			return groups.length === 1 ? groups[0] : `${groups[0]} – ${groups.at(-1)}`;
		});
	}
	function buildPlates(placed: Placed[], mode: SortMode, pop: boolean) {
		dirty = true;
		for (const plate of [...plates.children] as THREE.Mesh[]) {
			plates.remove(plate);
			plate.geometry.dispose();
			const material = plate.material as THREE.MeshStandardMaterial;
			material.map?.dispose();
			material.dispose();
		}
		if (mode === 'random') return;
		// The books on each shelf, in order.
		const rows: ShelfBook[][] = [];
		for (const p of [...placed].sort((a, b) => a.row - b.row || a.x - b.x)) (rows[p.row] ??= []).push(p.book);
		plateTexts(rows, mode).forEach((text, row) => {
			if (!text) return;
			const canvas = drawPlate(text);
			let width = (PLATE_H * canvas.width) / canvas.height;
			let height = PLATE_H;
			const most = SHELF_WIDTH - 0.2;
			if (width > most) {
				// Too long for the shelf: shrink the whole plate (letters too) to fit.
				height *= most / width;
				width = most;
			}
			const plate = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.01), plateMaterial(canvas));
			plate.position.set(0, railMiddle(row), CASE_DEPTH / 2 + 0.006);
			plates.add(plate);
			if (pop) gsap.from(plate.scale, { x: 0.01, y: 0.01, duration: 0.35, delay: row * 0.05, ease: 'back.out(2)' });
		});
	}

	// --- The books, made once (each keeps its mesh when the sort changes; only its position changes).
	// Box faces in order: +x (front cover), -x (back cover), +y (top), -y (bottom), +z (spine), -z (page edges).
	const pages = new THREE.MeshStandardMaterial({ color: '#efe6d2', roughness: 0.95 });
	const textureScale = Math.min(window.devicePixelRatio, 2) * 1.5; // sharp spines without huge textures
	const bookMeshes: THREE.Mesh[] = [];
	const meshById = new Map<string, THREE.Mesh>();
	// The books currently on the shelf (filtered-out ones are hidden). Only these react to the mouse:
	// the raycaster doesn't skip hidden objects by itself.
	const shownMeshes = () => bookMeshes.filter((mesh) => mesh.visible);
	for (const book of books) {
		const width = book.width * PX;
		const height = book.height * PX;
		const depth = Math.min(1.6, height * 0.66); // books are about 2/3 as deep as they are tall
		// Both covers are the spine color; the front one also gets the cover picture once it loads (see below).
		const coverMaterial = new THREE.MeshStandardMaterial({ color: book.color, roughness: 0.7 });
		const backMaterial = new THREE.MeshStandardMaterial({ color: book.color, roughness: 0.7 });
		const spineTexture = canvasTexture(drawSpine(book, textureScale), renderer);
		const spineMaterial = new THREE.MeshStandardMaterial({ map: spineTexture, roughness: 0.6 });
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), [
			coverMaterial,
			backMaterial,
			pages,
			pages,
			spineMaterial,
			pages,
		]);
		const restZ = CASE_DEPTH / 2 - 0.08 - depth / 2; // spines line up just behind the front edge
		mesh.position.z = restZ; // x, y and the tilt come from the layout (below)
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		// Everything the opener needs to rebuild this book as an openable one (see openBook.ts).
		const data: BookMeshData = { book, width, height, depth, spineTexture, restZ, targetZ: restZ };
		mesh.userData = data;
		scene.add(mesh);
		bookMeshes.push(mesh);
		meshById.set(book.id, mesh);
	}

	// Where a laid-out book sits in the scene: its center, and its tilt (positive = top tipped to the left).
	const poseOf = (p: Placed) => ({ x: left + p.x, y: caseTop - (p.row + 1) * ROW_HEIGHT + p.y, lean: p.lean });

	// The first arrangement: the books in the order the page gave them.
	const firstLayout = layoutBooks(books);
	buildCase(firstLayout.rowCount);
	for (const p of firstLayout.placed) {
		const mesh = meshById.get(p.book.id)!;
		const pose = poseOf(p);
		mesh.position.x = pose.x;
		mesh.position.y = pose.y;
		mesh.rotation.z = pose.lean;
	}

	// --- Camera and scrolling. The camera frames the bookcase width; scrolling the page moves it down.
	let worldPerPixel = 0.01;
	let visibleHeight = 6;
	// The canvas is about screen-sized (it's sticky inside the tall "stage", see the page's CSS); measure it.
	// While a book is open the camera must hold still: the open book's place was worked out from the camera
	// as it was when the book was tapped. On phones the browser's toolbars slide in and out as the page
	// scrolls, which resizes the canvas; moving the camera then made the open book far too big and off-centre.
	// So while a book is open, a resize only updates the picture's shape; the rest waits until it closes.
	let holdCamera = false;
	let resizeWaiting = false;
	function resize() {
		dirty = true;
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (!width || !height) return; // hidden (list view): resized again when it comes back
		// Crossed between phone and wider (e.g. a phone turned sideways)? Switch the shelf width and put every
		// book straight into its spot on the rebuilt bookcase. (Not while a book is open: that waits until it
		// closes, like the rest of a resize.)
		const wantNarrow = window.innerWidth < NARROW_BELOW;
		if (wantNarrow !== narrow && !holdCamera) {
			narrow = wantNarrow;
			SHELF_WIDTH = narrow ? NARROW_SHELF : WIDE_SHELF;
			left = -SHELF_WIDTH / 2;
			outerWidth = SHELF_WIDTH + 2 * SIDE;
			shuffle?.progress(1); // mid-shuffle? finish it first
			placeAll(currentBooks);
		}
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		if (holdCamera) {
			camera.updateProjectionMatrix();
			resizeWaiting = true; // (an open book adjusts itself to the new screen: see opener.update())
			return;
		}
		// Distance so the whole bookcase (plus a margin) fits across the screen.
		const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
		// The margin around the bookcase: roomy on wide screens, thin on phones (every bit of width there goes
		// to making the books bigger).
		const fitWidth = outerWidth + (narrow ? 0.3 : 1.2);
		const distance = Math.max(6, fitWidth / 2 / (Math.tan(halfFov) * camera.aspect));
		camera.position.z = CASE_DEPTH / 2 + distance;
		visibleHeight = 2 * Math.tan(halfFov) * distance;
		worldPerPixel = visibleHeight / height;
		camera.updateProjectionMatrix();
		// Make the stage tall enough to scroll from the top of the bookcase to the bottom.
		spacer.style.height = `${(caseHeight + 1.2) / worldPerPixel}px`;
	}

	// Where the stage starts on the page, and how far you can scroll while the canvas is stuck to the top.
	const stageTop = () => spacer.getBoundingClientRect().top + window.scrollY;
	const stageScroll = () => Math.max(0, spacer.offsetHeight - canvas.clientHeight);
	// How far into the stage you've scrolled: 0 until the canvas reaches the top of the screen (you're still
	// reading the stats), then growing as you scroll down the bookcase, and stopping at the bottom.
	function stageProgress() {
		return THREE.MathUtils.clamp(window.scrollY - stageTop(), 0, stageScroll());
	}
	resize();
	window.addEventListener('resize', resize);

	// --- Hover and click: a ray from the camera through the mouse finds the book under it.
	const raycaster = new THREE.Raycaster();
	const pointer = new THREE.Vector2(2, 2); // the mouse in canvas coordinates (-1 to 1); off-canvas = 2
	let mouse: { x: number; y: number } | null = null; // the mouse on the screen, while it's over the canvas
	let hovered: THREE.Mesh | null = null;
	const tilt = { x: 0, y: 0 }; // tiny camera sway toward the mouse, for a bit of life

	// Screen position -> canvas coordinates (-1 to 1 across and up), which is what the raycaster wants.
	// Measured from the canvas's current spot on the screen, since the page (and canvas) can scroll.
	function toCanvas(x: number, y: number, out: THREE.Vector2) {
		const rect = canvas.getBoundingClientRect();
		return out.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
	}
	// pointerMoved: the hover needs checking again (it's also checked whenever the camera moves).
	let pointerMoved = true;
	canvas.addEventListener('pointermove', (event) => ((mouse = { x: event.clientX, y: event.clientY }), (pointerMoved = true)));
	canvas.addEventListener('pointerleave', () => ((mouse = null), (pointerMoved = true)));
	// Touch: there's no hovering, and a finger that starts scrolling shouldn't leave a book pulled out.
	canvas.addEventListener('pointercancel', () => ((mouse = null), (pointerMoved = true)));
	// Clicking a book opens it. While a book is open, the opener decides: clicking the closed book
	// (cover view) opens it again, clicking anywhere else on the dimmed shelf closes it.
	const opener = createBookOpener({ scene, camera, canvas, ...ui, frontOfShelf: CASE_DEPTH / 2 });
	let viewY = 0; // the height the camera is looking at (updated every frame)
	let shuffling = false; // true while the books move to a new sort order (see arrange() below)

	// Open a book. If the shelf isn't filling the screen yet (you clicked it while still partly scrolled up
	// in the stats, or past its end), first glide the page so it is: the open book needs the whole screen.
	// The camera doesn't move while this happens, because the stage progress is already at its limit.
	function openBook(mesh: THREE.Mesh) {
		const target = THREE.MathUtils.clamp(window.scrollY, stageTop(), stageTop() + stageScroll());
		if (Math.abs(target - window.scrollY) > 1) {
			const scroll = { y: window.scrollY };
			gsap.to(scroll, { y: target, duration: 0.5, ease: 'power2.inOut', onUpdate: () => window.scrollTo(0, scroll.y) });
		}
		holdCamera = true; // from this moment, not just from the next frame
		opener.open(mesh, viewY);
	}

	canvas.addEventListener('click', (event) => {
		// Aim at where the click happened. (With a mouse that's where the pointer already was; a tap on a
		// touch screen has no hover before it, so this is the only place it's known.)
		raycaster.setFromCamera(toCanvas(event.clientX, event.clientY, new THREE.Vector2()), camera);
		if (opener.isActive()) {
			opener.handleClick(raycaster);
		} else if (!shuffling) {
			let hit = raycaster.intersectObjects(shownMeshes(), false)[0];
			// A fingertip is much less exact than a mouse, and spines on the phone shelf are thin: if a tap
			// lands in a gap or just off a spine, try a little to each side (nearest first).
			if (!hit && touch(event)) {
				for (const dx of [-8, 8, -16, 16]) {
					raycaster.setFromCamera(toCanvas(event.clientX + dx, event.clientY, new THREE.Vector2()), camera);
					hit = raycaster.intersectObjects(shownMeshes(), false)[0];
					if (hit) break;
				}
			}
			if (hit) openBook(hit.object as THREE.Mesh);
		}
		if (touch(event)) (mouse = null), (pointerMoved = true); // no lingering "hover" after a tap
	});
	// Was this click a tap? (Older Safari doesn't say which kind of pointer clicked; then go by the device.)
	const touch = (event: MouseEvent) =>
		'pointerType' in event && (event as PointerEvent).pointerType
			? (event as PointerEvent).pointerType === 'touch'
			: matchMedia('(pointer: coarse)').matches;

	function updateHover() {
		if (mouse) toCanvas(mouse.x, mouse.y, pointer);
		else pointer.set(2, 2);
		raycaster.setFromCamera(pointer, camera);
		const hit = raycaster.intersectObjects(shownMeshes(), false)[0];
		const next = (hit?.object as THREE.Mesh) ?? null;
		if (next === hovered) return;
		if (hovered) hovered.userData.targetZ = hovered.userData.restZ;
		hovered = next;
		if (hovered) {
			hovered.userData.targetZ = hovered.userData.restZ + HOVER_PULL;
			preloadCover(hovered.userData.book); // so the cover is ready if it's clicked
		}
		canvas.style.cursor = hovered ? 'pointer' : 'default';
		canvas.title = hovered ? hovered.userData.book.title : '';
	}

	// --- Animation loop: runs every frame (~60 times a second), unless paused (list view is showing).
	// It only DRAWS when the picture would change: the camera moved (scrolling, the sway toward the mouse), a
	// book is still sliding in or out, a GSAP animation is running (a shuffle, a book opening), or something set
	// `dirty`. Otherwise it skips the drawing, which is most of the work, so a still shelf costs almost nothing.
	// And while the shelf is scrolled out of sight (up in the stats), nothing is done at all.
	let paused = false;
	let onScreen = false; // (the observer reports straight away, so a shelf that starts on screen is drawn at once)
	new IntersectionObserver(([entry]) => {
		onScreen = entry.isIntersecting;
		dirty = true;
	}).observe(canvas);
	const lastCamera = new THREE.Vector3(Infinity, 0, 0);
	let wasBusy = false;
	const animating = () => gsap.globalTimeline.getChildren(true, true, false).some((tween) => tween.isActive());
	function frame() {
		requestAnimationFrame(frame);
		if (paused || !onScreen) return;
		// While a book is open, the camera stays exactly where it was when it was tapped (see resize()),
		// even if the page scrolls underneath. Once it's closed, catch up on any resize that waited.
		holdCamera = opener.isActive();
		if (!holdCamera && resizeWaiting) {
			resizeWaiting = false;
			resize();
		}
		// Camera follows the page scroll.
		if (!holdCamera) {
			const topY = caseTop + 0.9 - visibleHeight / 2;
			viewY = topY - stageProgress() * worldPerPixel;
		}
		const y = viewY;
		// The camera sways toward the mouse, except while a book is open (then it holds still).
		const swaying = !opener.isActive() && pointer.x <= 1;
		tilt.x += ((swaying ? pointer.x : 0) * 0.25 - tilt.x) * 0.05;
		tilt.y += ((swaying ? pointer.y : 0) * 0.15 - tilt.y) * 0.05;
		camera.position.x = tilt.x;
		camera.position.y = y + tilt.y;
		camera.lookAt(0, y, 0);
		const cameraMoved = camera.position.distanceToSquared(lastCamera) > 1e-8;

		// Key light stays above-left of whatever is on screen, so shadows are always crisp.
		key.position.set(-5, y + 6, 9);
		key.target.position.set(0, y, 0);

		// Check every frame, not just when the mouse moves: scrolling also changes what's under it.
		// While a book is open, or the books are shuffling, nothing on the shelf reacts to the mouse.
		if (opener.isActive() || shuffling) {
			if (hovered) hovered.userData.targetZ = hovered.userData.restZ;
			hovered = null;
			canvas.style.cursor = shuffling ? 'default' : 'pointer';
			canvas.title = '';
		} else if (pointerMoved || cameraMoved) {
			updateHover();
		}
		pointerMoved = false;
		opener.update(); // keep the details panel lined up with the open book

		// Ease each book toward its target position (rest, or pulled out when hovered); close enough snaps.
		// Not while shuffling: then GSAP is moving the books.
		let sliding = false;
		if (!shuffling) {
			for (const mesh of bookMeshes) {
				const { targetZ } = mesh.userData;
				const gap = targetZ - mesh.position.z;
				if (gap === 0) continue;
				sliding = true;
				mesh.position.z = Math.abs(gap) < 1e-4 ? targetZ : mesh.position.z + gap * 0.18;
			}
		}

		// One more frame after the last animation ends, so its final position is drawn.
		const busy = shuffling || opener.isActive() || animating();
		if (dirty || cameraMoved || sliding || busy || wasBusy) {
			renderer.render(scene, camera);
			lastCamera.copy(camera.position);
			dirty = false;
		}
		wasBusy = busy;
	}
	requestAnimationFrame(frame);

	// --- Cover pictures on the books' sides. You only see them where a book's side is showing (the end of a
	// row, next to a gap, a book leaning), and always at a sharp angle, so these are small copies of the covers
	// (public/covers/small/, made by scripts/make-shelf-covers.js): the full-size ones would use ~180 MB of
	// graphics memory, too much for phones. Loaded a moment after the shelf first appears, so they don't slow
	// that down; each book switches from plain color to its picture as its image arrives.
	// Only the front cover gets it: with the spine facing out, the front cover is the book's right side (so
	// it shows on books left of the camera); the back cover, on the left side, stays the spine color.
	setTimeout(() => {
		const loader = new THREE.TextureLoader();
		for (const mesh of bookMeshes) {
			const { book } = mesh.userData as BookMeshData;
			if (!book.cover) continue; // books with no cover keep their plain color
			loader.load(book.cover.replace('/covers/', '/covers/small/'), (texture) => {
				texture.colorSpace = THREE.SRGBColorSpace;
				texture.anisotropy = renderer.capabilities.getMaxAnisotropy(); // stays sharp at a steep angle
				const cover = (mesh.material as THREE.MeshStandardMaterial[])[0];
				cover.map = texture;
				cover.color.set('#ffffff'); // don't tint the picture with the spine color
				cover.needsUpdate = true;
				dirty = true;
				if (!onScreen) whenIdle(() => renderer.initTexture(texture)); // uploaded ahead of time, like the rest

			});
		}
	}, 500);

	// --- Re-sorting and filtering: show exactly the books in `order`, in that order.
	// The shuffle, for each book that stays on the shelf but moves (books that end up exactly where they
	// were stay put):
	//   1. it slides forward out of the shelf and stands up straight,
	//   2. it travels, in front of the bookcase, to its new spot (farther trips take a little longer),
	//   3. it slides back in and settles into its new tilt.
	// Books filtered out slide forward and shrink away (first, to clear the way). Books filtered back in
	// grow out of nothing in front of their new spot, then slide in.
	// The books start one after another in a quick wave (in their new order), so the shelf fills top-down.
	// Each one travels at one of three distances in front of the case, so books crossing paths rarely touch.
	let shuffle: gsap.core.Timeline | null = null;
	let currentOrder = books.map((b) => b.id).join();
	let currentBooks = books; // the books on the shelf now, in order (for rebuilding at a new width)

	// Put the books in `order` straight into their spots (no animation), hiding the rest, on a bookcase
	// built for them. Used when there's no time to animate, and when the shelf changes width.
	let currentMode: SortMode = 'random';
	function placeAll(order: ShelfBook[]) {
		dirty = true;
		const { placed, rowCount: rows } = layoutBooks(order);
		const shown = new Set(order.map((b) => b.id));
		buildCase(rows);
		buildPlates(placed, currentMode, false);
		for (const mesh of bookMeshes) {
			mesh.visible = shown.has((mesh.userData as BookMeshData).book.id);
			mesh.scale.setScalar(1);
		}
		for (const p of placed) {
			const mesh = meshById.get(p.book.id)!;
			const pose = poseOf(p);
			mesh.position.set(pose.x, pose.y, mesh.userData.restZ);
			mesh.rotation.z = pose.lean;
		}
	}

	function arrange(order: ShelfBook[], animate = true, mode: SortMode = 'random'): Promise<void> {
		dirty = true;
		// A book is open: close it first, then sort once it's back on the shelf.
		if (opener.isActive()) {
			opener.close();
			return new Promise<void>((resolve) => {
				const wait = () => (opener.isActive() ? setTimeout(wait, 100) : resolve());
				wait();
			}).then(() => arrange(order, animate, mode));
		}
		const key = `${mode}|${order.map((b) => b.id).join()}`; // (the same order under a new sort still needs new plates)
		if (key === currentOrder) return Promise.resolve();
		currentOrder = key;
		currentBooks = order;
		currentMode = mode;
		shuffle?.progress(1); // still shuffling from the last change: finish that instantly first

		const { placed, rowCount: rows } = layoutBooks(order);
		const shown = new Set(order.map((b) => b.id));
		const rebuildCase = () => {
			if (rows === rowCount) return;
			buildCase(rows);
			resize(); // the stage height follows the bookcase height
		};

		if (!animate || paused) {
			placeAll(order);
			resize(); // the stage height follows the bookcase height
			return Promise.resolve();
		}

		// A taller bookcase is built before the books move (they need the new shelves to land on);
		// a shorter one after (the books on the bottom shelves need them until they've left).
		if (rows > rowCount) rebuildCase();

		// Scrolled down into the bookcase? Glide back to its top, so you can watch the new order fill in.
		if (window.scrollY > stageTop() + 1) {
			const scroll = { y: window.scrollY };
			gsap.to(scroll, { y: stageTop(), duration: 0.6, ease: 'power2.inOut', onUpdate: () => window.scrollTo(0, scroll.y) });
		}

		const leaving = bookMeshes.filter((m) => m.visible && !shown.has((m.userData as BookMeshData).book.id));
		const entering = placed.filter((p) => !meshById.get(p.book.id)!.visible);
		const moving = placed.filter((p) => {
			const mesh = meshById.get(p.book.id)!;
			const pose = poseOf(p);
			return (
				mesh.visible &&
				(Math.abs(mesh.position.x - pose.x) > 1e-4 ||
					Math.abs(mesh.position.y - pose.y) > 1e-4 ||
					Math.abs(mesh.rotation.z - pose.lean) > 1e-4)
			);
		});
		if (!leaving.length && !entering.length && !moving.length) {
			rebuildCase();
			buildPlates(placed, mode, true);
			return Promise.resolve();
		}
		// The old plates come off as the books start moving; the new ones go up (in a wave down the shelves)
		// while the books are still on their way, so each shelf is named before its books land.
		for (const plate of plates.children) gsap.to(plate.scale, { x: 0.01, y: 0.01, duration: 0.2 });

		shuffling = true;
		const timeline = gsap.timeline();
		const WAVE = 0.6; // seconds from the first book starting to the last
		const OUT = 0.3; // sliding out
		const IN = 0.35; // sliding back in
		const GROW = 0.35; // a returning book growing back to full size
		const frontOf = (depth: number, i: number) => CASE_DEPTH / 2 + depth / 2 + 0.2 + (i % 3) * 0.45; // in front of the case
		const waveStart = (i: number, count: number, length: number) => (count > 1 ? (i / (count - 1)) * length : 0);

		// Leaving: out of the shelf, then shrink away. Hidden books keep their mesh, ready to come back.
		leaving.forEach((mesh, i) => {
			const { depth } = mesh.userData as BookMeshData;
			const start = waveStart(i, leaving.length, 0.3);
			timeline
				.to(mesh.position, { z: frontOf(depth, i), duration: OUT, ease: 'power2.out' }, start)
				.to(mesh.scale, {
					x: 0.001,
					y: 0.001,
					z: 0.001,
					duration: 0.3,
					ease: 'power2.in',
					onComplete: () => {
						mesh.visible = false;
						mesh.scale.setScalar(1);
					},
				}, start + OUT);
		});
		// Everything else waits a moment for the leaving books to clear the way.
		const after = leaving.length ? 0.4 : 0;

		// Entering: appear (tiny) in front of the new spot, grow to full size, slide in.
		// fromTo() sets the starting values right away, which is fine: the book is still hidden then.
		entering.forEach((p, i) => {
			const mesh = meshById.get(p.book.id)!;
			const { restZ, depth } = mesh.userData as BookMeshData;
			const pose = poseOf(p);
			const front = frontOf(depth, i);
			const start = after + waveStart(i, entering.length, WAVE);
			timeline
				.call(() => {
					mesh.position.set(pose.x, pose.y, front);
					mesh.rotation.z = 0;
					mesh.visible = true;
				}, [], start)
				.fromTo(mesh.scale, { x: 0.001, y: 0.001, z: 0.001 }, { x: 1, y: 1, z: 1, duration: GROW, ease: 'back.out(1.6)' }, start)
				.fromTo(mesh.position, { z: front }, { z: restZ, duration: IN, ease: 'power2.out' }, start + GROW)
				.to(mesh.rotation, { z: pose.lean, duration: IN, ease: 'power2.out' }, start + GROW);
		});

		moving.forEach((p, i) => {
			const mesh = meshById.get(p.book.id)!;
			const { restZ, depth } = mesh.userData as BookMeshData;
			const pose = poseOf(p);
			const front = frontOf(depth, i);
			const distance = Math.hypot(pose.x - mesh.position.x, pose.y - mesh.position.y);
			const travel = 0.45 + Math.min(0.45, distance / 30);
			const start = after + waveStart(i, moving.length, WAVE);
			timeline
				.to(mesh.position, { z: front, duration: OUT, ease: 'power2.out' }, start)
				.to(mesh.rotation, { z: 0, duration: OUT, ease: 'power2.out' }, start)
				.to(mesh.position, { x: pose.x, y: pose.y, duration: travel, ease: 'power2.inOut' }, start + OUT)
				.to(mesh.position, { z: restZ, duration: IN, ease: 'power2.out' }, start + OUT + travel)
				.to(mesh.rotation, { z: pose.lean, duration: IN, ease: 'power2.out' }, start + OUT + travel);
		});

		timeline.call(() => buildPlates(placed, mode, true), [], Math.max(0.25, after));

		shuffle = timeline;
		return new Promise((resolve) => {
			timeline.eventCallback('onComplete', () => {
				rebuildCase();
				for (const mesh of bookMeshes) mesh.userData.targetZ = mesh.userData.restZ;
				shuffling = false;
				shuffle = null;
				resolve();
			});
		});
	}

	// Compile the shaders and upload the pictures in the background while the stats are on screen, so the
	// first look at the shelf doesn't freeze the page (see warmUp.ts).
	whenIdle(() => warmUp(renderer, scene, camera)); // once the page has appeared

	return {
		// Move the books into a new order: with the shuffle animation, or instantly (animate = false).
		// Resolves when the books have settled.
		arrange,
		// Open a book by its id (used by the ?open= testing aid).
		openById(id: string) {
			const mesh = bookMeshes.find((m) => (m.userData as BookMeshData).book.id === id);
			if (mesh) openBook(mesh);
		},
		// Stop drawing while the shelf is hidden (list view), and start again.
		setPaused(value: boolean) {
			paused = value;
			if (!paused) resize(); // its size may have changed while it was hidden (and resize() redraws)
		},
	};
}
