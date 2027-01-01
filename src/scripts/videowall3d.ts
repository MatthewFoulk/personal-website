// The Movies tab's cool view: a wall of DVD cases in a video rental store, drawn with Three.js.
// Every case faces out, standing on white metal shelves against a light slat wall, and a sign above each
// shelf says what's on it, following the sort (year, stars, letter…). Scrolling the page moves the camera
// down the wall (the canvas is sticky, like the bookshelf). Clicking a case takes it off the shelf and opens
// it like a DVD: the cover swings open, the details are on the inside of the cover, and the disc is on the right.
import * as THREE from 'three';
import gsap from 'gsap';
import { groupOf, stars, type SortMode } from '../lib/shelfOrder';
import { warmUp, whenIdle } from './warmUp';
export { groupOf }; // (the movies page passes it on to the list view)

export type ShelfMovie = {
	id: string;
	title: string;
	author: string; // the director, under the name the shared sort and search use ("" if unknown)
	director?: string;
	finished?: string; // the latest watch, "2025-03-04"
	first?: string; // the first watch
	dates: string[]; // every watch, oldest first
	rating?: number; // mine, 0.5–5
	publicRating?: number; // TMDB's, out of 10
	pages?: number; // the runtime in minutes (named like a book's page count, for the shared sort)
	published?: number; // the year it came out
	genres: string[];
	tags?: string; // the genres, for the search box
	poster?: string;
	summary?: string;
	review?: string;
	favorite?: boolean; // one of the four on my Letterboxd profile, or hearted there
	letterboxd?: string;
};

// --- Sizes, in scene units (1 = 10 cm, so a DVD case is 13.5 × 19 cm).
const CASE_W = 1.35;
const CASE_H = 1.9;
const CASE_D = 0.12; // the tray (the part that holds the disc)
const COVER_T = 0.025; // the front cover's thickness
const GAP = 0.4; // between cases on a shelf
const WIDE_COLUMNS = 7;
const NARROW_COLUMNS = 3; // phones
const NARROW_BELOW = 700; // px of window width
const ROW_H = 3.1; // one shelf, floor to floor: the sign, then the cases, then the shelf board
const SIGN_SPACE = 0.9; // the top of each row, where its sign hangs
const NO_SIGN_SPACE = 0.3; // a shelf that carries on the group above has no sign, so it sits closer
const SIGN_H = 0.46;
const LEAN = -0.07; // the cases lean back against the wall a little (radians)
const REST_Z = 0.24; // how far a case's middle stands out from the wall
const HOVER_PULL = 0.35;
const HOVER_LIFT = 0.18; // and lifts, so its bottom clears the lip on the front of the shelf
const BG = '#0e2f9e'; // same as --bg in the movies theme (ShelvesLayout.astro)
const YELLOW = '#ffd23f';
const INK = '#0b2577';
const SIGN_FONT = '"Arial Black", "Arial Bold", Impact, Arial, sans-serif';

// Texture size for a cover: the case's shape (13.5 × 19), small enough to keep graphics memory modest and
// scrolling smooth (every cover near the screen is drawn and uploaded as you scroll). The drawings scale to
// any width (see drawAt360), so this is the only number to change for sharper covers.
const TEX_W = 360;
const TEX_H = Math.round((TEX_W * CASE_H) / CASE_W);

// "★★★★½"
// The signs follow groupOf() (src/lib/shelfOrder.ts): consecutive movies in the same group share a shelf;
// small groups share one with their neighbours (the sign then names them all).
// Random order has no groups: the shelves get store-style names instead, each used once.
const RANDOM_SIGNS = ['Staff picks', 'Just returned', 'Rewind', 'Popcorn picks', 'Tonight?', 'Hidden gems', 'Be kind, rewind'];

type Row = { movies: ShelfMovie[]; sign: string };

function layoutRows(order: ShelfMovie[], mode: SortMode, columns: number): Row[] {
	const rows: Row[] = [];
	if (mode === 'random' || !order.length) {
		// The shelves are split evenly between the names (each name used once, over a run of shelves); the
		// name goes on the first shelf of its run.
		const count = Math.ceil(order.length / columns);
		const names = Math.min(RANDOM_SIGNS.length, count);
		for (let r = 0; r < count; r++) {
			const section = Math.floor((r * names) / count);
			const first = r === 0 || Math.floor(((r - 1) * names) / count) !== section;
			rows.push({ movies: order.slice(r * columns, (r + 1) * columns), sign: first ? RANDOM_SIGNS[section] : '' });
		}
		return rows;
	}
	// The groups, in order.
	const groups: { label: string; movies: ShelfMovie[] }[] = [];
	for (const movie of order) {
		const label = groupOf(movie, mode);
		if (groups.at(-1)?.label === label) groups.at(-1)!.movies.push(movie);
		else groups.push({ label, movies: [movie] });
	}
	// Fill the shelves: a group that fits next to what's on the current shelf joins it; otherwise it starts
	// a new shelf (and a big group takes as many shelves as it needs). Only a group's first shelf has its sign:
	// the shelves after it carry on under the same sign (and take no other groups, so the sign stays true).
	let open: { movies: ShelfMovie[]; labels: string[] } | null = null;
	const shelves: { movies: ShelfMovie[]; labels: string[] }[] = [];
	for (const group of groups) {
		// (Except under My rating: each rating always gets its own shelves, never shared with another.)
		const share = mode !== 'rating';
		if (share && open && open.labels.length && open.movies.length + group.movies.length <= columns) {
			open.movies.push(...group.movies);
			open.labels.push(group.label);
			continue;
		}
		for (let i = 0; i < group.movies.length; i += columns) {
			open = { movies: group.movies.slice(i, i + columns), labels: i === 0 ? [group.label] : [] };
			shelves.push(open);
		}
	}
	// The sign: one group's name, or several ("Action · Comedy"); letters and long lists as a range ("A – D").
	for (const shelf of shelves) {
		const { labels } = shelf;
		const sign =
			labels.length === 0
				? '' // a group's second, third… shelf
				: labels.length === 1
				? labels[0]
				: mode === 'title' || labels.length > 3
					? `${labels[0]} – ${labels.at(-1)}`
					: labels.join(' · ');
		rows.push({ movies: shelf.movies, sign });
	}
	return rows;
}

