/*
  The shape of the library, in metres.

  A cell is one hexagonal room and the hallway on its east side. x runs east
  along the row of rooms, y up, z south. A room has a corner to the north and to
  the south, doors to the west and east, and a bookcase on each other side.
*/

import art from "./art.json";

const TAN30 = Math.tan(Math.PI / 6);

/** Centre of the room to the plane of a wall. */
export const APOTHEM = 5;
export const SIDE = 2 * APOTHEM * TAN30;
export const HALL_LENGTH = 4.4;
export const HALL_HALF = 1.2;
export const PITCH = 2 * APOTHEM + HALL_LENGTH;
export const FLOOR_HEIGHT = 3.4;

/** The air shaft: distance from its centre to a corner and to a side. */
export const SHAFT_RADIUS = 2.35;
export const SHAFT_APOTHEM = SHAFT_RADIUS * Math.cos(Math.PI / 6);

export const CASE_DEPTH = 0.34;
export const CASE_APOTHEM = APOTHEM - CASE_DEPTH;
export const CASE_WIDTH = 2 * CASE_APOTHEM * TAN30;
export const CASE_HEIGHT = 3.24;
export const WALL_HEIGHT = 2.55;
export const PLINTH = 0.145;
export const SHELF_STEP = 0.42;
export const BOARD = 0.035;

/** Half the width of a doorway. */
export const DOOR_HALF = 0.7;

export const STAIR_X = APOTHEM + HALL_LENGTH / 2;
export const STAIR_Z = -HALL_HALF - 1.12;
export const STAIR_RADIUS = 0.98;
/** Half of the flat sector in front of the stairs, in radians. */
export const LANDING = (38 * Math.PI) / 180;
export const STAIR_STEPS = 15;
export const ALCOVE_HALF = 1.12;
export const ALCOVE_BACK = STAIR_Z - 1.12;

/** The candles across from the stairs. */
export const CANDLE_Z = HALL_HALF - 0.2;

/** Rooms from one floor to the floor above it: "100" in the library's digits. */
export const ROOMS_PER_FLOOR = 1024n;

/** Sine and cosine of the camera's angle above the floor in an isometric view. */
export const ISO_SIN = Math.sqrt(1 / 3);
export const ISO_COS = Math.sqrt(2 / 3);

export type Vec2 = { x: number; z: number };

/**
 * A wall seen from inside the room: where its middle is, the way it faces, and
 * which way is right for someone looking at it.
 */
export type Wall = { normal: Vec2; right: Vec2; centre: Vec2 };

const wallAt = (degrees: number): Wall => {
  const a = (degrees * Math.PI) / 180;
  const out = { x: Math.cos(a), z: -Math.sin(a) };
  return {
    normal: { x: -out.x, z: -out.z },
    right: { x: -out.z, z: out.x },
    centre: { x: out.x * APOTHEM, z: out.z * APOTHEM },
  };
};

/** The four bookcases, clockwise from the west door: wall 1 to wall 4. */
export const CASES: Wall[] = [120, 60, -60, -120].map(wallAt);
export const EAST = wallAt(0);
export const WEST = wallAt(180);

/** Surfaces that fold away when they stand between the camera and the room. */
export const Side = {
  None: -1,
  Case1: 0,
  Case2: 1,
  Case3: 2,
  Case4: 3,
  EastDoor: 4,
  WestDoor: 5,
  HallNorth: 6,
  HallSouth: 7,
  AlcoveNorth: 8,
  AlcoveEast: 9,
  AlcoveWest: 10,
  Stairs: 11,
} as const;

export const SIDE_NORMALS: Vec2[] = [
  ...CASES.map((wall) => wall.normal),
  EAST.normal,
  WEST.normal,
  { x: 0, z: 1 },
  { x: 0, z: -1 },
  { x: 0, z: 1 },
  { x: -1, z: 0 },
  { x: 1, z: 0 },
  { x: 0, z: 1 },
];

/** Two lamps in each room, across the shaft from each other. */
export const LAMPS: Vec2[] = [
  { x: -2.5, z: -1.44 },
  { x: 2.5, z: 1.44 },
];
export const LAMP_HEIGHT = 1.95;

/** Corners of a hexagon with corners north and south, clockwise from north. */
export const hexCorner = (radius: number, i: number): Vec2 => {
  const a = ((90 - 60 * i) * Math.PI) / 180;
  return { x: Math.cos(a) * radius, z: -Math.sin(a) * radius };
};

export { art };

export type Rect = [number, number, number, number];

/** An atlas rectangle as u0, v0, u1, v1 with v up. */
export const uvOf = (rect: number[], size: number[]): Rect => [
  rect[0] / size[0],
  1 - (rect[1] + rect[3]) / size[1],
  (rect[0] + rect[2]) / size[0],
  1 - rect[1] / size[1],
];
