/*
  What happens: walking, stairs, travelling to a far room, looking at a wall of
  books, and carrying one away. The interface around it is in ui/.
*/

import { BOOKS, SHELVES } from "../../src/constants";
import { ISO } from "./camera";
import {
  APOTHEM,
  CASES,
  CASE_APOTHEM,
  CASE_DEPTH,
  CASE_WIDTH,
  FLOOR_HEIGHT,
  HALL_HALF,
  LANDING,
  PITCH,
  SHAFT_APOTHEM,
  SHAFT_RADIUS,
  STAIR_X,
  STAIR_Z,
  Vec2,
  WALL_HEIGHT,
} from "./layout";
import { Input } from "./input";
import {
  addressOf,
  between,
  Distance,
  Goal,
  Room,
  roomAt,
  seedOf,
  Shelfmark,
} from "./library";
import { Raven } from "./raven";
import { blaze } from "./render/hall";
import { shared } from "./render/ink";
import { SPINE_DEPTH } from "./render/books";
import { bookIndex, ROOM_BOOKS } from "./shelves";
import { Sound } from "./sound";
import { Stage } from "./stage";
import { Floor } from "./walk";

/**
 * The four views: each looks straight at a bookcase, so that the hexagon looks
 * regular, and in each the row of rooms runs from left to right.
 */
const VIEWS = [30, 150, 210, 330].map((degrees) => (degrees * Math.PI) / 180);
const HOME_YAW = VIEWS[0];
const WALK = 3.4;
const RUN = 5.6;
/** Metres per second at the end of a long fall. */
const FALL = 15;
const RISE = 13;
/** How much faster a journey goes after a key or a click. */
const HASTE = 4;
/** Rooms and floors that are shown one by one on the way to a room. */
const NEAR = 3;
const HOLE = 13;
const AHEAD = 1.3;
const TAU = Math.PI * 2;

/**
 * `led` walks without the player, `act` is a movement on the spot, `dark` is
 * the closed circle in the middle of a long way.
 */
export type Mode =
  | "still"
  | "walk"
  | "led"
  | "climb"
  | "leap"
  | "fall"
  | "rise"
  | "dark"
  | "act"
  | "shelf";

/** Things to do where the librarian stands. */
export type Offer = {
  wall: number | null;
  stairs: boolean;
  /** With a book in the arm, at the railing. */
  rail: boolean;
  /** Near a fireplace. */
  fire: boolean;
};

const NOTHING: Offer = { wall: null, stairs: false, rail: false, fire: false };

/** A book that was taken along. */
export type Carried = {
  room: Room;
  mark: Shelfmark;
  page: number;
  goal: Goal | null;
};

type Flight = {
  /** Seconds until it leaves the hand. */
  wait: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
};
type Tween = {
  t: number;
  time: number;
  step: (t: number) => void;
  done: () => void;
};

type Base = { room: Room; column: number; floor: number };
type P3 = [number, number, number];
type Pose = {
  yaw: number;
  pitch: number;
  scale: number;
  x: number;
  y: number;
  z: number;
};

export type Watcher = {
  /** The librarian is in another room. */
  moved(room: Room): void;
  offers(offer: Offer): void;
  mode(mode: Mode): void;
  /** A book is pointed at, or none. */
  pointed(mark: Shelfmark | null): void;
  take(mark: Shelfmark, lost: boolean): void;
  carries(books: Carried[]): void;
  /** The main menu is asked for. */
  menu(): void;
  /** Books went down the shaft or into the fire. */
  lost(): void;
  /** On the way to a room that is too far to show; then nothing. */
  far(distance: Distance | null): void;
  /** The view has turned. */
  looks(yaw: number): void;
};

const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const isSame = (
  book: Carried,
  room: Room,
  { wall, shelf, book: b }: Shelfmark
) =>
  book.mark.wall === wall &&
  book.mark.shelf === shelf &&
  book.mark.book === b &&
  addressOf(book.room) === addressOf(room);
const nearTurn = (from: number, to: number) =>
  from + ((((to - from + Math.PI) % TAU) + TAU) % TAU) - Math.PI;

export class Game {
  mode: Mode = "still";
  readonly input: Input;
  private base: Base;
  private next: Base | null = null;
  private column = 0;
  private floor = 0;
  private readonly ground = new Floor();
  private time = 0;

  private yaw = HOME_YAW;
  private zoom = 1;
  private path: Vec2[] = [];
  private arrive: (() => void) | null = null;
  private offer: Offer = NOTHING;
  private stuck = 0;

  /** A way through the air: stairs, or a leap over the railing. */
  private track: P3[] = [];
  private trackAt = 0;
  private trackDone: () => void = () => undefined;
  private landing: { from: Vec2; to: Vec2; wall: number } | null = null;
  /** From the rope to the floor. */
  private hop: { from: P3; to: Vec2; t: number } | null = null;
  /** With the hands at the fire. */
  private resting = false;
  private busy = false;
  /** Steps of the game in one frame. */
  private haste = 1;
  private tweens: Tween[] = [];

  /** The books in the arm. The last one is on top. */
  carried: Carried[] = [];
  /** The books that are gone in this game: their places in each room. */
  readonly lost = new Map<string, Set<number>>();
  private flights: Flight[] = [];
  /** The rope after the librarian has let it go. */
  private slip: { x: number; y: number; top: number } | null = null;
  /** The hook on its way up. */
  private hook: (Vec2 & { y: number }) | null = null;
  private burning: { x: number; size: number } | null = null;
  private landed: () => void = () => undefined;
  private readonly raven: Raven;

