import * as THREE from "three";
import { ProceduralJuggler, type JugglerPoseHistory } from "./ProceduralJuggler";
import { FRAMED_WITHIN, importedGroundLift, importedPropSettings, sampleImportedMotion, type ImportedClip } from "../simulation/importedMotion";
import { planFootsteps } from "../simulation/footsteps";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { createNumberLabel, drawNumberLabel } from "./numberLabel";
import { PATH_LINE_WIDTH_PIXELS } from "./renderSizing";

const NOT_DRAWN = new THREE.Matrix4().makeScale(0, 0, 0);

/** Imported choreography uses the same human rig as the procedural simulator. */
export class ImportedPerformance {
  readonly group = new THREE.Group();
  // Large casts keep a rig for the first juggler; the rest share an instanced rig. So do nested jugglers.
  readonly jugglers: ProceduralJuggler[];
  /** The juggler POV looks through. */
  private viewed = 0;
  /** A rig for the viewed juggler when they are one of the crowd, whose shared rig has no head to hide. */
  private viewedCrowdRig?: ProceduralJuggler;
  private readonly crowdRig?: ProceduralJuggler;
  private readonly crowdParts: { source: THREE.Mesh; instances: THREE.InstancedMesh }[] = [];
  private readonly crowdHistory: JugglerPoseHistory[] = [];
  readonly bounds = new THREE.Box3();
  /**
   * Points in world space that a camera fit has to cover: one box per performer and
   * one per prop track, not the cast's single bounding box, because a fit that reads
   * each point's own depth has to know where each performer stands and where each
   * prop flies.
   */
  readonly framingPoints: THREE.Vector3[] = [];
  private readonly props: THREE.Object3D[];
  private readonly paths: Line2[];
  private labels: THREE.Sprite[] = [];
  private readonly ballInstances?: THREE.InstancedMesh;
  private readonly ballSlots = new Map<number, number>();
  private readonly ballMatrix = new THREE.Matrix4();
  private lastTime = 0;
  /** The steps of each performer who is moved about; none for one who stands still or flies. */
  private readonly footsteps: ReturnType<typeof planFootsteps>[];
  private readonly groundClearance: number;