// --- Pictures drawn on canvases (they become textures).
function makeCanvas(width: number, height: number) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return [canvas, canvas.getContext('2d')!] as const;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
	const lines: string[] = [];
	let line = '';
	for (const word of text.split(/\s+/)) {
		const next = line ? `${line} ${word}` : word;
		if (line && ctx.measureText(next).width > maxWidth) {
			lines.push(line);
			line = word;
		} else line = next;
	}
	if (line) lines.push(line);
	return lines;
}

// The cover and disc drawings were laid out on a canvas 360px wide (sticker sizes, fonts, the shine). Scale
// the drawing so those numbers still fit whatever TEX_W is: w and h come back in those 360-wide units.
function drawAt360(ctx: CanvasRenderingContext2D) {
	const k = ctx.canvas.width / 360;
	ctx.setTransform(k, 0, 0, k, 0, 0);
	return { w: 360, h: ctx.canvas.height / k };
}

// The front cover: the poster (or, until it loads or if there's none, the title on blue), plus stickers:
// "3×" for a movie I've watched three times, and a heart for one of my favorites (a heart, not a star, so it
// isn't mistaken for a rating).
function drawCover(ctx: CanvasRenderingContext2D, movie: ShelfMovie, poster?: HTMLImageElement) {
	const { w, h } = drawAt360(ctx);
	if (poster) {
		// Cover the whole case (the poster is a little narrower than a DVD cover, so a sliver is trimmed top and bottom).
		const scale = Math.max(w / poster.width, h / poster.height);
		const pw = poster.width * scale;
		const ph = poster.height * scale;
		ctx.drawImage(poster, (w - pw) / 2, (h - ph) / 2, pw, ph);
	} else {
		ctx.fillStyle = BG;
		ctx.fillRect(0, 0, w, h);
		ctx.fillStyle = YELLOW;
		ctx.textAlign = 'center';
		ctx.font = `44px ${SIGN_FONT}`;
		const lines = wrapLines(ctx, movie.title.toUpperCase(), w - 50);
		lines.forEach((line, i) => ctx.fillText(line, w / 2, h / 2 - ((lines.length - 1) * 50) / 2 + i * 50));
		ctx.font = '26px Arial, sans-serif';
		ctx.fillStyle = '#ffffff';
		if (movie.published) ctx.fillText(String(movie.published), w / 2, h - 40);
	}
	// A thin plastic-sleeve shine down the left, where the spine is.
	const shine = ctx.createLinearGradient(0, 0, 28, 0);
	shine.addColorStop(0, 'rgb(0 0 0 / 0.45)');
	shine.addColorStop(1, 'rgb(0 0 0 / 0)');
	ctx.fillStyle = shine;
	ctx.fillRect(0, 0, 28, h);

	const sticker = (x: number, y: number, fill: string, color: string, text: string, size: number) => {
		ctx.save();
		ctx.shadowColor = 'rgb(0 0 0 / 0.35)';
		ctx.shadowBlur = 8;
		ctx.shadowOffsetY = 3;
		ctx.beginPath();
		ctx.arc(x, y, 40, 0, Math.PI * 2);
		ctx.fillStyle = fill;
		ctx.fill();
		ctx.restore();
		ctx.fillStyle = color;
		ctx.font = `${size}px ${SIGN_FONT}`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(text, x, y + 2);
		ctx.textBaseline = 'alphabetic';
	};
	if (movie.dates.length > 1) sticker(w - 52, 52, YELLOW, INK, `${movie.dates.length}×`, 32);
	if (movie.favorite) sticker(52 + 10, 52, INK, YELLOW, '♥', 58); // (a heart glyph runs small: a bigger size matches the 3× sticker)
}

// The tray's inside, seen when the case is open: dark plastic with the disc. The disc's label is the
// poster, cut to a ring.
function drawDisc(ctx: CanvasRenderingContext2D, movie: ShelfMovie, poster?: HTMLImageElement) {
	const { w, h } = drawAt360(ctx);
	ctx.fillStyle = '#16181f';
	ctx.fillRect(0, 0, w, h);
	ctx.strokeStyle = '#2a2d38';
	ctx.lineWidth = 6;
	ctx.strokeRect(14, 14, w - 28, h - 28);
	const cx = w / 2;
	const cy = h / 2;
	const r = w * 0.44;
	// The disc: silver, with a rainbow sheen.
	const silver = ctx.createConicGradient(0.6, cx, cy);
	['#d9dde6', '#f5f1ff', '#b9c4d6', '#e8f4ff', '#c9c2dc', '#d9dde6'].forEach((c, i, all) => silver.addColorStop(i / (all.length - 1), c));
	ctx.beginPath();
	ctx.arc(cx, cy, r, 0, Math.PI * 2);
	ctx.fillStyle = silver;
	ctx.fill();
	// The label.
	ctx.save();
	ctx.beginPath();
	ctx.arc(cx, cy, r - 6, 0, Math.PI * 2);
	ctx.arc(cx, cy, r * 0.27, 0, Math.PI * 2, true);
	ctx.clip();
	if (poster) {
		const scale = Math.max((2 * r) / poster.width, (2 * r) / poster.height);
		ctx.drawImage(poster, cx - (poster.width * scale) / 2, cy - (poster.height * scale) / 2, poster.width * scale, poster.height * scale);
	} else {
		ctx.fillStyle = YELLOW;
		ctx.fillRect(0, 0, w, h);
	}
	ctx.restore();
	// The clear ring and the hole in the middle.
	ctx.beginPath();
	ctx.arc(cx, cy, r * 0.27, 0, Math.PI * 2);
	ctx.fillStyle = '#c8ccd6';
	ctx.fill();
	ctx.beginPath();
	ctx.arc(cx, cy, r * 0.1, 0, Math.PI * 2);
	ctx.fillStyle = '#16181f';
	ctx.fill();
}

