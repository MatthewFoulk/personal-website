// The Games tab's cool view: my board games in a black-brown cube shelf (the Kallax kind), drawn with Three.js.
// Each cube holds a few boxes, either standing on edge in a row (spines out, like books) or stacked flat in a
// pile, the way game shelves really get packed. An orange label on a cube says what's in it, following the sort.
// Scrolling the page moves the camera down the shelf (the canvas is sticky, like the other shelves). Clicking a
// box slides it out and brings it up to the front, lid facing you, with the details beside it.
// Built like the movie wall (videowall3d.ts): same scrolling, hover, shuffle, drawing only when something changes.
import * as THREE from 'three';
import gsap from 'gsap';
import { groupOf, stars, type SortMode } from '../lib/shelfOrder';
import { warmUp, whenIdle } from './warmUp';
export { groupOf }; // (the games page passes it on to the list view)

export type ShelfGame = {
	id: string;
	title: string;
	author: string; // (no designer yet: "", for the shared sort and search)
	finished?: string; // the latest play, "2025-03-04"
	first?: string; // the first play
	dates: string[]; // every play, oldest first
	playedWith: (number | undefined)[]; // how many played, for each of those plays
	plays: number;
	rating?: number; // mine, 0.5–5
	publicRating?: number; // BGG's average, out of 10
	published?: number;
	weight?: number; // 1 light – 5 heavy
	minPlayers?: number;
	maxPlayers?: number;
	bestPlayers: number[];
	minTime?: number;
	maxTime?: number;
	time?: number; // maxTime (or minTime), for the Play time sort and filter
	owned?: boolean;
	box?: number[]; // cm, [width, height, depth], typed in by hand
	summary?: string;
	review?: string;
	bggId: number;
};

// --- Sizes, in scene units (1 = 10 cm). A Kallax cube is 33 × 33 cm inside and 39 cm deep; the outer boards
// are thicker than the ones between the cubes.
const CUBE = 3.3;
const INNER = 0.16;
const OUTER = 0.39;
const DEPTH = 3.9;
const WIDE_COLUMNS = 4;
const NARROW_COLUMNS = 2; // phones
const NARROW_BELOW = 700; // px of window width
const HOVER_OUT = 0.9; // how far a hovered box slides out
const LABEL_H = 0.42;
const BG = '#2e2650'; // same as --bg in the games theme (ShelvesLayout.astro)
const ORANGE = '#ff9f43';
const INK = '#2a1605';
const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

// Box colours, until the real box art comes from BoardGameGeek: each game always gets the same one.
const PALETTE = ['#f4ead8', '#2e6f8e', '#f2b134', '#3d7a57', '#d64f3c', '#1f2a44', '#8d5bb0', '#e98a3c', '#5ea7c9', '#c9b38f', '#b33a52', '#eae2cf'];

// A number from a game's id (and a salt), the same every visit: its colour, its box guess, how it sits.
function hash(text: string) {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return (h >>> 0) / 4294967296;
}
const wobble = (game: ShelfGame, salt: string) => hash(game.id + salt) * 2 - 1; // -1 to 1

// The box's size in cm: [width, height, depth] of the lid and the thickness. Typed in (box: in the game's file)
// wins; otherwise a guess from how big a game it is: long, heavy games come in big square boxes, quick light
// ones in small boxes.
function boxSize(game: ShelfGame): [number, number, number] {
	if (game.box) return game.box as [number, number, number];
	const weight = game.weight ?? 2;
	const time = game.time ?? 30;
	if (weight >= 2.2 || time >= 90) return [29.6, 29.6, 7.2];
	if (weight >= 1.7 || time >= 45) return [26.6, 26.6, 6.6];
	return hash(game.id + 'size') < 0.5 ? [23.4, 23.4, 6] : [19, 13.2, 4.6];
}

// --- Packing the cubes. Boxes go in in order: a cube either stands them on edge in a row, left to right, or
// lies them flat in a pile (biggest at the bottom), until the next one doesn't fit. Which one alternates (small boxes
// always pile). Positions are in cm, inside the cube: x from its middle, y up from its floor, z in from its front.
type Slot = { cube: number; x: number; y: number; z: number; standing: boolean; twist: number };
type Cube = { games: ShelfGame[]; label: string };
const STYLE = ['stand', 'stack', 'stack', 'stand', 'stack', 'stand', 'stand', 'stack'];
const SPACE = 33;

