/*
  What stands and lies in a cell besides books. It depends only on the room.
*/

import {
  art,
  CASES,
  CASE_DEPTH,
  hexCorner,
  CANDLE_Z,
  LAMPS,
  Side,
  STAIR_X,
} from "./layout";
import { between, pick, Random, seeded } from "./random";

export const MAX_ITEMS = 26;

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

export type Decor = { items: Item[] };

const STANDING: Partial<Record<Kind, number>> = {
  clock: 0.42,
  armchair: 0.55,
  sphere: 0.38,
  crate: 0.46,
  stack: 0.3,
  bucket: 0.38,
  candles: 0.32,
  lectern: 0.45,
  stool: 0.28,
};

const CORNER: Kind[] = [
  "clock",
  "armchair",
  "sphere",
  "crate",
  "stack",
  "bucket",
  "candles",
  "lectern",
  "stool",
];
const SMALL: Kind[] = ["stack", "candles", "papers", "openbook", "closedbook"];
const LITTER: Kind[] = ["pages", "ink", "scraps", "pages", "scraps"];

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
  radius: (STANDING[kind] ?? 0) * (more.scale ?? 1),
  ...more,
});

const flat = (random: Random, kind: Kind, x: number, z: number) =>
  item(kind, x, z, {
    pose: Pose.Flat,
    turn: random() * Math.PI * 2,
    radius: 0,
  });

const polar = (angle: number, r: number) => ({
  x: Math.cos(angle) * r,
  z: -Math.sin(angle) * r,
});

export function furnish(seed: bigint): Decor {
  const random = seeded(seed, 3);
  const items: Item[] = [
    item("lamp", LAMPS[0].x, LAMPS[0].z, { glow: Glow.LampA, radius: 0.24 }),
    item("lamp", LAMPS[1].x, LAMPS[1].z, { glow: Glow.LampB, radius: 0.24 }),
  ];

  if (random() < 0.42) {
    const angle = (Math.floor(random() * 6) * Math.PI) / 3;
    const { x, z } = polar(angle, 3.4);
    items.push(flat(random, "rug", x, z));
  }

  const left = [...CORNER];
  for (let i = 0; i < 6; i++) {
    if (random() > 0.66) continue;
    const kind = left.splice(Math.floor(random() * left.length), 1)[0];
    const tall = kind === "clock";
    const corner = hexCorner(tall ? 4.82 : between(random, 4.35, 4.6), i);
    items.push(
      item(kind, corner.x, corner.z, {
        flip: kind !== "clock" && random() < 0.5,
        scale: between(random, 0.94, 1.08),
      })
    );
    if (random() < 0.5) {
      // something small on the side that is away from the door
      const beside = polar(
        Math.atan2(-corner.z, corner.x) + (random() < 0.5 ? 0.2 : -0.2),
        3.95
      );
      if (Math.abs(beside.z) > 1.25)
        items.push(
          item(pick(random, SMALL), beside.x, beside.z, {
            scale: between(random, 0.75, 0.95),
            flip: random() < 0.5,
          })
        );
    }
  }

  if (random() < 0.45) {
    const side = Math.floor(random() * 4);
    const { normal, right, centre } = CASES[side];
    const t = (random() < 0.5 ? -1 : 1) * between(random, 0.7, 1.7);
    const out = CASE_DEPTH + 0.02;
    items.push(
      item(
        "ladder",
        centre.x + right.x * t + normal.x * out,
        centre.z + right.z * t + normal.z * out,
        {
          pose: Pose.Leaning,
          turn: side,
          side,
          radius: 0,
        }
      )
    );
  }

  const litter = Math.floor(between(random, 1, 4.5));
  for (let i = 0; i < litter; i++) {
    const { x, z } = polar(random() * Math.PI * 2, between(random, 2.9, 4));
    items.push(flat(random, pick(random, LITTER), x, z));
  }

  // the hallway
  const beside = random() < 0.5 ? -0.42 : 0.42;
  items.push(item("candles", STAIR_X, CANDLE_Z, { scale: 0.95, radius: 0.26 }));
  if (random() < 0.6)
    items.push(
      item(
        pick(random, ["stack", "stool", "bucket", "papers"]),
        STAIR_X + beside,
        CANDLE_Z + 0.04,
        { scale: 0.8, radius: 0.2 }
      )
    );
  if (random() < 0.5)
    items.push(
      flat(
        random,
        pick(random, LITTER),
        STAIR_X + between(random, -1.6, 1.6),
        between(random, -0.7, 0.7)
      )
    );

  const moths = Math.floor(random() * 3);
  for (let i = 0; i < moths; i++)
    items.push(
      item("moth0", 0, 0, {
        pose: Pose.Moth,
        turn: random(),
        glow: random() < 0.5 ? Glow.LampA : Glow.LampB,
        scale: between(random, 0.8, 1.15),
        radius: 0,
      })
    );

  return { items: items.slice(0, MAX_ITEMS) };
}

/** Foot of a leaning ladder, for collisions. */
export const LADDER_FOOT = 0.75;
export const ladderFoot = ({ x, z, turn }: Item) => {
  const { normal } = CASES[turn];
  return { x: x + normal.x * LADDER_FOOT, z: z + normal.z * LADDER_FOOT };
};
