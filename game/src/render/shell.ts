/*
  The parts of a cell that are the same everywhere: floors, shelves, walls,
  railings and the spiral stairs.
*/

import * as THREE from "three";
import {
  ALCOVE_BACK,
  ALCOVE_HALF,
  APOTHEM,
  art,
  BOARD,
  CASES,
  CASE_APOTHEM,
  CASE_DEPTH,
  CASE_HEIGHT,
  CASE_WIDTH,
  DOOR_HALF,
  EAST,
  FLOOR_HEIGHT,
  HALL_HALF,
  HALL_LENGTH,
  LANDING,
  PLINTH,
  SHAFT_APOTHEM,
  SHAFT_RADIUS,
  SHELF_STEP,
  SIDE,
  Side,
  STAIR_RADIUS,
  STAIR_STEPS,
  STAIR_X,
  STAIR_Z,
  uvOf,
  Wall,
  WALL_HEIGHT,
  WEST,
} from "../layout";
import { Builder, Point } from "./builder";
import { inkMaterial } from "./ink";
import { InkLines } from "./lines";

const TAN30 = Math.tan(Math.PI / 6);
/** Size of the plank texture in metres. It has eight planks. */
const PLANKS = 3;
const FLOOR = 0;
const BOARDS = 1;
const SLAB = 0.34;
const RIM = 0.14;

const at = ({ centre, right, normal }: Wall, t: number, y: number, d: number) =>
  [
    centre.x + right.x * t + normal.x * d,
    y,
    centre.z + right.z * t + normal.z * d,
  ] as Point;

/** One plank of the floor texture, as a strip for beams and boards. */
const plank = (row: number, from: number, to: number) => {
  const shift = row * 0.37;
  return [
    from / PLANKS + shift,
    1 - (row + 0.985) / 8,
    to / PLANKS + shift,
    1 - (row + 0.015) / 8,
  ] as [number, number, number, number];
};

const boards = (from: number, to: number, low: number, high: number) =>
  [from / 1.9, low / 0.72, to / 1.9, high / 0.72] as [
    number,
    number,
    number,
    number
  ];

function floors(b: Builder) {
  // six trapezoids with the planks running along the walls
  const rings = [
    [SHAFT_APOTHEM, 0.72],
    [2.5, 0.96],
    [3.4, 1],
    [4.05, 0.92],
    [CASE_APOTHEM, 0.6],
    [APOTHEM, 0.45],
  ];
  [EAST, CASES[1], CASES[0], WEST, CASES[3], CASES[2]].forEach((wall, i) => {
    const isDoor = wall === EAST || wall === WEST;
    const p = (t: number, q: number) => at(wall, t, 0, APOTHEM - q);
    for (let k = 0; k + 1 < rings.length; k++) {
      const [q1, s1] = rings[k];
      const [q2, s2] = rings[k + 1];
      const h1 = q1 * TAN30;
      const h2 = q2 * TAN30;
      const uv = ([t, q]: number[]): [number, number] => [
        t / PLANKS + i * 0.41,
        q / PLANKS + i * 0.25,
      ];
      const inner = isDoor ? Math.max(s1, 0.85) : s1;
      const outer = isDoor ? Math.max(s2, 0.85) : s2;
      b.quad(
        [p(-h1, q1), p(h1, q1), p(h2, q2), p(-h2, q2)],
        [uv([-h1, q1]), uv([h1, q1]), uv([h2, q2]), uv([-h2, q2])],
        { texture: FLOOR, shade: [inner, inner, outer, outer] }
      );
    }
  });

  // the hallway, planks along it
  const rows = [
    [-HALL_HALF, 0.7],
    [-0.7, 1],
    [0.7, 1],
    [HALL_HALF, 0.7],
  ];
  const x0 = APOTHEM;
  const x1 = APOTHEM + HALL_LENGTH;
  for (let k = 0; k + 1 < rows.length; k++) {
    const [z1, s1] = rows[k];
    const [z2, s2] = rows[k + 1];
    b.quad(
      [
        [x0, 0, z2],
        [x1, 0, z2],
        [x1, 0, z1],
        [x0, 0, z1],
      ],
      [x0 / PLANKS, -z2 / PLANKS + 0.125, x1 / PLANKS, -z1 / PLANKS + 0.125],
      { texture: FLOOR, shade: [s2, s2, s1, s1] }
    );
  }

  // around the stairwell, with a flat sector to step on
  const slices: [number, number, number][] = [];
  const sector = (from: number, to: number, n: number, inner: number) => {
    for (let i = 0; i < n; i++)
      slices.push([
        from + ((to - from) * i) / n,
        from + ((to - from) * (i + 1)) / n,
        inner,
      ]);
  };
  sector(-LANDING, LANDING, 4, 0.05);
  sector(LANDING, 2 * Math.PI - LANDING, 24, STAIR_RADIUS + 0.03);
  for (const [a1, a2, inner] of slices) {
    const edge = (a: number) =>
      ALCOVE_HALF / Math.max(Math.abs(Math.sin(a)), Math.abs(Math.cos(a)));
    const p = (a: number, r: number): Point => [
      STAIR_X + Math.sin(a) * r,
      0,
      STAIR_Z + Math.cos(a) * r,
    ];
    const corners: [Point, Point, Point, Point] = [
      p(a1, inner),
      p(a1, edge(a1)),
      p(a2, edge(a2)),
      p(a2, inner),
    ];
    b.quad(
      corners,
      corners.map(([x, , z]) => [x / PLANKS, -z / PLANKS + 0.125]),
      { texture: FLOOR, shade: 0.8 }
    );
  }
}

