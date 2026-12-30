/*
  Where the librarian can walk. Walls and railings are thick lines, furniture
  is round, and the librarian is a disc that is pushed out of all of them.
*/

import { COLUMNS } from "./cells";
import { Decor, ladderFoot, Pose } from "./decor";
import {
  ALCOVE_BACK,
  ALCOVE_HALF,
  APOTHEM,
  CASES,
  CASE_APOTHEM,
  DOOR_HALF,
  HALL_HALF,
  hexCorner,
  PITCH,
  SHAFT_RADIUS,
  SIDE,
  STAIR_X,
  Vec2,
} from "./layout";

export const BODY = 0.24;

type Solid = { ax: number; az: number; bx: number; bz: number; r: number };

const line = (ax: number, az: number, bx: number, bz: number, r = 0.05) => ({
  ax,
  az,
  bx,
  bz,
  r,
});

/** What stands still in every cell, around the middle of its room. */
const FIXED: Solid[] = (() => {
  const solids: Solid[] = [];
  for (let i = 0; i < 6; i++) {
    const a = hexCorner(SHAFT_RADIUS + 0.06, i);
    const b = hexCorner(SHAFT_RADIUS + 0.06, i + 1);
    solids.push(line(a.x, a.z, b.x, b.z, 0.06));
  }
  for (const { normal, right } of CASES) {
    const c = { x: -normal.x * CASE_APOTHEM, z: -normal.z * CASE_APOTHEM };
    const h = SIDE / 2 + 0.2;
    solids.push(
      line(
        c.x - right.x * h,
        c.z - right.z * h,
        c.x + right.x * h,
        c.z + right.z * h,
        0.04
      )
    );
  }
  const wall = APOTHEM + 0.07;
  for (const x of [-wall, wall])
    for (const s of [-1, 1])
      solids.push(line(x, s * (DOOR_HALF + 0.08), x, (s * SIDE) / 2, 0.1));
  const x0 = APOTHEM;
  const x1 = PITCH - APOTHEM;
  solids.push(line(x0, HALL_HALF, x1, HALL_HALF));
  const arch = 0.78;
  solids.push(line(x0, -HALL_HALF, STAIR_X - arch, -HALL_HALF, 0.07));
  solids.push(line(STAIR_X + arch, -HALL_HALF, x1, -HALL_HALF, 0.07));
  for (const s of [-1, 1])
    solids.push(
      line(
        STAIR_X + s * ALCOVE_HALF,
        -HALL_HALF,
        STAIR_X + s * ALCOVE_HALF,
        ALCOVE_BACK
      )
    );
  // the newel and the steps behind it
  solids.push(
    line(STAIR_X - 0.9, ALCOVE_BACK + 1, STAIR_X + 0.9, ALCOVE_BACK + 1, 0.12)
  );
  return solids;
})();

const furniture = ({ items }: Decor): Solid[] =>
  items.flatMap((item) => {
    if (item.pose === Pose.Leaning) {
      const foot = ladderFoot(item);
      return [line(foot.x, foot.z, item.x, item.z, 0.22)];
    }
    return item.radius > 0
      ? [line(item.x, item.z, item.x, item.z, item.radius * 0.8)]
      : [];
  });

const GRID = 0.2;
const X0 = -PITCH - 6;
const Z_ROOM = 6;
const NX = Math.ceil((PITCH * COLUMNS + 12) / GRID);
const NZ = Math.ceil((Z_ROOM * 2) / GRID);

export class Floor {
  /** Solids of the rooms to the west, here and to the east. */
  private cells: Solid[][] = [];
  private blocked: Uint8Array | null = null;

  set(decors: Decor[]): void {
    this.cells = decors.map((decor, i) =>
      [...FIXED, ...furniture(decor)].map((s) => {
        const x = (i - 1) * PITCH;
        return { ...s, ax: s.ax + x, bx: s.bx + x };
      })
    );
    this.blocked = null;
  }

  private *near(x: number): Generator<Solid> {
    for (let i = 0; i < this.cells.length; i++) {
      const centre = (i - 1) * PITCH;
      if (x > centre - 6 && x < centre + PITCH - 4) yield* this.cells[i];
    }
  }

  /** Push a point out of everything solid. Returns whether it touched. */
  push(p: Vec2, radius = BODY): boolean {
    let touched = false;
    for (let pass = 0; pass < 3; pass++)
      for (const { ax, az, bx, bz, r } of this.near(p.x)) {
        const dx = bx - ax;
        const dz = bz - az;
        const along = dx * dx + dz * dz;
        const t = along
          ? Math.max(
              0,
              Math.min(1, ((p.x - ax) * dx + (p.z - az) * dz) / along)
            )
          : 0;
        const nx = p.x - (ax + dx * t);
        const nz = p.z - (az + dz * t);
        const d = Math.hypot(nx, nz);
        const reach = r + radius;
        if (d >= reach || d === 0) continue;
        touched = true;
        p.x += (nx / d) * (reach - d);
        p.z += (nz / d) * (reach - d);
      }
    return touched;
  }

