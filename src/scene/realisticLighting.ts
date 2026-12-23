import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

/**
 * Realistic lighting for the stage.
 *
 * Image-based lighting: the scene's own sky above and a
 * grass-coloured ground below, pre-filtered into an environment map. Skin and
 * cloth then pick up soft sky light from above and a green bounce from below,
 * as a person standing on a lawn does. A room passes no sky and gives its
 * ceiling and floor colours instead, so an indoor location is lit by its own
 * pale ceiling and wooden floor rather than by daylight it cannot see.
 */
export function createEnvironment(
  renderer: THREE.WebGLRenderer,
  surroundings: { texture?: THREE.Texture; ceiling: number; floor: number },
): THREE.WebGLRenderTarget {
  const { pmrem, scene, dome, sky, plain, ground } = environmentStudio(renderer);
  // A sky and a plain ceiling draw with different shaders, so each has a material of its own.
  if (surroundings.texture) {
    sky.map = surroundings.texture;
    dome.material = sky;
  } else {
    plain.color.set(surroundings.ceiling);
    dome.material = plain;
  }
  (ground.material as THREE.MeshBasicMaterial).color.set(surroundings.floor);
  // A room's floor only bounces light up from directly below it. A disc as wide as the
  // outdoor one would make the whole lower half of the room read as floorboards, which
  // lit a white ceiling brown; a small disc leaves the pale walls doing most of the work.
  ground.scale.setScalar(surroundings.texture ? 49 : 4);
  const target = pmrem.fromScene(scene, 0.02);
  sky.map = null; // Lets the location's sky go when the location does.
  return target;
}

/**
 * What every environment map is made with, kept for each renderer rather than made and thrown
 * away each time: made anew, the generator's and the dome's shaders were compiled again for
 * every location, a tenth of a second or more each on a phone.
 */
const environmentStudios = new WeakMap<THREE.WebGLRenderer, {
  pmrem: THREE.PMREMGenerator;
  scene: THREE.Scene;
  dome: THREE.Mesh;
  sky: THREE.MeshBasicMaterial;
  plain: THREE.MeshBasicMaterial;
  ground: THREE.Mesh;
}>();

function environmentStudio(renderer: THREE.WebGLRenderer) {
  let studio = environmentStudios.get(renderer);
  if (!studio) {
    const scene = new THREE.Scene();
    const sky = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    const plain = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 64, 32), plain);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial());
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.2;
    scene.add(dome, ground);
    studio = { pmrem: new THREE.PMREMGenerator(renderer), scene, dome, sky, plain, ground };
    environmentStudios.set(renderer, studio);
  }
  return studio;
}

/**
 * The realistic frame: the scene rendered with multisampling, then
 * ground-truth ambient occlusion (a screen-space ray-marched approximation of
 * how much sky each point can see - the contact shadows under the arms, between
 * the legs and in the folds of the clothes), then tone mapping.
 */
type InternalGTAOPass = GTAOPass & {
  _overrideVisibility: () => void;
  _visibilityCache: THREE.Object3D[];
};

/**
 * Patches GTAOPass so meshes tagged `userData.skipAo = true` (such as alpha-tested foliage
 * cards and transparent ground-shadow decals) are hidden during its override normal/depth pass.
 * Without this, `scene.overrideMaterial` ignores alpha cutouts and paints rectangular AO boxes.
 * Sprites (the throw labels) are hidden too: the override material draws them as squares that turn
 * with their prop instead of facing the camera, which showed as black squares behind the numbers.
 */
function skipAlphaCardsInAo(pass: GTAOPass): void {
  const internal = pass as InternalGTAOPass;
  const baseOverride = internal._overrideVisibility.bind(internal);
  internal._overrideVisibility = () => {
    baseOverride();
    pass.scene.traverse(object => {
      if (object.visible && (object instanceof THREE.Sprite || object.userData?.skipAo === true)) {
        object.visible = false;
        internal._visibilityCache.push(object);
      }
    });
  };
}

export class RealisticComposer {
  readonly composer: EffectComposer;
  private readonly ao: GTAOPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, width: number, height: number) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new GTAOPass(scene, camera, width, height);
    skipAlphaCardsInAo(this.ao);
    // Occlusion reaches 22 cm, too little to see from further off than this. It is also what lies
    // behind the foliage the pass skips, and would be drawn over the leaves as faint lines.
    this.ao.gtaoMaterial.fragmentShader = this.ao.gtaoMaterial.fragmentShader.replace(
      "vec3 viewNormal = getViewNormal(vUv);",
      "if (viewPos.z < -20.0) discard;\n\t\t\tvec3 viewNormal = getViewNormal(vUv);",
    );
    this.ao.output = GTAOPass.OUTPUT.Default;
    this.ao.blendIntensity = 0.9;
    this.ao.updateGtaoMaterial({ radius: 0.22, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 16 });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    this.composer.addPass(this.ao);
    this.composer.addPass(new OutputPass());
    this.setSize(width, height, renderer.getPixelRatio());
  }

  /** What the scene is drawn into, which decides the shaders its materials need. */
  get sceneTarget(): THREE.WebGLRenderTarget {
    return this.composer.readBuffer;
  }

  setCamera(camera: THREE.Camera): void {
    for (const pass of this.composer.passes) {
      if (pass instanceof RenderPass) pass.camera = camera;
    }
    this.ao.camera = camera;
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  render(): void {
    this.composer.render();
  }

  dispose(): void {
    this.composer.dispose();
    this.ao.dispose();
  }
}