/** The edge of the slab, seen from outside or from within a hole. */
function skirt(b: Builder, from: Point, to: Point, top = 0) {
  const length = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const low = -SLAB;
  b.quad(
    [
      [from[0], low, from[2]],
      [to[0], low, to[2]],
      [to[0], top, to[2]],
      [from[0], top, from[2]],
    ],
    plank(4, 0, length),
    { texture: FLOOR, shade: [0.1, 0.1, 0.72, 0.72] }
  );
}

function slab(b: Builder, lines: InkLines) {
  for (let i = 0; i < 6; i++) {
    const a = hex(SHAFT_RADIUS, i);
    const c = hex(SHAFT_RADIUS, i + 1);
    skirt(b, a, c);
    lines.add(a, c, 0.035);
  }

  // outside, from the corner of one wall to the corner of the next
  const reach = (APOTHEM + RIM) / Math.cos(Math.PI / 6);
  for (const i of [0, 2, 3, 5]) {
    const a = hex(reach, i);
    const c = hex(reach, i + 1);
    skirt(b, c, a, PLINTH);
    lines.add(lift(c, PLINTH), lift(a, PLINTH), 0.04);
    lines.add(lift(c, -SLAB), lift(a, -SLAB), 0.05);
  }
  for (const s of [-1, 1]) {
    // beside the doorway, where the hallway is narrower than the room
    const x = APOTHEM + RIM;
    const inner = HALL_HALF + RIM;
    const corner = SIDE / 2 + RIM * TAN30;
    const xw = -x;
    const east: [Point, Point] = [
      [x, 0, s * (s > 0 ? corner : inner)],
      [x, 0, s * (s > 0 ? inner : corner)],
    ];
    const west: [Point, Point] = [
      [xw, 0, s * (s > 0 ? inner : corner)],
      [xw, 0, s * (s > 0 ? corner : inner)],
    ];
    skirt(b, ...east, PLINTH);
    skirt(b, ...west, PLINTH);
  }
  // hallway and alcove
  const h0 = APOTHEM + RIM;
  const h1 = APOTHEM + HALL_LENGTH - RIM;
  const south = HALL_HALF + RIM;
  skirt(b, [h0, 0, south], [h1, 0, south], PLINTH);
  lines.add([h0, PLINTH, south], [h1, PLINTH, south], 0.04);
  lines.add([h0, -SLAB, south], [h1, -SLAB, south], 0.05);
  const left = STAIR_X - ALCOVE_HALF - RIM;
  const right = STAIR_X + ALCOVE_HALF + RIM;
  const back = ALCOVE_BACK - RIM;
  skirt(b, [h1, 0, -south], [right, 0, -south], PLINTH);
  skirt(b, [right, 0, -south], [right, 0, back], PLINTH);
  skirt(b, [right, 0, back], [left, 0, back], PLINTH);
  skirt(b, [left, 0, back], [left, 0, -south], PLINTH);
  skirt(b, [left, 0, -south], [h0, 0, -south], PLINTH);
}