  constructor(readonly clip: ImportedClip, groundContact = false) {
    // JML bounce paths contact the ground at the tracked point. Our meshes
    // are centred there, so lift props and hand contacts by their radius.
    // A constant offset preserves velocities and the shape of each bounce.
    this.footsteps = clip.jugglers.map((_, index) => planFootsteps(clip, index));
    this.groundClearance = groundContact
      ? Math.max(0, ...clip.props.map((prop, index) => importedPropSettings(prop, index).radius))
      : 0;
    const ownRigs = clip.nested?.first ?? (clip.jugglers.length > 8 ? 1 : clip.jugglers.length);
    this.jugglers = clip.jugglers.slice(0, ownRigs).map(() => {
      const juggler = new ProceduralJuggler(); this.group.add(juggler.group); return juggler;
    });
    // Holding feet on his own shoulders takes arms folded tighter than any juggling does.
    const supporter = clip.nested?.supporter;
    if (supporter !== undefined) this.jugglers[supporter].comfortReach = 0.2;
    if (clip.jugglers.length > ownRigs) {
      this.crowdRig = new ProceduralJuggler();
      const count = clip.jugglers.length - ownRigs;
      this.crowdHistory = Array.from({ length: count }, () => ({ gazeYaw: 0, gazePitch: 0 }));
      this.crowdRig.group.traverse(source => {
        if (!(source instanceof THREE.Mesh)) return;
        // The bending shirt cannot be shared between performers; the crowd wears the rigid
        // chest shirt the rig keeps for it instead.
        if (source instanceof THREE.SkinnedMesh) return;
        const instances = new THREE.InstancedMesh(source.geometry, source.material, count);
        instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        instances.castShadow = source.castShadow;
        instances.receiveShadow = source.receiveShadow;
        instances.frustumCulled = false;
        this.crowdParts.push({ source, instances });
        this.group.add(instances);
      });
    }
    const point = new THREE.Vector3();
    const ballCount = clip.props.filter(prop => prop.type === "ball").length;
    if (ballCount) {
      this.ballInstances = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12),
        new THREE.MeshStandardMaterial({ roughness: 0.8 }), ballCount);
      this.ballInstances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.ballInstances.castShadow = true;
      this.ballInstances.frustumCulled = false;
      this.group.add(this.ballInstances);
    }
    const reach = FRAMED_WITHIN.get(clip.id) ?? Infinity;
    const inPicture = (track: number[], at: number) => Math.hypot(track[at], track[at + 2]) <= reach;
    this.props = clip.props.map((prop, index) => {
      const { radius, colour } = importedPropSettings(prop, index);
      let object: THREE.Object3D;
      if (prop.type === "ball") {
        const slot = this.ballSlots.size;
        this.ballSlots.set(index, slot);
        this.ballInstances!.setColorAt(slot, new THREE.Color(colour));
        object = new THREE.Object3D();
        object.scale.setScalar(radius);
      } else if (prop.type === "image") {
        const texture = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}jugglinglab/ball.png`);
        texture.colorSpace = THREE.SRGBColorSpace;
        object = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture }));
        object.scale.setScalar(radius * 2);
      } else {
        const geometry = prop.type === "ring" ? new THREE.TorusGeometry(radius * 0.94, radius * 0.06, 8, 48)
          : prop.type === "square" ? new THREE.BoxGeometry(radius * 2, radius * 2, 0.004)
          : new THREE.SphereGeometry(radius, 16, 12);
        object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colour, roughness: 0.8 }));
        object.castShadow = true;
      }
      for (let i = 0; i < prop.positions.length; i += 3) {
        if (inPicture(prop.positions, i)) this.bounds.expandByPoint(point.fromArray(prop.positions, i).add(new THREE.Vector3(0, this.groundClearance, 0)));
      }
      if (prop.type !== "ball") this.group.add(object);
      return object;
    });
    this.paths = clip.props.map((prop, index) => {
      const geometry = new LineGeometry();
      geometry.setPositions(prop.positions);
      // `linewidth` is missing from the @types/three declaration for
      // LineMaterial, so the options are passed in as a variable.
      const materialOptions = { color: importedPropSettings(prop, index).colour, linewidth: PATH_LINE_WIDTH_PIXELS, transparent: true, opacity: 0.45 };
      const line = new Line2(geometry, new LineMaterial(materialOptions));
      line.position.y = this.groundClearance;
      line.visible = false;this.group.add(line);return line;
    });
    // A pattern's props can leave the performer boxes behind - a 7-ring pattern throws
    // above the head and a 15-high pass reaches ten metres up - and the fit has to see
    // them where they are thrown, so each prop contributes the corners of its own track.
    // One box per prop, not the cast's single box: the corners of a cast-wide box pair
    // one member's height with another's depth and zoom a wide ring out for points that
    // never exist.
    for (const prop of clip.props) {
      const box = new THREE.Box3();
      for (let i = 0; i < prop.positions.length; i += 3) if (inPicture(prop.positions, i)) box.expandByPoint(point.fromArray(prop.positions, i));
      if (box.isEmpty()) continue;
      for (const x of [box.min.x, box.max.x])
        for (const y of [box.min.y, box.max.y])
          for (const z of [box.min.z, box.max.z])
            this.framingPoints.push(new THREE.Vector3(x, y, z));
    }
    clip.jugglers.forEach((roots, index) => { for (let i = 0; i < roots.length; i += 4) {
      if (!inPicture(roots, i)) continue;
      const root = point.fromArray(roots, i), scale = this.scaleOf(index);
      this.bounds.expandByPoint(root.clone().add(new THREE.Vector3(-0.8, 0, -0.5).multiplyScalar(scale)));
      this.bounds.expandByPoint(root.clone().add(new THREE.Vector3(0.8, 1.9, 0.5).multiplyScalar(scale)));
      // The same box, but kept apart per performer, so the camera can fit a deep
      // cast at each performer's own depth (0.8/0.5 plus the bounds' 0.12 padding).
      for (const dx of [-0.92, 0.92]) for (const dz of [-0.62, 0.62]) for (const dy of [0, 2.02])
        this.framingPoints.push(root.clone().add(new THREE.Vector3(dx, dy, dz).multiplyScalar(scale)));
    } });
    this.group.position.y = importedGroundLift(clip, this.groundClearance);
    this.bounds.translate(this.group.position);
    this.bounds.expandByScalar(0.12);
    for (const framingPoint of this.framingPoints) framingPoint.add(this.group.position);
    this.update(0);
  }

  /** How big a performer is drawn: 1, or less for a nested juggler. */
  private scaleOf(juggler: number): number {
    return this.clip.nested?.scales[juggler] ?? 1;
  }

  /** Where a point in the clip's own coordinates is drawn in the world. */
  worldPoint(point: { x: number; y: number; z: number }, target = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateMatrixWorld();
    return this.group.localToWorld(target.set(point.x, point.y + this.groundClearance, point.z));
  }

  /** The rig of the juggler POV looks through. */
  get viewer(): ProceduralJuggler {
    return this.jugglers[this.viewed] ?? this.viewedCrowdRig!;
  }

  /** Chooses whose eyes POV looks through. */
  setViewed(index: number): void {
    this.viewed = index;
    if (index >= this.jugglers.length && !this.viewedCrowdRig) {
      this.viewedCrowdRig = new ProceduralJuggler();
      this.group.add(this.viewedCrowdRig.group);
    }
    if (this.viewedCrowdRig) this.viewedCrowdRig.group.visible = index >= this.jugglers.length;
    this.update(this.lastTime);
  }

  /**
   * The top of the viewed juggler's own throws over the whole pattern, in their own space.
   * Undefined when they never throw.
   */
  viewedApex(): THREE.Vector3 | undefined {
    const track = this.clip.jugglers[this.viewed], scale = this.scaleOf(this.viewed);
    const offset = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), walked = new Set<number>();
    let apex: THREE.Vector3 | undefined;
    this.clip.props.forEach((_, first) => {
      if (walked.has(first)) return;
      const cycle: number[] = [];
      for (let slot = first; !walked.has(slot); slot = this.clip.nextPaths[slot]) { walked.add(slot); cycle.push(slot); }
      // Twice round, as a throw can be in the air when the pattern repeats.
      let thrower = -1;
      for (const slot of [...cycle, ...cycle]) {
        const { positions, owners } = this.clip.props[slot];
        for (let i = 0; i < track.length / 4; i++) {
          if (owners[i] >= 0) { thrower = owners[i] >> 1; continue; }
          if (thrower !== this.viewed) continue;
          offset.fromArray(positions, i * 3);
          offset.set(offset.x - track[i * 4], offset.y + this.groundClearance - track[i * 4 + 1], offset.z - track[i * 4 + 2]).divideScalar(scale);
          if (offset.y > (apex?.y ?? 0)) apex = offset.clone().applyAxisAngle(up, -track[i * 4 + 3]);
        }
      }
    });
    return apex;
  }

  /** The juggler a ray in world space meets, or passes closest to within `slack` of its length; the nearest if it meets several. */
  jugglerAt(ray: THREE.Ray, slack: number, ignoreViewed = false): number | undefined {
    this.group.updateWorldMatrix(true, false);
    const feet = new THREE.Vector3(), head = new THREE.Vector3(), onRay = new THREE.Vector3();
    let found: number | undefined, best = Infinity;
    sampleImportedMotion(this.clip, this.lastTime).roots.forEach(({ position }, index) => {
      if (ignoreViewed && index === this.viewed) return;
      const scale = this.scaleOf(index);
      this.group.localToWorld(feet.copy(position));
      this.group.localToWorld(head.copy(position).setY(position.y + 1.7 * scale));
      // Dead on, rounding can take the square a hair below zero.
      const miss = Math.sqrt(Math.max(0, ray.distanceSqToSegment(feet, head, onRay))) - 0.25 * scale;
      const depth = onRay.distanceTo(ray.origin);
      if (miss > depth * slack) return;
      // Anyone met comes before anyone only passed close to.
      const score = miss <= 0 ? depth : 1e6 + miss / depth;
      if (score < best) { best = score; found = index; }
    });
    return found;
  }

  update(seconds: number): void {
    const frame = sampleImportedMotion(this.clip, seconds);
    const previous = sampleImportedMotion(this.clip, seconds - 1 / 240);
    for (const sample of [frame, previous]) {
      for (const hand of sample.hands) hand.y += this.groundClearance;
      for (const prop of sample.props) prop.position.y += this.groundClearance;
    }
    const dt = Math.min(Math.max(seconds - this.lastTime, 0), 0.1); this.lastTime = seconds;
    const occupiedHands = new Set(frame.props.map(prop => prop.owner));
    const gazeByRoot = new Map<string, THREE.Vector3>();
    frame.roots.forEach((_, index) => {
      const instance = index - this.jugglers.length;
      const ownRig = index === this.viewed ? this.viewer : this.jugglers[index];
      const juggler = ownRig ?? this.crowdRig!;
      const history = ownRig ? undefined : this.crowdHistory[instance];
      const scale = this.scaleOf(index);
      if (history) juggler.restorePoseHistory(history);
      const root = frame.roots[index]; juggler.group.position.copy(root.position); juggler.group.rotation.set(0, root.yaw, 0);
      juggler.group.scale.setScalar(scale);
      const inverse = juggler.group.quaternion.clone().invert();
      const local = (p: THREE.Vector3) => p.clone().sub(root.position).applyQuaternion(inverse).divideScalar(scale);
      const l = local(frame.hands[index * 2]), r = local(frame.hands[index * 2 + 1]);
      const velocities = [0, 1].map(h => frame.hands[index * 2 + h].clone().sub(previous.hands[index * 2 + h]).multiplyScalar(240 / scale).applyQuaternion(inverse));
      const grips = [0, 1].map(h => occupiedHands.has(index * 2 + h) ? 0.65 : 0.1);
      const lowReach = THREE.MathUtils.clamp((0.85 - Math.min(l.y, r.y)) / 0.65, 0, 1);
      // Ordinary throw scoops need only a small knee dip. Preserve the full
      // bend for deep reaches so low catches remain reachable.
      const bend = lowReach * (0.6 + 0.4 * lowReach);
      const steps = this.footsteps[index]?.(seconds);
      const shoe = (foot: { x: number; y: number; z: number }) => new THREE.Vector3(foot.x, foot.y, foot.z);
      // The crowd's rig is shared, so everyone's toes are set, even those who stand still.
      juggler.footYaw.left = steps ? steps.left.yaw - root.yaw : 0;
      juggler.footYaw.right = steps ? steps.right.yaw - root.yaw : 0;
      juggler.hipDrop = steps?.drop ?? 0;
      juggler.update(l, r, velocities[0], velocities[1], grips[0], grips[1], 0, 0,
        seconds * 2, this.clip.props.length, 0, 0, undefined, undefined, false,
        steps && shoe(steps.left), steps && shoe(steps.right), bend);
      // Artwork often places hundreds of performers at the same root.
      // Their gaze target is identical, so calculate it once per position.
      const key = `${root.position.x},${root.position.y},${root.position.z}`;
      let gaze = gazeByRoot.get(key);
      if (!gaze) {
        gaze = new THREE.Vector3(); let weight = 0;
        for (const p of frame.props) {
          const distance = p.position.distanceTo(root.position);
          if (distance > 5 * scale) continue;
          const w = Math.max(0.01, p.position.y - root.position.y) / (1 + distance);
          gaze.addScaledVector(p.position, w); weight += w;
        }
        gaze = weight ? gaze.divideScalar(weight) : root.position.clone().add(new THREE.Vector3(0, 1.7, 2).applyQuaternion(juggler.group.quaternion));
        gazeByRoot.set(key, gaze);
      }
      juggler.setGaze(local(gaze), seconds * 2, dt);
      if (history) {
        juggler.savePoseHistory(history);
        // The template has no scene parent, so these matrices are in the
        // imported group's space, including each performer's root motion.
        juggler.group.updateMatrixWorld(true);
        for (const part of this.crowdParts) part.instances.setMatrixAt(instance, part.source.matrixWorld);
      } else if (instance >= 0) {
        // Drawn by their own rig, so not among the crowd as well.
        for (const part of this.crowdParts) part.instances.setMatrixAt(instance, NOT_DRAWN);
      }
    });
    for (const part of this.crowdParts) part.instances.instanceMatrix.needsUpdate = true;
    this.props.forEach((prop, index) => {
      prop.position.copy(frame.props[index].position);
      if (this.clip.id === "b4d350df53240fa3") {
        prop.position.z += 0.05;
      }
      const slot = this.ballSlots.get(index);
      if (slot !== undefined) {
        this.ballMatrix.makeScale(prop.scale.x, prop.scale.y, prop.scale.z).setPosition(prop.position);
        this.ballInstances!.setMatrixAt(slot, this.ballMatrix);
      }
      const label = this.labels[index];
      if (label) label.position.copy(prop.position);
    });
    if (this.ballInstances) this.ballInstances.instanceMatrix.needsUpdate = true;
  }

  setPathsVisible(visible: boolean): void { this.paths.forEach(p => { p.visible = visible; }); }
  setLabelsVisible(visible: boolean): void {
    if (visible && !this.labels.length) this.createLabels();
    this.labels.forEach(p => { p.visible = visible; });
  }
  private createLabels(): void {
    // Some patterns have a thousand props, so a crowd of labels gets smaller canvases.
    const pixels = this.props.length > 100 ? 64 : 128;
    this.labels = this.props.map((prop, index) => {
      const { type } = this.clip.props[index];
      const label = createNumberLabel(importedPropSettings(this.clip.props[index], index).radius, type === "ring" || type === "square", pixels);
      drawNumberLabel(label, index + 1, "#ffffff", 0.16);
      label.position.copy(prop.position);
      label.visible = false; this.group.add(label); return label;
    });
  }
  dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
    this.group.traverse(object => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
      if (object instanceof THREE.Mesh || object instanceof THREE.Line) geometries.add(object.geometry);
      if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Sprite) {
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          materials.add(material);
          for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
        }
      }
    });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose());
    this.group.removeFromParent();
  }
}
