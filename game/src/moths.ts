/* Moths circle the lamps. They flee from the librarian, and come back later. */

import { Cells, FLOORS, SLOTS } from "./cells";
import { Glow, Pose } from "./decor";
import { LAMPS, PITCH } from "./layout";

const NEAR = 1.35;
const CLEAR = 2.8;

type Lamp = {
  /** How far they have gone, 0 to 1. */
  flown: number;
  fled: boolean;
  /** Seconds before they dare to return. */
  wait: number;
  /** The way they went, in radians. */
  way: number;
};

export class Moths {
  /** For each slot: how far the moths of both lamps are gone, and which way. */
  readonly scare = new Float32Array(SLOTS * 4);
  private readonly lamps = new Map<string, Lamp>();

  update(
    dt: number,
    at: { x: number; y: number; z: number },
    column: number,
    floor: number,
    cells: Cells,
    fled: () => void
  ): void {
    this.scare.fill(0);
    const kept = new Set<string>();
    for (let c = -1; c <= 1; c++)
      LAMPS.forEach(({ x, z }, i) => {
        const key = `${column + c},${floor},${i}`;
        kept.add(key);
        const lamp = this.lamps.get(key) ?? {
          flown: 0,
          fled: false,
          wait: 0,
          way: 0,
        };
        this.lamps.set(key, lamp);
        const dx = c * PITCH + x - at.x;
        const dz = z - at.z;
        const d = Math.hypot(dx, dz);
        if (!lamp.fled && d < NEAR && Math.abs(at.y) < 1) {
          lamp.fled = true;
          lamp.wait = 8 + Math.random() * 6;
          lamp.way = Math.atan2(dz, dx);
          const glow = i ? Glow.LampB : Glow.LampA;
          const { items } = cells.at(column + c, floor).decor;
          if (items.some((o) => o.pose === Pose.Moth && o.glow === glow))
            fled();
        }
        if (lamp.fled && d > CLEAR && (lamp.wait -= dt) < 0) lamp.fled = false;
        lamp.flown = Math.max(
          0,
          Math.min(1, lamp.flown + (lamp.fled ? dt / 1.5 : -dt / 3.5))
        );
        const slot = cells.slotOf(column + c, floor) * 4;
        this.scare[slot + i] = lamp.flown;
        this.scare[slot + 2 + i] = lamp.way;
      });
    // what is left behind is calm again
    if (this.lamps.size > LAMPS.length * FLOORS)
      for (const key of this.lamps.keys())
        if (!kept.has(key)) this.lamps.delete(key);
  }
}