const hex = (radius: number, i: number): Point => {
  const a = ((90 - 60 * i) * Math.PI) / 180;
  return [Math.cos(a) * radius, 0, -Math.sin(a) * radius];
};
const lift = ([x, , z]: Point, y: number): Point => [x, y, z];

function bookcase(b: Builder, lines: InkLines, wall: Wall, side: number) {
  const inner = CASE_WIDTH / 2;
  const outer = SIDE / 2;
  const p = (t: number, y: number, d: number) => at(wall, t, y, d);

  // the foot stays when the wall folds away
  b.quad(
    [
      p(-inner, 0, CASE_DEPTH),
      p(inner, 0, CASE_DEPTH),
      p(inner, PLINTH, CASE_DEPTH),
      p(-inner, PLINTH, CASE_DEPTH),
    ],
    plank(0, 0, CASE_WIDTH),
    { texture: FLOOR, shade: 0.9 }
  );
  b.quad(
    [
      p(-inner, PLINTH, CASE_DEPTH),
      p(inner, PLINTH, CASE_DEPTH),
      p(outer + 0.08, PLINTH, -RIM),
      p(-outer - 0.08, PLINTH, -RIM),
    ],
    plank(3, 0, CASE_WIDTH),
    { texture: FLOOR, shade: [0.75, 0.75, 0.5, 0.5] }
  );
  lines.add(p(-inner, 0, CASE_DEPTH), p(inner, 0, CASE_DEPTH), 0.035);
  lines.add(p(-inner, PLINTH, CASE_DEPTH), p(inner, PLINTH, CASE_DEPTH), 0.028);

  // back panel
  b.quad(
    [
      p(-outer, PLINTH, 0.02),
      p(outer, PLINTH, 0.02),
      p(outer, WALL_HEIGHT, 0.02),
      p(-outer, WALL_HEIGHT, 0.02),
    ],
    boards(0, SIDE, 0, WALL_HEIGHT),
    { texture: BOARDS, side, shade: [0.42, 0.42, 0.6, 0.6] }
  );
  // its thickness, seen from above
  b.quad(
    [
      p(-outer, WALL_HEIGHT, 0.02),
      p(outer, WALL_HEIGHT, 0.02),
      p(outer + 0.08, WALL_HEIGHT, -RIM),
      p(-outer - 0.08, WALL_HEIGHT, -RIM),
    ],
    plank(2, 0, SIDE),
    { texture: FLOOR, side, shade: 0.8 }
  );
  lines.add(
    p(-outer, WALL_HEIGHT, -RIM),
    p(outer, WALL_HEIGHT, -RIM),
    0.05,
    side
  );
  lines.add(
    p(-outer, WALL_HEIGHT, 0.02),
    p(outer, WALL_HEIGHT, 0.02),
    0.03,
    side
  );

  // from the end of the bookcase to the wall with the door
  const end = (APOTHEM - CASE_APOTHEM / 2) / Math.cos(Math.PI / 6);
  const [t0, t1] = side % 2 ? [inner - 0.06, end] : [-end, -inner + 0.06];
  const front = CASE_DEPTH - 0.004;
  b.quad(
    [
      p(t0, PLINTH, front),
      p(t1, PLINTH, front),
      p(t1, WALL_HEIGHT, front),
      p(t0, WALL_HEIGHT, front),
    ],
    boards(0, t1 - t0, 0, WALL_HEIGHT),
    { texture: BOARDS, side, shade: 0.8 }
  );
  b.quad(
    [
      p(t0, 0, CASE_DEPTH),
      p(t1, 0, CASE_DEPTH),
      p(t1, PLINTH, CASE_DEPTH),
      p(t0, PLINTH, CASE_DEPTH),
    ],
    plank(0, 0, t1 - t0),
    { texture: FLOOR, shade: 0.9 }
  );
  b.quad(
    [
      p(t0, WALL_HEIGHT, front),
      p(t1, WALL_HEIGHT, front),
      p(side % 2 ? outer : t0, WALL_HEIGHT, 0.02),
      p(side % 2 ? t0 : -outer, WALL_HEIGHT, 0.02),
    ],
    plank(2, 0, 0.5),
    { texture: FLOOR, side, shade: 0.8 }
  );
  lines.add(p(t0, WALL_HEIGHT, front), p(t1, WALL_HEIGHT, front), 0.03, side);

  // shelves
  const depth = CASE_DEPTH - 0.03;
  // they meet the shelves of the next wall in one corner, a panel in the other
  const meet = (CASE_APOTHEM + 0.03) * TAN30;
  const w0 = side % 2 ? -meet : -inner + 0.08;
  const w1 = side % 2 ? inner - 0.08 : meet;
  for (let k = 1; k <= 5; k++) {
    const y = PLINTH + k * SHELF_STEP;
    b.quad(
      [
        p(w0, y - BOARD, depth),
        p(w1, y - BOARD, depth),
        p(w1, y, depth),
        p(w0, y, depth),
      ],
      plank((k % 4) * 2, 0, CASE_WIDTH),
      { texture: FLOOR, side, shade: 1 }
    );
    b.quad(
      [p(w0, y, depth), p(w1, y, depth), p(outer, y, 0.02), p(-outer, y, 0.02)],
      plank(1, 0, CASE_WIDTH),
      { texture: FLOOR, side, shade: [0.8, 0.8, 0.3, 0.3] }
    );
    lines.add(p(w0, y - BOARD, depth), p(w1, y - BOARD, depth), 0.02, side);
    lines.add(p(w0, y, depth), p(w1, y, depth), 0.014, side);
  }

  // the end of the case in the shared corner, seen when the next wall is down
  const edge = side % 2 ? w0 : w1;
  const back = side % 2 ? -outer : outer;
  const [a, c] =
    side % 2
      ? [p(back, PLINTH, 0.02), p(edge, PLINTH, depth)]
      : [p(edge, PLINTH, depth), p(back, PLINTH, 0.02)];
  b.quad(
    [a, c, lift(c, WALL_HEIGHT - PLINTH), lift(a, WALL_HEIGHT - PLINTH)],
    boards(0, 0.6, 0, WALL_HEIGHT),
    { texture: BOARDS, side, shade: 0.62 }
  );

  // the sides of the posts
  for (const [t, facing] of [
    [-0.055, -1],
    [0.055, 1],
    [-inner + 0.13, 1],
    [inner - 0.13, -1],
  ]) {
    const front = p(t, PLINTH, CASE_DEPTH);
    const rear = p(t, PLINTH, 0.02);
    const [a, c] = facing < 0 ? [rear, front] : [front, rear];
    b.quad(
      [a, c, lift(c, WALL_HEIGHT - 0.2), lift(a, WALL_HEIGHT - 0.2)],
      [
        [0.1, 0.02],
        [0.1, 0.11],
        [0.95, 0.11],
        [0.95, 0.02],
      ],
      { texture: FLOOR, side, shade: 0.55 }
    );
  }
}