function pack(order: ShelfGame[], mode: SortMode) {
	const cubes: Cube[] = [];
	const slots = new Map<string, Slot>();
	let standing = false;
	let used = 0;
	for (const game of order) {
		const [w, h, d] = boxSize(game);
		const fits = cubes.length > 0 && (standing ? used + d + 0.6 <= SPACE - 0.4 && h <= SPACE - 0.5 : used + d <= SPACE - 0.5);
		if (!fits) {
			cubes.push({ games: [], label: '' });
			standing = STYLE[(cubes.length - 1) % STYLE.length] === 'stand' && Math.max(w, h) > 21;
			used = standing ? 0.7 : 0;
		}
		const cube = cubes.length - 1;
		cubes[cube].games.push(game);
		const inset = 0.8 + (wobble(game, 'z') + 1) * 0.6; // not quite lined up at the front
		if (standing) {
			slots.set(game.id, { cube, x: -SPACE / 2 + used + d / 2, y: h / 2, z: inset + w / 2, standing, twist: 0 });
			used += d + 0.5 + Math.max(0, wobble(game, 'gap')) * 0.5;
		} else {
			const room = Math.max(0, (SPACE - w) / 2 - 0.6);
			slots.set(game.id, {
				cube,
				x: wobble(game, 'x') * Math.min(1.4, room),
				y: used + d / 2,
				z: inset + h / 2,
				standing,
				twist: wobble(game, 'twist') * 0.035,
			});
			used += d + 0.05;
		}
	}
	// Now stack each pile the way you really would: bigger boxes at the bottom, never a small box under a big
	// one. Boxes the same size keep the sort order reading from the top down (the first on top).
	for (const cube of cubes) {
		const pile = cube.games
			.map((g, i) => ({ i, slot: slots.get(g.id)!, size: boxSize(g) }))
			.filter((p) => !p.slot.standing)
			.map((p) => ({ ...p, d: p.size[2], area: p.size[0] * p.size[1] }));
		pile.sort((a, b) => b.area - a.area || b.i - a.i); // from the bottom up
		let y = 0;
		for (const p of pile) {
			p.slot.y = y + p.d / 2;
			y += p.d + 0.05;
		}
	}
	// The labels: the groups (of the sort) that start in each cube: one name, two ("Light · Medium"), or a range
	// ("A – D"). A cube that only carries on the group before it has none. Random order has no labels.
	if (mode !== 'random') {
		let last = '';
		for (const cube of cubes) {
			const starting: string[] = [];
			for (const game of cube.games) {
				const name = groupOf(game, mode);
				if (name !== last) starting.push(name);
				last = name;
			}
			cube.label = starting.length <= 2 ? starting.join(' · ') : `${starting[0]} – ${starting.at(-1)}`;
		}
	}
	return { cubes, slots };
}

// --- Pictures drawn on canvases (they become textures).
function makeCanvas(width: number, height: number) {
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(width));
	canvas.height = Math.max(1, Math.round(height));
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

// Dark text on a light box, white on a dark one.
function inkFor(color: string) {
	const c = new THREE.Color(color);
	return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b > 0.45 ? '#221a14' : '#fbf8f2';
}

const range = (low?: number, high?: number) => (low && high && high !== low ? `${low}–${high}` : String(low ?? high ?? ''));
const playersText = (g: ShelfGame) => (g.minPlayers ? `${range(g.minPlayers, g.maxPlayers)} player${g.maxPlayers === 1 ? '' : 's'}` : '');
const timeText = (g: ShelfGame) => (g.minTime || g.maxTime ? `${range(g.minTime, g.maxTime)} min` : '');

// The lid: the box's colour with a white label across it holding the title (the real art comes later).
function drawLid(ctx: CanvasRenderingContext2D, game: ShelfGame, color: string) {
	const { width: w, height: h } = ctx.canvas;
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, w, h);
	const shade = ctx.createRadialGradient(w * 0.35, h * 0.3, 0, w / 2, h / 2, Math.max(w, h) * 0.75);
	shade.addColorStop(0, 'rgb(255 255 255 / 0.12)');
	shade.addColorStop(1, 'rgb(0 0 0 / 0.22)');
	ctx.fillStyle = shade;
	ctx.fillRect(0, 0, w, h);
	// The title on its label, as big as fits.
	const pad = w * 0.11;
	let size = w * 0.15;
	let lines: string[] = [];
	for (; size > 10; size *= 0.92) {
		ctx.font = `800 ${size}px ${FONT}`;
		lines = wrapLines(ctx, game.title, w - pad * 2 - w * 0.06);
		if (lines.length * size * 1.1 <= h * 0.42 && lines.every((l) => ctx.measureText(l).width <= w - pad * 2 - w * 0.06)) break;
	}
	const labelH = lines.length * size * 1.1 + size * 0.9;
	const labelY = h * 0.44 - labelH / 2;
	ctx.fillStyle = 'rgb(255 255 255 / 0.9)';
	ctx.beginPath();
	ctx.roundRect(pad, labelY, w - pad * 2, labelH, w * 0.02);
	ctx.fill();
	ctx.fillStyle = '#221a14';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	lines.forEach((line, i) => ctx.fillText(line, w / 2, labelY + size * 0.45 + size * 1.1 * (i + 0.5)));
	// Players and time along the bottom.
	const facts = [playersText(game), timeText(game)].filter(Boolean).join('  ·  ').toUpperCase();
	ctx.fillStyle = inkFor(color);
	ctx.font = `700 ${w * 0.05}px ${FONT}`;
	ctx.fillText(facts, w / 2, h * 0.88);
	if (game.published) {
		ctx.font = `600 ${w * 0.045}px ${FONT}`;
		ctx.globalAlpha = 0.75;
		ctx.fillText(String(game.published), w / 2, h * 0.1);
		ctx.globalAlpha = 1;
	}
}

