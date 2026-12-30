/*
  The librarian: a paper puppet in one upright plane. Each part is a drawing
  bent along a curve, so that legs, coat, arms and hat move like cloth.
*/

import * as THREE from "three";
import { art, uvOf } from "../layout";
import { inkMaterial, shared } from "./ink";

type Part = keyof typeof art.librarian.rects;
type P = [number, number];

const PIXEL = 0.00287;
const SCALE: Record<Part, number> = {
  coatFront: 0.68,
  coatSide: 0.68,
  coatBack: 0.68,
  headFront: 0.745,
  headSide: 0.686,
  headBack: 0.71,
  leg: 0.74,
  shoeFront: 0.6,
  shoeSide: 0.574,
  arm: 0.57,
  fist: 0.57,
  lantern: 0.5,
};
const SEGMENTS = 10;
const MAX_QUADS = 14 * SEGMENTS;
const LAYER = 0.006;

const vertex = String.raw`
  in vec2 aUv;
  in float aGlow;
  uniform vec3 uAt;
  out vec2 vUv;
  flat out float vGlow;

  void main() {
    place(uAt + uRight * position.x + vec3(0.0, position.y * uStretch, 0.0)
          + uToward * position.z, -1.0);
    vUv = aUv;
    vGlow = aGlow;
    vShade = 1.0;
    vStroke = position.xy;
  }
`;

const fragment = String.raw`
  uniform sampler2D tParts;
  in vec2 vUv;
  flat in float vGlow;

  void main() {
    vec4 drawn = texture(tParts, vUv);
    if (drawn.a < 0.04) discard;
    vec3 albedo = drawn.rgb / drawn.a;
    float own = 0.3;
    if (vGlow > 0.5)
      own = max(own, smoothstep(0.62, 0.85, albedo.r) * smoothstep(0.5, 0.7, albedo.g) * 1.3);
    vec3 color = ink(albedo, 1.0, own, 0.5);
    outColor = finish(color, cutout(drawn.a));
  }
`;

const shadowVertex = String.raw`
  uniform vec3 uAt;
  uniform float uGround;
  out vec2 vDisc;
  void main() {
    vDisc = position.xy;
    float r = 0.36 / (1.0 + (uAt.y - uGround) * 0.8);
    place(vec3(uAt.x, uGround + 0.016, uAt.z) + vec3(vDisc.x * r, 0.0, vDisc.y * r), -1.0);
    vShade = 1.0;
    vStroke = vDisc;
  }
`;

const shadowFragment = String.raw`
  in vec2 vDisc;
  uniform float uGround;
  uniform vec3 uAt;
  void main() {
    float d = length(vDisc) + (texture(uNoise, vWorld.xz * 0.4).b - 0.5) * 0.25;
    float height = clamp(1.0 - (uAt.y - uGround) * 0.5, 0.0, 1.0);
    outColor = vec4(0.0, 0.0, 0.0, 0.66 * smoothstep(1.0, 0.4, d) * height);
  }
`;

export type Mood = "walk" | "fall" | "read";

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A value that follows another one with some swing. */
class Spring {
  velocity = 0;
  constructor(
    public value: number,
    private readonly stiffness: number,
    private readonly damping: number
  ) {}
  follow(goal: number, seconds: number): number {
    this.velocity += (goal - this.value) * this.stiffness * seconds;
    this.velocity *= Math.exp(-this.damping * seconds);
    this.value += this.velocity * seconds;
    return this.value;
  }
}

export class Librarian {
  readonly meshes: THREE.Mesh[];
  readonly at = new THREE.Vector3(0, 0, 3.3);
  /** Height of the floor under the feet, for the shadow. */
  ground = 0;
  mood: Mood = "walk";
  /** Metres per second. */
  speed = 0;
  /** Horizontal unit vector. */
  readonly heading = { x: 0, z: 1 };
  /** Steps taken, for the sound of them. */
  onStep: () => void = () => undefined;

  private readonly position: THREE.BufferAttribute;
  private readonly uv: THREE.BufferAttribute;
  private readonly glow: THREE.BufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly groundUniform = { value: 0 };
  private quads = 0;

  private phase = 0;
  private side: "front" | "side" | "back" = "front";
  private mirror = 1;
  private turn = 1;
  private readonly hat = new Spring(0, 90, 6);
  private readonly hem = new Spring(0, 70, 7);
  private readonly swing = new Spring(0, 60, 3.2);
  private readonly squash = new Spring(1, 300, 13);
  private pace = 0;
  private time = 0;