function doorWall(b: Builder, lines: InkLines, wall: Wall, side: number) {
  const outer = SIDE / 2;
  const p = (t: number, y: number, d: number) => at(wall, t, y, d);

  for (const [from, to] of [
    [-outer, -DOOR_HALF - 0.12],
    [DOOR_HALF + 0.12, outer],
  ]) {
    const length = to - from;
    // a low step stays when the wall folds away
    b.quad(
      [
        p(from, 0, 0.06),
        p(to, 0, 0.06),
        p(to, PLINTH, 0.06),
        p(from, PLINTH, 0.06),
      ],
      plank(0, 0, length),
      { texture: FLOOR, shade: 0.8 }
    );
    b.quad(
      [
        p(from, PLINTH, 0.06),
        p(to, PLINTH, 0.06),
        p(to, PLINTH, -RIM),
        p(from, PLINTH, -RIM),
      ],
      plank(2, 0, length),
      { texture: FLOOR, shade: 0.75 }
    );
    lines.add(p(from, PLINTH, 0.06), p(to, PLINTH, 0.06), 0.03);
    lines.add(p(from, PLINTH, -RIM), p(to, PLINTH, -RIM), 0.03);
    lines.add(p(from, 0, 0.06), p(to, 0, 0.06), 0.035);
  }

  // the reveal of the doorway
  for (const s of [-1, 1]) {
    const front = p(s * DOOR_HALF, 0, 0.01);
    const rear = p(s * DOOR_HALF, 0, -RIM);
    const [a, c] = s > 0 ? [front, rear] : [rear, front];
    b.quad(
      [a, c, lift(c, 1.75), lift(a, 1.75)],
      [
        [0.1, 0.27],
        [0.1, 0.35],
        [0.7, 0.35],
        [0.7, 0.27],
      ],
      { texture: FLOOR, side, shade: 0.6 }
    );
  }
}

