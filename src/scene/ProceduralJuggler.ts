import { walkingFoot, walkingRoot } from "../simulation/bodyMotion";
import * as THREE from "three";
import { swingPalm,
  FOREARM_LENGTH,
  handQuaternionFromForearm,
  limitWristRotation,
  solveAnatomicalArm,
  UPPER_ARM_LENGTH,
} from "./armKinematics";

type Arm = {
  side: -1 | 1;
  baseShoulder: THREE.Vector3;
  shoulder: THREE.Vector3;
  upper: THREE.Object3D;
  forearm: THREE.Mesh;
  shoulderJoint: THREE.Mesh;
  elbowJoint: THREE.Mesh;
  hand: HandRig;
  previousElbow?: THREE.Vector3;
  /** True while an arm with no pose yet is settling into its first one. */
  settling?: boolean;
  /** How far the overhead club palm had turned up to the sky last frame. */
  previousUpturn?: number;
};

type FingerRig = {
  root: THREE.Group;
  distal: THREE.Group;
  tip?: THREE.Group;
  distalLength: number;
  tipLength: number;
  radius: number;
  spread: number;
  curlScale: number;
};

type HandRig = {
  group: THREE.Group;
  fingers: FingerRig[];
};

const UP = new THREE.Vector3(0, 1, 0);
const CHEST_PIVOT = new THREE.Vector3(0, 1.18, -0.08);
/** How far the sleeve reaches in past the shoulder pivot. */
const SLEEVE_INTO_SHOULDER = 0.015;
/**
 * Closest the wrist should come to the shoulder when the club-centre offset is
 * subtracted. Inside this the arm crushes into its flexion limit and the elbow
 * rises above the shoulder, which reads as an inverted joint.
 */
const WRIST_COMFORT_REACH = 0.3;
/** The same, for an arm folded right up to wind an overhead club back behind the head. */
const WINDUP_COMFORT_REACH = 0.24;
const PALM_CENTRE_FORWARD = 0.045;
const FINGER_ROOT_FORWARD_FROM_PALM = 0.042;
const BALL_CONTACT_FORWARD =
  PALM_CENTRE_FORWARD + FINGER_ROOT_FORWARD_FROM_PALM;
const BALL_CENTRE_ABOVE_PALM = 0.045;

// The handle follows the hand forward axis; wrist roll turns the palm edge-on.
export const CLUB_GRIP_Y = -0.20;
/** How far a Trebla's squat lowers the hips, in metres. */
const TREBLA_SQUAT_DROP = 0.1;
/** How far the shoulder drops and draws back as the arm reaches down under the legs (Albert or Trebla). */
const TREBLA_SHOULDER_REACH = new THREE.Vector3(0, -0.08, -0.03);
const ALBERT_SHOULDER_REACH = new THREE.Vector3(0.06, -0.05, 0.0);
/** How far from the shoulder an Albert's swinging hand reaches: the arm nearly, not quite, straight. */
const ALBERT_PENDULUM_REACH = 0.66;
/** The least an Albert arm reaches: the arm stays long through the swing, with the elbow only softly bent. A shorter reach folded the elbow out to the side, over the thigh. */
const ALBERT_PENDULUM_MIN_REACH = 0.6;
/** The furthest back an Albert's wrist goes (juggler z): just in front of the crotch, at the Albert stoop. */
const ALBERT_WRIST_FRONT = -0.02;
/** How far an Albert club is tipped up from the arm while the arm reaches out in front (added to its direction's y). */
const ALBERT_CLUB_TIP_UP = 0.3;
/** Below this forward angle of the arm from hanging straight down (radians) the club trails it. */
const ALBERT_TRAIL_FROM = THREE.MathUtils.degToRad(20);
/** The arm's angle at the release, behind straight down, by when the wrist's flick is done. */
const ALBERT_RELEASE_ARM_ANGLE = THREE.MathUtils.degToRad(-24);
/** The club's angle then: flicked on past the arm's line, halfway from straight down to level. */
const ALBERT_RELEASE_CLUB_ANGLE = THREE.MathUtils.degToRad(-45);
/** How high above the ground an Albert club's far end stays at the bottom of the swing. */
const ALBERT_CLUB_GROUND_GAP = 0.04;
/** How much less an Albert's hips sink as it bends, from 0 (a full stoop) to 1 (not at all). */
const ALBERT_STRAIGHT_LEGS = 0.6;
/** Roughly how far a held club's far end is from the wrist. */
const ALBERT_CLUB_FAR_END = 0.45;
/** The most a club backcross hand turns in one update, radians. */
const MAX_BACKCROSS_HAND_TURN = 0.5;
/** How far the wrist bends at a club backcross release, radians: nearly straight. */
const BACKCROSS_CLUB_WRIST_FLEX = 0.0;
/**
 * The grip axis in hand space: the club points mostly forward (Z), diagonally up
 * (X) across the palm, and firmly inward (Y) across the body.
 */
function clubLocalQuaternion(side: number): THREE.Quaternion {
  const axis = new THREE.Vector3(side * 0.7, 0.6, 1).normalize();
  return new THREE.Quaternion().setFromUnitVectors(UP, axis);
}
/**
 * The hand orientation an overhead throw holds, posed on the given forearm.
 *
 * A ball rests on an upturned palm with the wrist bent back, the fingers
 * pointing in towards the head. Pointing them back at the face as well put the
 * hand half a turn from a standard catch, and easing between the two could then
 * go either way round and flip the hand. A club is held by the handle and
 * leans up and back over the shoulder, ready to be tipped forward over the top
 * as it is thrown, as jugglers do; the club's fixed grip on a
 * swinging forearm instead left it pointing forward at the audience.
 *
 * The wrist range is measured from a forearm frame rolled to face the wanted
 * palm. With the forearm upright, the usual body-up roll reference is parallel
 * to the forearm and has no direction, so a range measured from it flicked the
 * hand between poses from one frame to the next.
 */
function overheadHandOrientation(
  elbow: THREE.Vector3,
  wrist: THREE.Vector3,
  side: number,
  isClub: boolean,
  upturn = 1,
  windup = 0,
): THREE.Quaternion {
  const { hand, roll: rollTarget } = overheadHandTarget(side, isClub, upturn, windup);
  const forearm = wrist.clone().sub(elbow).normalize();
  const roll = rollTarget.clone().addScaledVector(forearm, -rollTarget.dot(forearm));
  if (roll.lengthSq() < 1e-8) roll.set(0, 0, -1).addScaledVector(forearm, forearm.z);
  roll.normalize();
  const frame = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(roll, forearm).normalize(), roll, forearm),
  );
  const relative = limitWristRotation(frame.clone().invert().multiply(hand));
  return frame.multiply(relative);
}

/** The most an overhead club palm turns towards or away from the sky in one update. */
const MAX_UPTURN_STEP = 0.08;
/** How much further back an overhead club leans at the top of its wind-up, radians. */
const OVERHEAD_WINDUP_LEAN = 0.25;

/**
 * The overhead hand orientation in body space, before the wrist's range is
 * applied, with the palm direction it asks for. Two hand-space directions are
 * matched to two body-space ones: the club's axis and the palm for a club, the
 * palm and the fingers for a ball.
 */
function overheadHandTarget(side: number, isClub: boolean, upturn = 1, windup = 0): { hand: THREE.Quaternion; roll: THREE.Vector3 } {
  if (isClub) {
    // The palm faces the sky, turned in towards the head, with the handle across it and the
    // club leaning back over the shoulder: the wind-up the throw tips forward out of. Faced
    // sideways, as it was, the hand held the club like a hammer beside the head.
    //
    // That is nearly half a turn from the grip a club is carried with in a cascade or a
    // backcross, and a blend that large can go round either way: the hand flipped over as it
    // came into the overhead pose. The sideways palm, which blends in cleanly, is the way in,
    // and `upturn` turns the palm up from it once the hand is up there.
    const clubAxis = UP.clone().applyQuaternion(clubLocalQuaternion(side));
    const sidewaysPalm = new THREE.Vector3(-side * 0.6, 0, -0.8);
    const sideways = orientationFromPairs(clubAxis, UP, new THREE.Vector3(side * 0.15, 0.75, -0.65), sidewaysPalm);
    const skyPalm = new THREE.Vector3(-side * 0.3, 0.78, 0.55);
    const sky = orientationFromPairs(clubAxis, UP, new THREE.Vector3(side * 0.12, 0.52, -0.85), skyPalm);
    const turn = THREE.MathUtils.clamp(upturn, 0, 1);
    // The wrist's range is measured about the forearm from the palm's level direction, in and
    // forward: the upturned palm itself runs along the upright forearm under the club, gives
    // the measure no direction there, and the hand flicked over from one frame to the next.
    const skyRoll = new THREE.Vector3(skyPalm.x, 0, skyPalm.z).normalize();
    // Wound back for the throw, the hand bends back at the wrist and the club leans further
    // back over the shoulder, its head dropping behind the head like a drawn-back axe.
    const lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -OVERHEAD_WINDUP_LEAN * THREE.MathUtils.clamp(windup, 0, 1));
    return {
      hand: lean.multiply(sideways.slerp(sky, turn)),
      roll: sidewaysPalm.lerp(skyRoll, turn).normalize(),
    };
  }
  const fingers = new THREE.Vector3(-side * 0.85, 0.25, -0.3);
  return {
    hand: orientationFromPairs(UP, new THREE.Vector3(0, 0, 1), new THREE.Vector3(-side * 0.12, 0.95, 0.3), fingers),
    // A ball hand is bent back from a neutral wrist whose palm faced away from
    // where the fingers end up. Its upturned palm runs along an upright forearm
    // and gives no roll at all: measured from it, the hand flicked round in the
    // frame after every release.
    roll: fingers.clone().negate(),
  };
}

/**
 * A body-space hand target posed on the given forearm, within the wrist's range: the roll
 * is measured from a forearm frame turned to face the wanted palm, as overheadHandOrientation
 * does, so a forearm close to vertical cannot flick the hand between poses.
 */
function posedHandOrientation(
  target: { hand: THREE.Quaternion; roll: THREE.Vector3 },
  elbow: THREE.Vector3,
  wrist: THREE.Vector3,
): THREE.Quaternion {
  const forearm = wrist.clone().sub(elbow).normalize();
  const roll = target.roll.clone().addScaledVector(forearm, -target.roll.dot(forearm));
  if (roll.lengthSq() < 1e-8) roll.set(0, 0, 1).addScaledVector(forearm, -forearm.z);
  roll.normalize();
  const frame = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(roll, forearm).normalize(), roll, forearm),
  );
  const relative = limitWristRotation(frame.clone().invert().multiply(target.hand));
  return frame.multiply(relative);
}

/**
 * A club hand with the club in line with the forearm, the palm facing the way the arm swings: how a club hangs from an arm swung back for a shoulder throw. Built on the forearm
 * itself, so it is only ever about a quarter turn from the carried grip, and kept within the
 * wrist's range.
 */
function clubAlongForearm(elbow: THREE.Vector3, wrist: THREE.Vector3, side: number, invertPalm = false): THREE.Quaternion {
  const forearm = wrist.clone().sub(elbow).normalize();
  const palm = swingPalm(forearm, side);
  if (invertPalm) palm.multiplyScalar(-1);
  return posedHandOrientation(
    {
      hand: orientationFromPairs(UP.clone().applyQuaternion(clubLocalQuaternion(side)), UP, forearm, palm),
      roll: palm,
    },
    elbow,
    wrist,
  );
}

/**
 * A club hand for a backcross throw: the club in line with the forearm, so elbow, wrist and
 * club make one lever. The fat end hangs the club down beside the hip, and the forearm lifts
 * it across the back to the release, the club level or a little down along it. Turned up in
 * the fingers instead, or held across the forearm, the club stuck out sideways from a bent
 * wrist and went up handle first. The palm faces back, away from the body, with the back
 * of the hand against the back: see backcrossPalm for how it rolls there without flipping.
 */
function clubAlongBackcrossForearm(elbow: THREE.Vector3, wrist: THREE.Vector3, side: number, palmWanted: THREE.Vector3): THREE.Quaternion {
  const forearm = wrist.clone().sub(elbow).normalize();
  const palm = palmWanted.clone();
  palm.addScaledVector(forearm, -palm.dot(forearm));
  if (palm.lengthSq() < 1e-6) palm.set(0, 0, -1).addScaledVector(forearm, forearm.z);
  palm.normalize();
  return posedHandOrientation(
    {
      hand: orientationFromPairs(UP.clone().applyQuaternion(clubLocalQuaternion(side)), UP, forearm, palm),
      roll: palm,
    },
    elbow,
    wrist,
  );
}

