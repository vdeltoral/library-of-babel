/*
  A raven that visits now and then. It comes down the shaft, sits on the railing
  and looks around. When the librarian is close it crows and leaves for another
  floor.
*/

import {
  art,
  FLOOR_HEIGHT,
  hexCorner,
  PITCH,
  SHAFT_RADIUS,
  Vec2,
} from "./layout";
import { shared } from "./render/ink";
import type { Sprite } from "./render/librarian";
import { Sound } from "./sound";

const NEAR = 2.1;
const RAIL = 0.5;
/** Pixels of the drawings for each metre. */
const PIXELS = 300;
/** Rooms and minutes until the next visit: at least, and at most. */
const FIRST = { rooms: [10, 18], minutes: [4, 8] };
const LATER = { rooms: [18, 30], minutes: [8, 13] };

type Part =
  | "raven0"
  | "raven1"
  | "raven2"
  | "raven3"
  | "raven4"
  | "raven5"
  | "raven6"
  | "raven7";
const LOOK: Part[] = ["raven0", "raven1"];
const CROW: Part = "raven2";
const CROUCH: Part = "raven3";
const WINGS: Part[] = ["raven4", "raven5", "raven6", "raven7"];

/** The claws of a bird that sits, and the middle of one that flies. */
const PINS: Record<Part, [number, number]> = {
  raven0: [0.52, 0.055],
  raven1: [0.55, 0.055],
  raven2: [0.44, 0.05],
  raven3: [0.48, 0.055],
  raven4: [0.515, 0.257],
  raven5: [0.52, 0.38],
  raven6: [0.53, 0.7],
  raven7: [0.515, 0.315],
};

type P3 = [number, number, number];
type State = "away" | "comes" | "sits" | "crows" | "leaves";

const between = ([a, b]: number[]) => a + (b - a) * Math.random();

/** A point on a curve that is pulled towards its two middle points. */
const curve = (points: P3[], t: number): P3 => {
  const s = 1 - t;
  const w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  return [0, 1, 2].map((k) =>
    points.reduce((sum, p, i) => sum + p[k] * w[i], 0)
  ) as P3;
};

export type Around = {
  /** The librarian, in metres from the middle of the room. */
  at: { x: number; y: number; z: number };
  column: number;
  floor: number;
  /** The librarian walks, or looks at books. */
  quiet: boolean;
};

export class Raven {
  state: State = "away";
  /** Seconds and rooms until the next visit. */
  due = between(FIRST.minutes) * 60;
  rooms = Math.round(between(FIRST.rooms));
  private t = 0;
  private column = 0;
  private floor = 0;
  private last = "";
  private at: P3 = [0, 0, 0];
  private perch: Vec2 = { x: 0, z: 0 };
  private way: P3[] = [];
  private facing = 1;
  private look = 0;
  private glance = 0;
  private stay = 0;
  private beat = 0;
  private wing = 0;

  constructor(private readonly sound: Sound) {}

