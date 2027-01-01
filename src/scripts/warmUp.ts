// Getting a 3D scene ready before it's on screen, so the first look at it doesn't freeze the page.
//
// The first time three.js draws a scene it has two slow jobs: compiling the shaders (the small programs the
// graphics card runs for each kind of material) and uploading every picture (spines, covers, signs) to the
// graphics card. Done inside one frame, that's a freeze of a second or more on a slower machine. The shelves
// sit below the stats, so there's time to do both in the background first:
//   - compileAsync() compiles the shaders, in parallel where the browser can;
//   - initTexture() uploads one picture at a time, a few per idle moment (requestIdleCallback: when the
//     browser has nothing else to do), so scrolling and typing stay smooth meanwhile.
import * as THREE from 'three';

// Run fn when the browser is idle (or soon, in browsers without requestIdleCallback: Safari).
export const whenIdle = (fn: () => void) =>
	'requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 1000 }) : setTimeout(fn, 30);

// Every picture the scene's materials use.
function texturesIn(scene: THREE.Scene) {
	const found = new Set<THREE.Texture>();
	scene.traverse((object) => {
		const material = (object as THREE.Mesh).material;
		if (!material) return;
		for (const m of Array.isArray(material) ? material : [material]) {
			for (const value of Object.values(m)) if (value instanceof THREE.Texture) found.add(value);
		}
	});
	return [...found];
}

// Upload these pictures a few at a time, in idle moments.
export function uploadWhenIdle(renderer: THREE.WebGLRenderer, textures: THREE.Texture[], perStep = 12) {
	const queue = [...textures];
	return new Promise<void>((resolve) => {
		const step = () => {
			for (let n = 0; n < perStep && queue.length; n++) renderer.initTexture(queue.shift()!);
			if (queue.length) whenIdle(step);
			else resolve();
		};
		whenIdle(step);
	});
}

// Compile the scene's shaders, then upload its pictures. Call once the scene is built.
export async function warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
	await renderer.compileAsync(scene, camera);
	await uploadWhenIdle(renderer, texturesIn(scene));
}
