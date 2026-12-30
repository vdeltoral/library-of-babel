/*
  The rooms that are drawn: a few slots that are filled again and again as the
  librarian walks. A column is a step east, a floor is a step up.
*/

import * as THREE from "three";
import { FLOOR_HEIGHT, PITCH } from "./layout";
import { layOutBooks, RoomBooks } from "./shelves";
import { between, seeded } from "./random";
import { Decor, furnish } from "./decor";

export const COLUMNS = 3;
export const FLOORS = 3;
export const SLOTS = COLUMNS * FLOORS;

export type Cell = {
  column: number;
  floor: number;
  seed: bigint;
  /**
   * A number from 0 to 1 that shifts the pen strokes, plus 1 where the hallway
   * has a fireplace. The strokes repeat, so they do not notice.
   */
  phase: number;
  /** Strength of the two lamps, without the flicker. */
  lamps: [number, number];
  room: RoomBooks;
  decor: Decor;
};

export interface Filled {
  /** Put a room into a slot. */
  fill(slot: number, cell: Cell): void;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

export class Cells {
  readonly slots: (Cell | null)[] = Array(SLOTS).fill(null);
  private readonly cell = new Float32Array(SLOTS * 4);
  private readonly lamps = new Float32Array(SLOTS * 3);
  private readonly attributes: THREE.InstancedBufferAttribute[] = [];
  private readonly parts: Filled[] = [];
  private seedOf: (column: number, floor: number) => bigint = () => 0n;

  /** Give a geometry the place and light of its cell. */
  attach(geometry: THREE.InstancedBufferGeometry, perCell: number): void {
    const add = (name: string, data: Float32Array, size: number) => {
      const attribute = new THREE.InstancedBufferAttribute(
        data,
        size,
        false,
        perCell
      );
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      this.attributes.push(attribute);
    };
    add("iCell", this.cell, 4);
    add("iLamps", this.lamps, 3);
    geometry.instanceCount = perCell * SLOTS;
  }

  add(part: Filled): void {
    this.parts.push(part);
  }

  /** Forget all rooms and use another part of the library. */
  reset(seedOf: (column: number, floor: number) => bigint): void {
    this.seedOf = seedOf;
    this.slots.fill(null);
  }

  slotOf(column: number, floor: number): number {
    return mod(floor, FLOORS) * COLUMNS + mod(column, COLUMNS);
  }

  at(column: number, floor: number): Cell {
    const slot = this.slotOf(column, floor);
    let cell = this.slots[slot];
    if (!cell || cell.column !== column || cell.floor !== floor) {
      cell = this.build(column, floor);
      this.slots[slot] = cell;
      for (const part of this.parts) part.fill(slot, cell);
    }
    return cell;
  }

  private build(column: number, floor: number): Cell {
    const seed = this.seedOf(column, floor);
    const random = seeded(seed, 2);
    const room = layOutBooks(seed);
    const dim = random();
    const lamps: [number, number] = [
      between(random, 0.85, 1.05),
      between(random, 0.85, 1.05),
    ];
    if (dim < 0.2) lamps[0] = between(random, 0.12, 0.3);
    else if (dim < 0.4) lamps[1] = between(random, 0.12, 0.3);
    const decor = furnish(seed);
    return {
      column,
      floor,
      seed,
      phase: random() + (decor.fire ? 1 : 0),
      lamps,
      room,
      decor,
    };
  }

  /**
   * Place the cells around the current room. `floors` says how bright the
   * floors below, around and above are; 0 hides one.
   */
  update(
    column: number,
    floor: number,
    floors: [number, number, number],
    time: number
  ): void {
    for (let f = -1; f <= 1; f++) {
      const brightness = floors[f + 1];
      for (let c = -1; c <= 1; c++) {
        const slot = this.slotOf(column + c, floor + f);
        const at = slot * 4;
        if (brightness <= 0) {
          this.cell[at + 3] = 0;
          continue;
        }
        const cell = this.at(column + c, floor + f);
        this.cell[at] = c * PITCH;
        this.cell[at + 1] = f * FLOOR_HEIGHT;
        this.cell[at + 2] = cell.phase;
        this.cell[at + 3] = brightness;
        this.lamps[slot * 3] = this.lamp(cell, 0, time);
        this.lamps[slot * 3 + 1] = this.lamp(cell, 1, time);
        const next = c < 1 ? this.at(column + c + 1, floor + f) : null;
        this.lamps[slot * 3 + 2] = next ? this.lamp(next, 0, time) : 0;
      }
    }
    for (const attribute of this.attributes) attribute.needsUpdate = true;
  }

  /** A lamp's strength at a moment: it breathes, and a weak one stutters. */
  lamp(cell: Cell, i: 0 | 1, time: number): number {
    const strength = cell.lamps[i];
    const t = time * 1.0 + cell.phase * 90 + i * 37;
    const breath =
      Math.sin(t * 7.3) * 0.5 +
      Math.sin(t * 11.9 + 1.3) * 0.3 +
      Math.sin(t * 2.1);
    const weak = strength < 0.5;
    const stutter = weak && Math.sin(t * 1.7) + Math.sin(t * 5.3) > 1.35;
    return (
      strength * (1 + breath * (weak ? 0.14 : 0.028)) + (stutter ? 0.35 : 0)
    );
  }
}