// A shelf sign: yellow letters on blue, with a yellow rim (like the store's). Sized to its text.
function drawSign(text: string) {
	const height = 128;
	const [measure, mctx] = makeCanvas(8, 8);
	mctx.font = `64px ${SIGN_FONT}`;
	const label = text.toUpperCase().replace(/(\d)S\b/g, '$1s'); // capitals, but "1990s" keeps its small s
	const width = Math.ceil(mctx.measureText(label).width + 110);
	void measure;
	const [canvas, ctx] = makeCanvas(width, height);
	const round = (x: number, y: number, w: number, h: number, r: number) => {
		ctx.beginPath();
		ctx.roundRect(x, y, w, h, r);
	};
	round(0, 0, width, height, 18);
	ctx.fillStyle = YELLOW;
	ctx.fill();
	round(9, 9, width - 18, height - 18, 12);
	ctx.fillStyle = BG;
	ctx.fill();
	ctx.fillStyle = YELLOW;
	ctx.font = `64px ${SIGN_FONT}`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.letterSpacing = '4px';
	ctx.fillText(label, width / 2, height / 2 + 4);
	return canvas;
}

// The slat wall behind the shelves: light grey panels with a groove every 30 cm. One groove per texture,
// repeated up the wall.
function drawSlats() {
	const [canvas, ctx] = makeCanvas(16, 64);
	ctx.fillStyle = '#e9ecf3';
	ctx.fillRect(0, 0, 16, 64);
	const groove = ctx.createLinearGradient(0, 52, 0, 64);
	groove.addColorStop(0, '#c3c9d6');
	groove.addColorStop(0.5, '#a9b1c2');
	groove.addColorStop(1, '#f4f6fa');
	ctx.fillStyle = groove;
	ctx.fillRect(0, 52, 16, 12);
	return canvas;
}

function texture(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer) {
	const t = new THREE.CanvasTexture(canvas);
	t.colorSpace = THREE.SRGBColorSpace;
	t.anisotropy = renderer.capabilities.getMaxAnisotropy();
	return t;
}

// ---------------------------------------------------------------------------
// The scene
// ---------------------------------------------------------------------------

type Case = {
	movie: ShelfMovie;
	group: THREE.Group; // the whole case; moves around
	hinge: THREE.Group; // the front cover's hinge, down the case's left side; turns to open it
	cover: THREE.Mesh;
	tray: THREE.Mesh;
	coverMaterial: THREE.MeshStandardMaterial; // the front: a plain blue case until its picture is made
	picture?: { ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture }; // only while near the screen
	loading: boolean;
	targetZ: number;
	x: number; // its spot on the wall
	y: number;
};