function alcove(b: Builder, lines: InkLines) {
  const height = WALL_HEIGHT + 0.25;
  const left = STAIR_X - ALCOVE_HALF;
  const right = STAIR_X + ALCOVE_HALF;
  const front = -HALL_HALF - 0.02;
  const panel = (from: Point, to: Point, side: number, shade: number) => {
    const length = Math.hypot(to[0] - from[0], to[2] - from[2]);
    b.quad(
      [from, to, lift(to, height), lift(from, height)],
      boards(0, length, 0, height),
      { texture: BOARDS, side, shade }
    );
    lines.add(lift(from, height), lift(to, height), 0.045, side);
  };
  panel([left, 0, ALCOVE_BACK], [right, 0, ALCOVE_BACK], Side.AlcoveNorth, 1);
  panel([right, 0, ALCOVE_BACK], [right, 0, front], Side.AlcoveEast, 0.85);
  panel([left, 0, front], [left, 0, ALCOVE_BACK], Side.AlcoveWest, 0.85);
  lines.add([left, 0, ALCOVE_BACK], [left, height, ALCOVE_BACK], 0.03, 8);
  lines.add([right, 0, ALCOVE_BACK], [right, height, ALCOVE_BACK], 0.03, 8);
}

/** The flight can be looked through, and the hole in the floor stays. */
function stairs(b: Builder, lines: InkLines, hole: Builder, rim: InkLines) {
  const side = Side.Stairs;
  const turn = 2 * Math.PI - 2 * LANDING;
  const rise = FLOOR_HEIGHT / (STAIR_STEPS + 1);
  const p = (a: number, r: number, y: number): Point => [
    STAIR_X + Math.sin(a) * r,
    y,
    STAIR_Z + Math.cos(a) * r,
  ];
  const shadeAt = (y: number) =>
    0.95 - 0.7 * THREE.MathUtils.smoothstep(y, 1.6, 3.1);

  const wood = { texture: FLOOR, side };
  /** An upright post with four faces. */
  const post = (foot: Point, height: number, half: number, shade: number) => {
    const [x, y, z] = foot;
    const c = (dx: number, dz: number, h: number): Point => [
      x + dx * half,
      y + h,
      z + dz * half,
    ];
    const around: [number, number][] = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ];
    around.forEach(([dx, dz], i) => {
      const [ex, ez] = around[(i + 1) % 4];
      b.quad(
        [c(dx, dz, 0), c(ex, ez, 0), c(ex, ez, height), c(dx, dz, height)],
        [
          [0.1, 0.02],
          [0.1, 0.07],
          [0.1 + height * 0.33, 0.07],
          [0.1 + height * 0.33, 0.02],
        ],
        { ...wood, shade: shade * (i % 2 ? 0.7 : 1) }
      );
    });
    b.quad(
      [c(-1, 1, height), c(1, 1, height), c(1, -1, height), c(-1, -1, height)],
      plank(2, 0, 0.1),
      { ...wood, shade: shade * 1.1 }
    );
  };

  const HAND = 0.76;
  const middleOf = STAIR_RADIUS - 0.04;
  const along = (i: number): Point =>
    p(
      LANDING + (turn * (i + 0.56)) / STAIR_STEPS,
      middleOf,
      rise * (i + 1) + HAND
    );
  for (let i = 0; i < STAIR_STEPS; i++) {
    const a1 = LANDING + (turn * i) / STAIR_STEPS;
    const a2 = LANDING + (turn * (i + 1.12)) / STAIR_STEPS;
    const y = rise * (i + 1);
    const low = y - 0.075;
    const row = i % 2 ? 1 : 6;
    const shade = shadeAt(y);
    b.quad(
      [
        p(a1, 0.05, y),
        p(a1, STAIR_RADIUS, y),
        p(a2, STAIR_RADIUS, y),
        p(a2, 0.05, y),
      ],
      plank(row, 0, STAIR_RADIUS),
      { ...wood, shade: shade * 1.12 }
    );
    const edge = (from: Point, to: Point, dark: number) =>
      b.quad([lift(from, low), lift(to, low), to, from], plank(2, 0, 0.8), {
        ...wood,
        shade: shade * dark,
      });
    edge(p(a1, 0.05, y), p(a1, STAIR_RADIUS, y), 0.62);
    edge(p(a1, STAIR_RADIUS, y), p(a2, STAIR_RADIUS, y), 0.85);
    edge(p(a2, STAIR_RADIUS, y), p(a2, 0.05, y), 0.45);
    lines.add(p(a1, 0.05, y), p(a1, STAIR_RADIUS, y), 0.016, side);
    lines.add(p(a1, STAIR_RADIUS, y), p(a2, STAIR_RADIUS, y), 0.016, side);
    lines.add(p(a1, 0.05, low), p(a1, STAIR_RADIUS, low), 0.014, side);
    lines.add(p(a1, STAIR_RADIUS, low), p(a2, STAIR_RADIUS, low), 0.02, side);

    for (const k of [0.3, 0.82])
      post(
        p(LANDING + (turn * (i + k)) / STAIR_STEPS, middleOf, y),
        HAND + rise * (k - 0.56) - 0.01,
        0.016,
        shade * 1.25
      );
  }

  // the handrail, a beam in short straight pieces
  const from = p(LANDING - 0.04, middleOf, HAND + 0.03);
  const points = [from];
  for (let i = 0; i < STAIR_STEPS; i++) points.push(along(i));
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, c] = [points[i], points[i + 1]];
    const across = (q: Point, r: number, h: number): Point => {
      const dx = q[0] - STAIR_X;
      const dz = q[2] - STAIR_Z;
      const d = Math.hypot(dx, dz);
      return [q[0] + (dx / d) * r, q[1] + h, q[2] + (dz / d) * r];
    };
    const half = 0.036;
    const thick = 0.055;
    const shade = shadeAt(a[1]) * 1.3;
    const uv = plank(4, 0, 0.5);
    b.quad(
      [
        across(a, -half, 0),
        across(a, half, 0),
        across(c, half, 0),
        across(c, -half, 0),
      ],
      uv,
      { ...wood, shade }
    );
    b.quad(
      [
        across(a, half, -thick),
        across(c, half, -thick),
        across(c, half, 0),
        across(a, half, 0),
      ],
      uv,
      { ...wood, shade: shade * 0.8 }
    );
    b.quad(
      [
        across(c, -half, -thick),
        across(a, -half, -thick),
        across(a, -half, 0),
        across(c, -half, 0),
      ],
      uv,
      { ...wood, shade: shade * 0.7 }
    );
    lines.add(across(a, half, 0), across(c, half, 0), 0.012, side);
    lines.add(across(a, half, -thick), across(c, half, -thick), 0.018, side);
    lines.add(across(a, -half, 0), across(c, -half, 0), 0.016, side);
  }
  // the first post, with a knob
  const newel = p(LANDING - 0.04, middleOf, 0);
  post(newel, HAND + 0.12, 0.045, 1.15);
  post(lift(newel, HAND + 0.12), 0.05, 0.066, 1.25);
  post(lift(newel, HAND + 0.17), 0.05, 0.04, 1.2);

  const sides = 6;
  for (let i = 0; i < sides; i++) {
    const a1 = (i / sides) * 2 * Math.PI;
    const a2 = ((i + 1) / sides) * 2 * Math.PI;
    b.quad(
      [
        p(a1, 0.085, 0),
        p(a2, 0.085, 0),
        p(a2, 0.085, FLOOR_HEIGHT),
        p(a1, 0.085, FLOOR_HEIGHT),
      ],
      [
        [0.1, 0.52],
        [0.1, 0.6],
        [1.2, 0.6],
        [1.2, 0.52],
      ],
      { texture: FLOOR, side, shade: [0.85, 0.85, 0.25, 0.25] }
    );
  }

  // the hole in the floor
  const n = 24;
  for (let i = 0; i < n; i++) {
    const a1 = LANDING + (turn * i) / n;
    const a2 = LANDING + (turn * (i + 1)) / n;
    const r = STAIR_RADIUS + 0.03;
    skirt(hole, p(a2, r, 0), p(a1, r, 0));
    rim.add(p(a1, r, 0), p(a2, r, 0), 0.03);
  }
  for (const [a, s] of [
    [LANDING, 1],
    [-LANDING, -1],
  ]) {
    const inner = p(a, 0.05, 0);
    const outer = p(a, STAIR_RADIUS + 0.03, 0);
    skirt(
      hole,
      ...((s > 0 ? [inner, outer] : [outer, inner]) as [Point, Point])
    );
    rim.add(inner, outer, 0.03);
  }
}