  private wall = 0;
  private open = 0;
  private opening = 0;
  private readonly pan = { t: 0, y: 0 };
  private shelfZoom = 1;
  private pointedAt: Shelfmark | null = null;
  private pull = 0;
  private taken: Shelfmark | null = null;
  private pullOut = 0;
  private readonly lantern = { t: 0, y: 1.2 };
  /** The book that is being looked for. */
  private goal: { goal: Goal; column: number; floor: number } | null = null;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)");
  irisGoal = 0.5;

  constructor(
    private readonly stage: Stage,
    canvas: HTMLCanvasElement,
    private readonly sound: Sound,
    private readonly watcher: Watcher,
    room: Room
  ) {
    this.base = { room, column: 0, floor: 0 };
    this.raven = new Raven(sound);
    stage.books.missing = ({ column, floor }) =>
      this.missingFrom(addressOf(this.roomOf(column, floor)));
    this.stage.cells.reset((c, f) => seedOf(this.roomOf(c, f)));
    this.input = new Input(canvas, {
      tap: (x, y) => this.tap(x, y),
      hover: (x, y) => this.hover(x, y),
      drag: (dx, dy) => this.drag(dx, dy),
      zoom: (factor) => this.zoomBy(factor),
      key: (code) => this.key(code),
      pans: () => this.mode === "shelf",
    });
    this.stage.librarian.onStep = () => this.sound.step();
    const target = this.home();
    stage.view.target.set(target.x, target.y, target.z);
    stage.view.yaw = this.yaw;
  }

  // ---- rooms

  private roomOf(column: number, floor: number): Room {
    const base =
      this.next && floor <= this.next.floor + 1 ? this.next : this.base;
    return roomAt(base.room, column - base.column, floor - base.floor);
  }

  get room(): Room {
    return this.roomOf(this.column, this.floor);
  }

  private refresh(): void {
    this.ground.set(
      [-1, 0, 1].map(
        (c) => this.stage.cells.at(this.column + c, this.floor).decor
      )
    );
    this.seek();
    if (!["fall", "leap", "rise", "dark"].includes(this.mode))
      this.watcher.moved(this.room);
  }

  /** This room and the ones next to it, for the map. */
  around(): { room: Room; column: number; floor: number }[] {
    return [
      [0, 0],
      [0, -1],
      [-1, 0],
      [1, 0],
      [0, 1],
    ].map(([column, floor]) => ({
      room: this.roomOf(this.column + column, this.floor + floor),
      column,
      floor,
    }));
  }

  /** Whether the hallway east of a room of this floor has a fireplace. */
  hasFire(column: number): boolean {
    return this.stage.cells.at(this.column + column, this.floor).decor.fire;
  }

  // ---- books that are not on their shelves

  /** Taken along or gone for good. */
  private missingFrom(address: string): Set<number> {
    const missing = new Set(this.lost.get(address));
    for (const { room, mark } of this.carried)
      if (addressOf(room) === address)
        missing.add(bookIndex(mark.wall, mark.shelf, mark.book));
    return missing;
  }

  private isLost(room: Room, { wall, shelf, book }: Shelfmark): boolean {
    return !!this.lost.get(addressOf(room))?.has(bookIndex(wall, shelf, book));
  }

  private isMissing(room: Room, mark: Shelfmark): boolean {
    return (
      this.isLost(room, mark) ||
      this.carried.some((book) => isSame(book, room, mark))
    );
  }

  /** Draw the shelves in sight again. */
  private reshelve(): void {
    const { cells, books } = this.stage;
    cells.slots.forEach((cell, slot) => cell && books.fill(slot, cell));
    this.seek();
  }

  private setCarried(books: Carried[]): void {
    this.carried = books;
    this.stage.librarian.carrying = books.length;
    this.reshelve();
    this.watcher.carries(books);
  }

  /** The books in the arm are gone, until a new game begins. */
  private lose(): void {
    for (const { room, mark } of this.carried) {
      const address = addressOf(room);
      const gone = this.lost.get(address) ?? new Set();
      gone.add(bookIndex(mark.wall, mark.shelf, mark.book));
      this.lost.set(address, gone);
    }
    this.setCarried([]);
    this.watcher.lost();
  }

  /** Every book is on its shelf again. */
  restart(room: Room): void {
    // A paused climb, throw or visit to the fire belongs to the old game.
    this.track = [];
    this.trackDone = () => undefined;
    this.tweens = [];
    this.resting = false;
    this.showing = this.taken = null;
    this.open = this.opening = this.pullOut = 0;
    this.point(null);
    this.clearOffer();
    this.setMode("still");
    const { librarian } = this.stage;
    librarian.mood = "walk";
    librarian.toss = null;
    librarian.act = librarian.speed = 0;
    blaze.value = 1;
    this.lost.clear();
    this.setCarried([]);
    this.goal = null;
    this.eye.yaw = this.yaw = HOME_YAW;
    this.place(room);
  }

  /** Move the origin of the world to another cell. */
  private rebase(columns: number, floors: number): void {
    const { librarian, view } = this.stage;
    const dx = -columns * PITCH;
    const dy = -floors * FLOOR_HEIGHT;
    this.column += columns;
    this.floor += floors;
    librarian.at.x += dx;
    librarian.at.y += dy;
    view.target.x += dx;
    view.target.y += dy;
    this.path = this.path.map(({ x, z }) => ({ x: x + dx, z }));
    this.track = this.track.map(([x, y, z]) => [x + dx, y + dy, z]);
    for (const thing of [...this.flights, this.hook, this.slip]) {
      if (!thing) continue;
      thing.x += dx;
      thing.y += dy;
    }
    if (this.slip) this.slip.top += dy;
    if (this.burning) this.burning.x += dx;
    this.refresh();
  }

  /** Light the book that is being looked for, if its room is in sight. */
  private seek(): void {
    const { cells, books } = this.stage;
    const { goal } = this;
    const c = goal ? goal.column - this.column : 9;
    const f = goal ? goal.floor - this.floor : 9;
    if (
      !goal ||
      Math.abs(c) > 1 ||
      Math.abs(f) > 1 ||
      this.isMissing(this.roomOf(goal.column, goal.floor), goal.goal)
    ) {
      books.sought.set(-1, 0);
      shared.uGoal.value.w = 0;
      return;
    }
    const { wall, shelf, book } = goal.goal;
    const i = bookIndex(wall, shelf, book);
    books.sought.set(cells.slotOf(goal.column, goal.floor) * ROOM_BOOKS + i, 1);
    const at = cells.at(goal.column, goal.floor).room.books[i];
    const { centre, right, normal } = CASES[wall - 1];
    shared.uGoal.value.set(
      c * PITCH + centre.x + right.x * at.t + normal.x * 0.7,
      f * FLOOR_HEIGHT + at.y + 0.18,
      centre.z + right.z * at.t + normal.z * 0.7,
      1
    );
  }

  private setMode(mode: Mode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.watcher.mode(mode);
  }

  start(): void {
    this.irisGoal = 1;
    if (this.mode === "still") this.setMode("walk");
  }

  // ---- time

  /** Call `step` with 0 to 1 for some seconds of the game. */
  private tween(time: number, step: (t: number) => void = () => undefined) {
    return new Promise<void>((done) =>
      this.tweens.push({ t: 0, time, step, done })
    );
  }

  private advance(dt: number): void {
    const running = this.tweens;
    this.tweens = [];
    for (const tween of running) {
      tween.t = Math.min(1, tween.t + dt / tween.time);
      tween.step(tween.t);
      if (tween.t < 1) this.tweens.push(tween);
      else tween.done();
    }
  }

  /** The black circle of old films closes, waits a moment, and shuts. */
  private async closeCircle(): Promise<void> {
    await this.circle(1, 0.13, 0.45);
    await this.tween(0.12);
    await this.circle(0.13, 0, 0.12);
  }

  private async openCircle(): Promise<void> {
    await this.circle(0, 0.13, 0.15);
    await this.tween(0.1);
    await this.circle(0.13, 1, 0.5);
  }

  private circle(from: number, to: number, time: number): Promise<void> {
    return this.tween(time, (t) => {
      this.stage.film = lerp(from, to, smooth(t));
    });
  }

  /** Stand somewhere at once: in the hexagon, or in front of a book. */
  place(room: Room, goal?: Goal): void {
    this.base = { room, column: 0, floor: 0 };
    this.next = null;
    this.column = 0;
    this.floor = 0;
    this.goal = goal ? { goal, column: 0, floor: 0 } : null;
    this.flights = [];
    this.hook = this.burning = this.slip = null;
    this.stage.cells.reset((c, f) => seedOf(this.roomOf(c, f)));
    this.refresh();
    const at = goal ? this.before(goal) : { x: -0.9, z: 3.35 };
    const spot = this.ground.nearest(at) ?? at;
    this.stage.librarian.at.set(spot.x, 0, spot.z);
    this.stop();
    const target = this.home();
    this.stage.view.target.set(target.x, target.y, target.z);
  }

  /** Where to stand to reach a book. */
  private before({ wall, shelf, book }: Shelfmark): Vec2 {
    const { right, normal } = CASES[wall - 1];
    const cell = this.stage.cells.at(this.column, this.floor);
    const t = cell.room.books[bookIndex(wall, shelf, book)].t * 0.55;
    const d = CASE_APOTHEM - 1.15;
    return {
      x: right.x * t - normal.x * d,
      z: right.z * t - normal.z * d,
    };
  }

  // ---- walking

  private stop(): void {
    this.path = [];
    this.arrive = null;
  }

  private walkTo(to: Vec2, arrive: (() => void) | null = null): boolean {
    const { at } = this.stage.librarian;
    const path = this.ground.path({ x: at.x, z: at.z }, to);
    if (!path) return false;
    this.path = path;
    this.arrive = arrive;
    this.stuck = 0;
    return true;
  }

  private walk(dt: number): void {
    const { librarian, view } = this.stage;
    const { at, heading } = librarian;
    const led = this.mode === "led";
    const [ix, iy] = led
      ? [0, 0]
      : this.input.direction(view.project(at.x, at.y + 0.5, at.z));
    const right = shared.uRight.value;
    const toward = shared.uToward.value;
    let vx = 0;
    let vz = 0;
    let top = this.input.running ? RUN : WALK;
    if (ix || iy) {
      this.stop();
      this.showing = null;
      // the floor is foreshortened: walk where the thumb points on the screen
      const up = iy * 1.3;
      const d = Math.hypot(ix, up) || 1;
      const strength = Math.hypot(ix, iy);
      vx = ((right.x * ix - toward.x * up) / d) * strength;
      vz = ((right.z * ix - toward.z * up) / d) * strength;
    } else if (this.path.length) {
      const [to] = this.path;
      const dx = to.x - at.x;
      const dz = to.z - at.z;
      const d = Math.hypot(dx, dz);
      const reach = this.path.length > 1 ? 0.14 : 0.06;
      if (d < reach) {
        this.path.shift();
        if (!this.path.length) {
          const { arrive } = this;
          this.arrive = null;
          arrive?.();
          if (this.mode !== "walk" && this.mode !== "led") return;
        }
      } else {
        const ease = this.path.length > 1 ? 1 : Math.min(1, d / 0.3 + 0.25);
        vx = (dx / d) * ease;
        vz = (dz / d) * ease;
        top = WALK;
      }
    }

    const wanted = Math.hypot(vx, vz) * top;
    librarian.speed += (wanted - librarian.speed) * (1 - Math.exp(-dt * 14));
    if (wanted > 0.01) {
      const turn = 1 - Math.exp(-dt * 16);
      heading.x += ((vx * top) / wanted - heading.x) * turn;
      heading.z += ((vz * top) / wanted - heading.z) * turn;
      const h = Math.hypot(heading.x, heading.z);
      if (h > 0.01) {
        heading.x /= h;
        heading.z /= h;
      } else {
        heading.x = (vx * top) / wanted;
        heading.z = (vz * top) / wanted;
      }
      const before = { x: at.x, z: at.z };
      const p = { x: at.x + vx * top * dt, z: at.z + vz * top * dt };
      this.ground.push(p);
      at.x = p.x;
      at.z = p.z;
      const moved = Math.hypot(at.x - before.x, at.z - before.z);
      // legs do not run on the spot against a wall
      if (dt > 0) librarian.speed = Math.min(librarian.speed, moved / dt + 0.4);
      if (this.path.length && moved < 0.2 * wanted * dt) {
        this.stuck += dt;
        if (this.stuck > 0.4) {
          const { arrive } = this;
          this.stop();
          // whoever leads the way must not wait for ever
          if (led) arrive?.();
        }
      } else this.stuck = 0;
    }

    if (at.x > 8.6) this.rebase(1, 0);
    else if (at.x < 8.6 - PITCH - 0.6) this.rebase(-1, 0);

    if (led) return;
    if (at.z < -HALL_HALF - 0.42 && Math.abs(at.x - STAIR_X) < 1) {
      const side = at.x - STAIR_X;
      if (Math.abs(side) > 0.2 && wanted > 0.01) {
        this.climb(side > 0 ? 1 : -1);
        return;
      }
    }
    this.look();
  }

  /** What can be done from here. */
  private look(): void {
    const { at, heading } = this.stage.librarian;
    let wall: number | null = null;
    let best = 0;
    if (Math.abs(at.x) < APOTHEM)
      CASES.forEach(({ normal, right }, i) => {
        const away = CASE_APOTHEM + normal.x * at.x + normal.z * at.z;
        const t = Math.abs(right.x * at.x + right.z * at.z);
        if (away > 1.7 || t > 2.75) return;
        const facing = -(normal.x * heading.x + normal.z * heading.z);
        const score = 3 - away + facing * 0.6;
        if (score > best) {
          best = score;
          wall = i + 1;
        }
      });
    const stairs =
      Math.abs(at.x - STAIR_X) < 1.5 && Math.abs(at.z) < HALL_HALF + 1;
    const out = Math.max(
      Math.abs(at.x),
      ...CASES.map(({ normal }) => -(normal.x * at.x + normal.z * at.z))
    );
    const rail = this.carried.length > 0 && out - SHAFT_APOTHEM < 1.15;
    const fire = this.hearth() !== null;
    const { offer } = this;
    if (
      wall !== offer.wall ||
      stairs !== offer.stairs ||
      rail !== offer.rail ||
      fire !== offer.fire
    ) {
      this.offer = { wall, stairs, rail, fire };
      this.watcher.offers(this.offer);
    }
  }

  /** The middle of a fireplace close by, along the row of rooms. */
  private hearth(): number | null {
    const { at } = this.stage.librarian;
    if (Math.abs(at.z) > HALL_HALF) return null;
    for (const c of [0, -1]) {
      const x = STAIR_X + c * PITCH;
      if (Math.abs(at.x - x) < 1.9 && this.hasFire(c)) return x;
    }
    return null;
  }

  /** Walk to the next room of the row, or take the stairs. */
  visit(column: number, floor: number): void {
    if (this.mode === "shelf") this.leaveShelf();
    if (this.mode !== "walk") return;
    if (floor) this.climb(floor > 0 ? 1 : -1);
    else this.walkTo({ x: column * (PITCH - 3.6), z: 0 });
  }

  // ---- between floors

  private spiral(up: boolean): P3[] {
    const { at } = this.stage.librarian;
    const on = (a: number, r: number, y: number): P3 => [
      STAIR_X + Math.sin(a) * r,
      y,
      STAIR_Z + Math.cos(a) * r,
    ];
    const points: P3[] = [];
    const n = 48;
    for (let i = 0; i <= n; i++)
      points.push(
        on(
          LANDING + ((TAU - 2 * LANDING) * i) / n,
          0.64,
          (FLOOR_HEIGHT * i) / n
        )
      );
    const top = FLOOR_HEIGHT;
    if (up)
      return [
        [at.x, 0, at.z],
        ...points,
        [STAIR_X - 0.1, top, STAIR_Z + 0.85],
        [STAIR_X - 0.1, top, -0.55],
      ];
    return [
      [at.x, top, at.z],
      ...points.reverse(),
      [STAIR_X + 0.1, 0, STAIR_Z + 0.85],
      [STAIR_X + 0.1, 0, -0.55],
    ];
  }

  /** Take the stairs: 1 is up, -1 is down. */
  climb(direction: 1 | -1): void {
    if (this.mode !== "walk") return;
    const { at } = this.stage.librarian;
    const landing = STAIR_Z + 0.95;
    if (at.z > -HALL_HALF - 0.1) {
      this.walkTo({ x: STAIR_X, z: landing }, () => this.climb(direction));
      return;
    }
    this.stop();
    this.setMode("climb");
    this.clearOffer();
    this.goal = null;
    if (direction < 0) this.rebase(0, -1);
    this.follow(this.spiral(direction > 0), () => {
      if (direction > 0) this.rebase(0, 1);
      this.stage.librarian.at.y = 0;
      this.setMode("walk");
      this.watcher.moved(this.room);
    });
  }

  private clearOffer(): void {
    this.offer = NOTHING;
    this.watcher.offers(this.offer);
  }

  private follow(track: P3[], done: () => void): void {
    this.track = track;
    this.trackAt = 0;
    this.trackDone = done;
  }

  private ride(dt: number, speed: number): void {
    const { librarian } = this.stage;
    const { at, heading } = librarian;
    let left = speed * dt;
    while (left > 0 && this.trackAt < this.track.length - 1) {
      const [x, y, z] = this.track[this.trackAt + 1];
      const dx = x - at.x;
      const dy = y - at.y;
      const dz = z - at.z;
      const d = Math.hypot(dx, dy, dz);
      const flat = Math.hypot(dx, dz);
      if (flat > 0.02) {
        const turn = Math.min(1, dt * 14);
        heading.x += (dx / flat - heading.x) * turn;
        heading.z += (dz / flat - heading.z) * turn;
      }
      if (d <= left) {
        at.set(x, y, z);
        left -= d;
        this.trackAt++;
      } else {
        const k = left / d;
        at.set(at.x + dx * k, at.y + dy * k, at.z + dz * k);
        left = 0;
      }
    }
    librarian.speed = speed * 0.8;
    if (this.trackAt >= this.track.length - 1) {
      this.track = [];
      this.trackDone();
    }
  }

  /**
   * Go to another room. A near one is reached step by step. On the way to a far
   * one the picture closes, and opens again where the way ends.
   */
  async travel(find: Promise<Room>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (this.mode === "shelf") this.leaveShelf();
      while (this.mode === "climb" || this.mode === "act")
        await this.tween(0.05);
      this.stop();
      this.clearOffer();
      await (this.calm.matches ? this.fade(find) : this.journey(find));
    } finally {
      this.busy = false;
      this.haste = 1;
      if (this.mode === "led") this.setMode("walk");
    }
    this.look();
  }

  private async journey(find: Promise<Room>): Promise<void> {
    this.setMode("led");
    const railing = this.toRailing();
    railing.catch(() => undefined);
    const room = await find;
    const goal = room.origin.goal;
    const way = between(this.room, room);
    const { steps } = way;

    if (steps && !steps.floors && Math.abs(steps.columns) <= NEAR) {
      this.seekAt(goal, steps.columns, 0);
      await this.runTo(steps.columns);
      return this.reach(goal);
    }
    if (steps && !steps.floors) {
      // along the row, out of the picture
      void this.runTo(Math.sign(steps.columns) * 2);
      await this.tween(0.5);
      await this.closeCircle();
      await this.scurry(way);
      this.place(room, goal);
      this.face(goal, true);
      this.setMode("led");
      return this.openCircle();
    }

    await railing;
    const { columns, floors } = steps ?? { columns: 0, floors: 0 };
    const near = steps && Math.abs(columns) <= NEAR && Math.abs(floors) <= NEAR;
    if (near) {
      this.seekAt(goal, columns, floors);
      const floor = this.floor + floors;
      this.next = {
        room: this.roomOf(this.column, floor),
        column: this.column,
        floor,
      };
      const landed = this.untilLanded();
      await (way.up ? this.throwHook() : this.jump());
      await landed;
      this.setMode("led");
      await this.runTo(columns);
      return columns ? this.reach(goal) : undefined;
    }

    this.goal = null;
    await (way.up ? this.throwHook() : this.jump());
    await this.tween(way.up ? 0.7 : 0.6);
    await this.closeCircle();
    await this.scurry(way);
    this.place(room, goal);
    // one more floor to go
    this.floor = way.up ? -1 : 1;
    this.next = { room, column: 0, floor: 0 };
    this.refresh();
    const { librarian, view } = this.stage;
    librarian.at.set(0, way.up ? 0.2 : FLOOR_HEIGHT - 0.1, 0);
    librarian.mood = way.up ? "hang" : "fall";
    if (way.up) this.hook = { x: 0, y: 11, z: 0 };
    this.airSpeed = 5;
    this.face(goal, true);
    const landed = this.untilLanded();
    this.setMode(way.up ? "rise" : "fall");
    const target = this.home();
    view.target.set(target.x, target.y, target.z);
    void this.openCircle();
    await landed;
  }

  private untilLanded(): Promise<void> {
    return new Promise<void>((done) => (this.landed = done));
  }

  private seekAt(goal: Goal | undefined, column: number, floor: number): void {
    this.goal = goal
      ? { goal, column: this.column + column, floor: this.floor + floor }
      : null;
    this.seek();
  }

  /** Walk without the player. */
  private lead(to: Vec2): Promise<void> {
    return new Promise((done) => {
      if (!this.walkTo(to, done)) done();
    });
  }

  private async runTo(columns: number): Promise<void> {
    const way = Math.sign(columns);
    for (let i = 0; i < Math.abs(columns); i++)
      await this.lead({ x: way * (PITCH - 3.6), z: 0 });
  }

  /** The last steps, to the book that was looked for. */
  private async reach(goal: Goal | undefined): Promise<void> {
    if (!goal) return;
    this.face(goal);
    await this.lead(this.before(goal));
    const { normal } = CASES[goal.wall - 1];
    const { heading } = this.stage.librarian;
    heading.x = -normal.x;
    heading.z = -normal.z;
  }

  /** Feet running in the dark, for a way that nobody could watch to its end. */
  private async scurry(way: Distance): Promise<void> {
    this.setMode("dark");
    this.sound.wind(false);
    this.watcher.far(way);
    for (let i = 0; i < 8; i++) {
      this.sound.step();
      if (i === 4) this.sound.creak();
      await this.tween(0.15 + 0.02 * Math.sin(i * 2.7));
    }
    this.watcher.far(null);
  }

  private async toRailing(): Promise<void> {
    const { at } = this.stage.librarian;
    const angle =
      Math.abs(at.x) < APOTHEM
        ? Math.atan2(at.z, at.x)
        : at.x > 0
        ? 0
        : Math.PI;
    const r = SHAFT_RADIUS + 0.45;
    if (Math.hypot(at.x, at.z) < r + 0.5) return;
    const to = { x: Math.cos(angle) * r, z: Math.sin(angle) * r };
    await this.lead(this.ground.nearest(to, 1.5) ?? to);
  }

  /** Turn to the shaft. */
  private faceShaft(): void {
    const { at, heading } = this.stage.librarian;
    const d = Math.hypot(at.x, at.z) || 1;
    heading.x = -at.x / d;
    heading.z = -at.z / d;
    this.stage.librarian.speed = 0;
  }

  /** Over the railing and down. */
  private async jump(): Promise<void> {
    const { librarian } = this.stage;
    const { at } = librarian;
    this.setMode("leap");
    this.faceShaft();
    this.sound.leap();
    const from = { x: at.x, z: at.z };
    await this.tween(0.62, (t) => {
      at.x = lerp(from.x, 0, t);
      at.z = lerp(from.z, 0, t);
      at.y = 4 * 1.25 * t * (1 - t);
      librarian.mood = t > 0.15 ? "fall" : "walk";
      librarian.speed = 0;
    });
    this.rebase(0, -1);
    this.airSpeed = 3.5;
    this.setMode("fall");
    this.sound.wind(true);
  }

  /**
   * A hook on a rope circles over the head, flies to a railing far above and
   * pulls the librarian up.
   */
  private async throwHook(): Promise<void> {
    const { librarian } = this.stage;
    const { at } = librarian;
    this.setMode("act");
    this.faceShaft();
    librarian.toss = "hook";
    librarian.mood = "cast";
    this.sound.swing();
    void this.tween(0.32).then(() => this.sound.swing());
    await this.tween(0.7, (t) => (librarian.act = t));
    librarian.toss = null;
    await this.tween(0.34, (t) => {
      const k = 1 - (1 - t) * (1 - t);
      this.hook = {
        x: lerp(at.x, 0, k),
        y: lerp(2.3, 11, k),
        z: lerp(at.z, 0, k),
      };
    });
    this.sound.clank();
    await this.tween(0.16);
    this.setMode("leap");
    this.sound.leap();
    librarian.mood = "hang";
    const from = { x: at.x, z: at.z };
    await this.tween(0.55, (t) => {
      const k = smooth(t);
      at.x = lerp(from.x, 0, k);
      at.z = lerp(from.z, 0, k);
      at.y = 1.1 * t * t + 0.35 * Math.sin(Math.PI * t);
    });
    this.airSpeed = 3.2;
    this.setMode("rise");
    this.sound.wind(true);
  }

  private async fade(find: Promise<Room>): Promise<void> {
    const before = this.mode;
    this.irisGoal = 0;
    this.setMode("still");
    try {
      const [room] = await Promise.all([
        find,
        new Promise((done) => setTimeout(done, 450)),
      ]);
      this.place(room, room.origin.goal);
      this.setMode("walk");
    } catch (e) {
      this.setMode(before === "still" ? "walk" : before);
      throw e;
    } finally {
      this.irisGoal = 1;
    }
  }

  private airSpeed = 0;

  private fly(dt: number): void {
    const { librarian } = this.stage;
    const { at } = librarian;
    const goal = this.goal?.goal;
    const left = this.next ? Math.abs(this.floor - this.next.floor) : 9;
    const spot = () => {
      const to = goal ? this.before(goal) : { x: -0.9, z: 3.35 };
      return this.ground.nearest(to) ?? to;
    };
    librarian.speed = 0;

    if (this.mode === "rise") {
      if (this.hop) {
        const { from, to } = this.hop;
        const t = (this.hop.t = Math.min(1, this.hop.t + dt / 0.55));
        at.set(
          lerp(from[0], to.x, t),
          lerp(from[1], 0, t) + 2.4 * t * (1 - t),
          lerp(from[2], to.z, t)
        );
        if (t >= 1) this.land();
        return;
      }
      const top = left === 0 ? 4 : left === 1 ? 8 : RISE;
      this.airSpeed += clamp(top - this.airSpeed, -30 * dt, 16 * dt);
      at.y += this.airSpeed * dt;
      this.sound.windSpeed((this.airSpeed / RISE) * 0.8);
      if (left === 0 && at.y >= 0.8) {
        this.hop = { from: [at.x, at.y, at.z], to: spot(), t: 0 };
        this.landing = { from: at, to: this.hop.to, wall: goal?.wall ?? 0 };
        this.hook = null;
        this.slip = { x: at.x, y: at.y + 1.6, top: at.y + 11 };
        librarian.mood = "hop";
      } else if (at.y >= FLOOR_HEIGHT) this.rebase(0, 1);
      return;
    }

    if (left === 0 && !this.landing)
      this.landing = {
        from: { x: at.x, z: at.z },
        to: spot(),
        wall: goal ? goal.wall : 0,
      };
    // the coat opens like a parachute over the last floors
    const top = left === 0 ? 4.2 : left === 1 ? 9 : FALL;
    this.airSpeed += clamp(top - this.airSpeed, -30 * dt, 20 * dt);
    at.y -= this.airSpeed * dt;
    this.sound.windSpeed(this.airSpeed / FALL);

    if (this.landing) {
      const { from, to } = this.landing;
      const t = smooth(clamp(1 - at.y / (FLOOR_HEIGHT * 0.9), 0, 1));
      at.x = lerp(from.x, to.x, t);
      at.z = lerp(from.z, to.z, t);
      if (at.y <= 0) this.land();
    } else if (at.y <= 0) this.rebase(0, -1);
  }

  private land(): void {
    const { librarian } = this.stage;
    const { wall } = this.landing as { wall: number };
    librarian.at.y = 0;
    librarian.mood = "walk";
    librarian.land();
    const facing = wall ? CASES[wall - 1].normal : { x: 0, z: -1 };
    librarian.heading.x = -facing.x;
    librarian.heading.z = -facing.z;
    if (this.next) this.base = this.next;
    this.next = null;
    this.landing = this.hop = null;
    this.hook = null;
    this.sound.wind(false);
    this.sound.thud();
    if (this.goal) this.face(this.goal.goal);
    this.setMode("walk");
    this.watcher.moved(this.room);
    const { landed } = this;
    this.landed = () => undefined;
    landed();
  }

  // ---- the camera

  turn(steps: 1 | -1): void {
    if (this.mode === "shelf") return;
    const now = VIEWS.findIndex(
      (view) => Math.abs(nearTurn(this.yaw, view) - this.yaw) < 0.1
    );
    this.yaw = nearTurn(this.yaw, VIEWS[(now + steps + 4) % 4]);
  }

  /** Turn to the view that shows a book's wall. */
  private face(goal: Goal | undefined, now = false): void {
    if (!goal) return;
    const { normal } = CASES[goal.wall - 1];
    this.yaw = nearTurn(this.yaw, Math.atan2(normal.x, normal.z));
    if (now) this.eye.yaw = this.yaw;
  }

  private zoomBy(factor: number): void {
    if (this.mode === "shelf")
      this.shelfZoom = clamp(this.shelfZoom * factor, 0.7, 2);
    else this.zoom = clamp(this.zoom * factor, 0.62, 2.1);
  }

  private get roomScale(): number {
    const { width, height } = this.stage.view;
    const fit = Math.min(width / 9.6, height / 7.6);
    return clamp(fit, 64, 170) * this.zoom;
  }

  private get shelfScale(): number {
    const { width, height } = this.stage.view;
    const whole = Math.min(width / 5.5, height / 2.75);
    if (whole > 200) return whole * this.shelfZoom;
    // on a small screen a spine must stay wide enough for a finger
    return Math.max(whole, Math.min(290, height / 2.6)) * this.shelfZoom;
  }

  private home(): Pose {
    const { at } = this.stage.librarian;
    // leave more room for the walls than for the dark in front
    const { width, height } = this.stage.view;
    const ahead =
      this.mode === "still"
        ? // below the title, where that has two lines
          width < height * 0.7
          ? 2
          : 0
        : AHEAD * clamp((width / height) * 1.1, 0.4, 1);
    return {
      yaw: this.yaw,
      pitch: ISO,
      scale: this.roomScale,
      x: at.x - Math.sin(this.yaw) * ahead,
      y: at.y + 0.75 - (height < 480 ? 20 : 0) / this.roomScale,
      z: at.z - Math.cos(this.yaw) * ahead,
    };
  }

  private atWall(): Pose {
    const { centre, right, normal } =
      CASES[this.wall - 1 < 0 ? 0 : this.wall - 1];
    const { t, y } = this.pan;
    return {
      yaw: nearTurn(this.yaw, Math.atan2(normal.x, normal.z)),
      pitch: 0,
      scale: this.shelfScale,
      x: centre.x + right.x * t + normal.x * SPINE_DEPTH,
      y,
      z: centre.z + right.z * t + normal.z * SPINE_DEPTH,
    };
  }

  private film(dt: number): void {
    const { view } = this.stage;
    const home = this.home();
    const speed = this.mode === "fall" || this.mode === "rise" ? 14 : 6;
    const k = 1 - Math.exp(-dt * speed);
    // the usual view, followed smoothly even while a wall is open
    this.eye.yaw += (home.yaw - this.eye.yaw) * (1 - Math.exp(-dt * 7));
    this.eye.scale += (home.scale - this.eye.scale) * (1 - Math.exp(-dt * 10));
    if (this.open === 0) {
      view.target.x += (home.x - view.target.x) * k;
      view.target.y += (home.y - view.target.y) * (1 - Math.exp(-dt * 11));
      view.target.z += (home.z - view.target.z) * k;
      this.eye.x = view.target.x;
      this.eye.y = view.target.y;
      this.eye.z = view.target.z;
    }

    if (!(Math.abs(this.eye.yaw - this.seen) < 0.002)) {
      this.seen = this.eye.yaw;
      this.watcher.looks(this.seen);
    }

    const goal = this.opening;
    const step = dt / 0.75;
    this.open = clamp(this.open + clamp(goal - this.open, -step, step), 0, 1);
    const t = smooth(this.open);
    shared.uOpen.value = t;
    if (this.open > 0) {
      this.clampPan();
      const wall = this.atWall();
      view.yaw = lerp(this.eye.yaw, wall.yaw, t);
      view.pitch = lerp(ISO, 0, t);
      view.scale = Math.exp(
        lerp(Math.log(this.eye.scale), Math.log(wall.scale), t)
      );
      view.target.set(
        lerp(this.eye.x, wall.x, t),
        lerp(this.eye.y, wall.y, t),
        lerp(this.eye.z, wall.z, t)
      );
      // leave out what stands between the reader and the shelves
      view.cut = lerp(14, 0.16, Math.pow(t, 0.35));
    } else {
      view.yaw = this.eye.yaw;
      view.pitch = ISO;
      view.scale = this.eye.scale;
      view.cut = 60;
    }
  }

  private seen = NaN;
  private readonly eye: Pose = {
    yaw: HOME_YAW,
    pitch: ISO,
    scale: 90,
    x: 0,
    y: 0,
    z: 0,
  };

  // ---- a wall of books

  /** Walk to a bookcase of this room and look at its shelves. */
  openWall(wall: number, mark: Shelfmark | null = null): void {
    if (this.mode !== "walk") return;
    const { at } = this.stage.librarian;
    const { normal, right } = CASES[wall - 1];
    const away = CASE_APOTHEM + normal.x * at.x + normal.z * at.z;
    const t = right.x * at.x + right.z * at.z;
    if (away > 1.75 || Math.abs(t) > 2.8 || Math.abs(at.x) > APOTHEM) {
      const spot = {
        x: right.x * t * 0.5 - normal.x * (CASE_APOTHEM - 1.1),
        z: right.z * t * 0.5 - normal.z * (CASE_APOTHEM - 1.1),
      };
      this.walkTo(spot, () => {
        const { x, z } = this.stage.librarian.at;
        if (CASE_APOTHEM + normal.x * x + normal.z * z < 2.2)
          this.enterShelf(wall, mark);
      });
      return;
    }
    this.enterShelf(wall, mark);
  }

  private enterShelf(wall: number, mark: Shelfmark | null): void {
    const { librarian } = this.stage;
    const { normal, right } = CASES[wall - 1];
    this.stop();
    this.wall = wall;
    librarian.heading.x = -normal.x;
    librarian.heading.z = -normal.z;
    librarian.speed = 0;
    const goal =
      this.goal &&
      this.goal.column === this.column &&
      this.goal.floor === this.floor &&
      this.goal.goal.wall === wall
        ? this.goal.goal
        : null;
    const first = mark ?? goal;
    this.pan.t = right.x * librarian.at.x + right.z * librarian.at.z;
    this.pan.y = 1.25;
    this.pointedAt = null;
    if (first) {
      const { t, y } = this.bookAt(first);
      this.pan.t = t;
      this.pan.y = y + 0.15;
    }
    this.lantern.t = this.pan.t;
    this.lantern.y = this.pan.y;
    this.opening = 1;
    this.setMode("shelf");
    this.clearOffer();
    this.point(first);
    this.sound.creak();
  }

  leaveShelf(): void {
    if (this.mode !== "shelf" || this.taken) return;
    this.showing = null;
    this.opening = 0;
    this.point(null);
    this.setMode("walk");
    this.look();
  }

  private bookAt({ wall, shelf, book }: Shelfmark) {
    return this.stage.cells.at(this.column, this.floor).room.books[
      bookIndex(wall, shelf, book)
    ];
  }

  private clampPan(): void {
    const { width, height } = this.stage.view;
    const w = Math.max(0, 2.72 - width / 2 / this.shelfScale);
    const h = height / 2 / this.shelfScale;
    this.pan.t = clamp(this.pan.t, -w, w);
    const low = 0.02 + h;
    const high = 2.62 - h;
    this.pan.y = low > high ? 1.45 : clamp(this.pan.y, low, high);
  }

  private under(x: number, y: number): Shelfmark | null {
    const { view, cells } = this.stage;
    const t = this.pan.t + (x - view.width / 2) / view.scale;
    const h = this.pan.y - (y - view.height / 2) / view.scale;
    this.lantern.t = t;
    this.lantern.y = h;
    const { boxes } = cells.at(this.column, this.floor).room;
    const first = bookIndex(this.wall, 1, 1);
    let best: number | null = null;
    let least = 0.05;
    for (let i = first; i < first + ROOM_BOOKS / 4; i++) {
      const box = boxes[i];
      const dt = Math.max(box.left - t, 0, t - box.right);
      const dy = Math.max(box.bottom - h, 0, h - box.top);
      const d =
        Math.hypot(dt, dy) + Math.abs(t - (box.left + box.right) / 2) * 0.01;
      if (d < least) {
        least = d;
        best = i - first;
      }
    }
    if (best === null) return null;
    const mark = {
      wall: this.wall,
      shelf: Math.floor(best / 32) + 1,
      book: (best % 32) + 1,
    };
    return this.isLost(this.room, mark) ? null : mark;
  }

  private point(mark: Shelfmark | null): void {
    if (mark && this.isLost(this.room, mark)) mark = null;
    const same =
      mark?.wall === this.pointedAt?.wall &&
      mark?.shelf === this.pointedAt?.shelf &&
      mark?.book === this.pointedAt?.book;
    if (same) return;
    this.pointedAt = mark;
    this.pull = 0;
    if (mark && this.mode === "shelf") this.sound.brush();
    this.watcher.pointed(mark);
  }

  /** Take the pointed book from the shelf. */
  take(mark: Shelfmark | null = this.pointedAt, linked = false): void {
    if (!mark || this.mode !== "shelf" || this.taken) return;
    const lost = this.isLost(this.room, mark);
    if (lost && !linked) return;
    // the gap that a book in the arm has left
    const held = this.carried.find((book) => isSame(book, this.room, mark));
    if (held) return this.giveBack(held);
    this.point(mark);
    this.taken = mark;
    this.sound.slide();
    this.watcher.take(mark, lost);
  }

  /** What is known about a book of this room, if it was looked for. */
  goalAt({ wall, shelf, book }: Shelfmark): Goal | null {
    const { goal } = this;
    return goal &&
      goal.column === this.column &&
      goal.floor === this.floor &&
      goal.goal.wall === wall &&
      goal.goal.shelf === shelf &&
      goal.goal.book === book
      ? goal.goal
      : null;
  }

  /** Open the wall with a book on it, and then the book. */
  show(mark: Shelfmark): void {
    this.openWall(mark.wall, mark);
    this.showing = mark;
  }

  private showing: Shelfmark | null = null;

  /** Put it back. */
  putBack(): void {
    if (!this.taken) return;
    this.taken = null;
    this.sound.slide();
  }

  // ---- a book in the arm

  /** Take the open book along. */
  carry(page: number): void {
    if (this.taken) this.takeAlong([this.taken], page);
  }

  /** Take all books of the shelf that the open one is from. */
  carryShelf(page: number): void {
    if (!this.taken) return;
    const { wall, shelf } = this.taken;
    const marks: Shelfmark[] = [];
    for (let book = 1; book <= BOOKS; book++)
      if (!this.isMissing(this.room, { wall, shelf, book }))
        marks.push({ wall, shelf, book });
    this.takeAlong(marks, page);
  }

  private takeAlong(marks: Shelfmark[], page: number): void {
    const { room } = this;
    this.setCarried([
      ...this.carried,
      ...marks.map((mark) => {
        const goal = this.goalAt(mark);
        return {
          room,
          mark,
          goal,
          page: mark.book === this.taken?.book ? page : goal?.page ?? 1,
        };
      }),
    ]);
    this.taken = null;
    this.pullOut = 0;
    this.leaveShelf();
    if (marks.length > 1) this.sound.heap();
  }

  /** Back to its shelf: the one on top, or the one that belongs in a gap. */
  giveBack(book = this.carried[this.carried.length - 1]): void {
    this.setCarried(this.carried.filter((other) => other !== book));
    this.sound.slide();
    if (this.mode === "walk") this.look();
  }

  /** The arm swings; `release` is called when it is over the railing. */
  private async swing(release: () => void): Promise<void> {
    const { librarian } = this.stage;
    librarian.toss = "book";
    librarian.mood = "throw";
    this.sound.swing();
    let done = false;
    await this.tween(0.85, (t) => {
      librarian.act = t;
      if (t < 0.5 || done) return;
      done = true;
      librarian.toss = null;
      release();
      this.lose();
    });
    librarian.mood = "walk";
    librarian.act = 0;
  }

  /** Over the railing with it. */
  async throwBook(): Promise<void> {
    if (!this.offer.rail || this.mode !== "walk") return;
    this.stop();
    this.clearOffer();
    this.setMode("act");
    this.faceShaft();
    const { at, heading } = this.stage.librarian;
    let last = 0;
    await this.swing(() => {
      const d = Math.hypot(at.x, at.z);
      const n = this.carried.length;
      const pause = Math.min(0.075, 2 / n);
      const stray = () => (Math.random() - 0.5) * (n > 1 ? 1 : 0);
      for (let i = 0; i < n; i++)
        this.flights.push({
          wait: i * pause,
          x: at.x + heading.x * 0.5 + stray() * 0.4,
          y: 1.75 + stray() * 0.3,
          z: at.z + heading.z * 0.5 + stray() * 0.4,
          vx: heading.x * d * 1.15 + stray() * 1.3,
          vy: 2.9 + stray() * 1.6,
          vz: heading.z * d * 1.15 + stray() * 1.3,
          t: Math.random(),
        });
      last = (n - 1) * pause;
      for (let i = 0; i < Math.min(n, 5); i++)
        this.sound.flutter(2.6, i * 0.31);
      if (n > 1) this.sound.heap();
    });
    await this.tween(last + 0.01);
    this.setMode("walk");
    this.look();
  }

  /** Into the fire with it. */
  async burnBook(): Promise<void> {
    if (!this.carried.length) return;
    const x = await this.toFire();
    if (x === null) return;
    const { at, heading } = this.stage.librarian;
    let last = 0;
    await this.swing(() => {
      const from: P3 = [at.x + heading.x * 0.5, 1.6, at.z + heading.z * 0.5];
      const n = this.carried.length;
      const pause = Math.min(0.13, 1.8 / n);
      last = (n - 1) * pause;
      for (let i = 0; i < n; i++) void this.feed(from, x, i * pause);
      void this.tween(0.42 + last / 2).then(() => this.ignite(x, last));
    });
    await this.tween(last + 0.01);
    await this.tween(1.1);
    this.setMode("walk");
    this.look();
  }

  /** Put everything down and hold the hands to the fire. */
  async warmUp(): Promise<void> {
    if ((await this.toFire()) === null) return;
    const { librarian } = this.stage;
    librarian.mood = "warm";
    librarian.act = 0;
    await this.tween(0.5, (t) => (librarian.act = t));
    this.sound.set();
    await this.tween(0.45, (t) => (librarian.act = 1 + t));
    // until something else is to be done
    this.resting = true;
    for (let i = 0; i < 60 && this.resting; i++) await this.tween(0.1);
    this.resting = false;
    await this.tween(0.4, (t) => (librarian.act = 2 - t));
    await this.tween(0.4, (t) => (librarian.act = 1 - t));
    librarian.mood = "walk";
    librarian.act = 0;
    this.setMode("walk");
    this.look();
  }

  /** Walk to the hearth, on the side that shows it. */
  private async toFire(): Promise<number | null> {
    const start = this.hearth();
    if (start === null || this.mode !== "walk") return null;
    this.stop();
    this.clearOffer();
    // a view from the stairs shows the fireplace
    if (Math.cos(this.yaw) > 0)
      this.yaw = nearTurn(this.yaw, VIEWS[Math.sin(this.yaw) > 0 ? 1 : 2]);
    this.setMode("led");
    await this.lead({ x: start - 0.5, z: -0.1 });
    this.setMode("act");
    const { at, heading } = this.stage.librarian;
    const x = this.hearth() ?? at.x;
    const dx = x - at.x;
    const dz = HALL_HALF - at.z;
    const d = Math.hypot(dx, dz);
    heading.x = dx / d;
    heading.z = dz / d;
    this.stage.librarian.speed = 0;
    await this.tween(0.25);
    return x;
  }

  /** One book on its way into the fire. */
  private async feed(from: P3, x: number, wait: number): Promise<void> {
    const flight = {
      wait,
      x: from[0],
      y: from[1],
      z: from[2],
      vx: 0,
      vy: 0,
      vz: 0,
      t: 0,
    };
    this.flights.push(flight);
    await this.tween(wait + 0.001);
    const [x0, y0, z0] = from;
    // the hallway may have moved to another cell on the way
    await this.tween(0.42, (t) => {
      flight.x = lerp(x0, x, t);
      flight.y = lerp(y0, 0.4, t) + 1.6 * t * (1 - t);
      flight.z = lerp(z0, HALL_HALF - 0.05, t);
    });
    this.flights = this.flights.filter((other) => other !== flight);
  }

  private async ignite(x: number, longer: number): Promise<void> {
    this.burning = { x, size: 1 };
    this.sound.burn();
    await this.tween(0.25, (t) => (blaze.value = lerp(1, 1.75, t)));
    await this.tween(2.4 + longer, (t) => {
      blaze.value = 1.75 + 0.12 * Math.sin(t * 40);
    });
    await this.tween(0.9, (t) => {
      blaze.value = lerp(1.75, 1, smooth(t));
      if (this.burning) this.burning.size = 1 - smooth(t);
    });
    this.burning = null;
  }

  /** What is in the air, and what burns. */
  private toss(dt: number): void {
    const { librarian } = this.stage;
    const { flights, burning, hook, slip } = this;
    librarian.sprites = [];
    for (const flight of flights) {
      flight.wait -= dt;
      if (flight.wait > 0) continue;
      flight.t += dt;
      if (flight.vy) {
        flight.vy = Math.max(-7.5, flight.vy - 8 * dt);
        const drag = Math.exp(-0.9 * dt);
        flight.vx *= drag;
        flight.vz *= drag;
        flight.x += flight.vx * dt;
        flight.y += flight.vy * dt;
        flight.z += flight.vz * dt;
      }
      const frames = ["fly0", "fly1", "fly2", "fly1"] as const;
      librarian.sprites.push({
        part: frames[Math.floor(flight.t * 11) % 4],
        at: flight,
        // lost in the dark of the shaft
        height: 0.5 * clamp((flight.y + 9) / 5, 0, 1),
        angle: 0.35 * Math.sin(flight.t * 5.5),
      });
    }
    this.flights = this.flights.filter(({ y }) => y >= -9);
    if (slip) slip.y += 15 * dt;
    if (slip && slip.y > slip.top) this.slip = null;
    librarian.loose = slip && [
      { x: slip.x, y: slip.y, z: 0 },
      { x: slip.x, y: slip.top, z: 0 },
    ];
    if (burning)
      librarian.sprites.push({
        part: "burning",
        at: { x: burning.x, y: 0.2, z: HALL_HALF - 0.03 },
        height: 0.3 * burning.size,
        pin: [0.5, 0],
      });
    // out of sight, the hook stays that far above
    if (hook) {
      if (this.mode === "rise" || this.mode === "leap")
        hook.y = librarian.at.y + 11;
      librarian.sprites.push({
        part: "hook",
        at: hook,
        height: 0.55,
        pin: [0.5, 0.1],
      });
    }
    librarian.rope = hook;
  }

  private browse(dx: number, dy: number): void {
    const start = this.pointedAt ?? { wall: this.wall, shelf: 3, book: 16 };
    const mark = { wall: this.wall, shelf: start.shelf, book: start.book };
    if (this.pointedAt && dx) {
      do {
        mark.book += dx;
        if (mark.book < 1 || mark.book > BOOKS) return;
      } while (this.isLost(this.room, mark));
    } else if (this.pointedAt || this.isLost(this.room, mark)) {
      // Keep the same spot across uneven rows, skipping empty shelves.
      const { t } = this.bookAt(start);
      let least = Infinity;
      for (let shelf = 1; shelf <= SHELVES; shelf++) {
        if (this.pointedAt && (start.shelf - shelf) * dy <= 0) continue;
        for (let book = 1; book <= BOOKS; book++) {
          const other = { wall: this.wall, shelf, book };
          if (this.isLost(this.room, other)) continue;
          const d =
            Math.abs(this.bookAt(other).t - t) +
            CASE_WIDTH * Math.abs(shelf - start.shelf);
          if (d < least) {
            least = d;
            mark.shelf = shelf;
            mark.book = book;
          }
        }
      }
      if (least === Infinity) return;
    }
    this.point(mark);
    const { t, y } = this.bookAt(mark);
    this.lantern.t = t;
    this.lantern.y = y + 0.2;
    const { width, height } = this.stage.view;
    const w = width / 2 / this.shelfScale - 0.35;
    const h = height / 2 / this.shelfScale - 0.45;
    this.pan.t = clamp(this.pan.t, t - Math.max(w, 0), t + Math.max(w, 0));
    this.pan.y = clamp(
      this.pan.y,
      y - Math.max(h, 0),
      y + Math.max(h, 0) + 0.2
    );
  }

  private shelve(dt: number): void {
    const { books, cells } = this.stage;
    const slot = cells.slotOf(this.column, this.floor) * ROOM_BOOKS;
    this.pull += (1 - this.pull) * (1 - Math.exp(-dt * 16));
    this.pullOut = clamp(this.pullOut + (this.taken ? dt : -dt) / 0.22, 0, 1);
    if (this.showing && this.mode === "shelf" && this.open === 1) {
      const mark = this.showing;
      this.showing = null;
      this.take(mark, true);
    }
    const { pointedAt } = this;
    if (pointedAt) {
      const { wall, shelf, book } = pointedAt;
      books.picked.set(
        slot + bookIndex(wall, shelf, book),
        this.pull * 0.075 + this.pullOut * 0.07,
        this.pull * 0.014,
        this.pullOut >= 1 ? 1 : 0
      );
    } else books.picked.set(-1, 0, 0, 0);

    if (this.goal) books.sought.y = 0.55 + 0.35 * Math.sin(this.time * 3.2);
    this.gild();
    if (this.open > 0 && this.wall) {
      const { centre, right, normal } = CASES[this.wall - 1];
      const light = shared.uLantern.value;
      const t = smooth(this.open);
      const { t: along, y } = this.lantern;
      light.x = lerp(light.x, centre.x + right.x * along + normal.x * 1.25, t);
      light.y = lerp(light.y, y, t);
      light.z = lerp(light.z, centre.z + right.z * along + normal.z * 1.25, t);
      light.w = lerp(light.w, 1.35, t);
    }
  }

  /** Golden borders around what was looked for and what is pointed at. */
  private gild(): void {
    const { cells, gold } = this.stage;
    const pulse = 0.86 + 0.14 * Math.sin(this.time * 3.2);
    const { pointedAt } = this;
    const sought = this.goal && this.roomOf(this.goal.column, this.goal.floor);
    const goal =
      sought && this.goal && this.isMissing(sought, this.goal.goal)
        ? null
        : this.goal;
    const c = goal ? goal.column - this.column : 9;
    const f = goal ? goal.floor - this.floor : 9;
    const around = (
      { wall, shelf, book }: Shelfmark,
      column: number,
      floor: number
    ): [number, number, number, number] => {
      const { boxes } = cells.at(this.column + column, this.floor + floor).room;
      const { left, bottom, right, top } = boxes[bookIndex(wall, shelf, book)];
      return [left, bottom, right, top];
    };
    const same = (a: Shelfmark | null, b: Shelfmark | null) =>
      !!a &&
      !!b &&
      a.wall === b.wall &&
      a.shelf === b.shelf &&
      a.book === b.book;

    const chosen = goal && !c && !f && same(goal.goal, pointedAt);
    gold.wall.hide();
    gold.book.hide();
    if (goal && Math.abs(c) <= 1 && Math.abs(f) <= 1) {
      const { wall } = goal.goal;
      const [x, y] = [c * PITCH, f * FLOOR_HEIGHT];
      const w = CASE_WIDTH / 2 + 0.04;
      const box = [-w, 0.02, w, WALL_HEIGHT + 0.12] as const;
      const far = pulse * (1 - smooth(this.open));
      gold.wall.show(wall, x, y, [...box], CASE_DEPTH + 0.03, far);
      const out = SPINE_DEPTH + (chosen ? this.pull * 0.075 : 0) + 0.004;
      if (!chosen || this.pullOut < 0.5)
        gold.book.show(wall, x, y, around(goal.goal, c, f), out, pulse);
    }
    if (pointedAt && !chosen && this.pullOut < 0.5)
      gold.pointed.show(
        pointedAt.wall,
        0,
        0,
        around(pointedAt, 0, 0),
        SPINE_DEPTH + this.pull * 0.075 + 0.004,
        this.pull
      );
    else gold.pointed.hide();
  }

  // ---- input

  private key(code: string): boolean {
    if (this.taken) return false;
    if (this.resting) {
      this.resting = false;
      return true;
    }
    if (this.busy) {
      this.haste = HASTE;
      return true;
    }
    if (this.mode === "shelf") {
      const step: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        KeyA: [-1, 0],
        ArrowRight: [1, 0],
        KeyD: [1, 0],
        ArrowUp: [0, 1],
        KeyW: [0, 1],
        ArrowDown: [0, -1],
        KeyS: [0, -1],
      };
      if (step[code]) this.browse(...step[code]);
      else if (code === "Enter" || code === "Space") this.take();
      else if (code === "Escape") this.leaveShelf();
      else return false;
      return true;
    }
    if (code === "KeyQ") this.turn(-1);
    else if (code === "KeyE") this.turn(1);
    else if (code === "Enter" || code === "Space") {
      if (this.mode === "walk" && this.offer.wall)
        this.openWall(this.offer.wall);
    } else if (code === "PageUp" || code === "KeyR") {
      this.climb(1);
    } else if (code === "PageDown" || code === "KeyF") {
      this.climb(-1);
    } else if (code === "KeyT") void this.throwBook();
    else if (code === "KeyB") void this.burnBook();
    else if (code === "KeyH") void this.warmUp();
    else if (code === "Escape") this.watcher.menu();
    else return false;
    return true;
  }

  private hover(x: number, y: number): void {
    if (this.mode === "shelf" && !this.taken && this.open > 0.9)
      this.point(this.under(x, y));
  }

  private drag(dx: number, dy: number): void {
    if (this.mode !== "shelf") return;
    this.pan.t -= dx / this.stage.view.scale;
    this.pan.y += dy / this.stage.view.scale;
    this.clampPan();
    this.lantern.t = this.pan.t;
    this.lantern.y = this.pan.y;
  }

  private tap(x: number, y: number): void {
    this.resting = false;
    if (this.busy) {
      this.haste = HASTE;
      return;
    }
    if (this.mode === "shelf") {
      if (this.open < 0.9) return;
      const mark = this.under(x, y);
      if (mark) this.take(mark);
      return;
    }
    if (this.mode !== "walk") return;

    const { origin, direction } = this.stage.view.ray(x, y);
    for (const c of [0, 1, -1])
      for (let i = 0; i < 4; i++) {
        if (shared.uUp.value[i] < 0.6) continue;
        const { normal, right } = CASES[i];
        const facing = normal.x * direction.x + normal.z * direction.z;
        if (facing > -0.05) continue;
        const ox = origin.x - c * PITCH;
        const away =
          (CASE_APOTHEM + normal.x * ox + normal.z * origin.z) / -facing;
        const h = origin.y + direction.y * away;
        const t =
          right.x * (ox + direction.x * away) +
          right.z * (origin.z + direction.z * away);
        if (h < 0.06 || h > 2.75 || Math.abs(t) > 2.7) continue;
        if (c === 0) this.openWall(i + 1);
        else {
          const spot = {
            x: c * PITCH + right.x * t * 0.5 - normal.x * (CASE_APOTHEM - 1.1),
            z: right.z * t * 0.5 - normal.z * (CASE_APOTHEM - 1.1),
          };
          this.walkTo(spot, () => this.openWall(i + 1));
        }
        return;
      }

    const k = -origin.y / direction.y;
    const at = { x: origin.x + direction.x * k, z: origin.z + direction.z * k };
    if (
      Math.abs(at.x - STAIR_X) < 1.1 &&
      at.z < -HALL_HALF - 0.1 &&
      at.z > STAIR_Z - 1.8
    ) {
      this.climb(at.x > STAIR_X ? 1 : -1);
      return;
    }
    this.walkTo(at);
  }

  // ---- every frame

  /** What moves. */
  private step(dt: number): void {
    const { librarian } = this.stage;
    this.advance(dt);
    if (this.mode === "walk" || this.mode === "led") this.walk(dt);
    else if (this.mode === "climb") this.ride(dt, 3);
    else if (this.mode === "fall" || this.mode === "rise") this.fly(dt);
    else librarian.speed = 0;
    this.toss(dt);
    this.raven.update(
      dt,
      {
        at: librarian.at,
        column: this.column,
        floor: this.floor,
        quiet: this.mode === "walk" || this.mode === "shelf",
      },
      librarian.sprites
    );
  }

  /** The crackle of the nearest fire, on its side of the picture. */
  private hearFire(): void {
    const { at } = this.stage.librarian;
    let near = 99;
    let pan = 0;
    for (const c of [0, -1]) {
      if (!this.hasFire(c)) continue;
      const dx = STAIR_X + c * PITCH - at.x;
      const dz = HALL_HALF - at.z;
      const d = Math.hypot(dx, dz, at.y);
      if (d > near) continue;
      near = d;
      pan = (dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw)) / 6;
    }
    const flying = ["fall", "rise", "dark", "still"].includes(this.mode);
    const level = flying ? 0 : clamp(1.15 - near / 7.5, 0, 1);
    this.sound.fire(level * level * (blaze.value > 1.05 ? 1.6 : 1), pan);
  }

  update(seconds: number): void {
    const dt = Math.min(seconds, 0.05);
    this.time += dt;
    shared.uTime.value = this.time * (this.calm.matches ? 0.35 : 1);
    const { librarian, reflection, cells, view, moths } = this.stage;
    const { at } = librarian;

    for (let i = 0; i < this.haste; i++) this.step(dt);

    this.film(dt);
    view.fold(dt, this.mode === "climb");
    view.apply();

    // between two floors the upper one is torn open around the librarian
    if (["climb", "fall", "rise"].includes(this.mode)) {
      const t = clamp(at.y / FLOOR_HEIGHT, 0, 1);
      const toward = shared.uToward.value;
      const reach = (FLOOR_HEIGHT - at.y) * shared.uSlope.value;
      shared.uFloor.value = FLOOR_HEIGHT;
      shared.uHole.value.set(
        at.x + toward.x * reach,
        at.z + toward.z * reach,
        Math.max(0.0001, HOLE * Math.pow(1 - t, 1.35))
      );
      cells.update(
        this.column,
        this.floor,
        [0.8, lerp(1, 0.8, t), 1],
        this.time
      );
      librarian.ground = this.mode === "climb" ? at.y : 0;
    } else {
      shared.uFloor.value = 0;
      shared.uHole.value.z = 0;
      cells.update(this.column, this.floor, [0.8, 1, 0], this.time);
      librarian.ground = 0;
    }

    const cell = cells.at(this.column, this.floor);
    for (const figure of [librarian, reflection])
      figure.light(
        [0, 0, cell.phase, 1],
        [
          cells.lamp(cell, 0, this.time),
          cells.lamp(cell, 1, this.time),
          cells.lamp(cells.at(this.column + 1, this.floor), 0, this.time),
        ]
      );
    this.hearFire();
    moths.update(dt, at, this.column, this.floor, cells, () =>
      this.sound.whirr()
    );
    librarian.update(dt);
    reflection.reflect(
      librarian,
      (c) => !cells.at(this.column + c, this.floor).decor.fire
    );
    this.shelve(dt);
    this.stage.iris +=
      (this.irisGoal - this.stage.iris) * (1 - Math.exp(-dt * 3.2));
    this.stage.render(seconds);
  }
}