/**
 * The palm a club backcross hand is turned to: the carry grip's palm, rolled about the
 * forearm the share `weight` of the way round to facing straight back, away from the body,
 * with the back of the hand against the back. It always rolls the same way round (up and
 * over for either hand), so a palm half a turn from facing back never flips between the two.
 */
function backcrossPalm(forearm: THREE.Vector3, gripPalm: THREE.Vector3, side: number, weight: number): THREE.Vector3 {
  const flat = (v: THREE.Vector3) => v.addScaledVector(forearm, -v.dot(forearm));
  const palm = flat(gripPalm.clone());
  const back = flat(new THREE.Vector3(0, 0, -1));
  if (palm.lengthSq() < 1e-8 || back.lengthSq() < 1e-8) return palm.lengthSq() > 1e-8 ? palm.normalize() : back.normalize();
  palm.normalize();
  back.normalize();
  const raw = Math.atan2(forearm.dot(new THREE.Vector3().crossVectors(palm, back)), palm.dot(back));
  const around = (((raw * side) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return palm.applyAxisAngle(forearm, side * around * THREE.MathUtils.clamp(weight, 0, 1));
}

/**
 * The hand a shoulder throw is made from, in body space: the arm swung back past the hip
 * on its own side. A ball lies on an upturned palm with the fingers pointing back, ready to
 * be swung forward and up off the fingertips over the shoulder. A club is held by the
 * handle with the palm facing the leg, as a hanging arm holds it, and points straight back:
 * standing it up behind the shoulder asked the wrist to bend further than a wrist goes, and
 * the hand flipped over between the solutions either side of that limit.
 */
function shoulderHandTarget(side: number, isClub: boolean): { hand: THREE.Quaternion; roll: THREE.Vector3 } {
  if (isClub) {
    const palm = new THREE.Vector3(-side, 0, 0.1);
    return {
      hand: orientationFromPairs(
        UP.clone().applyQuaternion(clubLocalQuaternion(side)), UP,
        new THREE.Vector3(side * 0.1, 0.05, -1), palm,
      ),
      roll: palm,
    };
  }
  const palm = new THREE.Vector3(0, 0.95, 0.3);
  return {
    hand: orientationFromPairs(UP, new THREE.Vector3(0, 0, 1), palm, new THREE.Vector3(0, -0.15, -1)),
    roll: palm,
  };
}

/**
 * The rotation that takes local direction `a` exactly onto `worldA`, and turns
 * local `b` as close to `worldB` as that allows.
 */
function orientationFromPairs(
  a: THREE.Vector3,
  b: THREE.Vector3,
  worldA: THREE.Vector3,
  worldB: THREE.Vector3,
): THREE.Quaternion {
  const basis = (first: THREE.Vector3, second: THREE.Vector3): THREE.Matrix4 => {
    const x = first.clone().normalize();
    const y = second.clone().addScaledVector(x, -second.dot(x)).normalize();
    return new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y));
  };
  const local = basis(a, b);
  const world = basis(worldA, worldB);
  return new THREE.Quaternion().setFromRotationMatrix(world.multiply(local.invert()));
}

function clubLocalCentre(side: number): THREE.Vector3 {
  return new THREE.Vector3(0, -CLUB_GRIP_Y, 0)
    .applyQuaternion(clubLocalQuaternion(side))
    .add(new THREE.Vector3(side * 0.005, 0.030, 0.055));
}

/** Beats per breath: about four seconds at the 130 BPM default. */
const BREATH_BEATS = 8;
/** Blinks are scattered one to a window of this many beats. */
const BLINK_WINDOW_BEATS = 9;
const BLINK_BEATS = 0.35;

/**
 * How far the eyelids are closed at this beat, from 0 to 1. Each window holds
 * one blink at its own pseudo-random offset, so the gaps vary from a fraction of
 * a beat to nearly two windows, the way people blink, and the same beat always
 * blinks the same way in a replay or an export. A blink on a fixed period read as
 * mechanical.
 */
export function blinkAmount(beat: number): number {
  const windowIndex = Math.floor(beat / BLINK_WINDOW_BEATS);
  for (const index of [windowIndex - 1, windowIndex]) {
    const random = Math.abs(Math.sin(index * 12.9898 + 78.233) * 43758.5453) % 1;
    const start = index * BLINK_WINDOW_BEATS + random * (BLINK_WINDOW_BEATS - BLINK_BEATS);
    const progress = (beat - start) / BLINK_BEATS;
    if (progress >= 0 && progress <= 1) return Math.sin(progress * Math.PI) ** 2;
  }
  return 0;
}

export interface JugglerPoseHistory {
  leftUpturn?: number;
  rightUpturn?: number;
  leftElbow?: THREE.Vector3;
  rightElbow?: THREE.Vector3;
  gazeYaw: number;
  gazePitch: number;
}

/** Draws nothing on screen, but still casts a shadow. */
const SHADOW_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
// Ambient occlusion draws the scene in its own material, which would bring the head back as thin lines.
SHADOW_ONLY.allowOverride = false;

export class ProceduralJuggler {
  /** Closest this performer's wrists come to their shoulders. Lower it for arms held folded right up. */
  comfortReach = WRIST_COMFORT_REACH;
  /** How far each shoe is turned from the way the body faces, in radians, for a planted foot. */
  readonly footYaw = { left: 0, right: 0 };
  /** How far the hips and everything above them sink, in metres, for the legs to reach a stride. */
  hipDrop = 0;
  public propType: "ball" | "club" | "ring" = "ball";
  readonly group = new THREE.Group();
  public leftArm: Arm;
  public rightArm: Arm;
  private readonly torso: THREE.Group;
  private readonly headGroup: THREE.Group;
  private readonly neckMesh: THREE.Mesh;
  private readonly headAnchor = new THREE.Vector3(0, 1.462, -0.06);
  private readonly legs: { x: number; thigh: THREE.Group; calf: THREE.Mesh; knee: THREE.Mesh; foot: THREE.Group }[] = [];
  private readonly pelvis: THREE.Group;
  private readonly eyes: THREE.Group[] = [];
  private gazeYaw = 0;
  private gazePitch = 0;
  /** How far the head tips forward with a stoop (see hipHinge), added to where it looks. */
  private hingeHeadPitch = 0;
  /** Active wide-stance body-throw weight (0..1), keeping the neck aligned with the bent spine. */
  private bodyThrowStance = 0;
  /** Active Trebla squat weight (0..1). A Trebla keeps the ordinary palm-up grip, not the Albert's claw. */
  private treblaStance = 0;
  // A crowd can reuse this rig while retaining independent motion history.
  restorePoseHistory(history: JugglerPoseHistory): void {
    this.leftArm.previousElbow = history.leftElbow;
    this.rightArm.previousElbow = history.rightElbow;
    this.leftArm.previousUpturn = history.leftUpturn;
    this.rightArm.previousUpturn = history.rightUpturn;
    this.gazeYaw = history.gazeYaw;
    this.gazePitch = history.gazePitch;
  }

  savePoseHistory(history: JugglerPoseHistory): void {
    history.leftElbow = this.leftArm.previousElbow;
    history.rightElbow = this.rightArm.previousElbow;
    history.leftUpturn = this.leftArm.previousUpturn;
    history.rightUpturn = this.rightArm.previousUpturn;
    history.gazeYaw = this.gazeYaw;
    history.gazePitch = this.gazePitch;
  }