const shellVertex = String.raw`
  in vec3 aLook;
  in vec2 aStroke;
  out vec2 vUv;
  out vec3 vNormal;
  flat out float vTexture;

  void main() {
    place(position, aLook.y);
    vUv = uv;
    vNormal = normal;
    vTexture = aLook.x;
    vShade = aLook.z;
    vStroke = aStroke;
  }
`;

const shellFragment = String.raw`
  uniform sampler2D tFloor;
  uniform sampler2D tBoards;
  in vec2 vUv;
  in vec3 vNormal;
  flat in float vTexture;

  void main() {
    float ragged = trimEdges();
    vec3 albedo = vTexture < 0.5
      ? texture(tFloor, vUv).rgb
      : texture(tBoards, vUv).rgb;
    if (vTexture < 0.5) // the planks are redder than the rest of the drawings
      albedo = mix(vec3(dot(albedo, vec3(0.3, 0.6, 0.1))), albedo, 0.74) * vec3(0.90, 0.88, 0.87);
    float facing = vNormal.y > 0.7 ? 1.0 : 0.88;
    outColor = finish(ink(albedo, facing, 0.0, ragged), 1.0);
  }
`;

const cutVertex = String.raw`
  in vec3 aLook;
  in vec2 aStroke;
  out vec2 vUv;
  flat out float vFaint;

  void main() {
    place(position, aLook.y);
    vUv = uv;
    vShade = aLook.z;
    vStroke = aStroke;
    // of the walls in front, the bookcases matter most
    vFaint = aLook.y < ${Side.EastDoor}.0 - 0.5 ? 1.0 : 0.4;
  }
`;