export function createVideoWall(
	canvas: HTMLCanvasElement,
	spacer: HTMLElement,
	ui: { panel: HTMLElement; closeButton: HTMLElement },
	movies: ShelfMovie[],
) {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFSoftShadowMap;
	// Drawing only when the picture changes (see frame()): anything that changes it without moving the camera
	// or running a GSAP animation (a cover arriving, the shelves rebuilt, the window resized) sets this.
	let dirty = true;

	let narrow = window.innerWidth < NARROW_BELOW;
	let columns = narrow ? NARROW_COLUMNS : WIDE_COLUMNS;
	const innerWidth = () => columns * CASE_W + (columns - 1) * GAP;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color(BG);
	const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);

	// --- Lights: bright and even, like a store's ceiling lights, plus one light from above (with shadows)
	// that follows the camera down, so each case throws a soft shadow on the wall.
	scene.add(new THREE.HemisphereLight('#ffffff', '#b8c2dc', 2.2));
	const key = new THREE.DirectionalLight('#ffffff', 1.6);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	Object.assign(key.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7, near: 1, far: 30 });
	// The light sits about 12 units from what it lights: a shadow camera reaching only that far keeps its depth
	// precise. (The default reaches 500 units, and the bias below is a share of that reach: it pushed every shadow
	// about 0.25 units away from the thing casting it, leaving a gap under each one.)
	key.shadow.camera.near = 1;
	key.shadow.camera.far = 30;
	key.shadow.bias = -0.0003; // about 0.01 units: just enough to stop surfaces shadowing themselves in stripes
	key.shadow.radius = 4;
	scene.add(key, key.target);

	// --- The wall: a band across the whole view, with a yellow trim line along the top and bottom.
	const slats = texture(drawSlats(), renderer);
	slats.wrapS = slats.wrapT = THREE.RepeatWrapping;
	const wall = new THREE.Mesh(
		new THREE.PlaneGeometry(80, 1),
		new THREE.MeshStandardMaterial({ map: slats, roughness: 0.9 }),
	);
	wall.receiveShadow = true;
	scene.add(wall);
	const trimMaterial = new THREE.MeshBasicMaterial({ color: YELLOW });
	const trimTop = new THREE.Mesh(new THREE.BoxGeometry(80, 0.08, 0.05), trimMaterial);
	const trimBottom = trimTop.clone();
	scene.add(trimTop, trimBottom);

	// --- The shelves (rebuilt when the number of rows changes) and the signs (rebuilt on every arrange).
	const shelves = new THREE.Group();
	scene.add(shelves);
	const shelfMaterial = new THREE.MeshStandardMaterial({ color: '#f3f5f9', roughness: 0.35, metalness: 0.25 });
	const wallTop = 0; // y of the wall's top edge (the first sign hangs just below)
	let wallHeight = 0;
	// Where each row starts and its cases' middle, from the top down: rows with a sign need room for it.
	let rowTops: number[] = [];
	let caseYs: number[] = [];
	function measureRows(rows: Row[]) {
		rowTops = [];
		caseYs = [];
		let y = wallTop - 0.35;
		for (const row of rows) {
			const space = row.sign ? SIGN_SPACE : NO_SIGN_SPACE;
			rowTops.push(y);
			caseYs.push(y - space - CASE_H / 2);
			y -= ROW_H - SIGN_SPACE + space;
		}
		wallHeight = Math.max(ROW_H, wallTop - y) + 0.5;
	}
	const rowTop = (row: number) => rowTops[row];
	const caseY = (row: number) => caseYs[row];

	function buildShelves(rows: Row[]) {
		dirty = true;
		measureRows(rows);
		for (const child of [...shelves.children]) {
			shelves.remove(child);
			(child as THREE.Mesh).geometry.dispose();
		}
		const width = innerWidth() + 0.6;
		for (let row = 0; row < rows.length; row++) {
			const bottom = caseY(row) - CASE_H / 2;
			const board = new THREE.Mesh(new THREE.BoxGeometry(width, 0.07, 0.55), shelfMaterial);
			board.position.set(0, bottom - 0.035, 0.275);
			const lip = new THREE.Mesh(new THREE.BoxGeometry(width, 0.13, 0.03), shelfMaterial);
			lip.position.set(0, bottom + 0.02, 0.55);
			for (const mesh of [board, lip]) {
				mesh.castShadow = mesh.receiveShadow = true;
				shelves.add(mesh);
			}
		}
		wall.scale.y = wallHeight;
		wall.position.y = wallTop - wallHeight / 2;
		slats.repeat.set(80 / 0.3, wallHeight / 0.3);
		trimTop.position.set(0, wallTop + 0.04, 0.02);
		trimBottom.position.set(0, wallTop - wallHeight - 0.04, 0.02);
	}

	const signs = new THREE.Group();
	scene.add(signs);
	function buildSigns(rows: Row[], pop: boolean) {
		dirty = true;
		for (const sign of [...signs.children] as THREE.Mesh[]) {
			signs.remove(sign);
			sign.geometry.dispose();
			const material = sign.material as THREE.MeshBasicMaterial;
			material.map?.dispose();
			material.dispose();
		}
		rows.forEach((row, i) => {
			if (!row.sign) return;
			const image = drawSign(row.sign);
			let width = (SIGN_H * image.width) / image.height;
			const scale = Math.min(1, innerWidth() / width); // a very long sign shrinks to fit the shelf
			width *= scale;
			const sign = new THREE.Mesh(
				new THREE.PlaneGeometry(width, SIGN_H * scale),
				new THREE.MeshBasicMaterial({ map: texture(image, renderer), transparent: true }),
			);
			sign.position.set(0, rowTop(i) - SIGN_SPACE / 2 + 0.02, 0.08);
			signs.add(sign);
			if (pop) gsap.from(sign.scale, { x: 0.01, y: 0.01, duration: 0.35, delay: i * 0.05, ease: 'back.out(2)' });
		});
	}

	// --- The cases.
	const INSERT_BAR = 4 / 90; // the coloured band across the top of the insert, as a share of its height
	const plastic = new THREE.MeshStandardMaterial({ color: '#15171d', roughness: 0.45 });
	const insideImage = (() => {
		// The inside of the cover: a printed insert. The details panel (HTML) sits on top of it.
		const [c, ctx] = makeCanvas(64, 90);
		ctx.fillStyle = '#f6f4ee';
		ctx.fillRect(0, 0, 64, 90);
		ctx.fillStyle = BG;
		ctx.fillRect(0, 0, 64, INSERT_BAR * 90);
		return c;
	})();
	const insideMaterial = new THREE.MeshStandardMaterial({ map: texture(insideImage, renderer), roughness: 0.8 });
	const trayFront = new THREE.MeshStandardMaterial({ color: '#16181f', roughness: 0.5 });
	const coverGeometry = new THREE.BoxGeometry(CASE_W, CASE_H, COVER_T);
	coverGeometry.translate(CASE_W / 2, 0, COVER_T / 2); // so the hinge (the group's origin) is at the left edge
	const trayGeometry = new THREE.BoxGeometry(CASE_W, CASE_H, CASE_D);

	// Until a case's picture is made, its front is this: a plain blue case (one texture, shared by all).
	const blankTexture = (() => {
		const [c, ctx] = makeCanvas(36, 51);
		ctx.fillStyle = BG;
		ctx.fillRect(0, 0, 36, 51);
		ctx.fillStyle = 'rgb(255 255 255 / 0.12)';
		ctx.fillRect(4, 18, 28, 3);
		ctx.fillRect(8, 24, 20, 2);
		return texture(c, renderer);
	})();

	const cases: Case[] = movies.map((movie) => {
		// A faint plastic sheen, no more: at full strength the key light's reflection laid a thin white film over
		// the whole cover, lifting its darks and fading its colours.
		const coverMaterial = new THREE.MeshPhysicalMaterial({ map: blankTexture, roughness: 0.35, specularIntensity: 0.05 });
		// A box's six faces: right, left, top, bottom, front, back.
		const cover = new THREE.Mesh(coverGeometry, [plastic, plastic, plastic, plastic, coverMaterial, insideMaterial]);
		const tray = new THREE.Mesh(trayGeometry, [plastic, plastic, plastic, plastic, trayFront, plastic]);
		const hinge = new THREE.Group();
		hinge.position.set(-CASE_W / 2, 0, CASE_D / 2);
		hinge.add(cover);
		const group = new THREE.Group();
		group.add(tray, hinge);
		group.rotation.x = LEAN;
		for (const mesh of [cover, tray]) {
			mesh.castShadow = true;
			mesh.userData.caseIndex = -1;
		}
		scene.add(group);
		return { movie, group, hinge, cover, tray, coverMaterial, loading: false, targetZ: REST_Z, x: 0, y: 0 };
	});
	cases.forEach((c, i) => (c.cover.userData.caseIndex = c.tray.userData.caseIndex = i));
	const caseById = new Map(cases.map((c) => [c.movie.id, c]));
	const shownMeshes = () => cases.filter((c) => c.group.visible).flatMap((c) => [c.cover, c.tray]);

	// --- The pictures on the cases. Each one takes graphics memory, too much for phones if all ~300 were
	// made at once, so a case only gets its picture (title card, then the poster once it downloads) while it's
	// within a couple of screens of what's showing, and gives it back when it's far away. Checked every frame.
	const loadImage = (src: string) =>
		new Promise<HTMLImageElement | undefined>((resolve) => {
			const image = new Image();
			image.onload = () => resolve(image);
			image.onerror = () => resolve(undefined);
			image.src = src;
		});
	let inFlight = 0;
	function makePicture(c: Case) {
		dirty = true;
		const [canvas, ctx] = makeCanvas(TEX_W, TEX_H);
		drawCover(ctx, c.movie);
		c.picture = { ctx, texture: texture(canvas, renderer) };
		c.coverMaterial.map = c.picture.texture;
		if (!c.movie.poster) return;
		c.loading = true;
		inFlight++;
		loadImage(c.movie.poster).then((image) => {
			inFlight--;
			c.loading = false;
			if (!image || !c.picture) return; // (gone far away again while it downloaded)
			drawCover(c.picture.ctx, c.movie, image);
			c.picture.texture.needsUpdate = true;
			dirty = true;
		});
	}
	function dropPicture(c: Case) {
		if (!c.picture) return;
		dirty = true;
		c.coverMaterial.map = blankTexture;
		c.picture.texture.dispose();
		c.picture = undefined;
	}
	function updatePictures(viewY: number, reach: number) {
		let started = 0;
		for (const c of cases) {
			const y = c === openCase ? viewY : c.group.position.y;
			const distance = Math.min(Math.abs(y - viewY), Math.abs(c.y - viewY));
			if (c.group.visible && distance < reach) {
				// A few new ones per frame, so scrolling fast doesn't stall a frame drawing dozens of canvases.
				if (!c.picture && started < 8 && inFlight < 24) {
					makePicture(c);
					started++;
				}
			} else if (distance > reach * 1.6 && !c.loading) dropPicture(c);
		}
	}

	// --- Where everything goes for a given order.
	let currentOrder: ShelfMovie[] = movies;
	let currentMode: SortMode = 'random';
	function place(rows: Row[]) {
		rows.forEach((row, r) => {
			row.movies.forEach((movie, k) => {
				const c = caseById.get(movie.id)!;
				c.x = (k - (row.movies.length - 1) / 2) * (CASE_W + GAP);
				c.y = caseY(r);
			});
		});
	}
	function placeAll(rows: Row[]) {
		dirty = true;
		buildShelves(rows);
		buildSigns(rows, false);
		place(rows);
		const shown = new Set(rows.flatMap((row) => row.movies.map((m) => m.id)));
		for (const c of cases) {
			c.group.visible = shown.has(c.movie.id);
			c.group.scale.setScalar(1);
			c.group.position.set(c.x, c.y, REST_Z);
			c.targetZ = REST_Z;
		}
	}
	placeAll(layoutRows(movies, currentMode, columns));

	// --- Camera and scrolling: the camera frames the wall's width; scrolling the page moves it down.
	let worldPerPixel = 0.01;
	let visibleHeight = 6;
	let holdCamera = false; // while a case is open, the camera stays put (its open spot was worked out from it)
	let resizeWaiting = false;
	function resize() {
		dirty = true;
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (!width || !height) return; // hidden (list view)
		const wantNarrow = window.innerWidth < NARROW_BELOW;
		if (wantNarrow !== narrow && !holdCamera) {
			narrow = wantNarrow;
			columns = narrow ? NARROW_COLUMNS : WIDE_COLUMNS;
			shuffle?.progress(1);
			placeAll(layoutRows(currentOrder, currentMode, columns));
		}
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
		if (holdCamera) {
			resizeWaiting = true;
			if (openCase && !animating) poseOpen(openCase, false); // keep the open case filling the new screen
			return;
		}
		const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
		const fitWidth = innerWidth() + (narrow ? 0.5 : 1.8);
		const distance = Math.max(6, fitWidth / 2 / (Math.tan(halfFov) * camera.aspect));
		camera.position.z = REST_Z + distance;
		visibleHeight = 2 * Math.tan(halfFov) * distance;
		worldPerPixel = visibleHeight / height;
		spacer.style.height = `${(wallHeight + 0.5) / worldPerPixel}px`;
	}
	const stageTop = () => spacer.getBoundingClientRect().top + window.scrollY;
	const stageScroll = () => Math.max(0, spacer.offsetHeight - canvas.clientHeight);
	const stageProgress = () => THREE.MathUtils.clamp(window.scrollY - stageTop(), 0, stageScroll());
	function glideTo(y: number, duration = 0.5) {
		if (Math.abs(y - window.scrollY) < 1) return;
		const scroll = { y: window.scrollY };
		gsap.to(scroll, { y, duration, ease: 'power2.inOut', onUpdate: () => window.scrollTo(0, scroll.y) });
	}
	resize();
	window.addEventListener('resize', resize);

	// --- Opening a case. The rest of the wall dims behind it.
	const dim = new THREE.Mesh(
		new THREE.PlaneGeometry(200, 200),
		new THREE.MeshBasicMaterial({ color: '#050b24', transparent: true, opacity: 0, depthWrite: false }),
	);
	dim.position.z = 1.2;
	dim.visible = false;
	scene.add(dim);

	let openCase: Case | null = null;
	let animating = false;
	let viewY = 0;

	// Where the open case goes: in front of the camera, big enough to fill most of the screen. On a phone
	// only the inside of the cover (the details) is centred; the disc is off to the right.
	function openTarget() {
		const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
		const span = narrow ? CASE_W : 2 * CASE_W;
		const fill = narrow ? 0.94 : 0.86;
		const distance = Math.max(span / fill / (2 * halfTan * camera.aspect), CASE_H / 0.84 / (2 * halfTan));
		const centre = narrow ? -CASE_W : -CASE_W / 2; // the middle of what's shown, from the case's middle
		return { x: -centre, y: viewY, z: camera.position.z - distance - COVER_T };
	}
	function poseOpen(c: Case, animate: boolean) {
		const target = openTarget();
		if (animate) return target;
		c.group.position.set(target.x, target.y, target.z);
		c.group.rotation.x = 0;
		c.hinge.rotation.y = -Math.PI;
		return target;
	}

	// The details on the inside of the cover, as HTML laid over it (so they're real text: readable, selectable,
	// scrollable when long, and read out by screen readers).
	function fillPanel(movie: ShelfMovie) {
		const panel = ui.panel;
		panel.replaceChildren();
		const add = (tag: string, className: string, text?: string, parent: HTMLElement = panel) => {
			const el = document.createElement(tag);
			if (className) el.className = className;
			if (text !== undefined) el.textContent = text;
			parent.append(el);
			return el;
		};
		add('h2', 'movie-title', movie.title);
		const facts = [movie.published, movie.director, movie.pages && `${movie.pages} min`].filter(Boolean).join(' · ');
		if (facts) add('p', 'movie-facts', facts);
		if (movie.genres.length) add('p', 'movie-genres', movie.genres.join(', '));
		const ratings = add('p', 'movie-ratings');
		if (movie.rating) {
			add('span', 'movie-stars', stars(movie.rating), ratings).setAttribute('aria-label', `My rating: ${movie.rating} out of 5`);
		} else add('span', '', 'Not rated', ratings);
		if (movie.favorite) add('span', 'movie-badge', '♥ Favorite', ratings);
		if (movie.publicRating) add('span', 'movie-public', `TMDB ${movie.publicRating.toFixed(1)}/10`, ratings);
		const format = (date: string) =>
			new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
		const watched = movie.dates.length
			? `Watched ${movie.dates.length === 1 ? '' : `${movie.dates.length} times: `}${movie.dates.map(format).join(', ')}`
			: 'Watched (date not recorded)';
		add('p', 'movie-watched', watched);
		if (movie.summary) add('p', 'movie-summary', movie.summary);
		if (movie.review) {
			add('h3', 'movie-review-heading', 'My review');
			for (const paragraph of movie.review.split(/\n\s*\n/)) add('p', 'movie-review', paragraph);
		}
		if (movie.letterboxd) {
			const link = add('a', 'movie-link', 'On Letterboxd ↗') as HTMLAnchorElement;
			link.href = movie.letterboxd;
			link.target = '_blank';
			link.rel = 'noopener';
		}
		panel.setAttribute('aria-label', `${movie.title}: details`);
		panel.scrollTop = 0;
	}

	// Lay the panel over the inside of the cover: where its corners land on the screen.
	const corner = new THREE.Vector3();
	function positionPanel(c: Case) {
		const rect = canvas.getBoundingClientRect();
		let left = Infinity;
		let right = -Infinity;
		let top = Infinity;
		let bottom = -Infinity;
		for (const [x, y] of [
			[0, -CASE_H / 2],
			[CASE_W, -CASE_H / 2],
			[0, CASE_H / 2],
			[CASE_W, CASE_H / 2],
		]) {
			c.hinge.localToWorld(corner.set(x, y, 0)).project(camera);
			const px = rect.left + ((corner.x + 1) / 2) * rect.width;
			const py = rect.top + ((1 - corner.y) / 2) * rect.height;
			left = Math.min(left, px);
			right = Math.max(right, px);
			top = Math.min(top, py);
			bottom = Math.max(bottom, py);
		}
		const style = ui.panel.style;
		style.left = `${left}px`;
		style.top = `${top}px`;
		style.width = `${right - left}px`;
		style.height = `${bottom - top}px`;
		style.fontSize = `${THREE.MathUtils.clamp((right - left) / 24, 11, 17)}px`;
		style.borderTopWidth = `${(bottom - top) * INSERT_BAR}px`; // the same band as the insert underneath
	}

	function open(c: Case) {
		if (openCase || shuffling) return;
		glideTo(THREE.MathUtils.clamp(window.scrollY, stageTop(), stageTop() + stageScroll()));
		holdCamera = true;
		openCase = c;
		animating = true;
		// The disc: drawn now (with the poster once it's loaded, usually straight from the browser's cache),
		// and thrown away when the case closes.
		const [discCanvas, discCtx] = makeCanvas(TEX_W, TEX_H);
		drawDisc(discCtx, c.movie);
		const discTexture = texture(discCanvas, renderer);
		if (c.movie.poster) {
			loadImage(c.movie.poster).then((image) => {
				if (!image) return;
				drawDisc(discCtx, c.movie, image);
				discTexture.needsUpdate = true;
			});
		}
		(c.tray.material as THREE.Material[])[4] = new THREE.MeshStandardMaterial({ map: discTexture, roughness: 0.4 });
		fillPanel(c.movie);
		const target = poseOpen(c, true);
		dim.visible = true;
		c.group.renderOrder = 1;
		gsap
			.timeline({
				onComplete: () => {
					animating = false;
					// The details are flat HTML, so they can't swing round with the cover: they appear once it's
					// open, fading in over the blank insert rather than snapping on.
					ui.panel.hidden = false;
					ui.closeButton.hidden = false;
					positionPanel(c);
					gsap.fromTo([ui.panel, ui.closeButton], { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power1.out' });
					ui.closeButton.focus({ preventScroll: true });
				},
			})
			.to(dim.material, { opacity: 0.6, duration: 0.5 }, 0)
			.to(c.group.position, { x: target.x, y: target.y, z: target.z, duration: 0.75, ease: 'power2.inOut' }, 0)
			.to(c.group.rotation, { x: 0, duration: 0.75, ease: 'power2.inOut' }, 0)
			.to(c.hinge.rotation, { y: -Math.PI, duration: 0.8, ease: 'power2.inOut' }, 0.6);
	}

	function close() {
		const c = openCase;
		if (!c || animating) return;
		animating = true;
		ui.panel.hidden = true;
		ui.closeButton.hidden = true;
		gsap
			.timeline({
				onComplete: () => {
					animating = false;
					openCase = null;
					dim.visible = false;
					c.targetZ = REST_Z;
					const disc = (c.tray.material as THREE.MeshStandardMaterial[])[4];
					disc.map?.dispose();
					disc.dispose();
					(c.tray.material as THREE.Material[])[4] = trayFront;
				},
			})
			.to(c.hinge.rotation, { y: 0, duration: 0.6, ease: 'power2.inOut' }, 0)
			.to(c.group.position, { x: c.x, y: c.y, z: REST_Z, duration: 0.7, ease: 'power2.inOut' }, 0.5)
			.to(c.group.rotation, { x: LEAN, duration: 0.7, ease: 'power2.inOut' }, 0.5)
			.to(dim.material, { opacity: 0, duration: 0.5 }, 0.6);
	}
	ui.closeButton.addEventListener('click', close);
	window.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && openCase) close();
	});

	// --- Hover and click.
	const raycaster = new THREE.Raycaster();
	const pointer = new THREE.Vector2(2, 2);
	let mouse: { x: number; y: number } | null = null;
	let hovered: Case | null = null;
	const tilt = { x: 0, y: 0 };
	function toCanvas(x: number, y: number, out: THREE.Vector2) {
		const rect = canvas.getBoundingClientRect();
		return out.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
	}
	// pointerMoved: the hover needs checking again (it's also checked whenever the camera moves).
	let pointerMoved = true;
	canvas.addEventListener('pointermove', (event) => ((mouse = { x: event.clientX, y: event.clientY }), (pointerMoved = true)));
	canvas.addEventListener('pointerleave', () => ((mouse = null), (pointerMoved = true)));
	canvas.addEventListener('pointercancel', () => ((mouse = null), (pointerMoved = true)));
	const caseAt = (x: number, y: number) => {
		raycaster.setFromCamera(toCanvas(x, y, new THREE.Vector2()), camera);
		const hit = raycaster.intersectObjects(shownMeshes(), false)[0];
		return hit ? cases[hit.object.userData.caseIndex] : null;
	};
	canvas.addEventListener('click', (event) => {
		if (openCase) {
			if (caseAt(event.clientX, event.clientY) !== openCase) close(); // a click off the open case closes it
		} else if (!shuffling) {
			const c = caseAt(event.clientX, event.clientY);
			if (c) open(c);
		}
		if ((event as PointerEvent).pointerType === 'touch') (mouse = null), (pointerMoved = true);
	});

	function updateHover() {
		if (mouse) toCanvas(mouse.x, mouse.y, pointer);
		else pointer.set(2, 2);
		const next = mouse ? caseAt(mouse.x, mouse.y) : null;
		if (next === hovered) return;
		if (hovered) hovered.targetZ = REST_Z;
		hovered = next;
		if (hovered) hovered.targetZ = REST_Z + HOVER_PULL;
		canvas.style.cursor = hovered ? 'pointer' : 'default';
		canvas.title = hovered ? hovered.movie.title : '';
	}

	// --- Animation loop. It only DRAWS when the picture would change: the camera moved (scrolling, the sway
	// toward the mouse), a case is still sliding, a GSAP animation is running (a shuffle, a case opening), or
	// something set `dirty`. Otherwise it skips the drawing, which is most of the work. And while the wall is
	// scrolled out of sight (up in the stats), nothing is done at all.
	let paused = false;
	let onScreen = false; // (the observer reports straight away, so a shelf that starts on screen is drawn at once)
	new IntersectionObserver(([entry]) => {
		onScreen = entry.isIntersecting;
		dirty = true;
	}).observe(canvas);
	const lastCamera = new THREE.Vector3(Infinity, 0, 0);
	let wasBusy = false;
	const tweening = () => gsap.globalTimeline.getChildren(true, true, false).some((tween) => tween.isActive());
	// Ease a value toward its target; close enough snaps, so a still case stops counting as moving.
	const ease = (value: number, target: number) => (Math.abs(target - value) < 1e-4 ? target : value + (target - value) * 0.18);
	function frame() {
		requestAnimationFrame(frame);
		if (paused || !onScreen) return;
		holdCamera = openCase !== null;
		if (!holdCamera && resizeWaiting) {
			resizeWaiting = false;
			resize();
		}
		if (!holdCamera) viewY = wallTop + 0.2 - visibleHeight / 2 - stageProgress() * worldPerPixel;
		const swaying = !openCase && pointer.x <= 1;
		tilt.x += ((swaying ? pointer.x : 0) * 0.25 - tilt.x) * 0.05;
		tilt.y += ((swaying ? pointer.y : 0) * 0.15 - tilt.y) * 0.05;
		camera.position.x = tilt.x;
		camera.position.y = viewY + tilt.y;
		camera.lookAt(0, viewY, 0);
		const cameraMoved = camera.position.distanceToSquared(lastCamera) > 1e-8;
		key.position.set(-3, viewY + 7, 10);
		key.target.position.set(0, viewY, 0);
		dim.position.y = viewY;

		if (openCase || shuffling) {
			if (hovered) hovered.targetZ = REST_Z;
			hovered = null;
			canvas.style.cursor = openCase ? 'pointer' : 'default';
			canvas.title = '';
		} else if (pointerMoved || cameraMoved) updateHover();
		pointerMoved = false;
		if (openCase && !animating) positionPanel(openCase);
		updatePictures(viewY, visibleHeight * 1.5 + ROW_H);

		let sliding = false;
		if (!shuffling) {
			for (const c of cases) {
				if (c === openCase) continue;
				const g = c.group;
				const lift = c.targetZ > REST_Z ? HOVER_LIFT : 0;
				const lean = c === hovered ? LEAN * 0.3 : LEAN;
				if (g.position.z === c.targetZ && g.position.y === c.y + lift && g.rotation.x === lean) continue;
				sliding = true;
				g.position.z = ease(g.position.z, c.targetZ);
				g.position.y = ease(g.position.y, c.y + lift);
				g.rotation.x = ease(g.rotation.x, lean);
			}
		}

		// One more frame after the last animation ends, so its final position is drawn.
		const busy = shuffling || openCase !== null || tweening();
		if (dirty || cameraMoved || sliding || busy || wasBusy) {
			renderer.render(scene, camera);
			lastCamera.copy(camera.position);
			dirty = false;
		}
		wasBusy = busy;
	}
	requestAnimationFrame(frame);

	// --- Re-sorting and filtering: each case that moves comes forward off the shelf, travels to its new spot,
	// and goes back in; cases filtered out shrink away, cases filtered in grow in their new spot. The old signs
	// go first, the new ones pop up as the cases arrive.
	let shuffle: gsap.core.Timeline | null = null;
	let shuffling = false;
	let orderKey = '';
	function arrange(order: ShelfMovie[], animate = true, mode: SortMode = 'random'): Promise<void> {
		dirty = true;
		if (openCase) {
			close();
			return new Promise<void>((resolve) => {
				const wait = () => (openCase ? setTimeout(wait, 100) : resolve());
				wait();
			}).then(() => arrange(order, animate, mode));
		}
		const key = `${mode}|${order.map((m) => m.id).join()}`;
		if (key === orderKey) return Promise.resolve();
		orderKey = key;
		currentOrder = order;
		currentMode = mode;
		shuffle?.progress(1);
		const rows = layoutRows(order, mode, columns);

		if (!animate || paused) {
			placeAll(rows);
			resize();
			return Promise.resolve();
		}
		if (window.scrollY > stageTop() + 1) glideTo(stageTop(), 0.6);

		const before = new Map(cases.map((c) => [c, { x: c.x, y: c.y, visible: c.group.visible }]));
		// The new shelves go up straight away (their heights depend on which rows have signs), and the cases
		// travel to them.
		buildShelves(rows);
		resize();
		for (const sign of signs.children) gsap.to(sign.scale, { x: 0.01, y: 0.01, duration: 0.2 });
		place(rows);
		const shown = new Set(rows.flatMap((row) => row.movies.map((m) => m.id)));
		shuffling = true;

		return new Promise((resolve) => {
			const timeline = gsap.timeline({
				onComplete: () => {
					for (const c of cases) if (!shown.has(c.movie.id)) c.group.visible = false;
					shuffling = false;
					shuffle = null;
					resolve();
				},
			});
			shuffle = timeline;
			timeline.call(() => buildSigns(rows, true), [], 0.45);
			// Leaving.
			for (const c of cases) {
				if (c.group.visible && !shown.has(c.movie.id)) {
					timeline.to(c.group.scale, { x: 0.01, y: 0.01, z: 0.01, duration: 0.3, ease: 'power2.in' }, 0);
				}
			}
			// Staying (in their new order) or arriving.
			order.forEach((movie, i) => {
				const c = caseById.get(movie.id)!;
				const was = before.get(c)!;
				const at = 0.15 + i * Math.min(0.03, 1.2 / order.length); // the whole wave takes at most ~1.2 s
				const out = REST_Z + 0.6 + (i % 3) * 0.3; // three travel lanes, so cases crossing paths rarely touch
				c.targetZ = REST_Z;
				if (!was.visible) {
					c.group.visible = true;
					c.group.scale.setScalar(0.01);
					c.group.position.set(c.x, c.y, out);
					timeline.to(c.group.scale, { x: 1, y: 1, z: 1, duration: 0.35, ease: 'back.out(1.6)' }, at);
					timeline.to(c.group.position, { z: REST_Z, duration: 0.3, ease: 'power2.inOut' }, at + 0.35);
				} else if (was.x !== c.x || was.y !== c.y) {
					const distance = Math.hypot(c.x - was.x, c.y - was.y);
					const travel = 0.45 + Math.min(0.4, distance * 0.03);
					timeline.to(c.group.position, { z: out, duration: 0.25, ease: 'power1.out' }, at);
					timeline.to(c.group.rotation, { x: 0, duration: 0.25 }, at);
					timeline.to(c.group.position, { x: c.x, y: c.y, duration: travel, ease: 'power2.inOut' }, at + 0.25);
					timeline.to(c.group.position, { z: REST_Z, duration: 0.25, ease: 'power2.in' }, at + 0.25 + travel);
					timeline.to(c.group.rotation, { x: LEAN, duration: 0.25 }, at + 0.25 + travel);
				}
			});
		});
	}

	// Compile the shaders and upload the pictures in the background while the stats are on screen, so the
	// first look at the shelf doesn't freeze the page (see warmUp.ts).
	whenIdle(() => warmUp(renderer, scene, camera)); // once the page has appeared

	return {
		arrange,
		// Open a case by its movie's id (the ?open= testing aid).
		openById(id: string) {
			const c = caseById.get(id);
			if (c) open(c);
		},
		setPaused(value: boolean) {
			paused = value;
			if (!paused) resize();
		},
	};
}