  /**
   * Leaves the head out of the picture for a view from its own eyes. It is drawn in a material
   * that puts nothing on screen rather than switched off, so it still casts its shadow.
   */
  setPovHeadHidden(hidden: boolean): void {
    for (const child of this.headGroup.children) {
      if (child.name === "neck") continue;
      child.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        if (hidden && !this.headMaterials.has(node)) {
          this.headMaterials.set(node, node.material);
          node.material = SHADOW_ONLY;
        } else if (!hidden && this.headMaterials.has(node)) {
          node.material = this.headMaterials.get(node)!;
          this.headMaterials.delete(node);
        }
      });
    }
  }

  /** Lights the juggler up, or puts them back. Not while their head is hidden: it would stay as it was. */
  setHighlighted(lit: boolean): void {
    this.group.traverse(node => {
      if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)) return;
      node.material.emissive.set(lit ? 0xffc400 : 0x000000);
      node.material.emissiveIntensity = lit ? 0.35 : 1;
    });
  }

  /** What each part of the head is drawn in, while a POV has it hidden. */
  private readonly headMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

  getFirstPersonCameraPoseInBodySpace(): {
    position: THREE.Vector3;
    target: THREE.Vector3;
    up: THREE.Vector3;
  } {
    this.group.updateWorldMatrix(true, true);
    const position = this.headGroup.localToWorld(new THREE.Vector3(0, 0.265, 0.07));
    this.group.worldToLocal(position);
    const bodyOrientation = this.group.getWorldQuaternion(new THREE.Quaternion());
    const orientation = bodyOrientation.invert().multiply(
      this.headGroup.getWorldQuaternion(new THREE.Quaternion()),
    );
    const target = new THREE.Vector3(0, -0.45, 5)
      .applyQuaternion(orientation)
      .add(position);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(orientation);
    return { position, target, up };
  }

  constructor() {
    const skinMaterial = new THREE.MeshStandardMaterial({
      color: 0xd29971, // Tan skin
      roughness: 0.6,
    });
    skinMaterial.name = "skin";
    const shirtMaterial = new THREE.MeshStandardMaterial({
      color: 0xeeeeee, // White
      roughness: 0.9,
    });
    shirtMaterial.name = "shirt";
    const shortsMaterial = new THREE.MeshStandardMaterial({
      color: 0x181818, // Black shorts
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    shortsMaterial.name = "shorts";
    const shoesMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff, // White socks/shoes
      roughness: 0.8,
    });
    shoesMaterial.name = "shoes";

    this.torso = new THREE.Group();
    this.torso.position.copy(CHEST_PIVOT);

    // One continuous elliptical silhouette, from waist to shoulder to neckline.
    // The rigid chest shirt. The juggler wears the bending shirt instead (see "tshirt-body",
    // added once the hips exist); this one stays for an instanced catalogue crowd, which cannot
    // draw a bending part.
    const chest = new THREE.Mesh(bodyGeometry([
      [-0.29, 0.16, 0.105], [-0.25, 0.175, 0.115],
      [-0.10, 0.18, 0.12], [0.10, 0.225, 0.135],
      [0.24, 0.24, 0.115], [0.29, 0.215, 0.10],
      [0.34, 0.067, 0.06],
    ]), shirtMaterial);
    makeWavy(chest.geometry, 0.0035);
    chest.name = "torso-ribcage";
    chest.castShadow = true;
    chest.visible = false;
    this.torso.add(chest);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.080, 0.012, 8, 32), shirtMaterial);
    collar.name = "tshirt-collar";
    collar.rotation.x = Math.PI / 2 + 0.05; // Very slight tilt
    collar.position.set(0, 0.34, 0.008); 
    this.torso.add(collar);

    this.group.add(this.torso);

    this.headGroup = new THREE.Group();
    // Base of the neck (10% shorter than the original 1.48 m offset).
    this.headGroup.position.copy(this.headAnchor);

    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.125, 24, 18),
      skinMaterial,
    );
    head.name = "head";
    // Head positioned above the neck pivot
    head.position.set(0, 0.25, -0.02);
    head.scale.set(0.9, 1.15, 0.95);
    head.castShadow = true;
    this.headGroup.add(head);
    this.addFace(skinMaterial);

    const neck = new THREE.Mesh(
      bodyGeometry([
        [-0.085, 0.058, 0.056],
        [-0.030, 0.055, 0.055],
        [0.015, 0.052, 0.054],
        [0.055, 0.054, 0.057],
        [0.085, 0.060, 0.064],
      ]),
      skinMaterial,
    );
    neck.position.set(0, 0.07, -0.012);
    neck.name = "neck";
    neck.castShadow = true;
    this.neckMesh = neck;
    this.headGroup.add(neck);
    this.updateNeck();

    this.group.add(this.headGroup);

    this.pelvis = new THREE.Group();
    this.pelvis.position.set(0, 0.82, -0.06);
    // Rounded off underneath and closed, so a view from below meets the shorts' crotch rather
    // than looking up inside the shirt.
    const pelvis = new THREE.Mesh(bodyGeometry([
      [-0.13, 0.13, 0.07],
      [-0.125, 0.17, 0.092],
      [-0.11, 0.195, 0.105],
      [-0.05, 0.202, 0.116],
      [0.01, 0.192, 0.116],
      [0.07, 0.172, 0.108],
      [0.10, 0.155, 0.100],
    ]), shortsMaterial);
    makeWavy(pelvis.geometry, 0.004);
    pelvis.name = "shorts-pelvis";
    pelvis.castShadow = true;
    this.pelvis.add(pelvis);
    this.group.add(this.pelvis);

    this.addLeg(-0.13, shortsMaterial, skinMaterial, shoesMaterial);
    this.addLeg(0.13, shortsMaterial, skinMaterial, shoesMaterial);

    // The shoulders pivot just inside the shirt's shoulder line, carried a little further
    // out than the bare torso would be, so a raised sleeve meets the shirt instead of
    // standing apart from it.
    this.leftArm = this.createArm(
      1,
      new THREE.Vector3(0.227, 1.45, -0.06),
      shirtMaterial,
      skinMaterial,
    );
    this.rightArm = this.createArm(
      -1,
      new THREE.Vector3(-0.227, 1.45, -0.06),
      shirtMaterial, // T-shirt sleeve
      skinMaterial,
    );

    this.addShirtBody(shirtMaterial);
  }

  /**
   * The T-shirt as one piece of cloth that bends: from the collar to the waist it moves with
   * the chest, at the hem with the hips, and in between it blends from one to the other, so
   * when the chest leans or twists over the hips the shirt bends with it instead of sliding
   * over the shorts. The hem hangs loose a couple of centimetres outside the shorts and is
   * open underneath, drawn on both sides so it reads as cloth with an inside.
   */
  private addShirtBody(shirtMaterial: THREE.MeshStandardMaterial): void {
    const chestBone = new THREE.Bone();
    chestBone.name = "shirt-chest-bone";
    this.torso.add(chestBone);
    const hipBone = new THREE.Bone();
    hipBone.name = "shirt-hip-bone";
    this.pelvis.add(hipBone);
    // Bound in the rest pose the rig is built in, with the rig at its own origin.
    this.group.updateMatrixWorld(true);
    const material = shirtMaterial.clone();
    material.side = THREE.DoubleSide;
    material.shadowSide = THREE.DoubleSide;
    const shirt = new THREE.SkinnedMesh(shirtBodyGeometry(), material);
    shirt.name = "tshirt-body";
    shirt.castShadow = true;
    this.group.add(shirt);
    shirt.updateMatrixWorld(true);
    shirt.bind(new THREE.Skeleton([chestBone, hipBone]));
  }

  getBallPositionInHand(
    hand: "left" | "right",
    heldOffset = new THREE.Vector3(),
    target = new THREE.Vector3(),
  ): THREE.Vector3 {
    const arm = hand === "left" ? this.leftArm : this.rightArm;
    const isClub = this.propType === "club";
    const isRing = this.propType === "ring";
    const clubCentre = clubLocalCentre(arm.side);
    const xOffset = isClub ? clubCentre.x : 0;
    const yOffset = isClub ? clubCentre.y : (isRing ? 0 : BALL_CENTRE_ABOVE_PALM);
    const zOffset = isClub ? clubCentre.z : (isRing ? 0.16 : BALL_CONTACT_FORWARD);
    target
      .set(
        xOffset + heldOffset.x,
        yOffset + heldOffset.y,
        zOffset + heldOffset.z,
      )
      .applyQuaternion(arm.hand.group.quaternion)
      .add(arm.hand.group.position);
    return target;
  }

  getPropQuaternionInHand(hand: "left" | "right", target = new THREE.Quaternion()): THREE.Quaternion {
    const arm = hand === "left" ? this.leftArm : this.rightArm;
    target.copy(arm.hand.group.quaternion);
    if (this.propType === "club") {
      target.multiply(clubLocalQuaternion(arm.side));
    } else if (this.propType === "ring") {
      target.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2));
    }
    return target;
  }

  update(
    leftWrist: THREE.Vector3,
    rightWrist: THREE.Vector3,
    leftVelocity: THREE.Vector3,
    rightVelocity: THREE.Vector3,
    leftGrip: number,
    rightGrip: number,
    leftPalmTurn: number,
    rightPalmTurn: number,
    beat: number,
    numActiveBalls: number,
    bodyBob: number = 0,
    headTilt: number = 0,
    leftContactOffset: THREE.Vector3 = new THREE.Vector3(),
    rightContactOffset: THREE.Vector3 = new THREE.Vector3(),
    walking = false,
    leftFootTarget?: THREE.Vector3,
    rightFootTarget?: THREE.Vector3,
    bendAmount = 0,
    reachTarget?: THREE.Vector3,
    reachHand?: "left" | "right",
    turnTuck = 0,
    leftBackcrossBlend = 0,
    rightBackcrossBlend = 0,
    leftOverheadBlend = 0,
    rightOverheadBlend = 0,
    leftShoulderBlend = 0,
    rightShoulderBlend = 0,
    leftOverheadWindup = 0,
    rightOverheadWindup = 0,
    leftBackcrossWhip = 0,
    rightBackcrossWhip = 0,
    hipHinge = 0,
    leftMillsOverBlend = 0,
    rightMillsOverBlend = 0,
    millsMessSway = 0,
    stanceWidthBlend = 0,
    leftBetweenLegsBlend = 0,
    rightBetweenLegsBlend = 0,
    leftMillsUnderBlend = 0,
    rightMillsUnderBlend = 0,
    bodyThrowSquat = 0,
    leftTreblaAim = 0,
    rightTreblaAim = 0,
    /** Metres the body goes after a wide throw, to the juggler's left and front (see skill.ts). */
    reachLean = { side: 0, forward: 0 },
  ): void {
    const factor = Math.min(Math.max(numActiveBalls - 1, 0), 1);
    // A slow breath, about 15 a minute at a typical juggling tempo. Rising and
    // falling once every two beats read as the chest bobbing in time with the
    // throws rather than breathing.
    const breathing = Math.sin(beat * Math.PI * 2 / BREATH_BEATS) * 0.006 * factor;
    const throwDrive = THREE.MathUtils.clamp(
      (leftVelocity.y - rightVelocity.y) / 6,
      -1,
      1,
    );
    const chestLean = Math.sin(beat * Math.PI * 0.5) * 0.012 * factor - throwDrive * 0.018
      - THREE.MathUtils.clamp(reachLean.side * 0.6, -0.2, 0.2);
    const chestYaw = -throwDrive * 0.12 + millsMessSway;
    const targetZOffset = (leftWrist.z + rightWrist.z) / 2 - 0.38;
    const zShift = THREE.MathUtils.clamp(targetZOffset, -0.1, 0.15);
    const chestPitch = bendAmount * Math.PI * 0.45 + THREE.MathUtils.clamp(reachLean.forward * 0.6, -0.05, 0.2);
    const bendLowering = bendAmount * 0.35;
    // Bending down to the floor (`hipHinge` 0 to 1): the whole upper body pitches forward about
    // the hip joint while the hips sink and push back over the heels and the knees bend, the
    // way a person stoops to pick something up. Nothing changes while it is 0.
    const hingePitch = hipHinge * 1.3;
    // A Trebla's low squat sinks the hips (and everything above them) on bent knees, without
    // pitching the torso any further forward.
    // An Albert bends at the hips on nearly straight legs, as jugglers do, so its hips
    // sink far less than a stoop's: sunk the full way the swinging hand passed so low that the club
    // could not hang down along the forearm without its far end striking the grass.
    const albertLegs = THREE.MathUtils.clamp(stanceWidthBlend, 0, 1) * (1 - THREE.MathUtils.clamp(bodyThrowSquat, 0, 1));
    const hingeDrop = hipHinge * 0.3 * (1 - ALBERT_STRAIGHT_LEGS * albertLegs) + THREE.MathUtils.clamp(bodyThrowSquat, 0, 1) * TREBLA_SQUAT_DROP;
    const hingeBack = hipHinge * 0.14;
    const hipToChest = new THREE.Vector3(0, CHEST_PIVOT.y - 0.82, CHEST_PIVOT.z + 0.06);
    const hingeOffset = hipToChest.clone().applyAxisAngle(new THREE.Vector3(1, 0, 0), hingePitch)
      .sub(hipToChest).add(new THREE.Vector3(0, -hingeDrop, -hingeBack));
    const torsoPitch = chestPitch + hingePitch;
    this.bodyThrowStance = THREE.MathUtils.clamp(stanceWidthBlend, 0, 1);
    this.treblaStance = THREE.MathUtils.clamp(bodyThrowSquat, 0, 1);
    // When stooping to pick up a dropped prop, the head tips forward 55% with the torso.
    // During a wide-stance body throw (Albert/Trebla), align the neck 100% with the bent
    // spine (~30 deg forward/downward) so the neck stays straight and never kinks or extends.
    this.hingeHeadPitch = hingePitch * THREE.MathUtils.lerp(0.55, 1.0, this.bodyThrowStance);
    // Keep the catch absorption visible without letting the whole body snap into
    // an exaggerated squat on a strong downward beat.
    const postureBob = bodyBob * 0.65 + this.hipDrop;
    const shoulderShift = new THREE.Vector3(0, -bendLowering, zShift * 0.4).add(hingeOffset);

    this.torso.position.y = CHEST_PIVOT.y + breathing - postureBob + shoulderShift.y;
    this.torso.position.z = CHEST_PIVOT.z + shoulderShift.z;
    this.torso.rotation.set(torsoPitch, chestYaw, chestLean, "YXZ");

    const headPivot = new THREE.Vector3(0, 1.462, -0.06);
    const headRelative = headPivot.clone().sub(CHEST_PIVOT);
    headRelative.applyEuler(new THREE.Euler(torsoPitch, chestYaw, chestLean, 'YXZ'));

    this.headAnchor.set(
      CHEST_PIVOT.x + headRelative.x + shoulderShift.x,
      CHEST_PIVOT.y + headRelative.y + breathing - postureBob + shoulderShift.y,
      CHEST_PIVOT.z + headRelative.z + shoulderShift.z
    );
    // Look up dynamically, and tip forward with a stoop. setGaze, when called, sets this again
    // with the same stoop, so a juggler who never looks anywhere (the gym's) still bends the neck.
    this.applyHeadPose(headTilt + this.hingeHeadPitch, this.headGroup.rotation.y, chestLean * 0.65);

    // Solve both legs from shared hips to planted ankles. Every segment meets
    // at the same knee, including while the torso dips for a throw.
    this.pelvis.position.y = 0.82 - postureBob - bendLowering - hingeDrop;
    this.pelvis.position.z = -0.06 + zShift * 0.25 - hingeBack;
    // The hips tip forward a little with a stoop, so the shorts follow the shirt.
    this.pelvis.rotation.x = hingePitch * 0.35;
    for (const leg of this.legs) {
      const hip = new THREE.Vector3(leg.x, 0.81 - postureBob - bendLowering - hingeDrop, this.pelvis.position.z);
      if (leftFootTarget && leg.x > 0) {
        leg.foot.position.copy(leftFootTarget).sub(this.group.position)
          .applyQuaternion(this.group.quaternion.clone().invert());
      } else if (rightFootTarget && leg.x < 0) {
        leg.foot.position.copy(rightFootTarget).sub(this.group.position)
          .applyQuaternion(this.group.quaternion.clone().invert());
      } else if (walking) {
        // The path's foot plants are in the world, each a hip's width to its own
        // side of the stage. The step is turned into the juggler's frame and the
        // hip's width added there, so a juggler walking on after a half turn does
        // not cross the legs.
        const side = leg.x < 0 ? -1 : 1;
        const plant = walkingFoot(beat, side);
        plant.x -= side * 0.1625;
        plant.z += 0.025;
        leg.foot.position.copy(plant).sub(walkingRoot(beat))
          .applyQuaternion(this.group.quaternion.clone().invert());
        leg.foot.position.x += side * 0.1625;
        leg.foot.position.z -= 0.025;
      } else {
        const footSpread = THREE.MathUtils.lerp(1.25, 3.35, THREE.MathUtils.clamp(stanceWidthBlend, 0, 1));
        leg.foot.position.set(leg.x * footSpread, 0, -0.025);
      }
      leg.foot.rotation.y = leg.x > 0 ? this.footYaw.left : this.footYaw.right;
      const ankle = leg.foot.position.clone().add(new THREE.Vector3(0, 0.12, 0));
      const direction = ankle.clone().sub(hip);
      const distance = direction.length();
      direction.normalize();
      const bend = new THREE.Vector3(0, 0, 1)
        .addScaledVector(direction, -direction.z).normalize();
      const knee = hip.clone().addScaledVector(direction, distance * 0.5)
        .addScaledVector(bend, Math.sqrt(Math.max(0.36 ** 2 - (distance * 0.5) ** 2, 0)));
      placeBetween(leg.thigh, hip, knee, 0.36);
      placeBetween(leg.calf, knee, ankle, 0.36);
      leg.knee.position.copy(knee);
    }

    const leftLift = THREE.MathUtils.clamp(leftVelocity.y / 6, -1, 1) * 0.018;
    const rightLift = THREE.MathUtils.clamp(rightVelocity.y / 6, -1, 1) * 0.018;
    // Reaching down under the legs for an Albert or behind the thigh for a Trebla, the shoulder
    // blade drops and draws back, as a real one does reaching for something low: it gives the
    // arm the few centimetres it needs to get the hand clear of the crotch and buttocks.
    // An Albert's shoulder blade drops and draws back further, reaching the straight arm down and
    // back under the crotch rather than into it.
    const reachThrough = TREBLA_SHOULDER_REACH.clone().lerp(ALBERT_SHOULDER_REACH, this.bodyThrowStance * (1 - this.treblaStance));
    // Its x is toward the middle: the shoulder slides in so the forearm comes down through the gap
    // between the thighs instead of across the top of one from beside the hip.
    const treblaReach = (betweenLegs: number, side: -1 | 1) => reachThrough.clone().multiply(new THREE.Vector3(-side, 1, 1))
      .multiplyScalar(this.bodyThrowStance * THREE.MathUtils.clamp(betweenLegs, 0, 1)).add(shoulderShift);
    this.updateShoulder(this.leftArm, breathing - postureBob, chestLean, torsoPitch, chestYaw, treblaReach(leftBetweenLegsBlend, 1), leftLift);
    this.updateShoulder(this.rightArm, breathing - postureBob, chestLean, torsoPitch, chestYaw, treblaReach(rightBetweenLegsBlend, -1), rightLift);

    let lWrist = leftWrist.clone();
    let rWrist = rightWrist.clone();
    if (reachTarget && reachHand) {
      const localReach = reachTarget.clone().sub(this.group.position);
      if (reachHand === "left") lWrist.copy(localReach);
      if (reachHand === "right") rWrist.copy(localReach);
      // Never past full stretch: a target out of reach left the arm with no steady answer, and
      // the hand flicked between two places from one frame to the next.
      const arm = reachHand === "left" ? this.leftArm : this.rightArm;
      const wrist = reachHand === "left" ? lWrist : rWrist;
      const fromShoulder = wrist.clone().sub(arm.shoulder);
      const longest = (UPPER_ARM_LENGTH + FOREARM_LENGTH) * 0.95;
      if (fromShoulder.length() > longest) wrist.copy(arm.shoulder).addScaledVector(fromShoulder.normalize(), longest);
    }
    // Not in a body throw's stance (Albert/Trebla), which bends at the hips too: there the hands
    // are juggling, and pulling them in to the belly left an Albert's arm hardly swinging.
    const stoopCarry = Math.min(1, hipHinge * 1.5) * (1 - this.bodyThrowStance);
    if (stoopCarry > 0) {
      // Stooping, the hand that is not reaching holds its props in close in front of the belly,
      // where they bend with the body instead of passing through it.
      const hingeHip = new THREE.Vector3(0, 0.82 - postureBob - bendLowering - hingeDrop, this.pelvis.position.z);
      for (const [wrist, side, hand] of [[lWrist, 1, "left"], [rWrist, -1, "right"]] as const) {
        if (hand === reachHand) continue;
        const carry = new THREE.Vector3(side * 0.2, 0.3, 0.27)
          .applyAxisAngle(new THREE.Vector3(1, 0, 0), torsoPitch).add(hingeHip);
        wrist.lerp(carry, stoopCarry);
      }
    }

    this.solveArm(
      this.leftArm,
      lWrist,
      leftVelocity,
      leftGrip,
      leftPalmTurn,
      leftContactOffset,
      turnTuck,
      leftBackcrossBlend,
      leftOverheadBlend,
      leftShoulderBlend,
      leftOverheadWindup,
      leftBackcrossWhip,
      leftMillsOverBlend,
      leftBetweenLegsBlend,
      leftMillsUnderBlend,
      leftTreblaAim,
    );
    this.solveArm(
      this.rightArm,
      rWrist,
      rightVelocity,
      rightGrip,
      rightPalmTurn,
      rightContactOffset,
      turnTuck,
      rightBackcrossBlend,
      rightOverheadBlend,
      rightShoulderBlend,
      rightOverheadWindup,
      rightBackcrossWhip,
      rightMillsOverBlend,
      rightBetweenLegsBlend,
      rightMillsUnderBlend,
      rightTreblaAim,
    );
  }

  /**
   * Poses the person seated on a chair or bleacher bench at `seatHeight` above their feet
   * (`y = 0`), with hands resting on the thighs and head/eyes aimed toward `lookTarget`
   * (in local body space).
   */
  poseSeated(
    seatHeight = 0.48,
    options: {
      lookTarget?: THREE.Vector3;
      shirtColor?: number;
      shortsColor?: number;
      capColor?: number;
      bareHeaded?: boolean;
      lean?: number;
      /** Where the hands rest, the right mirroring the left: x out from the middle, y above the hips, z forward. In the lap if not given. */
      hands?: THREE.Vector3;
    } = {},
  ): void {
    const hipY = seatHeight + 0.05;
    const drop = 0.81 - hipY;
    const chestPitch = options.lean ?? -0.04;

    this.pelvis.position.set(0, 0.82 - drop, -0.05);
    this.torso.position.set(0, CHEST_PIVOT.y - drop, CHEST_PIVOT.z - 0.01);
    this.torso.rotation.set(chestPitch, 0, 0, "YXZ");

    const headPivot = new THREE.Vector3(0, 1.462, -0.06);
    const headRelative = headPivot.clone().sub(CHEST_PIVOT).applyEuler(new THREE.Euler(chestPitch, 0, 0, "YXZ"));
    this.headAnchor.set(
      CHEST_PIVOT.x + headRelative.x,
      CHEST_PIVOT.y + headRelative.y - drop,
      CHEST_PIVOT.z + headRelative.z - 0.01,
    );
    this.applyHeadPose(0, 0, 0);

    for (const leg of this.legs) {
      const hip = new THREE.Vector3(leg.x, hipY, -0.04);
      const footPos = new THREE.Vector3(leg.x * 1.15, 0, 0.30);
      leg.foot.position.copy(footPos);
      const ankle = new THREE.Vector3(footPos.x, footPos.y + 0.12, footPos.z);
      const knee = new THREE.Vector3(leg.x * 1.15, Math.max(0.43, hipY - 0.03), 0.28);
      placeBetween(leg.thigh, hip, knee, 0.36);
      placeBetween(leg.calf, knee, ankle, 0.36);
      leg.knee.position.copy(knee);
      // When seated the thigh is horizontal and viewed end-on from the front, so center the
      // shorts leg on the thigh at mid-thigh and snug its fit so no hollow hoop floats around it.
      for (const child of leg.thigh.children) {
        if (child.name.startsWith("shorts-")) {
          child.position.set(0, -0.055, 0);
          child.scale.set(0.84, 1, 0.74);
        }
      }
    }

    this.updateShoulder(this.leftArm, -drop, 0, chestPitch, 0);
    this.updateShoulder(this.rightArm, -drop, 0, chestPitch, 0);
    const zero = new THREE.Vector3();
    const hands = options.hands ?? new THREE.Vector3(0.165, 0.135, 0.20);
    this.solveArm(
      this.leftArm,
      new THREE.Vector3(hands.x, hipY + hands.y, hands.z),
      zero,
      0.35,
      0,
      zero,
      0,
      0,
      0,
    );
    this.solveArm(
      this.rightArm,
      new THREE.Vector3(-hands.x, hipY + hands.y, hands.z),
      zero,
      0.35,
      0,
      zero,
      0,
      0,
      0,
    );

    if (options.lookTarget) {
      this.setGaze(options.lookTarget, 0, 1);
    }

    this.group.traverse((child) => {
      if (child.name === "baseball-cap" && options.bareHeaded) {
        child.visible = false;
      }
      if (!(child instanceof THREE.Mesh)) return;
      const mat = child.material as THREE.MeshStandardMaterial;
      if (mat.name === "shirt" && options.shirtColor !== undefined) {
        mat.color.setHex(options.shirtColor);
      } else if (mat.name === "shorts" && options.shortsColor !== undefined) {
        mat.color.setHex(options.shortsColor);
      } else if (child.parent?.name === "baseball-cap" && options.capColor !== undefined) {
        mat.color.setHex(options.capColor);
      }
    });
  }

  private addFace(skin: THREE.Material): void {
    const dark = new THREE.MeshStandardMaterial({ color: 0x30251f, roughness: 0.9 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf0e9df, roughness: 0.45 });
    const irisMaterial = new THREE.MeshStandardMaterial({ color: 0x415f55, roughness: 0.4 });
    const pupilMaterial = new THREE.MeshStandardMaterial({ color: 0x111920 });
    dark.name = "brow";
    white.name = "eye-white";
    irisMaterial.name = "iris";
    pupilMaterial.name = "pupil";
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 12), skin);
      ear.scale.set(0.5, 1, 0.68);
      ear.position.set(side * 0.11, 0.25, -0.02);
      ear.name = side < 0 ? "left-ear" : "right-ear";
      this.headGroup.add(ear);
      const eye = new THREE.Group();
      eye.name = side < 0 ? "left-eye" : "right-eye";
      eye.position.set(side * 0.043, 0.273, 0.087);
      const globe = new THREE.Mesh(new THREE.SphereGeometry(0.019, 20, 14), white);
      globe.scale.set(1, 0.68, 0.65);
      eye.add(globe);
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.009, 16, 12), irisMaterial);
      iris.position.z = 0.011;
      iris.scale.z = 0.3;
      eye.add(iris);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 12, 8), pupilMaterial);
      pupil.position.z = 0.014;
      pupil.scale.z = 0.3;
      eye.add(pupil);
      this.eyes.push(eye);
      this.headGroup.add(eye);
      const brow = new THREE.Mesh(new THREE.CapsuleGeometry(0.0035, 0.029, 4, 8), dark);
      brow.rotation.z = Math.PI / 2 + side * 0.09;
      brow.position.set(side * 0.043, 0.297, 0.082);
      brow.name = side < 0 ? "left-brow" : "right-brow";
      this.headGroup.add(brow);
    }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 12), skin);
    nose.name = "nose";
    nose.scale.set(0.8, 1.35, 1.4);
    nose.position.set(0, 0.242, 0.104);
    this.headGroup.add(nose);
    const mouth = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.03, 0.209, 0.09), new THREE.Vector3(0, 0.203, 0.098),
      new THREE.Vector3(0.03, 0.209, 0.09),
    ]), 16, 0.0025, 6, false), new THREE.MeshStandardMaterial({ color: 0x85514a, name: "lips" }));
    mouth.name = "mouth";
    this.headGroup.add(mouth);
    const capMaterial = new THREE.MeshStandardMaterial({ color: 0x294559, roughness: 0.95 });
    const cap = new THREE.Group();
    cap.name = "baseball-cap";
    cap.position.set(0, 0.25, -0.02);
    cap.rotation.y = Math.PI;
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.132, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.40), capMaterial);
    crown.scale.set(0.94, 1.16, 1.01);
    cap.add(crown);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.005, 8, 40), capMaterial);
    band.rotation.x = Math.PI / 2;
    band.scale.y = 1.04;
    band.position.y = 0.05;
    cap.add(band);
    const brim = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 12), capMaterial);
    brim.name = "cap-brim";
    brim.scale.set(0.115, 0.005, 0.11);
    brim.position.set(0, 0.05, 0.12);
    brim.rotation.x = -0.12;
    cap.add(brim);
    const button = new THREE.Mesh(new THREE.SphereGeometry(0.009, 12, 8), capMaterial);
    button.position.y = 0.153;
    cap.add(button);
    const seamMaterial = new THREE.MeshStandardMaterial({ color: 0x506679, roughness: 1 });
    for (let panel = 0; panel < 6; panel++) {
      const angle = panel / 6 * Math.PI * 2;
      const points: THREE.Vector3[] = [];
      for (let i = 0; i <= 12; i++) {
        const theta = i / 12 * Math.PI * 0.40;
        points.push(new THREE.Vector3(Math.sin(theta) * Math.cos(angle) * 0.125,
          Math.cos(theta) * 0.154, Math.sin(theta) * Math.sin(angle) * 0.134));
      }
      cap.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 16, 0.0012, 4, false), seamMaterial));
    }
    cap.traverse(part => { if (part instanceof THREE.Mesh) part.castShadow = true; });
    this.headGroup.add(cap);
  }

  /**
   * Applies the head's orientation around the base of the skull (~80% skull pivot, ~20% lower
   * neck) so looking up lifts the chin naturally while keeping the head centered over the
   * shoulders instead of swinging backward out of the collar.
   */
  private applyHeadPose(pitch: number, yaw: number, roll: number): void {
    this.headGroup.rotation.set(pitch, yaw, roll);
    const skullLocal = new THREE.Vector3(0, 0.13, -0.015);
    const rotatedSkull = skullLocal.clone().applyEuler(this.headGroup.rotation);
    this.headGroup.position.copy(this.headAnchor).addScaledVector(skullLocal.sub(rotatedSkull), 0.8);
    this.updateNeck();
  }

  /**
   * Keeps the neck anchored cleanly between the collar opening and the base of the
   * skull so it stays upright inside the shirt regardless of how far up or down the head tilts.
   */
  private updateNeck(): void {
    const collarInBody = new THREE.Vector3(0, 0.31, 0.008)
      .applyEuler(this.torso.rotation)
      .add(this.torso.position);
    const invHead = this.headGroup.quaternion.clone().invert();
    const neckBottom = collarInBody.sub(this.headGroup.position).applyQuaternion(invHead);
    const neckTop = new THREE.Vector3(0, 0.16, -0.018);
    placeBetween(this.neckMesh, neckBottom, neckTop, 0.17);
  }

  setGaze(target: THREE.Vector3, beat: number, deltaSeconds: number): void {
    const direction = target.clone().sub(this.headAnchor).sub(new THREE.Vector3(0, 0.25, 0));
    const yaw = Math.atan2(direction.x, Math.max(0.1, direction.z));
    const pitch = -Math.atan2(direction.y, Math.max(0.15, Math.hypot(direction.x, direction.z)));
    const blend = beat === 0 ? 1 : 1 - Math.exp(-Math.max(0, deltaSeconds) * 5);
    const neckYaw = THREE.MathUtils.clamp(yaw * 0.4, -0.35, 0.35);
    const neckPitch = THREE.MathUtils.clamp(pitch * 0.4, -0.45, 0.18);
    this.gazeYaw += (neckYaw - this.gazeYaw) * blend;
    this.gazePitch += (neckPitch - this.gazePitch) * blend;
    this.applyHeadPose(
      this.gazePitch * (1 - this.bodyThrowStance) + this.hingeHeadPitch,
      this.gazeYaw,
      this.headGroup.rotation.z,
    );
    const blink = blinkAmount(beat);
    for (const eye of this.eyes) {
      eye.rotation.y = THREE.MathUtils.clamp(yaw - this.gazeYaw, -0.4, 0.4);
      eye.rotation.x = THREE.MathUtils.clamp(pitch - this.gazePitch, -0.5, 0.3);
      eye.scale.y = 1 - blink * 0.92;
    }
  }

  private createArm(
    side: -1 | 1,
    shoulder: THREE.Vector3,
    shirtMaterial: THREE.Material,
    skinMaterial: THREE.Material,
  ): Arm {
    const upperRadius = 0.055;
    const forearmRadius = 0.047;
    const upper = new THREE.Group();
    // The sleeve runs a little past the shoulder pivot, so with the arm raised its rounded
    // end tucks inside the shirt rather than sitting beside it as a separate piece.
    const sleeve = new THREE.Mesh(
      new THREE.CapsuleGeometry(upperRadius * 1.08, UPPER_ARM_LENGTH * 0.5 - upperRadius * 2 + SLEEVE_INTO_SHOULDER, 8, 16),
      shirtMaterial,
    );
    makeWavy(sleeve.geometry, 0.003);
    sleeve.position.y = -UPPER_ARM_LENGTH * 0.25 - SLEEVE_INTO_SHOULDER / 2; // Negative y points toward shoulder
    sleeve.castShadow = true;
    upper.add(sleeve);

    const bicepSkin = new THREE.Mesh(
      new THREE.CapsuleGeometry(upperRadius * 0.92, UPPER_ARM_LENGTH * 0.7 - upperRadius * 1.84, 6, 10),
      skinMaterial,
    );
    bicepSkin.position.y = UPPER_ARM_LENGTH * 0.15; // Positive y points toward elbow
    bicepSkin.castShadow = true;
    upper.add(bicepSkin);
    // Muscle fullness below the elbow narrows gradually into an oval wrist.
    const forearmGeom = bodyGeometry([
      [-0.165, 0.043, 0.039],
      [-0.135, 0.049, 0.044],
      [-0.095, 0.050, 0.043],
      [-0.045, 0.045, 0.037],
      [0.015, 0.037, 0.029],
      [0.075, 0.030, 0.022],
      [0.125, 0.026, 0.017],
      [0.165, 0.025, 0.016],
    ]).rotateX(Math.PI / 2);
    const forearm = new THREE.Mesh(forearmGeom, skinMaterial);
    const shoulderJoint = new THREE.Mesh(
      new THREE.SphereGeometry(upperRadius * 1.08, 18, 12),
      shirtMaterial,
    );
    shoulderJoint.visible = false; shoulderJoint.visible = false; shoulderJoint.name = side < 0 ? "left-shoulder-cap" : "right-shoulder-cap";
    const elbowJoint = new THREE.Mesh(
      new THREE.SphereGeometry(forearmRadius * 1.06, 16, 10),
      skinMaterial,
    );
    const hand = this.createHand(side, skinMaterial);

    for (const part of [
      upper,
      forearm,
      shoulderJoint,
      elbowJoint,
    ]) {
      part.castShadow = true;
      this.group.add(part);
    }
    this.group.add(hand.group);

    const arm = {
      side,
      baseShoulder: shoulder.clone(),
      shoulder: shoulder.clone(),
      upper,
      forearm,
      shoulderJoint,
      elbowJoint,
      hand,
    };
    shoulderJoint.position.copy(shoulder);
    return arm;
  }

  private updateShoulder(
    arm: Arm,
    breathing: number,
    chestLean: number,
    chestPitch: number,
    chestYaw: number,
    shoulderShift: THREE.Vector3 = new THREE.Vector3(0, 0, 0),
    lift = 0,
  ): void {
    const relative = arm.baseShoulder.clone().sub(CHEST_PIVOT);
    relative.applyEuler(new THREE.Euler(chestPitch, chestYaw, chestLean, "YXZ"));
    arm.shoulder.set(
      CHEST_PIVOT.x + relative.x + shoulderShift.x,
      CHEST_PIVOT.y + relative.y + breathing + shoulderShift.y + lift,
      CHEST_PIVOT.z + relative.z + shoulderShift.z,
    );
    arm.shoulderJoint.position.copy(arm.shoulder);
  }

  private solveArm(
    arm: Arm,
    requestedWrist: THREE.Vector3,
    wristVelocity: THREE.Vector3,
    grip: number,
    palmTurn: number,
    contactOffset: THREE.Vector3,
    turnTuck: number,
    backcrossBlend: number,
    overheadBlend: number,
    shoulderBlend = 0,
    overheadWindup = 0,
    backcrossWhip = 0,
    millsOverBlend = 0,
    betweenLegsBlend = 0,
    millsUnderBlend = 0,
    treblaAim = 0,
  ): void {
    // An arm with no pose yet (the first update) settles into this one first, so the frame
    // after it does not jump from wherever an unsteered first solve happened to put the elbow.
    if (!arm.previousElbow && !arm.settling) {
      arm.settling = true;
      this.solveArm(arm, requestedWrist, wristVelocity, grip, palmTurn, contactOffset, turnTuck,
        backcrossBlend, overheadBlend, shoulderBlend, overheadWindup, backcrossWhip);
      arm.settling = false;
    }
    // A stroke from an overhead catch to a backcross hands over from one pose to
    // the other: the backcross grip and low elbow come in only as the overhead
    // pose clears. The backcross grip is set relative to the forearm, and laid
    // over a forearm still standing upright it spun the club in the hand.
    backcrossBlend *= 1 - THREE.MathUtils.clamp(overheadBlend, 0, 1);
    const isClub = this.propType === "club";
    const isRing = this.propType === "ring";
    const clubCentre = clubLocalCentre(arm.side);
    const ballTurnBlend = isClub
      ? THREE.MathUtils.clamp(turnTuck, 0, 1)
      : 0;
    const xOffset = isClub ? THREE.MathUtils.lerp(clubCentre.x, 0, ballTurnBlend) : 0;
    const yOffset = isClub
      ? THREE.MathUtils.lerp(clubCentre.y, BALL_CENTRE_ABOVE_PALM, ballTurnBlend)
      : (isRing ? 0 : BALL_CENTRE_ABOVE_PALM);
    const zOffset = isClub
      ? THREE.MathUtils.lerp(clubCentre.z, BALL_CONTACT_FORWARD, ballTurnBlend)
      : (isRing ? 0.16 : BALL_CONTACT_FORWARD);
    const localOffset = new THREE.Vector3(xOffset, yOffset, zOffset);
    // Convert to world offset to subtract from requestedWrist
    // How far this hand is into the overhead pose, eased across the carry or
    // recovery that joins an overhead throw to a standard or backcross one.
    const overheadStyle = THREE.MathUtils.clamp(overheadBlend, 0, 1);
    // Clubs keep the elbows straight ahead; balls open them a little wider.
    const overheadElbowOut = isClub ? 0.12 : 0.3;
    // The hand pose follows the same weight. It already eases across the whole
    // carry or recovery and is zero at rest, so it needs no gate of its own: one
    // tied to the hand's height swung the club round in a few frames as the hand
    // passed the shoulder on its way from an overhead catch to a standard throw.
    const overheadAim = isRing ? 0 : overheadStyle;
    // A club's shoulder throw keeps the grip it is carried with; only its roll reference
    // moves, see handQuaternionFromForearm. It moves early in the carry: the arm hangs
    // straight down partway through the swing, where the usual body-up reference runs along
    // the forearm, and a reference only half moved by then still flipped the club over.
    const betweenLegs = THREE.MathUtils.clamp(betweenLegsBlend, 0, 1);
    const overhandBodyThrow = Math.max(betweenLegs, this.bodyThrowStance);
    const pendulumBlend = Math.max(
      THREE.MathUtils.clamp(shoulderBlend, 0, 1),
      overhandBodyThrow,
    );
    // For shoulder throws the palm faces forward/up; for between-the-legs body throws
    // (Albert/Trebla) keep an overhand/claw grip (palm facing downward/backward) continuously
    // through the catch, carry, and swing so the wrist never flips between underhand and overhand.
    const clubShoulderSwing = pendulumBlend > 0
      ? {
          side: arm.side,
          weight: THREE.MathUtils.smoothstep(pendulumBlend, 0, 0.3),
          invertPalm: overhandBodyThrow > shoulderBlend && this.treblaStance < 0.5,
        }
      : undefined;
    // Swung back for a shoulder throw or through a between-the-legs body throw (Albert/Trebla),
    // keep the club aligned straight along the forearm (never sticking sideways into a leg or
    // pointing straight down vertically on an Albert catch).
    const clubShoulderAim = isClub
      ? Math.max(THREE.MathUtils.clamp(shoulderBlend, 0, 1), overhandBodyThrow)
      : 0;
    // Through a club backcross carry the club comes into line with the forearm, to be thrown along it.
    const backcrossFlick = isClub ? THREE.MathUtils.clamp(backcrossWhip, 0, 1) : 0;
    // Last frame's hand, whose roll the club is lined up under, so the hand turns smoothly.
    const previousHand = arm.hand.group.quaternion.clone();
    const seedOrientation = isClub
      ? handQuaternionFromForearm(arm.shoulder, requestedWrist, new THREE.Quaternion(), arm.shoulder, clubShoulderSwing)
      : arm.hand.group.quaternion.clone();
    // An overhead hand holds nearly the same orientation in body space whatever
    // the forearm does, so the solve starts from it. Starting from a guess built
    // on the forearm let a low overhead carry wander between arm solutions and
    // flip the club in the hand.
    // The palm turns up to the sky only once the hand is nearly all the way into the pose,
    // and at a wrist's own pace: a quick hand-over into the pose otherwise packed the whole
    // quarter turn into a few frames.
    const wantedUpturn = THREE.MathUtils.smoothstep(overheadAim, 0.6, 1);
    const previousUpturn = arm.previousUpturn ?? wantedUpturn;
    const overheadUpturn = previousUpturn + THREE.MathUtils.clamp(wantedUpturn - previousUpturn, -MAX_UPTURN_STEP, MAX_UPTURN_STEP);
    arm.previousUpturn = overheadUpturn;
    const windup = isClub ? THREE.MathUtils.clamp(overheadWindup, 0, 1) : 0;
    if (overheadAim > 0) seedOrientation.slerp(overheadHandTarget(arm.side, isClub, overheadUpturn, windup).hand, overheadAim);
    // A shoulder throw's hand, swung back past the hip, likewise keeps one orientation in
    // body space: the forearm hangs close to vertical there, and an orientation built on
    // it flipped the hand over from one frame to the next.
    // Only while the hand holds the ball: the pose has the fingers pointing back down an arm
    // swung back, and on the empty hand's way forward again the forearm swings through to
    // point forward, half a turn from those fingers, and the hand flipped over.
    const shoulderAim = isRing || isClub ? 0 : THREE.MathUtils.clamp(shoulderBlend, 0, 1) * THREE.MathUtils.smoothstep(grip, 0.36, 0.64);
    if (shoulderAim > 0) seedOrientation.slerp(shoulderHandTarget(arm.side, isClub).hand, shoulderAim);
    const worldOffset = localOffset.applyQuaternion(seedOrientation);
    const wristTarget = requestedWrist.clone().sub(worldOffset).sub(contactOffset);
    // Wound back for an overhead throw, the elbow folds right up with the hand beside the
    // head, as an arm drawn back to throw an axe does.
    const baseComfortReach = THREE.MathUtils.lerp(this.comfortReach, WINDUP_COMFORT_REACH, windup * THREE.MathUtils.clamp(overheadBlend, 0, 1));
    // Between-the-legs body throws (Albert / Trebla) use a straighter arm when swinging
    // through the midline tunnel, while relaxing comfortReach when reaching behind the outer
    // hip/leg (Trebla) so the elbow bends cleanly outside the thigh instead of cutting through it.
    const rearSideReach =
      THREE.MathUtils.smoothstep(arm.shoulder.z - requestedWrist.z, 0.10, 0.28) *
      THREE.MathUtils.smoothstep(Math.abs(requestedWrist.x), 0.12, 0.26);
    const stanceComfort = THREE.MathUtils.lerp(baseComfortReach, 0.58, this.bodyThrowStance * (1 - rearSideReach * 0.35));
    const comfortReach = THREE.MathUtils.lerp(stanceComfort, 0.658, betweenLegs * (1 - rearSideReach * 0.65));
    const keepOutOfFold = (point: THREE.Vector3): THREE.Vector3 => {
      const offset = point.clone().sub(arm.shoulder);
      if (offset.lengthSq() >= comfortReach * comfortReach) return point;
      const direction = offset.lengthSq() > 1e-8
        ? offset.normalize()
        : new THREE.Vector3(0, -1, 0);
      return point.copy(arm.shoulder).addScaledVector(direction, comfortReach);
    };
    keepOutOfFold(wristTarget);
    // Ulnar deviation (wrist hinge) helps keep clubs vertical during the downswing
    const armDown = THREE.MathUtils.clamp(-(wristTarget.y - arm.shoulder.y) * 2.5, -1, 1);
    const ulnarDeviation = isClub ? 0.6 * armDown : 0;
    const clubRollNormal = 0.2 + 0.17 * THREE.MathUtils.clamp(grip / 0.68, 0, 1);
    const clubRoll = clubRollNormal;

    const wristAdjustment = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        -0.2 + THREE.MathUtils.clamp(-wristVelocity.y * 0.075, -0.22, 0.22),
        arm.side * (palmTurn * 0.18 + ulnarDeviation),
        arm.side * (0.08 + palmTurn * 0.68 + (isClub ? clubRoll : 0)) +
          THREE.MathUtils.clamp(-wristVelocity.x * 0.1, -0.22, 0.22),
        "YXZ",
      ),
    );
    if (backcrossBlend > 0) {
      // Natural backcross grip: bend wrist so palm faces up/back, and club points horizontally across body.
      // A club is thrown from a nearly straight wrist, so it leaves the hand angled out along the
      // forearm across the back; bent as far as a ball hand is, the club hung straight down.
      wristAdjustment.slerp(
        new THREE.Quaternion().setFromEuler(isClub
          ? new THREE.Euler(BACKCROSS_CLUB_WRIST_FLEX, arm.side * 0.12, arm.side * -1.3, "YXZ")
          : new THREE.Euler(0.9, arm.side * 0.4, arm.side * -1.3, "YXZ")),
        backcrossBlend
      );
    }

    if (isClub) {
      const blend = THREE.MathUtils.clamp(grip / 0.68, 0, 1);
      wristAdjustment.slerp(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2), blend * 0.2);
      if (turnTuck > 0) {
        wristAdjustment.slerp(
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), arm.side * Math.PI * 0.4),
          turnTuck
        );
      }
    } else if (isRing) {
      // Rotate the hand 90 degrees inwards so the palm faces the vertical ring
      wristAdjustment.setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        arm.side * Math.PI / 2,
      );
    }
    // Whatever the prop or the throw style asked for, the wrist may never be
    // posed past human range of motion.
    wristAdjustment.copy(limitWristRotation(wristAdjustment));
    // Every iteration is anchored to the elbow position at the start of the
    // frame. Without that anchor the 0.2 wrist-target lerp walks the elbow
    // loop then moves it across the body inside a single frame.
    const frameElbow = arm.previousElbow;
    // A backcross throw needs an extra quarter-spin to correct the club
    // so it can be released horizontally across the back instead of vertically.
    // A backcross keeps the elbow low beside the ribs, whatever the prop.
    // A shoulder throw keeps it in at the side too: with the hand swung back behind the hip
    // the elbow otherwise rose out behind the back like a wing.
    const keepElbowLow = Math.max(
      backcrossBlend,
      THREE.MathUtils.clamp(shoulderBlend, 0, 1),
      THREE.MathUtils.clamp(betweenLegsBlend, 0, 1),
      THREE.MathUtils.clamp(millsUnderBlend, 0, 1),
    );
    const millsOver = THREE.MathUtils.clamp(millsOverBlend, 0, 1);
    const elbowOpenness = millsOver * 0.75;
    let solution = solveAnatomicalArm(
      arm.shoulder,
      wristTarget,
      arm.side,
      frameElbow,
      elbowOpenness,
      keepElbowLow,
      overheadStyle,
      overheadElbowOut,
      millsOver,
    );
    let handOrientation = new THREE.Quaternion();
    const iterations = isClub ? 40 : overheadAim > 0 || shoulderAim > 0 ? 12 : 3;
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      handOrientation = handQuaternionFromForearm(
        solution.elbow,
        solution.wrist,
        new THREE.Quaternion(),
        arm.shoulder,
        clubShoulderSwing,
      ).multiply(wristAdjustment);
      if (overheadAim > 0) {
        handOrientation.slerp(
          overheadHandOrientation(solution.elbow, solution.wrist, arm.side, isClub, overheadUpturn, windup),
          overheadAim,
        );
      }
      if (shoulderAim > 0) {
        handOrientation.slerp(
          posedHandOrientation(shoulderHandTarget(arm.side, isClub), solution.elbow, solution.wrist),
          shoulderAim,
        );
      }
      if (clubShoulderAim > 0) {
        handOrientation.slerp(
          clubAlongForearm(solution.elbow, solution.wrist, arm.side, overhandBodyThrow > shoulderBlend && this.treblaStance < 0.5),
          clubShoulderAim,
        );
      }
      if (backcrossFlick > 0) {
        const forearm = solution.wrist.clone().sub(solution.elbow).normalize();
        // The club hangs from the hand as the forearm pivots down past the hip on an elbow kept
        // in at the side. It comes into line with the forearm only once the arm hangs there,
        // and the palm then rolls round to face back about a forearm the club already lies
        // along, so the roll turns the hand and leaves the club where it is. Lined up any
        // earlier, with the hand still up in front, a club hanging along the forearm held the
        // elbow up above the hand.
        const lineUp = THREE.MathUtils.smoothstep(backcrossFlick, 0.35, 0.65);
        const rollRound = THREE.MathUtils.smoothstep(backcrossFlick, 0.6, 0.92);
        const palm = backcrossPalm(forearm, UP.clone().applyQuaternion(handOrientation), arm.side, rollRound);
        handOrientation.slerp(clubAlongBackcrossForearm(solution.elbow, solution.wrist, arm.side, palm), lineUp);
      }
      if (isClub && treblaAim > 0) {
        // Behind the thigh for a Trebla the wrist cocks so the club points forward and a little
        // down under the crotch, angled in towards the side it is thrown to. The hand stays
        // behind the buttocks while the club's body is already in front of the legs.
        const clubAxis = UP.clone().applyQuaternion(handOrientation.clone().multiply(clubLocalQuaternion(arm.side)));
        const forward = new THREE.Vector3(-arm.side * 0.08, -0.34, 1).normalize();
        const aimed = new THREE.Quaternion().setFromUnitVectors(clubAxis, forward).multiply(handOrientation);
        // Then roll the hand about the club so the palm faces up, as it does releasing an
        // ordinary cascade throw: the club is scooped forward and up, not pushed down.
        const palm = UP.clone().applyQuaternion(aimed).projectOnPlane(forward);
        const wantedPalm = UP.clone().projectOnPlane(forward);
        if (palm.lengthSq() > 1e-6 && wantedPalm.lengthSq() > 1e-6) {
          palm.normalize();
          wantedPalm.normalize();
          const roll = Math.atan2(palm.clone().cross(wantedPalm).dot(forward), palm.dot(wantedPalm));
          aimed.premultiply(new THREE.Quaternion().setFromAxisAngle(forward, roll));
        }
        handOrientation.slerp(aimed, THREE.MathUtils.clamp(treblaAim, 0, 1));
      }
      if (iteration < iterations - 1) {
        const desiredWrist = new THREE.Vector3()
          .set(
            xOffset + contactOffset.x,
            yOffset + contactOffset.y,
            zOffset + contactOffset.z,
          )
          .applyQuaternion(handOrientation)
          .multiplyScalar(-1)
          .add(requestedWrist);
        wristTarget.lerp(desiredWrist, isClub ? 0.2 : overheadAim > 0 || shoulderAim > 0 ? 0.5 : 1);
        solution = solveAnatomicalArm(
          arm.shoulder,
          keepOutOfFold(wristTarget),
          arm.side,
          frameElbow,
          elbowOpenness,
          keepElbowLow,
          overheadStyle,
          overheadElbowOut,
          millsOver,
        );
      }
    }
    // A club lined up with the forearm turns with it, and the forearm can swing fast as it
    // lifts the club for a backcross; a ball hand lets go of its shoulder-throw pose as the
    // ball leaves it. Either way the hand turns at a wrist's pace, not in one frame. Only
    // once the arm has a pose to turn from: on the first update the hand has none yet.
    if ((backcrossFlick > 0 || (!isClub && !isRing && shoulderBlend > 0)) && frameElbow) {
      const turn = handOrientation.angleTo(previousHand);
      if (turn > MAX_BACKCROSS_HAND_TURN) handOrientation = previousHand.clone().slerp(handOrientation, MAX_BACKCROSS_HAND_TURN / turn);
    }
    // An Albert is one long pendulum from the shoulder: caught far out in front with the club
    // pointing forward, swung down and back between the legs, let go with the club pointing down
    // and back under the crotch. The arm swings nearly straight toward the club. Left to the
    // general solve above, the arm settled folded with the elbow tucked back and hardly swung.
    // At the bottom the hand itself stops just in front of the crotch: this rig's arm is too short
    // to pass the forearm under it, so the wrist cocks back and the club alone points through.
    const albertPendulum = isClub ? this.bodyThrowStance * (1 - this.treblaStance) : 0;
    if (albertPendulum > 0) {
      const toClub = requestedWrist.clone().sub(arm.shoulder);
      const clubDistance = toClub.length();
      const swing = clubDistance > 1e-6 ? toClub.divideScalar(clubDistance) : new THREE.Vector3(0, -1, 0);
      // Straight at the bottom of the swing, where the arm hangs from the shoulder: a club path
      // passing close under the shoulder there bent the elbow out over the thigh.
      const hanging = THREE.MathUtils.smoothstep(-swing.y, 0.55, 0.8);
      const reach = THREE.MathUtils.clamp(
        Math.max(clubDistance + CLUB_GRIP_Y, THREE.MathUtils.lerp(0, ALBERT_PENDULUM_REACH, hanging)),
        ALBERT_PENDULUM_MIN_REACH,
        ALBERT_PENDULUM_REACH,
      );
      // Held in front of the crotch, the arm stays straight and swings lower instead of bending:
      // a bent arm put the elbow out to the side and laid the forearm across the thigh.
      const frontZ = THREE.MathUtils.clamp((ALBERT_WRIST_FRONT - arm.shoulder.z) / reach, -1, 1);
      if (swing.z < frontZ) {
        const rest = Math.hypot(swing.x, swing.y);
        const scale = rest > 1e-6 ? Math.sqrt(1 - frontZ ** 2) / rest : 0;
        swing.set(swing.x * scale, swing.y * scale, frontZ);
      }
      const pendulumWrist = arm.shoulder.clone().addScaledVector(swing, reach);
      solution = solveAnatomicalArm(
        arm.shoulder,
        solution.wrist.clone().lerp(pendulumWrist, albertPendulum),
        arm.side,
        frameElbow,
        elbowOpenness,
        keepElbowLow,
        overheadStyle,
        overheadElbowOut,
        // The relaxed, slightly forward elbow of a Mills Mess crossing arm is the one a swinging
        // arm wants too: without it the elbow flared out over the thigh as the hand left the crotch.
        Math.max(millsOver, albertPendulum),
      );
      const alongArm = clubAlongForearm(solution.elbow, solution.wrist, arm.side, true);
      const clubAxis = UP.clone().applyQuaternion(alongArm.clone().multiply(clubLocalQuaternion(arm.side)));
      // The club lies along the arm, the wrist tipping it a little up while the arm reaches out in
      // front and back as the arm comes to hang (below). It follows the arm alone: aimed at the
      // path's point instead, it spun the hand round whenever that point passed close by the hand.
      const armDirection = solution.wrist.clone().sub(arm.shoulder).normalize();
      const clubDirection = armDirection.clone();
      // How far the arm has come down to hang, spread over its whole swing so the club turns
      // steadily: over a narrower range it tipped from up to back in a couple of frames as the
      // empty hand rose quickly to the catch.
      const armHang = THREE.MathUtils.smoothstep(-armDirection.y, 0.2, 0.95);
      clubDirection.y += ALBERT_CLUB_TIP_UP * (1 - armHang);
      // Hanging at the bottom of the swing the club points down and back between the legs, only
      // half as far across toward the far foot as the line of an arm angled in to the middle:
      // pointed straight down, the two hands' clubs met in the middle.
      clubDirection.x *= 1 - armHang;
      clubDirection.normalize();
      // Like a pendulum's bob the club trails the arm through the bottom of the swing: in line with
      // the forearm on the way down, still hanging down and a little forward as the hand passes
      // the hip, then whipped back past the arm's line, pointing down and back, by the wrist's
      // flick just as the hand lets go. Tipped back as soon as the arm hung, it pointed back at
      // the legs while the hand was still out in front.
      const armAngle = Math.atan2(armDirection.z, -armDirection.y);
      if (armAngle < ALBERT_TRAIL_FROM) {
        const sagittal = Math.hypot(clubDirection.y, clubDirection.z);
        const flick = THREE.MathUtils.clamp((ALBERT_TRAIL_FROM - armAngle) / (ALBERT_TRAIL_FROM - ALBERT_RELEASE_ARM_ANGLE), 0, 1);
        const clubAngle = flick < 1
          ? ALBERT_TRAIL_FROM + (ALBERT_RELEASE_CLUB_ANGLE - ALBERT_TRAIL_FROM) * flick ** 3
          : armAngle + ALBERT_RELEASE_CLUB_ANGLE - ALBERT_RELEASE_ARM_ANGLE;
        clubDirection.y = -sagittal * Math.cos(clubAngle);
        clubDirection.z = sagittal * Math.sin(clubAngle);
      }
      // Low in the swing the club slants instead of hanging straight down into the grass.
      const maxDrop = THREE.MathUtils.clamp((solution.wrist.y - ALBERT_CLUB_GROUND_GAP) / ALBERT_CLUB_FAR_END, 0, 1);
      if (clubDirection.y < -maxDrop) {
        const level = new THREE.Vector3(clubDirection.x, 0, clubDirection.z);
        if (level.lengthSq() < 1e-6) level.set(swing.x, 0, swing.z);
        if (level.lengthSq() < 1e-6) level.set(0, 0, 1);
        level.normalize().multiplyScalar(Math.sqrt(1 - maxDrop ** 2));
        clubDirection.set(level.x, -maxDrop, level.z);
      }
      const aimed = new THREE.Quaternion().setFromUnitVectors(clubAxis, clubDirection).multiply(alongArm);
      // A claw grip held the same way on the club all the way round: palm down over the handle
      // with the club out in front, turning steadily with the club as it swings down and back,
      // never rolled palm up.
      const palm = UP.clone().applyQuaternion(aimed).projectOnPlane(clubDirection);
      const wantedPalm = new THREE.Vector3(1, 0, 0).cross(clubDirection).projectOnPlane(clubDirection);
      if (palm.lengthSq() > 1e-6 && wantedPalm.lengthSq() > 1e-6) {
        palm.normalize();
        wantedPalm.normalize();
        const roll = Math.atan2(palm.clone().cross(wantedPalm).dot(clubDirection), palm.dot(wantedPalm));
        aimed.premultiply(new THREE.Quaternion().setFromAxisAngle(clubDirection, roll));
      }
      handOrientation.slerp(aimed, albertPendulum);
    }
    arm.previousElbow = solution.elbow.clone();

    placeBetween(
      arm.upper,
      arm.shoulder,
      solution.elbow,
      UPPER_ARM_LENGTH,
    );
    // Forearm uses custom orientation to point exactly to the wrist, while rolling to match the palm
    const delta = solution.wrist.clone().sub(solution.elbow);
    const forward = delta.clone().normalize();
    const handY = new THREE.Vector3(0, 1, 0).applyQuaternion(handOrientation);
    const forearmY = handY.sub(forward.clone().multiplyScalar(handY.dot(forward))).normalize();
    const forearmX = new THREE.Vector3().crossVectors(forearmY, forward).normalize();
    const forearmBasis = new THREE.Matrix4().makeBasis(forearmX, forearmY, forward);

    arm.forearm.position.copy(solution.elbow).add(solution.wrist).multiplyScalar(0.5);
    arm.forearm.quaternion.setFromRotationMatrix(forearmBasis);
    arm.forearm.scale.set(1, 1, delta.length() / FOREARM_LENGTH);
    arm.elbowJoint.position.copy(solution.elbow);
    arm.hand.group.position.copy(solution.wrist);
    // Flexion and palm rotation are local wrist movements layered on top of
    // the forearm alignment, rather than independent world-space rotations.
    arm.hand.group.quaternion.copy(handOrientation); (arm as any).debugWristAdj = wristAdjustment;
    this.setGrip(arm.hand, grip, arm.side);
  }

  private createHand(
    side: -1 | 1,
    material: THREE.Material,
  ): HandRig {
    const group = new THREE.Group();
    const palmAssembly = new THREE.Group();
    palmAssembly.position.z = PALM_CENTRE_FORWARD;
    group.add(palmAssembly);
    // A continuous wrist-to-knuckle surface; local +Y is the gripping side.
    const palmGeometry = bodyGeometry([
      [-0.070, 0.024, 0.014],
      [-0.045, 0.025, 0.016],
      [-0.030, 0.030, 0.018],
      [-0.010, 0.037, 0.019],
      [0.012, 0.041, 0.017],
      [0.030, 0.041, 0.014],
      [0.042, 0.038, 0.011],
      [0.047, 0.031, 0.006],
    ]).rotateX(Math.PI / 2);
    const palmPositions = palmGeometry.attributes.position;
    for (let i = 0; i < palmPositions.count; i++) {
      const x = palmPositions.getX(i);
      const y = palmPositions.getY(i);
      const z = palmPositions.getZ(i);
      const heel = Math.exp(-(((x * side - 0.024) / 0.019) ** 2) - ((z + 0.014) / 0.025) ** 2);
      palmPositions.setY(i, y + Math.max(0, y / 0.019) * heel * 0.006);
    }
    palmGeometry.computeVertexNormals();
    const palm = new THREE.Mesh(palmGeometry, material);
    palm.name = "palm";
    palmAssembly.add(palm);

    const fingers: FingerRig[] = [];
    // Stagger knuckles and lengths from little finger to index.
    const fingerXs = [-0.030, -0.011, 0.010, 0.030].map(x => x * side);
    const fingerLengths = [0.032, 0.037, 0.040, 0.035];
    const knuckleZ = [0.031, 0.040, 0.042, 0.036];
    for (let index = 0; index < fingerXs.length; index += 1) {
      fingers.push(
        this.createFinger(
          palmAssembly,
          fingerXs[index],
          knuckleZ[index],
          fingerLengths[index],
          fingerLengths[index] * 0.62,
          side * [-0.12, -0.04, 0.02, 0.08][index],
          [1.12, 1.04, 1, 0.94][index],
          material,
          [0.0075, 0.0085, 0.009, 0.0085][index],
          fingerLengths[index] * 0.43,
        ),
      );
    }

    fingers.push(
      this.createFinger(
        palmAssembly,
        side * 0.029,
        -0.020,
        0.034,
        0.025,
        side * 0.95,
        0.78,
        material,
        0.011,
      ),
    );

    group.traverse(part => { if (part instanceof THREE.Mesh) part.castShadow = true; });
    return { group, fingers };
  }

  private createFinger(
    hand: THREE.Group,
    x: number,
    z: number,
    proximalLength: number,
    distalLength: number,
    spread: number,
    curlScale: number,
    material: THREE.Material,
    radius: number,
    tipLength = 0,
  ): FingerRig {
    const root = new THREE.Group();
    root.position.set(x, 0, z);
    root.rotation.y = spread;
    const proximal = createFingerSegment(
      proximalLength,
      radius,
      material,
    );
    root.add(proximal);

    const distal = new THREE.Group();
    distal.position.z = proximalLength;
    distal.add(createFingerSegment(distalLength, radius * 0.88, material));
    root.add(distal);
    let tip: THREE.Group | undefined;
    if (tipLength > 0) {
      tip = new THREE.Group();
      tip.position.z = distalLength;
      tip.add(createFingerSegment(tipLength, radius * 0.76, material));
      distal.add(tip);
    }
    hand.add(root);
    return { root, distal, tip, distalLength, tipLength, radius, spread, curlScale };
  }

  private setGrip(hand: HandRig, grip: number, side: -1 | 1): void {
    const amount = THREE.MathUtils.clamp(grip / (this.propType === "club" ? 0.68 : 1), 0, 1);
    for (let i = 0; i < hand.fingers.length; i++) {
      const finger = hand.fingers[i];
      const isThumb = i === 4;

      let spread = finger.spread;
      if (isThumb) {
        spread -= amount * side * 1.05; // Oppose the fingers across the palm.
      } else {
        spread *= 1 - amount * 0.7;
      }

      // Create a natural palmar arch (cupping) for the fingers
      const baseRoll = !isThumb ? (i - 1.5) * side * 0.15 : 0;

      const relaxedRootRot = new THREE.Euler(
        -0.08 - amount * 0.72 * finger.curlScale,
        spread,
        baseRoll,
        "YXZ"
      );
      const relaxedDistalRot = new THREE.Euler(
        -0.06 - amount * 0.88 * finger.curlScale,
        0,
        0,
        "YXZ"
      );

      const tipCurl = -0.04 - amount * 0.58 * finger.curlScale;
      if (finger.tip) finger.tip.rotation.x = tipCurl;

      if (this.propType === "club") {
        // Place every fingertip on the handle surface. The thumb approaches
        // from the opposite side to make a visible, mechanically sound grip.
        const a = finger.distal.position.z;
        // Solve the last two phalanges as one bent link, retaining the tip joint.
        const distalReach = new THREE.Vector3(0, 0, finger.tipLength)
          .applyAxisAngle(new THREE.Vector3(1, 0, 0), tipCurl)
          .add(new THREE.Vector3(0, 0, finger.distalLength));
        const b = distalReach.length();
        const closure = THREE.MathUtils.smoothstep(
          amount,
          isThumb ? 0.04 : 0.06 + i * 0.018,
          isThumb ? 0.72 : 0.78,
        );
        const clubAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(clubLocalQuaternion(side));
        const clubCentre = clubLocalCentre(side);
        // Roots are palm-local, while clubLocalCentre is wrist-local.
        clubCentre.z -= PALM_CENTRE_FORWARD;

        // Find closest point on the club axis to the finger root, plus some forward reach
        const toRoot = finger.root.position.clone().sub(clubCentre);
        const forwardReach = isThumb ? 0.045 : 0.004 + i * 0.004;
        const t = toRoot.dot(clubAxis) + forwardReach;
        const closestPoint = clubCentre.clone().addScaledVector(clubAxis, t);

        // Thumb presses flat against the outer side (side), fingers wrap from inner to outer
        const normal = isThumb
          ? new THREE.Vector3(side, 0.4, 0)
          : new THREE.Vector3(-side * 0.25, 1, 0);
        normal.addScaledVector(clubAxis, -normal.dot(clubAxis)).normalize();
        const handleRadius = THREE.MathUtils.lerp(0.008, 0.014,
          THREE.MathUtils.clamp((t + 0.285) / 0.205, 0, 1));
        const padRadius = finger.radius * (finger.tip ? 0.76 : 0.88);
        normal.multiplyScalar(handleRadius + padRadius * 0.8);

        const targetPoint = closestPoint.add(normal);
        const target = targetPoint.sub(finger.root.position);
        const distance = THREE.MathUtils.clamp(target.length(), Math.abs(a - b) + 0.0001, a + b - 0.0001);
        const direction = target.normalize();
        const along = (a*a - b*b + distance*distance) / (2*distance);
        const bendSeed = isThumb
          ? new THREE.Vector3(side, 0.6, 0.1)
          : new THREE.Vector3(-side, 0.8, 0.1);
        const bend = bendSeed.addScaledVector(
          direction,
          -bendSeed.dot(direction),
        ).normalize();
        const joint = direction.clone().multiplyScalar(along)
          .addScaledVector(bend, Math.sqrt(Math.max(0, a*a - along*along)));
        const rootRotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), joint.clone().normalize());
        const rootEuler = new THREE.Euler().setFromQuaternion(rootRotation, "YXZ");
        rootEuler.x = Math.min(rootEuler.x, 0); // Prevent backward bending
        rootRotation.setFromEuler(rootEuler);

        const tipDirection = direction.multiplyScalar(distance).sub(joint).normalize()
          .applyQuaternion(rootRotation.clone().invert());

        const distalRotation = new THREE.Quaternion().setFromUnitVectors(distalReach.normalize(), tipDirection);
        const distalEuler = new THREE.Euler().setFromQuaternion(distalRotation, "YXZ");
        distalEuler.x = Math.min(distalEuler.x, 0); // Prevent backward bending
        distalRotation.setFromEuler(distalEuler);

        // Blend from the natural relaxed pose into the strict IK grip
        finger.root.quaternion.setFromEuler(relaxedRootRot).slerp(rootRotation, closure);
        finger.distal.quaternion.setFromEuler(relaxedDistalRot).slerp(distalRotation, closure);
      } else {
        finger.root.quaternion.setFromEuler(relaxedRootRot);
        finger.distal.quaternion.setFromEuler(relaxedDistalRot);
      }
    }
  }

  private addLeg(x: number, shortsMaterial: THREE.Material, skinMaterial: THREE.Material, shoesMaterial: THREE.Material): void {
    const side = x < 0 ? "left" : "right";
    const thigh = new THREE.Group();
    const skin = new THREE.Mesh(new THREE.CapsuleGeometry(0.071, 0.218, 8, 16), skinMaterial);
    thigh.add(skin);
    const shorts = new THREE.Mesh(bodyGeometry([
      [-0.15, 0.084, 0.098],
      [-0.10, 0.092, 0.114],
      [-0.05, 0.10, 0.12],
      [0.00, 0.10, 0.12],
      [0.05, 0.10, 0.12],
      [0.08, 0.10, 0.12],
      [0.115, 0.10, 0.12],
    ], true), shortsMaterial);
    makeWavy(shorts.geometry, 0.0035);
    shorts.name = "shorts-" + side + "-leg";
    shorts.position.y = -0.065;
    shorts.position.x = x < 0 ? 0.02 : -0.02;
    thigh.add(shorts);
    const knee = new THREE.Mesh(new THREE.SphereGeometry(0.065, 20, 12), skinMaterial);
    const calf = new THREE.Mesh(bodyGeometry([
      [-0.18, 0.058, 0.057], [-0.12, 0.064, 0.06],
      [-0.02, 0.057, 0.053], [0.14, 0.037, 0.039],
      [0.18, 0.035, 0.036],
    ]), skinMaterial);
    const foot = new THREE.Group();
    foot.name = side + "-foot";
    foot.position.set(x * 1.25, 0, -0.025);
    const shoe = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), shoesMaterial);
    shoe.name = "shoe-toe";
    shoe.scale.set(0.071, 0.055, 0.135);
    shoe.position.set(0, 0.064, 0.045);
    foot.add(shoe);
    const sole = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.13, 6, 20), shoesMaterial);
    sole.name = "shoe-sole";
    sole.rotation.x = Math.PI / 2;
    sole.scale.z = 0.22;
    sole.position.set(0, 0.018, 0.045);
    foot.add(sole);
    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.041, 0.08, 16), shoesMaterial);
    sock.position.y = 0.12;
    sock.name = "sock";
    foot.add(sock);
    for (const part of [thigh, calf, knee, foot]) {
      part.traverse(child => { if (child instanceof THREE.Mesh) child.castShadow = true; });
      this.group.add(part);
    }
    this.legs.push({ x, thigh, calf, knee, foot });
    // Initialize the same connected stance used during playback.
    const hip = new THREE.Vector3(x, 0.81, -0.06);
    const kneePosition = new THREE.Vector3(x * 1.125, 0.465, 0.075);
    placeBetween(thigh, hip, kneePosition, 0.36);
    placeBetween(calf, kneePosition, new THREE.Vector3(x * 1.25, 0.12, -0.025), 0.36);
    knee.position.copy(kneePosition);
  }
}