const cutFragment = String.raw`
  uniform sampler2D tWalls;
  in vec2 vUv;
  flat in float vFaint;

  void main() {
    vec4 drawn = texture(tWalls, vUv);
    if (drawn.a < 0.04) discard;
    float ragged = trimEdges();
    // close by, the frame must not outshine the books
    vec3 albedo = drawn.rgb / drawn.a * (1.0 - 0.42 * uOpen);
    outColor = finish(ink(albedo, 1.0, 0.0, ragged), cutout(drawn.a));
#ifdef GHOST
    outColor.a *= vFaint;
#endif
  }
`;

function cutouts(): THREE.InstancedBufferGeometry {
  const b = new Builder();
  const { rects, size } = art.walls;

  CASES.forEach((wall, side) => {
    const d = CASE_DEPTH + 0.012;
    const w = CASE_WIDTH / 2 + 0.02;
    b.quad(
      [
        at(wall, -w, 0, d),
        at(wall, w, 0, d),
        at(wall, w, CASE_HEIGHT, d),
        at(wall, -w, CASE_HEIGHT, d),
      ],
      uvOf(rects.case, size),
      { side }
    );
  });

  const [u0, v0, u1, v1] = uvOf(rects.door, size);
  const doorHeight = 3.22;
  for (const [wall, side] of [
    [EAST, Side.EastDoor],
    [WEST, Side.WestDoor],
  ] as const) {
    const w = SIDE / 2;
    b.quad(
      [
        at(wall, -w, 0, 0.02),
        at(wall, w, 0, 0.02),
        at(wall, w, doorHeight, 0.02),
        at(wall, -w, doorHeight, 0.02),
      ],
      [u0, v0, u1, v1],
      { side }
    );
    // the same wall from the hallway, which is narrower and faces away
    const h = HALL_HALF;
    const crop = (u1 - u0) * (h / SIDE);
    const middle = (u0 + u1) / 2;
    b.quad(
      [
        at(wall, h, 0, -RIM - 0.01),
        at(wall, -h, 0, -RIM - 0.01),
        at(wall, -h, doorHeight, -RIM - 0.01),
        at(wall, h, doorHeight, -RIM - 0.01),
      ],
      [middle - crop, v0, middle + crop, v1],
      { side: side === Side.EastDoor ? Side.WestDoor : Side.EastDoor }
    );
  }

  const hall = uvOf(rects.hall, size);
  const hallHeight = (HALL_LENGTH * rects.hall[3]) / rects.hall[2];
  const x0 = APOTHEM;
  const x1 = APOTHEM + HALL_LENGTH;
  b.quad(
    [
      [x0, 0, -HALL_HALF],
      [x1, 0, -HALL_HALF],
      [x1, hallHeight, -HALL_HALF],
      [x0, hallHeight, -HALL_HALF],
    ],
    hall,
    { side: Side.HallNorth }
  );

  const railing = uvOf(rects.railing, size);
  for (let i = 0; i < 6; i++) {
    const a = hex(SHAFT_RADIUS + 0.09, i);
    const c = hex(SHAFT_RADIUS + 0.09, i + 1);
    const over = 0.035;
    const from: Point = [
      a[0] + (a[0] - c[0]) * over,
      0,
      a[2] + (a[2] - c[2]) * over,
    ];
    const to: Point = [
      c[0] + (c[0] - a[0]) * over,
      0,
      c[2] + (c[2] - a[2]) * over,
    ];
    b.quad([from, to, lift(to, 0.68), lift(from, 0.68)], railing);
  }

  return b.build();
}