  /** On a floor, and not in the shaft or behind a wall. */
  private inside(x: number, z: number): boolean {
    let u = x;
    if (u > PITCH / 2) u -= PITCH;
    else if (u < -PITCH / 2) u += PITCH;
    const inHex = (limit: number) =>
      CASES.every((c) => -(c.normal.x * u + c.normal.z * z) < limit);
    if (Math.abs(u) < APOTHEM + 0.2) {
      if (!inHex(CASE_APOTHEM)) return false;
      const shaft = SHAFT_RADIUS * 0.866;
      return !(
        Math.abs(u) < shaft &&
        CASES.every((c) => -(c.normal.x * u + c.normal.z * z) < shaft)
      );
    }
    if (Math.abs(z) < HALL_HALF) return true;
    const s = ((x - STAIR_X + PITCH * 1.5) % PITCH) - PITCH / 2;
    return Math.abs(s) < 0.8 && z < 0 && z > ALCOVE_BACK + 1.1;
  }

  free(x: number, z: number): boolean {
    if (!this.inside(x, z)) return false;
    const p = { x, z };
    return !this.push(p, BODY - 0.02);
  }

  private grid(): Uint8Array {
    if (this.blocked) return this.blocked;
    const grid = new Uint8Array(NX * NZ);
    for (let j = 0; j < NZ; j++)
      for (let i = 0; i < NX; i++)
        grid[j * NX + i] = this.free(X0 + i * GRID, -Z_ROOM + j * GRID) ? 0 : 1;
    return (this.blocked = grid);
  }

  private clear(a: Vec2, b: Vec2): boolean {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1);
    for (let i = 1; i <= n; i++)
      if (!this.free(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n))
        return false;
    return true;
  }

  /** The walkable point nearest to another, within `reach` metres. */
  nearest(to: Vec2, reach = 2.5): Vec2 | null {
    if (this.free(to.x, to.z)) return to;
    const grid = this.grid();
    let best: Vec2 | null = null;
    let least = reach;
    for (let j = 0; j < NZ; j++)
      for (let i = 0; i < NX; i++) {
        if (grid[j * NX + i]) continue;
        const x = X0 + i * GRID;
        const z = -Z_ROOM + j * GRID;
        const d = Math.hypot(x - to.x, z - to.z);
        if (d < least) {
          least = d;
          best = { x, z };
        }
      }
    return best;
  }

  /** Corners of a way from one point to another, or null. */
  path(from: Vec2, to: Vec2): Vec2[] | null {
    const goal = this.nearest(to);
    if (!goal) return null;
    if (this.clear(from, goal)) return [goal];
    const grid = this.grid();
    const cellOf = ({ x, z }: Vec2) => {
      const ci = Math.round((x - X0) / GRID);
      const cj = Math.round((z + Z_ROOM) / GRID);
      for (let r = 0; r < 4; r++)
        for (let dj = -r; dj <= r; dj++)
          for (let di = -r; di <= r; di++) {
            const k = (cj + dj) * NX + ci + di;
            if (k >= 0 && k < grid.length && !grid[k]) return k;
          }
      return -1;
    };
    const start = cellOf(from);
    const end = cellOf(goal);
    if (start < 0 || end < 0) return null;

    const ei = end % NX;
    const ej = Math.floor(end / NX);
    const cost = new Float32Array(grid.length).fill(Infinity);
    const via = new Int32Array(grid.length).fill(-1);
    const heap: [number, number][] = [[0, start]];
    const pushHeap = (entry: [number, number]) => {
      let i = heap.push(entry) - 1;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (heap[up][0] <= heap[i][0]) break;
        [heap[up], heap[i]] = [heap[i], heap[up]];
        i = up;
      }
    };
    const popHeap = () => {
      const top = heap[0];
      const last = heap.pop() as [number, number];
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          let k = i * 2 + 1;
          if (k >= heap.length) break;
          if (k + 1 < heap.length && heap[k + 1][0] < heap[k][0]) k++;
          if (heap[i][0] <= heap[k][0]) break;
          [heap[k], heap[i]] = [heap[i], heap[k]];
          i = k;
        }
      }
      return top;
    };
    cost[start] = 0;
    while (heap.length) {
      const [, k] = popHeap();
      if (k === end) break;
      const i = k % NX;
      const j = (k - i) / NX;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ni = i + di;
          const nj = j + dj;
          if ((!di && !dj) || ni < 0 || nj < 0 || ni >= NX || nj >= NZ)
            continue;
          const n = nj * NX + ni;
          if (grid[n]) continue;
          const c = cost[k] + (di && dj ? 1.414 : 1);
          if (c >= cost[n]) continue;
          cost[n] = c;
          via[n] = k;
          pushHeap([c + Math.hypot(ni - ei, nj - ej), n]);
        }
    }
    if (via[end] < 0 && end !== start) return null;

    const points: Vec2[] = [goal];
    for (let k = end; k >= 0; k = via[k])
      points.push({
        x: X0 + (k % NX) * GRID,
        z: -Z_ROOM + Math.floor(k / NX) * GRID,
      });
    points.reverse();
    // pull the string tight
    const corners: Vec2[] = [];
    let at = from;
    let i = 0;
    while (i < points.length) {
      let far = i;
      for (let k = points.length - 1; k > i; k--)
        if (this.clear(at, points[k])) {
          far = k;
          break;
        }
      corners.push(points[far]);
      at = points[far];
      i = far + 1;
    }
    return corners;
  }
}