/**
 * Finger segments come in a handful of sizes, the same on every figure, so each size is made
 * once and shared: a figure has thirty of them, and making them anew was a third of the time
 * it took to make a figure. Nothing changes a segment's geometry once it is made.
 */
const fingerSegmentGeometries = new Map<string, THREE.BufferGeometry>();

function fingerSegmentGeometry(length: number, radius: number): THREE.BufferGeometry {
  const key = `${length}:${radius}`;
  let geometry = fingerSegmentGeometries.get(key);
  if (!geometry) {
    geometry = new THREE.CapsuleGeometry(
      radius,
      length,
      6,
      12,
    );
    // Ends overlap at joint centres, so bending cannot open gaps in the skin.
    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const t = THREE.MathUtils.clamp((positions.getY(i) + length / 2) / length, 0, 1);
      const taper = 1 - t * 0.13;
      positions.setX(i, positions.getX(i) * taper);
      positions.setZ(i, positions.getZ(i) * taper * 0.9);
    }
    geometry.computeVertexNormals();
    fingerSegmentGeometries.set(key, geometry);
  }
  return geometry;
}

function createFingerSegment(
  length: number,
  radius: number,
  material: THREE.Material,
): THREE.Mesh {
  const segment = new THREE.Mesh(fingerSegmentGeometry(length, radius), material);
  segment.rotation.x = Math.PI / 2;
  segment.position.z = length / 2;
  segment.castShadow = true;
  return segment;
}

