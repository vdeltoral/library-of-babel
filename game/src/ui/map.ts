/*
  A small model of this room and the four that can be reached from it. It is
  drawn from the same side as the picture, and each room is a button.
*/

import { ISO } from "../camera";
import { nameOf, Room, tailOf } from "../library";

const RADIUS = 31;
const HEIGHT = 11;
/** Between the middles of two rooms of a row, and of two floors. */
const ROW = 68;
const FLOOR = 42;

type P = [number, number];

const s = <K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {}
): SVGElementTagNameMap[K] => {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes))
    element.setAttribute(name, value);
  return element;
};

const path = (points: P[]) =>
  `M${points.map((p) => p.map((n) => n.toFixed(1)).join(" ")).join("L")}Z`;

type Cell = {
  column: number;
  floor: number;
  group: SVGGElement;
  sides: SVGPathElement;
  top: SVGPathElement;
  label: SVGTextElement;
};

export class RoomMap {
  readonly root = s("svg", {
    class: "map",
    viewBox: "-93 -66 186 132",
    role: "group",
    "aria-label": "Map",
  });
  private readonly cells: Cell[];
  private readonly shafts = s("path", { class: "shaft" });
  private readonly halls = [-1, 0].map((column) => ({
    column,
    bar: s("path", { class: "hall" }),
    fire: s("path", {
      class: "fire",
      d: "M0-9C1-5 5-4 5 1C5 4 3 6 0 6C-3 6-5 4-5 1C-5-1-4-2-3-3C-2-1-1-2-1-4C-1-6-1-7 0-9Z",
    }),
  }));
  private yaw = 0;

  constructor(visit: (column: number, floor: number) => void) {
    const cell = (column: number, floor: number): Cell => {
      const here = !column && !floor;
      const group = s("g", { class: here ? "here" : "room" });
      const sides = s("path", { class: "sides" });
      const top = s("path", { class: "top" });
      const label = s("text");
      group.append(sides, top, label);
      if (!here) {
        group.setAttribute("role", "button");
        group.setAttribute("tabindex", "0");
        group.addEventListener("click", () => visit(column, floor));
        group.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          visit(column, floor);
        });
      }
      return { column, floor, group, sides, top, label };
    };
    // from below to above, so that each floor covers the one under it
    this.cells = [cell(0, -1), cell(-1, 0), cell(1, 0), cell(0, 0), cell(0, 1)];
    const [below, west, east, here, above] = this.cells.map((c) => c.group);
    this.root.append(
      this.shafts,
      below,
      ...this.halls.map(({ bar }) => bar),
      west,
      east,
      here,
      ...this.halls.map(({ fire }) => fire),
      above
    );
  }

  /** `x` goes east, `y` up, `z` south, as in the library. */
  private flat(x: number, y: number, z: number): P {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    return [x * cos - z * sin, (x * sin + z * cos) * Math.sin(ISO) - y];
  }

  look(yaw: number): void {
    this.yaw = yaw;
    const corners = [30, 90, 150, 210, 270, 330].map((degrees): P => {
      const a = (degrees * Math.PI) / 180;
      return [Math.cos(a) * RADIUS, Math.sin(a) * RADIUS];
    });
    for (const { column, floor, sides, top, label } of this.cells) {
      const at = (x: number, z: number, y: number) =>
        this.flat(column * ROW + x, floor * FLOOR + y, z);
      top.setAttribute(
        "d",
        path(corners.map(([x, z]) => at(x, z, HEIGHT / 2)))
      );
      // the walls that face the viewer
      const walls = corners.flatMap(([x, z], i) => {
        const [x2, z2] = corners[(i + 1) % 6];
        const facing = (x + x2) * Math.sin(yaw) + (z + z2) * Math.cos(yaw);
        if (facing < 1) return [];
        const y = HEIGHT / 2;
        return path([at(x, z, y), at(x2, z2, y), at(x2, z2, -y), at(x, z, -y)]);
      });
      sides.setAttribute("d", walls.join(""));
      const [x, y] = at(0, 0, HEIGHT / 2);
      label.setAttribute("x", x.toFixed(1));
      label.setAttribute("y", (y + 4.5).toFixed(1));
    }
    for (const { column, bar, fire } of this.halls) {
      const from = column * ROW + RADIUS * 0.7;
      const to = (column + 1) * ROW - RADIUS * 0.7;
      const half = 6;
      const flat = (x: number, z: number) => this.flat(x, -HEIGHT / 2, z);
      bar.setAttribute(
        "d",
        path([
          flat(from, -half),
          flat(to, -half),
          flat(to, half),
          flat(from, half),
        ])
      );
      const [x, y] = this.flat((column + 0.5) * ROW, 0, 0);
      fire.setAttribute(
        "transform",
        `translate(${x.toFixed(1)} ${y.toFixed(1)})`
      );
    }
    this.shafts.setAttribute("d", `M0 ${FLOOR}V${-FLOOR}`);
    for (const column of [-1, 1])
      this.ways[`${column},0`] =
        this.flat(column, 0, 0)[0] < 0 ? "Left" : "Right";
    this.name();
  }

  private readonly ways: Record<string, string> = {
    "0,1": "Up",
    "0,-1": "Down",
  };
  private readonly names = new Map<string, string>();

  private name(): void {
    for (const { column, floor, group } of this.cells) {
      const key = `${column},${floor}`;
      if (this.ways[key])
        group.setAttribute(
          "aria-label",
          `${this.ways[key]}: room ${this.names.get(key) ?? ""}`
        );
    }
  }

  /** `around` has this room too, at 0, 0. */
  show(
    around: { room: Room; column: number; floor: number }[],
    hasFire: (column: number) => boolean
  ): void {
    for (const { room, column, floor } of around) {
      const cell = this.cells.find(
        (c) => c.column === column && c.floor === floor
      );
      if (cell) cell.label.textContent = tailOf(room, 4);
      this.names.set(`${column},${floor}`, nameOf(room));
    }
    for (const { column, fire } of this.halls)
      fire.toggleAttribute("hidden", !hasFire(column));
    this.name();
  }
}
