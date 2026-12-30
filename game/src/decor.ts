/*
  What stands and lies in a cell besides books. It depends only on the room.
*/

import {
  APOTHEM,
  art,
  CASES,
  CASE_DEPTH,
  hexCorner,
  HALL_HALF,
  LAMPS,
  Side,
} from "./layout";
import { between, pick, Random, seeded } from "./random";

export const MAX_ITEMS = 12;

export type Kind = keyof typeof art.props.heights;

/** How a drawing is put into the room. */
export const Pose = { Upright: 0, Flat: 1, Leaning: 2, Moth: 3 } as const;

/** What part of a drawing makes its own light. */
export const Glow = { None: 0, LampA: 1, LampB: 2, Flame: 3 } as const;

export type Item = {
  kind: Kind;
  pose: number;
  x: number;
  z: number;
  y: number;
  /** Turn of a flat drawing in radians, or the wall that a ladder leans on. */
  turn: number;
  scale: number;
  flip: boolean;
  glow: number;
  side: number;
  /** Radius that the librarian cannot enter. 0 lets them through. */
  radius: number;
};

export type Decor = {
  items: Item[];
  /** The hallway has a fireplace, where others have a tall mirror. */
  fire: boolean;
};

const CORNER: Kind[] = [
  "clock",
  "armchair",
  "sphere",
  "crate",
  "stack",
  "bucket",
  "lectern",
  "stool",
];

const LITTER: Kind[] = ["pages", "scraps"];

const item = (kind: Kind, x: number, z: number, more: Partial<Item> = {}) => ({
  kind,
  pose: Pose.Upright,
  x,
  z,
  y: 0,
  turn: 0,
  scale: 1,
  flip: false,
  glow: kind === "candles" ? Glow.Flame : Glow.None,
  side: Side.None,
  radius: 0,
  ...more,
});

const flat = (random: Random, kind: Kind, x: number, z: number) =>
  item(kind, x, z, {
    pose: Pose.Flat,
    turn: random() * Math.PI * 2,
  });

const polar = (angle: number, r: number) => ({
  x: Math.cos(angle) * r,
  z: -Math.sin(angle) * r,
});

/** Every second hallway or so. */
const hasFire = (seed: bigint) => seeded(seed, 5)() < 0.55;

export function furnish(seed: bigint): Decor {
  const random = seeded(seed, 3);
  const items: Item[] = [
    item("lamp", LAMPS[0].x, LAMPS[0].z, { glow: Glow.LampA }),
    item("lamp", LAMPS[1].x, LAMPS[1].z, { glow: Glow.LampB }),
  ];

  if (random() < 0.3) {
    const angle = ((1 + 3 * Math.floor(random() * 2)) * Math.PI) / 3;
    const { x, z } = polar(angle, 3.45);
    items.push(flat(random, "rug", x, z));
  }

  // one thing at most, in a corner between two bookcases, away from the doors
  if (random() < 0.5) {
    const kind = pick(random, CORNER);
    const { x, z } = hexCorner(4.86, random() < 0.5 ? 0 : 3);
    items.push(
      item(kind, x, z, {
        flip: kind !== "clock" && random() < 0.5,
        scale: between(random, 0.9, 1),
        radius: 0.3,
      })
    );
  }

  if (random() < 0.3) {
    const side = Math.floor(random() * 4);
    const { normal, right, centre } = CASES[side];
    const t = (random() < 0.5 ? -1 : 1) * between(random, 0.7, 1.7);
    const out = CASE_DEPTH + 0.02;
    items.push(
      item(
        "ladder",
        centre.x + right.x * t + normal.x * out,
        centre.z + right.z * t + normal.z * out,
        { pose: Pose.Leaning, turn: side, side }
      )
    );
  }

  if (random() < 0.35) {
    const { x, z } = polar(random() * Math.PI * 2, between(random, 3, 4));
    items.push(flat(random, pick(random, LITTER), x, z));
  }

  const fire = hasFire(seed);
  if (!fire)
    items.push(
      item("candles", APOTHEM + 0.45, HALL_HALF - 0.2, {
        scale: 0.8,
        side: Side.HallSouth,
      })
    );

  const moths = Math.floor(random() * 3);
  for (let i = 0; i < moths; i++)
    items.push(
      item("moth0", 0, 0, {
        pose: Pose.Moth,
        turn: random(),
        glow: random() < 0.5 ? Glow.LampA : Glow.LampB,
        scale: between(random, 0.8, 1.15),
      })
    );

  return { items: items.slice(0, MAX_ITEMS), fire };
}

/** How far the foot of a ladder stands from the shelves. */
export const LADDER_FOOT = 0.3;
