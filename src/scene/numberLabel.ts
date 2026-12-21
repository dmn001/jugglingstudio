import * as THREE from "three";

/** Where a number starts in its canvas, out of 128, leaving room for its outline. */
const LEFT = 10;
const flatPropAxis = new THREE.Vector3();
const cameraRight = new THREE.Vector3();

/**
 * An outlined number that sits to the right of its prop on screen, clear of it from any camera.
 * `radius` is the prop's own; a `flat` prop (a ring) faces the label's z axis, and looks as wide
 * as its angle to the camera makes it, down to nothing edge-on.
 */
export function createNumberLabel(radius: number, flat: boolean, pixels = 128): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = pixels;
  canvas.height = pixels;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  }));
  sprite.userData.labelCanvas = canvas;
  sprite.renderOrder = 20;
  // Placed for whichever camera is drawing it. The centre is in screen space, so the number stays
  // beside the prop however either turns.
  sprite.onBeforeRender = (_renderer, _scene, camera) => {
    let halfWidth = radius;
    if (flat) {
      flatPropAxis.setFromMatrixColumn(sprite.matrixWorld, 2).normalize();
      cameraRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      halfWidth *= Math.sqrt(Math.max(0, 1 - flatPropAxis.dot(cameraRight) ** 2));
    }
    sprite.center.set(LEFT / 128 - (halfWidth + 0.02) / sprite.scale.x, 0.5);
  };
  return sprite;
}

/** Draws a label's number in a colour, `size` metres across the whole canvas. Redraws only on a change. */
export function drawNumberLabel(sprite: THREE.Sprite, value: number, colour: string, size: number): void {
  if (sprite.userData.labelValue === value && sprite.userData.labelColour === colour) return;
  const canvas = sprite.userData.labelCanvas as HTMLCanvasElement | undefined;
  const context = canvas?.getContext("2d");
  if (!canvas || !sprite.material.map || !context) return;
  const text = String(value);
  context.setTransform(canvas.width / 128, 0, 0, canvas.height / 128, 0, 0);
  context.clearRect(0, 0, 128, 128);
  context.font = `800 ${[112, 88, 60, 46][Math.min(text.length, 4) - 1]}px system-ui, sans-serif`;
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.lineWidth = 16;
  context.strokeStyle = "rgb(5, 14, 23)";
  context.strokeText(text, LEFT, 70);
  context.fillStyle = colour;
  context.fillText(text, LEFT, 70);
  sprite.material.map.needsUpdate = true;
  sprite.scale.set(size, size, 1);
  sprite.userData.labelValue = value;
  sprite.userData.labelColour = colour;
}