  /** Move, and add what there is to see. */
  update(dt: number, around: Around, sprites: Sprite[]): void {
    const { at, column, floor, quiet } = around;
    const room = `${column},${floor}`;
    if (room !== this.last) this.rooms--;
    this.last = room;

    if (this.state === "away") {
      if (quiet) this.due -= dt;
      const inRoom = Math.abs(at.x) < 4 && Math.abs(at.y) < 0.1;
      if (quiet && inRoom && (this.due < 0 || this.rooms < 0))
        this.come(around);
      return;
    }
    // left behind in another room
    const dx = (this.column - column) * PITCH;
    const dy = (this.floor - floor) * FLOOR_HEIGHT;
    if (Math.abs(dx) > PITCH || Math.abs(dy) > FLOOR_HEIGHT) {
      this.rest();
      return;
    }

    this.t += dt;
    const near =
      Math.hypot(at.x - dx - this.perch.x, at.z - this.perch.z) < NEAR &&
      Math.abs(at.y - dy) < 1;
    let part: Part = LOOK[0];
    let angle = 0;
    let stretch = 1;
    if (this.state === "comes" || this.state === "leaves") {
      const coming = this.state === "comes";
      const k = Math.min(1, this.t / (coming ? 2.1 : 2.4));
      const next = curve(
        this.way,
        coming ? 1 - Math.pow(1 - k, 1.7) : Math.pow(k, 1.5)
      );
      const right = shared.uRight.value;
      const across =
        (next[0] - this.at[0]) * right.x + (next[2] - this.at[2]) * right.z;
      const up = next[1] - this.at[1];
      if (Math.abs(across) > 0.004) this.facing = Math.sign(across);
      angle =
        this.facing *
        Math.max(-0.6, Math.min(0.6, Math.atan2(up, Math.abs(across)) * 0.45));
      this.at = next;
      // it glides on the way down, and beats hard on the way up
      const rate = up > 0 ? 15 : coming && k > 0.7 ? 17 : 9;
      this.wing += dt * rate;
      part = WINGS[Math.floor(this.wing) % WINGS.length];
      if (Math.floor(this.wing / 4) !== this.beat) {
        this.beat = Math.floor(this.wing / 4);
        this.sound.flap(coming ? 0.4 + 0.6 * k : 1 - 0.85 * k);
      }
      if (k === 1) {
        if (!coming) {
          this.rest();
          return;
        }
        this.settle(around, dx);
      }
    } else if (this.state === "sits") {
      this.glance -= dt;
      if (this.glance < 0) {
        this.look = 1 - this.look;
        this.glance = this.look ? 0.5 + Math.random() : 1 + Math.random() * 3;
        if (!this.look && Math.random() < 0.3) this.facing = -this.facing;
      }
      part = LOOK[this.look];
      // a small hop when it lands, then it breathes
      const landing = Math.max(0, 1 - this.t / 0.3);
      stretch = 1 - 0.14 * landing + 0.012 * Math.sin(this.t * 3.4);
      if (near || this.t > this.stay) {
        this.state = "crows";
        this.t = 0;
        this.sound.crow();
      }
    } else {
      const { t } = this;
      const open = t < 0.4 || (t > 0.52 && t < 0.98);
      part = t > 1.06 ? CROUCH : open ? CROW : LOOK[0];
      stretch = open ? 1 + 0.03 * Math.sin(t * 70) : 1;
      if (t > 1.28) this.leave();
    }

    const height = (art.librarian.rects[part][3] / PIXELS) * stretch;
    const toward = shared.uToward.value;
    sprites.push({
      part,
      at: {
        x: this.at[0] + dx + toward.x * 0.05,
        y: this.at[1] + dy,
        z: this.at[2] + toward.z * 0.05,
      },
      height,
      angle,
      mirror: this.facing,
      pin: PINS[part],
    });
  }

  private come({ at, column, floor }: Around): void {
    this.column = column;
    this.floor = floor;
    // on the other side of the shaft, and not next to a lamp
    const toward = shared.uToward.value;
    const spots = [0, 1, 2, 3, 4, 5].map((i) => {
      const a = hexCorner(SHAFT_RADIUS + 0.09, i);
      const b = hexCorner(SHAFT_RADIUS + 0.09, i + 1);
      const k = 0.4 + 0.2 * Math.random();
      const x = a.x + (b.x - a.x) * k;
      const z = a.z + (b.z - a.z) * k;
      const away = Math.hypot(at.x - x, at.z - z);
      const front = x * toward.x + z * toward.z;
      return { x, z, score: Math.min(away, 3.2) - 0.35 * front };
    });
    spots.sort((a, b) => b.score - a.score);
    this.perch = spots[Math.random() < 0.6 ? 0 : 1];
    const { x, z } = this.perch;
    this.way = [
      [-x * 0.5, 7, -z * 0.5],
      [-x * 0.9, 3.4, -z * 0.9],
      [x * 0.3, 1.1, z * 0.3],
      [x, RAIL, z],
    ];
    this.at = this.way[0];
    this.go("comes");
  }

  private settle({ at }: Around, dx: number): void {
    this.go("sits");
    this.stay = 60 + Math.random() * 40;
    this.look = 0;
    this.glance = 0.8;
    const right = shared.uRight.value;
    const side =
      (at.x - dx - this.perch.x) * right.x + (at.z - this.perch.z) * right.z;
    this.facing = side < 0 ? -1 : 1;
  }

  private leave(): void {
    const { x, z } = this.perch;
    const up = Math.random() < 0.5;
    this.way = up
      ? [
          [x, RAIL, z],
          [x * 0.7, 1.7, z * 0.7],
          [-x * 0.8, 2.6, -z * 0.8],
          [-x * 0.2, 8, -z * 0.2],
        ]
      : [
          [x, RAIL, z],
          [x * 0.6, 2.3, z * 0.6],
          [-x * 0.7, 0.6, -z * 0.7],
          [-x * 0.1, -8, -z * 0.1],
        ];
    this.go("leaves");
  }

  private go(state: State): void {
    this.state = state;
    this.t = 0;
    this.wing = 0;
    this.beat = -1;
  }

  /** Until the next time. */
  private rest(): void {
    this.state = "away";
    this.due = between(LATER.minutes) * 60;
    this.rooms = Math.round(between(LATER.rooms));
  }
}