// A side of the box: its colour with the title along it (turned sideways on the upright sides).
function drawSide(game: ShelfGame, color: string, long: number, short: number, upright: boolean) {
	const [canvas, ctx] = upright ? makeCanvas(short, long) : makeCanvas(long, short);
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	if (upright) {
		ctx.translate(0, long);
		ctx.rotate(-Math.PI / 2); // the text reads bottom to top, like a spine on a shelf
	}
	// A darker line near each edge, like a printed border.
	ctx.fillStyle = 'rgb(0 0 0 / 0.18)';
	ctx.fillRect(0, short * 0.08, long, short * 0.05);
	ctx.fillRect(0, short * 0.87, long, short * 0.05);
	let size = short * 0.5;
	ctx.font = `800 ${size}px ${FONT}`;
	const room = long * 0.86;
	const width = ctx.measureText(game.title).width;
	if (width > room) size *= room / width;
	ctx.font = `800 ${size}px ${FONT}`;
	ctx.fillStyle = inkFor(color);
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(game.title, long / 2, short / 2 + size * 0.04);
	return canvas;
}

// A cube's label: dark letters on an orange strip, like one from a label maker. Sized to its text.
function drawLabel(text: string) {
	const height = 96;
	const [, measure] = makeCanvas(8, 8);
	measure.font = `800 54px ${FONT}`;
	const width = Math.ceil(measure.measureText(text).width + 64);
	const [canvas, ctx] = makeCanvas(width, height);
	ctx.fillStyle = ORANGE;
	ctx.beginPath();
	ctx.roundRect(0, 0, width, height, 14);
	ctx.fill();
	ctx.fillStyle = INK;
	ctx.font = `800 54px ${FONT}`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, width / 2, height / 2 + 3);
	return canvas;
}