function placeBetween(
  mesh: THREE.Object3D,
  start: THREE.Vector3,
  end: THREE.Vector3,
  referenceLength: number,
): void {
  const delta = end.clone().sub(start);
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.scale.y = delta.length() / referenceLength;
  mesh.quaternion.setFromUnitVectors(UP, delta.normalize());
}

// Elliptical cross sections keep the clothing smooth without intersecting blobs.
function bodyGeometry(rings: [number, number, number][], openEnded = false): THREE.BufferGeometry {
  const vertices: number[] = [];
  const indices: number[] = [];
  const segments = 32;
  for (const [y, width, depth] of rings) {
    for (let i = 0; i <= segments; i++) {
      const angle = i / segments * Math.PI * 2;
      vertices.push(Math.cos(angle) * width, y, Math.sin(angle) * depth);
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < segments; i++) {
      const a = r * (segments + 1) + i;
      const b = a + segments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  if (!openEnded) {
    for (const r of [0, rings.length - 1]) {
      const centre = vertices.length / 3;
      vertices.push(0, rings[r][0], 0);
      for (let i = 0; i < segments; i++) {
        const a = r * (segments + 1) + i;
        if (r === 0) indices.push(centre, a, a + 1);
        else indices.push(centre, a + 1, a);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * The bending T-shirt's shape in the rig's rest pose: rings of [height, half width, half depth,
 * centre depth], from the loose hem over the hips (whose centre sits 2 cm in front of the
 * chest's) up to the collar, open at the hem and closed at the neck, with the same soft
 * creases as the rest of the clothes. Each vertex is weighted to the chest bone (0) above the
 * waist and the hip bone (1) at the hem, blending smoothly in between. A lining just above the
 * shorts closes it off inside, so a view from below does not look up through the shirt.
 */
function shirtBodyGeometry(): THREE.BufferGeometry {
  const rings: [number, number, number, number][] = [
    [0.87, 0.208, 0.132, -0.06],
    [0.92, 0.206, 0.129, -0.062],
    [0.98, 0.204, 0.126, -0.068],
    [1.04, 0.202, 0.124, -0.075],
    [1.08, 0.202, 0.124, -0.08],
    [1.28, 0.225, 0.135, -0.08],
    [1.42, 0.24, 0.115, -0.08],
    [1.47, 0.215, 0.10, -0.08],
    [1.52, 0.067, 0.06, -0.08],
  ];
  const segments = 32;
  const crease = 0.0035;
  const positions: number[] = [];
  const indices: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const weigh = (y: number) => {
    const chest = THREE.MathUtils.smoothstep(y, 0.93, 1.06);
    skinIndices.push(0, 1, 0, 0);
    skinWeights.push(chest, 1 - chest, 0, 0);
  };
  for (const [y, width, depth, centreZ] of rings) {
    for (let i = 0; i <= segments; i++) {
      const angle = i / segments * Math.PI * 2;
      const wave = Math.sin(angle * 14 + y * 45) * crease + Math.sin(angle * 9 - y * 25) * crease * 0.6;
      positions.push(Math.cos(angle) * (width + wave), y, centreZ + Math.sin(angle) * (depth + wave));
      weigh(y);
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < segments; i++) {
      const a = r * (segments + 1) + i;
      const b = a + segments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  // The neck is closed; the hem is left open.
  const top = rings.length - 1;
  const centre = positions.length / 3;
  positions.push(0, rings[top][0], rings[top][3]);
  weigh(rings[top][0]);
  for (let i = 0; i < segments; i++) {
    const a = top * (segments + 1) + i;
    indices.push(centre, a + 1, a);
  }
  // The lining closes the second ring. It has vertices of its own, so it does not bend the
  // shading of the cloth outside.
  const [liningY, , , liningZ] = rings[1];
  const lining = positions.length / 3;
  positions.push(0, liningY, liningZ);
  weigh(liningY);
  for (let i = 0; i <= segments; i++) {
    const edge = (segments + 1 + i) * 3;
    positions.push(...positions.slice(edge, edge + 3));
    weigh(liningY);
    if (i < segments) indices.push(lining, lining + 1 + i, lining + 2 + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeWavy(geometry: THREE.BufferGeometry, scale: number = 0.005): void {
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    if (Math.abs(x) < 0.001 && Math.abs(z) < 0.001) continue;
    const angle = Math.atan2(z, x);
    const wave = Math.sin(angle * 14 + y * 45) * scale + Math.sin(angle * 9 - y * 25) * scale * 0.6;
    positions.setX(i, x + Math.cos(angle) * wave);
    positions.setZ(i, z + Math.sin(angle) * wave);
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
}
