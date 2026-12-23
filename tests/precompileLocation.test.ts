import * as THREE from "three";
import { expect, it } from "vitest";
import { precompileLocation } from "../src/scene/locations";

/** A stand-in renderer that notes what it was set to draw into each time it compiled. */
function fakeRenderer(drawingInto: THREE.WebGLRenderTarget | null) {
  const compiledFor: (THREE.WebGLRenderTarget | null)[] = [];
  let current = drawingInto;
  const renderer = {
    getRenderTarget: () => current,
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => { current = target; },
    compileAsync: async () => { compiledFor.push(current); },
  };
  return { renderer: renderer as unknown as THREE.WebGLRenderer, compiledFor };
}

it("compiles a location's shaders for what the stage is drawn into, then puts the renderer back", () => {
  const stage = new THREE.WebGLRenderTarget(1, 1);
  const wall = new THREE.Group();
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
  panel.castShadow = true;
  wall.add(panel);
  const room = new THREE.Group();
  room.add(wall);
  room.userData.cutaways = [wall];
  const own = panel.material;

  for (const target of [stage, null]) {
    const { renderer, compiledFor } = fakeRenderer(null);
    precompileLocation(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), room, target);
    // Once as the walls are, and once as they are when cut away.
    expect(compiledFor).toEqual([target, target]);
    expect(renderer.getRenderTarget()).toBeNull();
    expect(panel.material).toBe(own);
  }
});