// Dark wood for the shelf: near-black brown with faint grain running along the board.
function drawWood() {
	const [canvas, ctx] = makeCanvas(256, 256);
	ctx.fillStyle = '#2c211a';
	ctx.fillRect(0, 0, 256, 256);
	let seed = 7;
	const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
	for (let i = 0; i < 90; i++) {
		const y = rnd() * 256;
		ctx.strokeStyle = rnd() < 0.5 ? 'rgb(0 0 0 / 0.22)' : 'rgb(120 90 60 / 0.12)';
		ctx.lineWidth = 0.5 + rnd() * 1.5;
		ctx.beginPath();
		ctx.moveTo(0, y);
		for (let x = 0; x <= 256; x += 32) ctx.lineTo(x, y + Math.sin(x / 40 + i) * 2 * rnd());
		ctx.stroke();
	}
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

// Where a box sits: its middle, and how it's turned (standing: on edge, lid to the left; flat: lid up).
type Pose = { x: number; y: number; z: number; rx: number; ry: number; rz: number; depth: number };

type Box = {
	game: ShelfGame;
	mesh: THREE.Mesh;
	size: [number, number, number]; // scene units
	home: Pose;
	out: number; // how far it's slid out (toward you), now and wanted
	targetOut: number;
};

export function createKallax(
	canvas: HTMLCanvasElement,
	spacer: HTMLElement,
	ui: { panel: HTMLElement; closeButton: HTMLElement },
	games: ShelfGame[],
) {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFSoftShadowMap;
	let dirty = true; // the picture changed without the camera moving or an animation running: draw it

	let narrow = window.innerWidth < NARROW_BELOW;
	let columns = narrow ? NARROW_COLUMNS : WIDE_COLUMNS;
	let rows = 1;
	const shelfWidth = () => columns * CUBE + (columns - 1) * INNER + 2 * OUTER;
	const shelfHeight = () => rows * CUBE + (rows - 1) * INNER + 2 * OUTER;

	const scene = new THREE.Scene();
	scene.background = new THREE.Color(BG);
	const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 150);

	// --- Lights: a soft room light, plus a warm lamp up and to the left (with shadows) that follows the camera,
	// so the boards shade the insides of the cubes and the boxes throw shadows on each other.
	scene.add(new THREE.HemisphereLight('#f3eeff', '#3a3160', 1.9));
	const key = new THREE.DirectionalLight('#fff3e2', 2.2);
	key.castShadow = true;
	key.shadow.mapSize.set(2048, 2048);
	Object.assign(key.shadow.camera, { left: -11, right: 11, top: 10, bottom: -10, near: 1, far: 40 });
	key.shadow.bias = -0.0003;
	key.shadow.normalBias = 0.01;
	key.shadow.radius = 4;
	scene.add(key, key.target);

	// --- Behind the shelf: nothing but the page's own purple (scene.background), so the two meet without a seam.
	// A see-through plane there catches only the shelf's shadow (ShadowMaterial draws the shadow and nothing else).
	const wall = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.ShadowMaterial({ color: '#0c0820', opacity: 0.22 }));
	wall.position.z = -0.6;
	wall.receiveShadow = true;
	scene.add(wall);

	// --- The shelf (rebuilt when its number of rows or columns changes) and the labels (on every arrange).
	const shelf = new THREE.Group();
	scene.add(shelf);
	const wood = texture(drawWood(), renderer);
	wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
	const woodMaterial = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.55, metalness: 0.05 });
	const backMaterial = new THREE.MeshStandardMaterial({ color: '#1d1511', roughness: 0.8 });
	let builtFor = '';
	// The inside of a cube, numbered along the rows from the top left: its middle (x), its floor and its front.
	const cubeX = (i: number) => -shelfWidth() / 2 + OUTER + (i % columns) * (CUBE + INNER) + CUBE / 2;
	const cubeFloor = (i: number) => -OUTER - (Math.floor(i / columns) + 1) * CUBE - Math.floor(i / columns) * INNER;

	function buildFrame() {
		const key = `${columns}x${rows}`;
		if (key === builtFor) return;
		builtFor = key;
		dirty = true;
		for (const child of [...shelf.children]) {
			shelf.remove(child);
			(child as THREE.Mesh).geometry.dispose();
		}
		const W = shelfWidth();
		const H = shelfHeight();
		const board = (w: number, h: number, x: number, y: number, z = DEPTH / 2, d = DEPTH, material = woodMaterial) => {
			const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
			mesh.position.set(x, y, z);
			mesh.castShadow = mesh.receiveShadow = true;
			shelf.add(mesh);
		};
		board(OUTER, H, -W / 2 + OUTER / 2, -H / 2); // sides
		board(OUTER, H, W / 2 - OUTER / 2, -H / 2);
		board(W - 2 * OUTER, OUTER, 0, -OUTER / 2); // top and bottom
		board(W - 2 * OUTER, OUTER, 0, -H + OUTER / 2);
		for (let r = 1; r < rows; r++) board(W - 2 * OUTER, INNER, 0, -OUTER - r * CUBE - (r - 0.5) * INNER); // shelves
		for (let c = 1; c < columns; c++) {
			const x = -W / 2 + OUTER + c * CUBE + (c - 0.5) * INNER;
			for (let r = 0; r < rows; r++) board(INNER, CUBE, x, -OUTER - r * (CUBE + INNER) - CUBE / 2); // dividers
		}
		board(W - 0.02, H - 0.02, 0, -H / 2, 0.03, 0.06, backMaterial); // a dark back, so the cubes read as boxes
	}

	const labels = new THREE.Group();
	scene.add(labels);
	function buildLabels(cubes: Cube[], pop: boolean) {
		dirty = true;
		for (const label of [...labels.children] as THREE.Mesh[]) {
			labels.remove(label);
			label.geometry.dispose();
			const material = label.material as THREE.MeshBasicMaterial;
			material.map?.dispose();
			material.dispose();
		}
		cubes.forEach((cube, i) => {
			if (!cube.label) return;
			const image = drawLabel(cube.label);
			let width = (LABEL_H * image.width) / image.height;
			const scale = Math.min(1, (CUBE - 0.3) / width); // a long label shrinks to fit the cube
			width *= scale;
			const label = new THREE.Mesh(
				new THREE.PlaneGeometry(width, LABEL_H * scale),
				new THREE.MeshStandardMaterial({ map: texture(image, renderer), roughness: 0.6 }),
			);
			// Stuck to the front of the board above the cube, hanging down a little into the opening.
			label.position.set(cubeX(i), cubeFloor(i) + CUBE - (LABEL_H * scale) / 2 + INNER * 0.6, DEPTH + 0.01);
			labels.add(label);
			if (pop) gsap.from(label.scale, { x: 0.01, y: 0.01, duration: 0.35, delay: i * 0.04, ease: 'back.out(2)' });
		});
	}

	// --- The boxes: one mesh each, with the lid drawn on the front and the title along every side.
	const boxes: Box[] = games.map((game, i) => {
		const color = PALETTE[Math.floor(hash(game.id) * PALETTE.length)];
		const [wcm, hcm, dcm] = boxSize(game);
		const [w, h, d] = [wcm / 10, hcm / 10, dcm / 10];
		const px = 44; // texture pixels per cm
		const [lidCanvas, lidCtx] = makeCanvas(wcm * px * 0.32, hcm * px * 0.32); // ≈ 400 px for a big box
		drawLid(lidCtx, game, color);
		const material = (map: THREE.Texture) => new THREE.MeshStandardMaterial({ map, roughness: 0.7 });
		const upright = material(texture(drawSide(game, color, hcm * px * 0.4, dcm * px * 0.4, true), renderer));
		const flat = material(texture(drawSide(game, color, wcm * px * 0.4, dcm * px * 0.4, false), renderer));
		const plain = new THREE.MeshStandardMaterial({ color, roughness: 0.75 });
		// A box's six faces: right, left, top, bottom, front (the lid), back. Standing, the right side faces out;
		// lying flat, the bottom edge does.
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [upright, upright, flat, flat, material(texture(lidCanvas, renderer)), plain]);
		mesh.castShadow = mesh.receiveShadow = true;
		mesh.userData.boxIndex = i;
		scene.add(mesh);
		return { game, mesh, size: [w, h, d], home: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, depth: 0 }, out: 0, targetOut: 0 };
	});
	const boxById = new Map(boxes.map((b) => [b.game.id, b]));
	const shownMeshes = () => boxes.filter((b) => b.mesh.visible).map((b) => b.mesh);

	// --- Where everything goes for a given order.
	let currentOrder: ShelfGame[] = games;
	let currentMode: SortMode = 'random';
	let layout = pack(games, currentMode);
	function place(packed: ReturnType<typeof pack>) {
		layout = packed;
		rows = Math.max(1, Math.ceil(packed.cubes.length / columns));
		for (const [id, slot] of packed.slots) {
			const b = boxById.get(id)!;
			const [w, h] = b.size;
			b.home = {
				x: cubeX(slot.cube) + slot.x / 10,
				y: cubeFloor(slot.cube) + slot.y / 10,
				z: DEPTH - slot.z / 10,
				// Standing: turned a quarter so the right side faces out. Flat: tipped back so the lid faces up.
				rx: slot.standing ? 0 : -Math.PI / 2,
				ry: slot.standing ? -Math.PI / 2 : slot.twist,
				rz: 0,
				depth: slot.standing ? w : h,
			};
		}
	}
	const setPose = (b: Box, pose: Pose, out = 0) => {
		b.mesh.position.set(pose.x, pose.y, pose.z + out);
		b.mesh.rotation.set(pose.rx, pose.ry, pose.rz, 'YXZ');
	};
	function placeAll(packed: ReturnType<typeof pack>) {
		dirty = true;
		place(packed);
		buildFrame();
		buildLabels(packed.cubes, false);
		for (const b of boxes) {
			b.mesh.visible = packed.slots.has(b.game.id);
			b.mesh.scale.setScalar(1);
			b.out = b.targetOut = 0;
			setPose(b, b.home);
		}
	}
	placeAll(layout);

	// --- Camera and scrolling: the camera frames the shelf's width; scrolling the page moves it down.
	let worldPerPixel = 0.01;
	let visibleHeight = 6;
	let holdCamera = false; // while a box is out, the camera stays put
	let resizeWaiting = false;
	const shelfTop = 0.6; // a little wall above the shelf
	function resize() {
		dirty = true;
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (!width || !height) return; // hidden (simple view)
		const wantNarrow = window.innerWidth < NARROW_BELOW;
		if (wantNarrow !== narrow && !holdCamera) {
			narrow = wantNarrow;
			columns = narrow ? NARROW_COLUMNS : WIDE_COLUMNS;
			shuffle?.progress(1);
			placeAll(pack(currentOrder, currentMode));
		}
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
		if (holdCamera) {
			resizeWaiting = true;
			if (openBox && !animating) poseOpen(openBox, false);
			return;
		}
		const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
		const fitWidth = shelfWidth() + (narrow ? 0.7 : 3);
		const distance = Math.max(8, fitWidth / 2 / (Math.tan(halfFov) * camera.aspect));
		camera.position.z = DEPTH + distance;
		visibleHeight = 2 * Math.tan(halfFov) * distance;
		worldPerPixel = visibleHeight / height;
		spacer.style.height = `${Math.max(height, (shelfHeight() + shelfTop + 0.8) / worldPerPixel)}px`;
	}
	const stageTop = () => spacer.getBoundingClientRect().top + window.scrollY;
	const stageScroll = () => Math.max(0, spacer.offsetHeight - canvas.clientHeight);
	const stageProgress = () => THREE.MathUtils.clamp(window.scrollY - stageTop(), 0, stageScroll());
	// The middle of the view: starting at the top of the shelf and moving down with the scrolling; a shelf short
	// enough to fit is simply centred.
	const viewFor = () => {
		const all = shelfHeight() + shelfTop + 0.8;
		if (all <= visibleHeight) return shelfTop - all / 2;
		return shelfTop - visibleHeight / 2 - stageProgress() * worldPerPixel;
	};
	function glideTo(y: number, duration = 0.5) {
		if (Math.abs(y - window.scrollY) < 1) return;
		const scroll = { y: window.scrollY };
		gsap.to(scroll, { y, duration, ease: 'power2.inOut', onUpdate: () => window.scrollTo(0, scroll.y) });
	}
	resize();
	window.addEventListener('resize', resize);

	// --- Taking a box out. The rest of the shelf dims behind it.
	const dim = new THREE.Mesh(
		new THREE.PlaneGeometry(200, 200),
		new THREE.MeshBasicMaterial({ color: '#120d26', transparent: true, opacity: 0, depthWrite: false }),
	);
	dim.position.z = DEPTH + 1.5;
	dim.visible = false;
	scene.add(dim);

	let openBox: Box | null = null;
	let animating = false;
	let viewY = 0;

	// The details panel's width on screen (px), and where the box goes: in front of the camera, facing it. On a
	// wide screen the box is on the left and the details on its right; on a phone the box is at the top and
	// the details below it.
	const panelWidth = () => Math.min(460, canvas.clientWidth * 0.46);
	function openTarget(b: Box): Pose {
		const [w, h] = b.size;
		const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
		const fracH = narrow ? 0.34 : 0.62;
		const fracW = narrow ? 0.7 : 0.38;
		const distance = Math.max(h / fracH / (2 * halfTan), w / fracW / (2 * halfTan * camera.aspect));
		const halfW = halfTan * camera.aspect * distance;
		const halfH = halfTan * distance;
		let x = 0;
		let y = viewY;
		if (narrow) y = viewY + halfH - halfH * 0.1 - h / 2;
		else {
			const panel = panelWidth() * ((2 * halfW) / canvas.clientWidth);
			const gap = 2 * halfW * 0.03;
			x = -(w + gap + panel) / 2 + w / 2;
		}
		return { x, y, z: camera.position.z - distance - b.size[2] / 2, rx: 0, ry: 0, rz: 0, depth: 0 };
	}
	function poseOpen(b: Box, animate: boolean) {
		const target = openTarget(b);
		if (!animate) setPose(b, target);
		return target;
	}

	// The details, as HTML beside the box (so they're real text: readable, selectable, scrollable when long, and
	// read out by screen readers).
	function fillPanel(game: ShelfGame) {
		const panel = ui.panel;
		panel.replaceChildren();
		const add = (tag: string, className: string, text?: string, parent: HTMLElement = panel) => {
			const el = document.createElement(tag);
			if (className) el.className = className;
			if (text !== undefined) el.textContent = text;
			parent.append(el);
			return el;
		};
		add('h2', 'game-title', game.title);
		const facts = [game.published, playersText(game), timeText(game)].filter(Boolean).join(' · ');
		if (facts) add('p', 'game-facts', facts);
		const more = [
			game.bestPlayers.length ? `Best with ${game.bestPlayers.join(' or ')}` : '',
			game.weight ? `Weight ${game.weight.toFixed(1)} / 5` : '',
		].filter(Boolean);
		if (more.length) add('p', 'game-more', more.join(' · '));
		const ratings = add('p', 'game-ratings');
		if (game.rating) {
			add('span', 'game-stars', stars(game.rating), ratings).setAttribute('aria-label', `My rating: ${game.rating} out of 5`);
		} else add('span', '', 'Not rated', ratings);
		if (game.owned) add('span', 'game-badge', 'Owned', ratings);
		if (game.publicRating) add('span', 'game-public', `BGG ${game.publicRating.toFixed(1)}/10`, ratings);
		const format = (date: string) =>
			new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
		if (game.dates.length) {
			add('h3', 'game-heading', game.plays === 1 ? 'Played once' : `Played ${game.plays} times`);
			const list = add('ul', 'game-plays');
			game.dates
				.map((date, i) => [date, game.playedWith[i]] as const)
				.reverse() // newest first
				.forEach(([date, players]) => add('li', '', `${format(date)}${players ? ` · ${players} players` : ''}`, list));
		} else add('p', 'game-unplayed', 'No plays logged yet');
		if (game.summary) add('p', 'game-summary', game.summary);
		if (game.review) {
			add('h3', 'game-heading', 'My review');
			for (const paragraph of game.review.split(/\n\s*\n/)) add('p', 'game-review', paragraph);
		}
		const link = add('a', 'game-link', 'On BoardGameGeek ↗') as HTMLAnchorElement;
		link.href = `https://boardgamegeek.com/boardgame/${game.bggId}`;
		link.target = '_blank';
		link.rel = 'noopener';
		panel.setAttribute('aria-label', `${game.title}: details`);
		panel.scrollTop = 0;
	}

	// Place the panel beside the box: where the lid's corners land on the screen.
	const corner = new THREE.Vector3();
	function positionPanel(b: Box) {
		const rect = canvas.getBoundingClientRect();
		let left = Infinity;
		let right = -Infinity;
		let top = Infinity;
		let bottom = -Infinity;
		const [w, h, d] = b.size;
		for (const [x, y] of [
			[-w / 2, -h / 2],
			[w / 2, -h / 2],
			[-w / 2, h / 2],
			[w / 2, h / 2],
		]) {
			b.mesh.localToWorld(corner.set(x, y, d / 2)).project(camera);
			const px = rect.left + ((corner.x + 1) / 2) * rect.width;
			const py = rect.top + ((1 - corner.y) / 2) * rect.height;
			left = Math.min(left, px);
			right = Math.max(right, px);
			top = Math.min(top, py);
			bottom = Math.max(bottom, py);
		}
		const style = ui.panel.style;
		if (narrow) {
			style.left = `${rect.left + 12}px`;
			style.width = `${rect.width - 24}px`;
			style.top = `${bottom + 14}px`;
			style.height = `${Math.max(120, rect.bottom - bottom - 26)}px`;
		} else {
			const gap = rect.width * 0.03;
			style.left = `${right + gap}px`;
			style.width = `${panelWidth()}px`;
			style.top = `${top}px`;
			style.height = `${bottom - top}px`;
		}
	}

	function open(b: Box) {
		if (openBox || shuffling) return;
		glideTo(THREE.MathUtils.clamp(window.scrollY, stageTop(), stageTop() + stageScroll()));
		holdCamera = true;
		openBox = b;
		animating = true;
		fillPanel(b.game);
		const target = poseOpen(b, true);
		dim.visible = true;
		b.mesh.renderOrder = 1;
		const clear = b.home.z + b.home.depth + 0.6; // slid all the way out of the cube first
		gsap
			.timeline({
				onComplete: () => {
					animating = false;
					ui.panel.hidden = false;
					ui.closeButton.hidden = false;
					positionPanel(b);
					gsap.fromTo([ui.panel, ui.closeButton], { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power1.out' });
					ui.closeButton.focus({ preventScroll: true });
				},
			})
			.to(b.mesh.position, { z: clear, duration: 0.35, ease: 'power2.out' }, 0)
			.to(dim.material, { opacity: 0.65, duration: 0.5 }, 0.2)
			.to(b.mesh.position, { x: target.x, y: target.y, z: target.z, duration: 0.75, ease: 'power2.inOut' }, 0.35)
			.to(b.mesh.rotation, { x: 0, y: 0, z: 0, duration: 0.75, ease: 'power2.inOut' }, 0.35);
	}

	function close() {
		const b = openBox;
		if (!b || animating) return;
		animating = true;
		ui.panel.hidden = true;
		ui.closeButton.hidden = true;
		const clear = b.home.z + b.home.depth + 0.6;
		gsap
			.timeline({
				onComplete: () => {
					animating = false;
					openBox = null;
					dim.visible = false;
					b.mesh.renderOrder = 0;
					b.out = b.targetOut = 0;
				},
			})
			.to(b.mesh.position, { x: b.home.x, y: b.home.y, z: clear, duration: 0.7, ease: 'power2.inOut' }, 0)
			.to(b.mesh.rotation, { x: b.home.rx, y: b.home.ry, z: b.home.rz, duration: 0.7, ease: 'power2.inOut' }, 0)
			.to(dim.material, { opacity: 0, duration: 0.5 }, 0.3)
			.to(b.mesh.position, { z: b.home.z, duration: 0.35, ease: 'power2.in' }, 0.7);
	}
	ui.closeButton.addEventListener('click', close);
	window.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && openBox) close();
	});

	// --- Hover and click.
	const raycaster = new THREE.Raycaster();
	const pointer = new THREE.Vector2(2, 2);
	let mouse: { x: number; y: number } | null = null;
	let hovered: Box | null = null;
	const tilt = { x: 0, y: 0 };
	function toCanvas(x: number, y: number, out: THREE.Vector2) {
		const rect = canvas.getBoundingClientRect();
		return out.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
	}
	let pointerMoved = true;
	canvas.addEventListener('pointermove', (event) => ((mouse = { x: event.clientX, y: event.clientY }), (pointerMoved = true)));
	canvas.addEventListener('pointerleave', () => ((mouse = null), (pointerMoved = true)));
	canvas.addEventListener('pointercancel', () => ((mouse = null), (pointerMoved = true)));
	const boxAt = (x: number, y: number) => {
		raycaster.setFromCamera(toCanvas(x, y, new THREE.Vector2()), camera);
		const hit = raycaster.intersectObjects(shownMeshes(), false)[0];
		return hit ? boxes[hit.object.userData.boxIndex] : null;
	};
	canvas.addEventListener('click', (event) => {
		if (openBox) {
			if (boxAt(event.clientX, event.clientY) !== openBox) close(); // a click off the box puts it back
		} else if (!shuffling) {
			const b = boxAt(event.clientX, event.clientY);
			if (b) open(b);
		}
		if ((event as PointerEvent).pointerType === 'touch') (mouse = null), (pointerMoved = true);
	});

	function updateHover() {
		if (mouse) toCanvas(mouse.x, mouse.y, pointer);
		else pointer.set(2, 2);
		const next = mouse ? boxAt(mouse.x, mouse.y) : null;
		if (next === hovered) return;
		if (hovered) hovered.targetOut = 0;
		hovered = next;
		if (hovered) hovered.targetOut = HOVER_OUT;
		canvas.style.cursor = hovered ? 'pointer' : 'default';
		canvas.title = hovered ? hovered.game.title : '';
	}

	// --- Animation loop. It only DRAWS when the picture would change (the camera moved, a box is sliding, a GSAP
	// animation is running, or something set `dirty`), and does nothing while the shelf is out of sight.
	let paused = false;
	let onScreen = false;
	new IntersectionObserver(([entry]) => {
		onScreen = entry.isIntersecting;
		dirty = true;
	}).observe(canvas);
	const lastCamera = new THREE.Vector3(Infinity, 0, 0);
	let wasBusy = false;
	const tweening = () => gsap.globalTimeline.getChildren(true, true, false).some((tween) => tween.isActive());
	const ease = (value: number, target: number) => (Math.abs(target - value) < 1e-4 ? target : value + (target - value) * 0.18);
	function frame() {
		requestAnimationFrame(frame);
		if (paused || !onScreen) return;
		holdCamera = openBox !== null;
		if (!holdCamera && resizeWaiting) {
			resizeWaiting = false;
			resize();
		}
		if (!holdCamera) viewY = viewFor();
		const swaying = !openBox && pointer.x <= 1;
		tilt.x += ((swaying ? pointer.x : 0) * 0.3 - tilt.x) * 0.05;
		tilt.y += ((swaying ? pointer.y : 0) * 0.2 - tilt.y) * 0.05;
		camera.position.x = tilt.x;
		camera.position.y = viewY + tilt.y;
		camera.lookAt(0, viewY, 0);
		const cameraMoved = camera.position.distanceToSquared(lastCamera) > 1e-8;
		key.position.set(-5, viewY + 9, DEPTH + 10);
		key.target.position.set(0, viewY, DEPTH / 2);
		dim.position.y = viewY;

		if (openBox || shuffling) {
			if (hovered) hovered.targetOut = 0;
			hovered = null;
			canvas.style.cursor = openBox ? 'pointer' : 'default';
			canvas.title = '';
		} else if (pointerMoved || cameraMoved) updateHover();
		pointerMoved = false;
		if (openBox && !animating) positionPanel(openBox);

		let sliding = false;
		if (!shuffling) {
			for (const b of boxes) {
				if (b === openBox || b.out === b.targetOut) continue;
				sliding = true;
				b.out = ease(b.out, b.targetOut);
				b.mesh.position.z = b.home.z + b.out;
			}
		}

		const busy = shuffling || openBox !== null || tweening();
		if (dirty || cameraMoved || sliding || busy || wasBusy) {
			renderer.render(scene, camera);
			lastCamera.copy(camera.position);
			dirty = false;
		}
		wasBusy = busy;
	}
	requestAnimationFrame(frame);

	// --- Re-sorting and filtering: each box that moves slides out of its cube, travels to its new one (turning
	// over if it goes from standing to flat), and slides in; boxes filtered out shrink away, boxes filtered in
	// grow in their new spot. The labels change as the boxes arrive.
	let shuffle: gsap.core.Timeline | null = null;
	let shuffling = false;
	let orderKey = '';
	function arrange(order: ShelfGame[], animate = true, mode: SortMode = 'random'): Promise<void> {
		dirty = true;
		if (openBox) {
			close();
			return new Promise<void>((resolve) => {
				const wait = () => (openBox ? setTimeout(wait, 100) : resolve());
				wait();
			}).then(() => arrange(order, animate, mode));
		}
		const orderId = `${mode}|${order.map((g) => g.id).join()}`;
		if (orderId === orderKey) return Promise.resolve();
		orderKey = orderId;
		currentOrder = order;
		currentMode = mode;
		shuffle?.progress(1);
		const packed = pack(order, mode);

		if (!animate || paused) {
			placeAll(packed);
			resize();
			return Promise.resolve();
		}
		if (window.scrollY > stageTop() + 1) glideTo(stageTop(), 0.6);

		const before = new Map(boxes.map((b) => [b, { ...b.home, visible: b.mesh.visible }]));
		// A taller shelf goes up straight away (so the boxes have somewhere to go); a shorter one waits until
		// they've left the cubes that are going.
		const oldRows = rows;
		place(packed);
		const newRows = rows;
		if (newRows >= oldRows) {
			buildFrame();
			resize();
		} else rows = oldRows;
		for (const label of labels.children) gsap.to(label.scale, { x: 0.01, y: 0.01, duration: 0.2 });
		shuffling = true;

		return new Promise((resolve) => {
			const timeline = gsap.timeline({
				onComplete: () => {
					for (const b of boxes) if (!packed.slots.has(b.game.id)) b.mesh.visible = false;
					if (rows !== newRows) {
						rows = newRows;
						buildFrame();
						resize();
					}
					shuffling = false;
					shuffle = null;
					resolve();
				},
			});
			shuffle = timeline;
			let end = 0.5;
			// Leaving.
			for (const b of boxes) {
				b.out = b.targetOut = 0;
				if (b.mesh.visible && !packed.slots.has(b.game.id)) {
					timeline.to(b.mesh.scale, { x: 0.01, y: 0.01, z: 0.01, duration: 0.3, ease: 'power2.in' }, 0);
				}
			}
			// Staying (in their new places) or arriving.
			order.forEach((game, i) => {
				const b = boxById.get(game.id)!;
				const was = before.get(b)!;
				const to = b.home;
				const at = 0.1 + i * Math.min(0.035, 1.2 / order.length); // the whole wave takes at most ~1.2 s
				const lane = 0.7 + (i % 3) * 0.45; // three travel lanes in front of the shelf, so boxes rarely touch
				if (!was.visible) {
					b.mesh.visible = true;
					b.mesh.scale.setScalar(0.01);
					setPose(b, to, to.depth + lane);
					timeline.to(b.mesh.scale, { x: 1, y: 1, z: 1, duration: 0.35, ease: 'back.out(1.6)' }, at);
					timeline.to(b.mesh.position, { z: to.z, duration: 0.35, ease: 'power2.inOut' }, at + 0.35);
					end = Math.max(end, at + 0.7);
				} else if (was.x !== to.x || was.y !== to.y || was.z !== to.z || was.ry !== to.ry) {
					const distance = Math.hypot(to.x - was.x, to.y - was.y);
					const travel = 0.5 + Math.min(0.45, distance * 0.04);
					const outFrom = was.z + was.depth + lane;
					const outTo = to.z + to.depth + lane;
					timeline.to(b.mesh.position, { z: outFrom, duration: 0.3, ease: 'power1.out' }, at);
					timeline.to(b.mesh.position, { x: to.x, y: to.y, z: outTo, duration: travel, ease: 'power2.inOut' }, at + 0.3);
					timeline.to(b.mesh.rotation, { x: to.rx, y: to.ry, z: to.rz, duration: travel, ease: 'power2.inOut' }, at + 0.3);
					timeline.to(b.mesh.position, { z: to.z, duration: 0.3, ease: 'power2.in' }, at + 0.3 + travel);
					end = Math.max(end, at + 0.6 + travel);
				}
			});
			timeline.call(() => buildLabels(packed.cubes, true), [], Math.max(0.35, end - 0.45));
		});
	}

	whenIdle(() => warmUp(renderer, scene, camera)); // compile and upload in the background (see warmUp.ts)

	return {
		arrange,
		openById(id: string) {
			const b = boxById.get(id);
			if (b) open(b);
		},
		setPaused(value: boolean) {
			paused = value;
			if (!paused) resize();
		},
		cubes: () => layout.cubes.length, // (for testing)
	};
}