export type Shell = {
  floor: THREE.InstancedBufferGeometry;
  cut: THREE.InstancedBufferGeometry;
  lines: InkLines;
  stairs: THREE.InstancedBufferGeometry;
  stairLines: InkLines;
};

export function buildShell(): Shell {
  const b = new Builder();
  const lines = new InkLines();

  floors(b);
  slab(b, lines);
  CASES.forEach((wall, side) => bookcase(b, lines, wall, side));
  doorWall(b, lines, EAST, Side.EastDoor);
  doorWall(b, lines, WEST, Side.WestDoor);
  alcove(b, lines);
  const flight = new Builder();
  const stairLines = new InkLines();
  stairs(flight, stairLines, b, lines);

  // where the planks of two sides meet
  for (let i = 0; i < 6; i++) {
    const doorCorner = i % 3 !== 0;
    const end = (doorCorner ? CASE_APOTHEM + 0.1 : CASE_APOTHEM) / 0.866;
    lines.add(
      lift(hex(SHAFT_RADIUS, i), 0.004),
      lift(hex(end, i), 0.004),
      0.022
    );
  }

  return {
    floor: b.build(),
    cut: cutouts(),
    lines,
    stairs: flight.build(),
    stairLines,
  };
}

export const shellMaterial = (
  floor: THREE.Texture,
  boardTexture: THREE.Texture,
  ghost = false
) =>
  inkMaterial({
    ghost,
    vertex: shellVertex,
    fragment: shellFragment,
    uniforms: { tFloor: { value: floor }, tBoards: { value: boardTexture } },
  });

export const cutoutMaterial = (walls: THREE.Texture, ghost = false) =>
  inkMaterial({
    ghost,
    vertex: cutVertex,
    fragment: cutFragment,
    uniforms: { tWalls: { value: walls } },
    cutout: true,
    side: THREE.DoubleSide,
  });
