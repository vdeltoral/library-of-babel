/*
  The librarian: a paper puppet in one upright plane. Hat, head and coat are one
  drawing that sways; legs and arms are drawings bent along a curve.
*/

import * as THREE from "three";
import {
  APOTHEM,
  art,
  HALL_HALF,
  HALL_LENGTH,
  PITCH,
  Side,
  STAIR_X,
  uvOf,
} from "../layout";
import { GLASS, HALL_HEIGHT } from "./hall";
import { inkMaterial, shared } from "./ink";

type Part = keyof typeof art.librarian.rects;
type P = [number, number];
export type Point3 = { x: number; y: number; z: number };

/** Something else in the picture that is drawn with the librarian's parts. */
export type Sprite = {
  part: Part;
  at: Point3;
  /** Metres. */
  height: number;
  angle?: number;
  mirror?: number;
  /** The point of the drawing that is at `at`, from 0 to 1. */
  pin?: P;
};

const PIXEL = 0.00287;
const SCALE: Partial<Record<Part, number>> = {
  leg: 0.74,
  shoeFront: 0.6,
  shoeSide: 0.574,
  arm: 0.57,
  fist: 0.57,
  lantern: 0.5,
  book: 0.6,
  hook: 0.46,
  armful4: 0.78,
  armful7: 0.8,
};
const SEGMENTS = 10;
const BODY_ROWS = 18;
const MAX_QUADS = 16 * SEGMENTS + BODY_ROWS + 60;
/** Height of the hand that holds a rope. */
const GRIP = 1.74;
const HEM = 0.26;
const BODY_HEIGHT = 1.665;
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

/** The figure behind the glass: moved along the line of sight onto it. */
const reflectedVertex = String.raw`
  in vec2 aUv;
  in float aGlow;
  uniform vec3 uAt;     // where the reflection seems to stand
  uniform vec4 uGlass;  // z of the glass, x of its cell, side, shown
  uniform float uSlope;
  out vec2 vUv;
  flat out float vGlow;
  out vec2 vPane;
  out vec3 vReal;

  void main() {
    vec3 at = uAt + uRight * position.x + vec3(0.0, position.y * uStretch, 0.0)
            + uToward * position.z;
    vReal = vec3(at.xy, 2.0 * uGlass.x - at.z);
    vec3 sight = vec3(uToward.x * uSlope, 1.0, uToward.z * uSlope);
    at += sight * (uGlass.x - at.z) / sight.z;
    place(at, uGlass.z);
    if (uGlass.w < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    // the figure's own layers keep their order
    gl_Position.z -= position.z * 0.0004;
    vPane = vec2((at.x - uGlass.y - ${APOTHEM.toFixed(
      2
    )}) / ${HALL_LENGTH.toFixed(2)}, at.y / ${HALL_HEIGHT.toFixed(3)});
    vUv = aUv;
    vGlow = aGlow;
    vShade = 1.0;
    vStroke = position.xy;
  }
`;

const reflectedMask = String.raw`
  uniform sampler2D tWalls;
  uniform vec4 uGlass;
  uniform vec4 uPane;
  uniform vec4 uWall;
  in vec2 vPane;
  in vec3 vReal;

  void throughGlass() {
    vec2 p = vPane;
    if (uGlass.x > 0.0) p.x = 1.0 - p.x;
    if (any(lessThan(p, uPane.xy)) || any(greaterThan(p, uPane.zw))) discard;
    if (texture(tWalls, mix(uWall.xy, uWall.zw, p)).a > 0.5) discard;
    gShift = vReal - vWorld;
  }
`;