  constructor(parts: THREE.Texture) {
    const { geometry } = this;
    const add = (name: string, size: number) => {
      const attribute = new THREE.BufferAttribute(
        new Float32Array(MAX_QUADS * 4 * size),
        size
      );
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      return attribute;
    };
    this.position = add("position", 3);
    this.uv = add("aUv", 2);
    this.glow = add("aGlow", 1);
    const index: number[] = [];
    for (let i = 0; i < MAX_QUADS; i++) {
      const k = i * 4;
      index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    geometry.setIndex(index);
    const uAt = { value: this.at };
    const puppet = new THREE.Mesh(
      geometry,
      inkMaterial({
        vertex,
        fragment,
        uniforms: { tParts: { value: parts }, uAt },
        cutout: true,
        side: THREE.DoubleSide,
      })
    );

    const disc = new THREE.InstancedBufferGeometry();
    disc.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
        3
      )
    );
    disc.setIndex([0, 1, 2, 0, 2, 3]);
    const shadow = new THREE.Mesh(
      disc,
      inkMaterial({
        vertex: shadowVertex,
        fragment: shadowFragment,
        uniforms: { uAt, uGround: this.groundUniform },
        blend: "darken",
        side: THREE.DoubleSide,
      })
    );
    shadow.renderOrder = 1;
    this.meshes = [puppet, shadow];
    for (const mesh of this.meshes) mesh.frustumCulled = false;
  }

  /** The light of the cell the librarian is in. */
  light(cell: number[], lamps: number[]): void {
    for (const mesh of this.meshes) {
      const geometry = mesh.geometry as THREE.InstancedBufferGeometry;
      const set = (name: string, data: number[]) => {
        const old = geometry.getAttribute(name);
        if (old) {
          (old as THREE.InstancedBufferAttribute).set(data);
          old.needsUpdate = true;
        } else
          geometry.setAttribute(
            name,
            new THREE.InstancedBufferAttribute(
              new Float32Array(data),
              data.length
            )
          );
      };
      set("iCell", cell);
      set("iLamps", lamps);
      geometry.instanceCount = 1;
    }
  }

  land(): void {
    this.squash.velocity = -9;
  }

  /** A strip of a drawing along a curve from its top to its bottom. */
  private strip(
    part: Part,
    layer: number,
    from: P,
    bend: P,
    to: P,
    { wide = [1, 1], mirror = this.mirror }: { wide?: P; mirror?: number } = {}
  ): void {
    const [, , w] = art.librarian.rects[part];
    const [u0, v0, u1, v1] = uvOf(
      art.librarian.rects[part],
      art.librarian.size
    );
    const half = (w * SCALE[part] * PIXEL) / 2;
    const at = (s: number) => {
      const r = 1 - s;
      const x = r * r * from[0] + 2 * r * s * bend[0] + s * s * to[0];
      const y = r * r * from[1] + 2 * r * s * bend[1] + s * s * to[1];
      let dx = r * (bend[0] - from[0]) + s * (to[0] - bend[0]);
      let dy = r * (bend[1] - from[1]) + s * (to[1] - bend[1]);
      const d = Math.hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
      const h = half * lerp(wide[0], wide[1], s);
      // the drawing's right side is counterclockwise from its way down
      return [
        [x + dy * h, y - dx * h],
        [x - dy * h, y + dx * h],
      ];
    };
    let above = at(0);
    for (let i = 0; i < SEGMENTS; i++) {
      const s1 = i / SEGMENTS;
      const s2 = (i + 1) / SEGMENTS;
      const below = at(s2);
      this.quad(
        [below[0], below[1], above[1], above[0]] as [P, P, P, P],
        [u0, lerp(v1, v0, s2), u1, lerp(v1, v0, s1)],
        layer,
        part === "lantern" ? 1 : 0,
        mirror
      );
      above = below;
    }
  }

  private quad(
    corners: [P, P, P, P],
    [u0, v0, u1, v1]: number[],
    layer: number,
    glow: number,
    mirror: number
  ): void {
    if (this.quads >= MAX_QUADS) return;
    const base = this.quads++ * 4;
    const uvs = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    const tall = this.squash.value;
    const wide = 1 / Math.sqrt(tall);
    corners.forEach(([x, y], i) => {
      this.position.setXYZ(
        base + i,
        x * mirror * wide * this.turn,
        y * tall,
        layer * LAYER
      );
      this.uv.setXY(base + i, ...(uvs[i] as P));
      this.glow.setX(base + i, glow);
    });
  }

  /** A part turned around a point of its drawing, given from 0 to 1. */
  private pin(
    part: Part,
    layer: number,
    [x, y]: P,
    [ax, ay]: P,
    angle: number,
    mirror = this.mirror
  ): void {
    const [, , pw, ph] = art.librarian.rects[part];
    const w = pw * SCALE[part] * PIXEL;
    const h = ph * SCALE[part] * PIXEL;
    const s = Math.sin(angle);
    const c = Math.cos(angle);
    const corners = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ].map(([u, v]) => {
      const px = (u - ax) * w;
      const py = (v - ay) * h;
      return [x + px * c - py * s, y + px * s + py * c];
    });
    this.quad(
      corners as [P, P, P, P],
      uvOf(art.librarian.rects[part], art.librarian.size),
      layer,
      part === "lantern" ? 1 : 0,
      mirror
    );
  }

  update(seconds: number): void {
    const dt = Math.min(seconds, 0.05);
    this.time += dt;
    const right = shared.uRight.value;
    const toward = shared.uToward.value;
    const across = this.heading.x * right.x + this.heading.z * right.z;
    const near = this.heading.x * toward.x + this.heading.z * toward.z;

    // keep the view that is shown until another one clearly fits better
    const bias = this.side === "side" ? 0.36 : 0.62;
    const old = `${this.side}${this.mirror}`;
    if (Math.abs(across) > bias) {
      this.side = "side";
      this.mirror = Math.sign(across);
    } else {
      this.side = near >= 0 ? "front" : "back";
      this.mirror = 1;
    }
    // a paper figure turns by getting thin
    if (`${this.side}${this.mirror}` !== old) this.turn = 0.25;
    this.turn = Math.min(1, this.turn + dt * 7);

    this.pace +=
      (Math.min(1, this.speed / 2.4) - this.pace) * (1 - Math.exp(-dt * 12));
    const before = Math.floor(this.phase / Math.PI);
    this.phase += this.speed * dt * 4.3;
    if (this.pace > 0.3 && Math.floor(this.phase / Math.PI) !== before)
      this.onStep();
    if (this.speed < 0.05) {
      // stop with both feet on the floor
      const rest = Math.round(this.phase / Math.PI) * Math.PI;
      this.phase += (rest - this.phase) * (1 - Math.exp(-dt * 9));
    }
    this.squash.follow(1, dt);

    this.quads = 0;
    this.draw(dt);
    this.geometry.setDrawRange(0, this.quads * 6);
    for (const a of [this.position, this.uv, this.glow]) a.needsUpdate = true;
    this.groundUniform.value = this.ground;
  }

  private draw(dt: number): void {
    const { pace, phase, time, side } = this;
    const falling = this.mood === "fall";
    const sideways = side === "side";
    const back = side === "back";
    const step = Math.sin(phase);
    const breath = Math.sin(time * 1.9) * (1 - pace);
    const bob = Math.abs(step) * 0.04 * pace + breath * 0.006;
    const lean = sideways ? 0.05 + 0.07 * pace : 0;
    const roll = sideways ? 0 : Math.sin(phase) * 0.035 * pace;

    const hat = this.hat.follow(
      falling
        ? 0
        : sideways
        ? -0.1 * pace
        : roll * 2.2 + Math.sin(time * 0.8) * 0.012,
      dt
    );
    const hem = this.hem.follow(
      falling ? 0 : sideways ? -0.09 * pace : -roll * 1.6,
      dt
    );

    // legs
    const hip: P = [0, 0.46 + bob];
    for (const leg of [0, 1]) {
      const a = phase + leg * Math.PI;
      const layer = leg === 0 ? 2 : 1;
      let foot: P;
      let knee: P;
      let tilt = 0;
      const apart = leg === 0 ? -1 : 1;
      if (falling) {
        const kick = Math.sin(time * 9 + leg * 2.4);
        foot = [apart * 0.13 + kick * 0.06, -0.02 + kick * 0.05];
        knee = [apart * 0.16, 0.2];
        tilt = kick * 0.5;
      } else if (sideways) {
        const lift = Math.max(0, Math.sin(a)) * 0.14 * pace;
        foot = [
          Math.cos(a) * 0.2 * pace + (1 - pace) * apart * 0.05,
          0.05 + lift,
        ];
        knee = [foot[0] * 0.4 + 0.07 * pace, 0.27 + lift * 0.6];
        tilt = (-Math.sin(a) * 0.45 + Math.max(0, Math.cos(a)) * 0.25) * pace;
      } else {
        const lift = Math.max(0, Math.sin(a)) * 0.13 * pace;
        foot = [apart * 0.1, 0.05 + lift];
        knee = [apart * (0.1 + lift * 0.3), 0.26 + lift * 0.6];
      }
      const from: P = [hip[0] + apart * (sideways ? 0.02 : 0.085), hip[1]];
      this.strip("leg", layer, from, knee, [foot[0], foot[1] + 0.035]);
      if (sideways || falling)
        this.pin(
          "shoeSide",
          layer + 0.3,
          sideways ? foot : [foot[0] * apart, foot[1]],
          [0.24, 0.42],
          tilt,
          sideways ? this.mirror : apart
        );
      else
        this.pin(
          "shoeSide",
          layer + 0.3,
          [foot[0] * apart, foot[1]],
          [0.24, 0.42],
          back ? 0.12 : -0.04,
          apart
        );
    }

    // coat, from the collar down to the hem
    const flare = falling ? 1.22 + Math.sin(time * 14) * 0.05 : 1 + pace * 0.05;
    const collar: P = [lean, 1.27 + bob];
    const bottom: P = [hem, 0.26 + bob * 0.6 + (falling ? 0.1 : 0)];
    const waist: P = [
      lean * 0.2 + hem * 0.05 - (sideways ? 0.03 : 0),
      0.78 + bob,
    ];
    this.strip(
      sideways ? "coatSide" : back ? "coatBack" : "coatFront",
      4,
      collar,
      waist,
      bottom,
      { wide: [1, flare] }
    );

    // head and hat, from the tip down to the neck
    const headPart = sideways ? "headSide" : back ? "headBack" : "headFront";
    const nod = sideways ? Math.sin(phase * 2) * 0.012 * pace : 0;
    const neckX = sideways ? lean + 0.045 : roll * 0.5;
    const neck: P = [neckX, 1.1 + bob + nod];
    const rise = falling ? 0.06 : 0;
    const tip: P = [neckX + hat + lean * 0.4, 1.94 + bob + nod + rise];
    const brow: P = [neckX + hat * 0.15 + lean * 0.2, 1.5 + bob + nod];
    this.strip(headPart, back ? 5 : 3, tip, brow, neck);

    // the arm with the lantern
    const shoulderY = 1.05 + bob;
    const hold: 1 | -1 = back ? 1 : -1;
    let shoulder: P;
    let elbow: P;
    let hand: P;
    let layer = 7;
    if (falling) {
      const wave = Math.sin(time * 11) * 0.05;
      shoulder = [sideways ? 0 : hold * 0.13, shoulderY];
      elbow = [shoulder[0] + (sideways ? 0.3 : hold * 0.28), 1.02];
      hand = [shoulder[0] + (sideways ? 0.42 : hold * 0.4) + wave, 1.46];
    } else if (sideways) {
      shoulder = [lean * 0.7 - 0.02, shoulderY];
      elbow = [lean + 0.03, 0.76 + bob];
      hand = [lean + 0.35, 0.8 + bob + Math.sin(phase * 2) * 0.012 * pace];
    } else {
      shoulder = [hold * 0.13, shoulderY];
      elbow = [hold * 0.33, 0.86 + bob];
      hand = [hold * 0.36, 0.66 + bob + step * 0.02 * pace];
      if (back) layer = 3.4;
    }
    this.strip("fist", layer, shoulder, elbow, hand);

    // it swings from the fist
    const drive = falling
      ? (sideways ? 1 : hold) * (2.5 + Math.sin(time * 8) * 0.35)
      : (sideways ? -0.22 * pace : roll * 3) +
        Math.sin(phase * 2) * 0.12 * pace;
    const swing = this.swing.follow(drive, dt);
    const grip: P = [hand[0], hand[1] + (falling ? 0 : 0.035)];
    this.pin("lantern", layer - 0.5, grip, [0.5, 0.955], swing);
    const right = shared.uRight.value;
    const toward = shared.uToward.value;
    const tall = this.squash.value;
    const lx = (grip[0] + Math.sin(swing) * 0.24) * this.mirror * this.turn;
    const ly =
      (grip[1] - Math.cos(swing) * 0.24) * tall * shared.uStretch.value;
    shared.uLantern.value.set(
      this.at.x + right.x * lx + toward.x * 0.25,
      this.at.y + ly,
      this.at.z + right.z * lx + toward.z * 0.25,
      1 + 0.05 * Math.sin(time * 9.1) + 0.04 * Math.sin(time * 14.3 + 1)
    );

    // the other arm swings with the legs
    if (falling) {
      const wave = Math.sin(time * 10 + 2) * 0.07;
      const s: P = [sideways ? 0 : -hold * 0.13, shoulderY];
      this.strip(
        "arm",
        3.2,
        s,
        [s[0] - hold * 0.28, 1.1],
        [s[0] - hold * 0.32 + wave, 1.5]
      );
    } else if (sideways) {
      const s = -Math.cos(phase) * 0.17 * pace;
      this.strip(
        "arm",
        3.2,
        [lean * 0.7, shoulderY],
        [lean - 0.06 + s * 0.4, 0.74 + bob],
        [lean - 0.03 + s, 0.44 + bob + Math.abs(s) * 0.25]
      );
    } else {
      const s = Math.sin(phase + Math.PI) * 0.05 * pace;
      this.strip(
        "arm",
        back ? 6 : 6.5,
        [-hold * 0.14, shoulderY],
        [-hold * 0.25, 0.78 + bob],
        [-hold * (0.24 + Math.abs(s)), 0.44 + bob + s],
        { mirror: this.mirror }
      );
    }
  }
}