const fragmentOf = (reflected: boolean) => String.raw`
  uniform sampler2D tParts;
  in vec2 vUv;
  flat in float vGlow;
  ${reflected ? reflectedMask : ""}

  // twisted hemp, one turn every six centimetres
  void rope() {
    float turn = fract(vUv.y / 0.06 + vUv.x * 0.9);
    vec3 albedo = vec3(0.74, 0.58, 0.36) * mix(0.35, 1.0, smoothstep(0.0, 0.3, turn));
    albedo *= smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
    outColor = finish(ink(albedo, 1.0, 0.3, 0.5), 1.0);
  }

  void main() {
    ${reflected ? "throughGlass();" : ""}
    if (vGlow > 1.5) {
      rope();
      return;
    }
    vec4 drawn = texture(tParts, vUv);
    if (drawn.a < 0.04) discard;
    vec3 albedo = drawn.rgb / drawn.a;
    float own = 0.3;
    if (vGlow > 0.5)
      own = max(own, smoothstep(0.62, 0.85, albedo.r) * smoothstep(0.5, 0.7, albedo.g) * 1.3);
    vec3 color = ink(albedo, 1.0, own, 0.5);
    ${
      reflected
        ? "color = color * vec3(0.76, 0.84, 0.86) + vec3(0.03, 0.04, 0.045);"
        : ""
    }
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

/**
 * With "cast" a hook circles over the head, with "hang" the hand holds the rope,
 * "hop" is the way from the rope to the floor, "throw" swings the arm over the
 * railing, and "warm" holds the hands to a fire.
 */
export type Mood = "warm" | "walk" | "fall" | "cast" | "hang" | "hop" | "throw";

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
  /** 0 to 1 through the movement of a mood. */
  act = 0;
  /** How many books are in the free arm. */
  carrying = 0;
  /** In the hand of the arm that throws. */
  toss: "book" | "hook" | null = null;
  /** Drawn in the same picture: a book in the air, the hook. */
  sprites: Sprite[] = [];
  /** Where the rope from the hand goes. */
  rope: Point3 | null = null;
  /** A rope that nobody holds, from its lower end to its upper one. */
  loose: [Point3, Point3] | null = null;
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
  /** The figure on the rope swings around its hand. */
  private sway = 0;
  private readonly hat = new Spring(0, 90, 6);
  private readonly hem = new Spring(0, 70, 7);
  private readonly swing = new Spring(0, 60, 3.2);
  private readonly squash = new Spring(1, 300, 13);
  private pace = 0;
  private time = 0;

  private readonly glass = {
    uGlass: { value: new THREE.Vector4() },
    uPane: { value: new THREE.Vector4() },
    uWall: { value: new THREE.Vector4() },
  };

  /** With the drawing of the walls it is a reflection in their mirrors. */
  constructor(parts: THREE.Texture, private readonly walls?: THREE.Texture) {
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
        vertex: walls ? reflectedVertex : vertex,
        fragment: fragmentOf(!!walls),
        uniforms: {
          tParts: { value: parts },
          uAt,
          ...(walls && { ...this.glass, tWalls: { value: walls } }),
        },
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
    this.meshes = walls ? [puppet] : [puppet, shadow];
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
    this.swing.value *= 0.15;
    this.swing.velocity = 0;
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
    const half = (w * (SCALE[part] ?? 1) * PIXEL) / 2;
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
        x * mirror * wide * this.turn + this.sway * (y - GRIP),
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
    const scale = (SCALE[part] ?? 1) * PIXEL;
    const w = pw * scale;
    const h = ph * scale;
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

  /** The books in the arm. */
  private hug([x, y]: P, angle: number, layer: number): void {
    const n = this.carrying;
    const part = n > 5 ? "armful7" : n > 1 ? "armful4" : "book";
    this.pin(part, layer, [x, y], [0.5, 0.5], angle);
  }

  /** Hat, head and coat, from the tip to the hem. */
  private body(
    part: "bodyFront" | "bodySide" | "bodyBack",
    layer: number,
    [top, bottom]: P,
    {
      lean,
      hat,
      hem,
      flare,
    }: { lean: number; hat: number; hem: number; flare: number }
  ): void {
    const rect = art.librarian.rects[part];
    const [u0, v0, u1, v1] = uvOf(rect, art.librarian.size);
    const half = ((BODY_HEIGHT / rect[3]) * rect[2]) / 2;
    const row = (s: number): [P, P] => {
      const tip = Math.max(0, 1 - s / 0.24);
      const skirt = Math.max(0, (s - 0.55) / 0.45);
      const x = lean * (1 - s) + hat * tip * tip + hem * skirt * skirt;
      const w = half * (1 + (flare - 1) * skirt);
      const y = lerp(top, bottom, s);
      return [
        [x - w, y],
        [x + w, y],
      ];
    };
    let above = row(0);
    for (let i = 0; i < BODY_ROWS; i++) {
      const s = (i + 1) / BODY_ROWS;
      const below = row(s);
      this.quad(
        [below[0], below[1], above[1], above[0]],
        [u0, lerp(v1, v0, s), u1, lerp(v1, v0, i / BODY_ROWS)],
        layer,
        0,
        this.mirror
      );
      above = below;
    }
  }

  /** A quad at any place in the world, as a flat drawing facing the viewer. */
  private put(corners: P[], uvs: P[], depth: number, glow: number): void {
    if (this.quads >= MAX_QUADS) return;
    const base = this.quads++ * 4;
    corners.forEach(([x, y], i) => {
      this.position.setXYZ(base + i, x, y, depth);
      this.uv.setXY(base + i, ...uvs[i]);
      this.glow.setX(base + i, glow);
    });
  }

  /** A place in the world as x and y in this picture, and how near it is. */
  private flat({ x, y, z }: Point3): [number, number, number] {
    const right = shared.uRight.value;
    const toward = shared.uToward.value;
    const dx = x - this.at.x;
    const dz = z - this.at.z;
    return [
      dx * right.x + dz * right.z,
      (y - this.at.y) / shared.uStretch.value,
      dx * toward.x + dz * toward.z,
    ];
  }

  private drawSprite(sprite: Sprite): void {
    const { part, height, angle = 0, mirror = 1, pin = [0.5, 0.5] } = sprite;
    const [cx, cy, depth] = this.flat(sprite.at);
    const [, , pw, ph] = art.librarian.rects[part];
    const w = (height * pw) / ph;
    const s = Math.sin(angle);
    const c = Math.cos(angle);
    const [u0, v0, u1, v1] = uvOf(
      art.librarian.rects[part],
      art.librarian.size
    );
    const unit: P[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    this.put(
      unit.map(([u, v]) => {
        const px = (u - pin[0]) * w * mirror;
        const py = (v - pin[1]) * height;
        return [cx + px * c - py * s, cy + px * s + py * c];
      }),
      unit.map(([u, v]) => [u ? u1 : u0, v ? v1 : v0]),
      depth,
      0
    );
  }

  private drawRope(from: P, to: Point3): void {
    const [x, y, depth] = this.flat(to);
    this.cord(from, [x, y], Math.max(depth, 0) + 0.035);
  }

  private cord([x0, y0]: P, [x1, y1]: P, depth: number): void {
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (length < 0.02) return;
    const half = 0.024;
    const nx = ((y1 - y0) / length) * half;
    const ny = (-(x1 - x0) / length) * half;
    this.put(
      [
        [x0 - nx, y0 - ny],
        [x0 + nx, y0 + ny],
        [x1 + nx, y1 + ny],
        [x1 - nx, y1 - ny],
      ],
      [
        [0, 0],
        [1, 0],
        [1, length],
        [0, length],
      ],
      depth,
      2
    );
  }

  /** Follow the librarian as the mirror nearest to the viewer shows them. */
  reflect(of: Librarian, hasTallMirror: (column: number) => boolean): void {
    const { uGlass, uPane, uWall } = this.glass;
    const column = of.at.x < STAIR_X - PITCH / 2 ? -1 : 0;
    const x = of.at.x - column * PITCH - APOTHEM;
    const south = shared.uToward.value.z < 0;
    const shown =
      Math.abs(of.at.y) < 0.01 &&
      Math.abs(shared.uToward.value.z) > 0.2 &&
      Math.abs(of.at.z) < HALL_HALF &&
      x > -1 &&
      x < HALL_LENGTH + 1 &&
      (!south || hasTallMirror(column));
    // just in front of the glass, behind the frame
    const z = (HALL_HALF + 0.015) * (south ? 1 : -1);
    uGlass.value.set(
      z,
      column * PITCH,
      south ? Side.HallSouth : Side.HallNorth,
      shown ? 1 : 0
    );
    if (!shown) return;
    uPane.value.set(...(south ? GLASS.south : GLASS.north));
    const { rects, size } = art.walls;
    uWall.value.set(...uvOf(south ? rects.mirror : rects.hall, size));
    this.at.set(of.at.x, of.at.y, 2 * z - of.at.z);
    this.heading.x = of.heading.x;
    this.heading.z = -of.heading.z;
    for (const key of ["speed", "phase", "pace", "mood", "act"] as const)
      (this[key] as unknown) = of[key];
    this.carrying = of.carrying;
    this.toss = of.toss;
    this.update(1 / 60);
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
    if (["cast", "hang", "hop", "fall"].includes(this.mood)) {
      this.side = "front";
      this.mirror = 1;
    } else if (Math.abs(across) > bias) {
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
    for (const sprite of this.sprites) this.drawSprite(sprite);
    if (this.loose) {
      const [x, y] = this.flat(this.loose[0]);
      this.drawRope([x, y], this.loose[1]);
    }
    this.geometry.setDrawRange(0, this.quads * 6);
    for (const a of [this.position, this.uv, this.glow]) a.needsUpdate = true;
    this.groundUniform.value = this.ground;
  }

  private draw(dt: number): void {
    const { pace, phase, time, side } = this;
    const hanging = this.mood === "hang";
    const falling = this.mood === "fall";
    // both feet are off the floor
    const flying = falling || hanging || this.mood === "hop";
    this.sway +=
      ((hanging ? 0.09 * Math.sin(time * 3.1) : 0) - this.sway) *
      Math.min(1, dt * 6);
    const throwing = this.mood === "throw" ? this.act : 0;
    const reach = Math.sin(Math.min(1, throwing * 1.6) * Math.PI);
    const sideways = side === "side";
    const back = side === "back";
    const step = Math.sin(phase);
    const breath = Math.sin(time * 1.9) * (1 - pace);
    const bob = Math.abs(step) * 0.04 * pace + breath * 0.006;
    const lean = sideways ? 0.05 + 0.07 * pace + 0.1 * reach : 0;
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
      if (flying) {
        const kick = Math.sin(time * (hanging ? 5 : 9) + leg * 2.4);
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
      if (sideways || flying)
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

    this.body(
      sideways ? "bodySide" : back ? "bodyBack" : "bodyFront",
      4,
      [
        HEM + BODY_HEIGHT + bob + (falling ? 0.04 : 0),
        HEM + bob * 0.5 + (falling ? 0.08 : 0),
      ],
      {
        lean: sideways ? lean : roll,
        hat,
        hem,
        flare: falling ? 1.2 + Math.sin(time * 14) * 0.05 : 1 + pace * 0.05,
      }
    );

    // the arm with the lantern
    const shoulderY = 1.09 + bob;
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
      shoulder = [hold * 0.115, shoulderY];
      elbow = [hold * 0.33, 0.86 + bob];
      hand = [hold * 0.36, 0.66 + bob + step * 0.02 * pace];
      if (back) layer = 3.4;
    }
    if (this.mood === "warm") return this.warm(shoulderY, lean, bob, hold);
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
    if (this.walls) return this.freeArm(shoulderY, lean, bob, hold);
    const lx = (grip[0] + Math.sin(swing) * 0.24) * this.mirror * this.turn;
    const ly =
      (grip[1] - Math.cos(swing) * 0.24) * tall * shared.uStretch.value;
    shared.uFeet.value.copy(this.at);
    shared.uLantern.value.set(
      this.at.x + right.x * lx + toward.x * 0.25,
      this.at.y + ly,
      this.at.z + right.z * lx + toward.z * 0.25,
      1 + 0.05 * Math.sin(time * 9.1) + 0.04 * Math.sin(time * 14.3 + 1)
    );

    this.freeArm(shoulderY, lean, bob, hold);
  }

  /**
   * The lantern and the books go to the floor, then both hands to the fire.
   * `act` is 0 to 1 on the way down, and up to 2 on the way to the fire.
   */
  private warm(
    shoulderY: number,
    lean: number,
    bob: number,
    hold: 1 | -1
  ): void {
    const { time } = this;
    const sideways = this.side === "side";
    const back = this.side === "back";
    const ease = (t: number) => t * t * (3 - 2 * t);
    const down = ease(Math.min(1, this.act));
    const out = ease(Math.max(0, this.act - 1));
    // the hands rub, then open to the fire again
    const rub = Math.max(0, Math.sin(time * 1.5)) * Math.sin(time * 13) * out;
    for (const arm of [hold, -hold]) {
      const lamp = arm === hold;
      const s: P = [sideways ? lean * 0.7 : arm * 0.115, shoulderY];
      const floor: P = sideways
        ? [lamp ? 0.5 : -0.42, 0.42]
        : [arm * 0.5, 0.42];
      const held: P = sideways
        ? [lean + (lamp ? 0.35 : 0.17), 0.8]
        : [arm * (lamp ? 0.36 : 0.2), lamp ? 0.66 : 0.76];
      const fire: P = sideways
        ? [lean + 0.42, 1 + (lamp ? 0.05 : -0.03) + rub * 0.03]
        : [arm * (back ? 0.36 : 0.13) + rub * 0.02, 0.98 + rub * 0.025 * arm];
      const mix = (a: P, b: P, t: number): P => [
        lerp(a[0], b[0], t),
        lerp(a[1], b[1], t),
      ];
      const hand = mix(mix(held, floor, down), fire, out);
      const elbow = mix(
        [(s[0] + hand[0]) / 2 + (sideways ? -0.06 : arm * 0.1), 0.8],
        sideways ? [lean + 0.1, 0.78] : [arm * 0.36, 0.8],
        out
      );
      const layer = back ? 3.4 : sideways && !lamp ? 3.2 : 7;
      const put = out > 0 || down >= 1;
      this.strip("arm", layer, s, [elbow[0], elbow[1] + bob], hand);
      const at: P = put ? floor : hand;
      if (lamp)
        this.pin("lantern", back ? 8 : 7.6, [at[0], at[1]], [0.5, 0.955], 0);
      else if (this.carrying)
        this.hug([at[0], at[1] - (put ? 0.16 : 0)], 0, back ? 8 : 7.2);
      if (lamp && !this.walls) {
        const right = shared.uRight.value;
        const x = at[0] * this.mirror * this.turn;
        shared.uFeet.value.copy(this.at);
        shared.uLantern.value.set(
          this.at.x + right.x * x,
          this.at.y + at[1],
          this.at.z + right.z * x,
          1 + 0.05 * Math.sin(time * 9.1)
        );
      }
    }
  }

  /** The other arm swings with the legs, unless there is something to hold. */
  private freeArm(
    shoulderY: number,
    lean: number,
    bob: number,
    hold: 1 | -1
  ): void {
    const { pace, phase, time, side, mood } = this;
    const sideways = side === "side";
    const back = side === "back";
    if (mood === "hang" || mood === "cast") {
      const hand: P = [-hold * 0.27, GRIP];
      const elbow: P = [-hold * 0.36, 1.4];
      this.strip("arm", 6, [-hold * 0.12, shoulderY], elbow, hand);
      if (this.toss === "hook") {
        // twice around over the head
        const a = this.act * 4 * Math.PI - 0.6;
        const at: P = [
          hand[0] + 0.5 * Math.cos(a),
          hand[1] + 0.3 + 0.13 * Math.sin(a),
        ];
        this.cord(hand, at, 0.05);
        const along = Math.atan2(at[1] - hand[1], at[0] - hand[0]);
        this.pin("hook", 8, at, [0.5, 0.06], along - Math.PI / 2);
      } else if (this.rope) {
        this.drawRope(hand, this.rope);
        this.cord([hand[0], hand[1] - 0.5], hand, 0.03);
      }
      return;
    }
    if (mood === "throw" && this.act < 0.75) {
      // back, then forward over the railing
      const t = this.act / 0.75;
      const swing =
        t < 0.45 ? (-0.5 * t) / 0.45 : -0.5 + (1.9 * (t - 0.45)) / 0.55;
      const s: P = [sideways ? lean * 0.7 : -hold * 0.13, shoulderY];
      const dir = sideways ? 1 : -hold;
      const hand: P = [
        s[0] + dir * Math.sin(swing) * 0.56,
        s[1] - Math.cos(swing) * 0.5 + 0.1,
      ];
      this.strip(
        "arm",
        7.4,
        s,
        [(s[0] + hand[0]) / 2 - dir * 0.04, (s[1] + hand[1]) / 2 - 0.08],
        hand
      );
      if (this.toss === "book") this.hug(hand, swing * dir, 7.8);
      return;
    }
    if (this.carrying && mood !== "fall") {
      const s: P = [sideways ? lean * 0.7 : -hold * 0.12, shoulderY];
      const many = this.carrying > 1;
      if (sideways) {
        this.hug([lean + (many ? 0.2 : 0.17), 0.93 + bob], -0.08, 5);
        this.strip(
          "arm",
          5.6,
          s,
          [lean - 0.13, 0.78 + bob],
          [lean + 0.19, 0.74 + bob]
        );
      } else {
        // held to the chest; from behind, it shows beside the coat
        const x = -hold * (back ? (many ? 0.24 : 0.26) : many ? 0.13 : 0.17);
        this.hug([x, 0.93 + bob], -hold * 0.06, back ? 2.6 : 6);
        this.strip(
          "arm",
          back ? 6 : 6.5,
          s,
          [-hold * 0.34, 0.8 + bob],
          [-hold * (back ? 0.27 : 0.1), 0.76 + bob]
        );
      }
      return;
    }
    if (mood === "fall") {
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
        [-hold * 0.12, shoulderY],
        [-hold * 0.25, 0.78 + bob],
        [-hold * (0.24 + Math.abs(s)), 0.44 + bob + s],
        { mirror: this.mirror }
      );
    }
  }
}
