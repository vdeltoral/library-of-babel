/*
  What happens: walking, stairs, falling to a far room, and looking at a wall
  of books. The interface around it is in ui/.
*/

import { ISO } from "./camera";
import {
  APOTHEM,
  CASES,
  CASE_APOTHEM,
  FLOOR_HEIGHT,
  HALL_HALF,
  LANDING,
  PITCH,
  SHAFT_RADIUS,
  STAIR_X,
  STAIR_Z,
  Vec2,
} from "./layout";
import { Input } from "./input";
import { Goal, Room, roomAt, seedOf, Shelfmark } from "./library";
import { shared } from "./render/ink";
import { SPINE_DEPTH } from "./render/books";
import { bookIndex, ROOM_BOOKS } from "./shelves";
import { Sound } from "./sound";
import { Stage } from "./stage";
import { Floor } from "./walk";

const TURN = Math.PI / 3;
const HOME_YAW = Math.PI / 12;
const WALK = 2.9;
const RUN = 4.8;
/** Metres per second at the end of a long fall. */
const FALL = 15;
const HOLE = 13;
const AHEAD = 1.3;
const TAU = Math.PI * 2;

export type Mode = "still" | "walk" | "climb" | "leap" | "fall" | "shelf";

/** Things to do where the librarian stands. */
export type Offer = { wall: number | null; stairs: boolean };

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
  take(mark: Shelfmark): void;
};

const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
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
  private offer: Offer = { wall: null, stairs: false };
  private stuck = 0;

  /** A way through the air: stairs, or a leap over the railing. */
  private track: P3[] = [];
  private trackAt = 0;
  private trackDone: () => void = () => undefined;
  private fallSpeed = 0;
  private landing: { from: Vec2; to: Vec2; wall: number } | null = null;
  private landed: () => void = () => undefined;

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
    this.refresh();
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
    if (this.mode !== "fall" && this.mode !== "leap")
      this.watcher.moved(this.room);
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
    this.refresh();
  }

  /** Light the book that is being looked for, if its room is in sight. */
  private seek(): void {
    const { cells, books } = this.stage;
    const { goal } = this;
    const c = goal ? goal.column - this.column : 9;
    const f = goal ? goal.floor - this.floor : 9;
    if (!goal || Math.abs(c) > 1 || Math.abs(f) > 1) {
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

  /** Stand somewhere at once: in the hexagon, or in front of a book. */
  place(room: Room, goal?: Goal): void {
    this.base = { room, column: 0, floor: 0 };
    this.next = null;
    this.column = 0;
    this.floor = 0;
    this.goal = goal ? { goal, column: 0, floor: 0 } : null;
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
    const [ix, iy] = this.input.direction(view.project(at.x, at.y + 0.5, at.z));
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
          if (this.mode !== "walk") return;
        }
      } else {
        const ease = this.path.length > 1 ? 1 : Math.min(1, d / 0.3 + 0.25);
        vx = (dx / d) * ease;
        vz = (dz / d) * ease;
        top = WALK * 1.15;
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
      librarian.speed = Math.min(librarian.speed, moved / dt + 0.4);
      if (this.path.length && moved < 0.2 * wanted * dt) {
        this.stuck += dt;
        if (this.stuck > 0.4) this.stop();
      } else this.stuck = 0;
    }

    if (at.x > 8.6) this.rebase(1, 0);
    else if (at.x < 8.6 - PITCH - 0.6) this.rebase(-1, 0);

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
    if (wall !== this.offer.wall || stairs !== this.offer.stairs) {
      this.offer = { wall, stairs };
      this.watcher.offers(this.offer);
    }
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
    this.offer = { wall: null, stairs: false };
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
   * Go to a room far away: over the railing and down the shaft until it is
   * known where to land.
   */
  async travel(find: Promise<Room>): Promise<void> {
    if (this.mode === "shelf") this.leaveShelf();
    this.stop();
    this.clearOffer();
    if (this.calm.matches) return this.fade(find);

    const { librarian } = this.stage;
    let failed: unknown;
    const found = find.then(
      (room) => room,
      (e) => {
        failed = e;
        return null;
      }
    );
    await this.toRailing();
    this.setMode("leap");
    const { at } = librarian;
    const from = { x: at.x, z: at.z };
    this.sound.leap();
    await new Promise<void>((done) => {
      const d = Math.hypot(at.x, at.z) || 1;
      librarian.heading.x = -at.x / d;
      librarian.heading.z = -at.z / d;
      this.leap = { from, t: 0, done };
    });
    this.rebase(0, -1);
    this.goal = null;
    this.setMode("fall");
    this.sound.wind(true);

    const room = await found;
    // a bad answer still needs a floor to land on
    const goal = room?.origin.goal;
    this.next = {
      room: room ?? this.roomOf(this.column, this.floor - 3),
      column: this.column,
      floor: this.floor - 3,
    };
    this.goal = goal
      ? { goal, column: this.next.column, floor: this.next.floor }
      : null;
    this.landing = null;
    await new Promise<void>((done) => (this.landed = done));
    if (!room) throw failed;
  }

  private leap: { from: Vec2; t: number; done: () => void } | null = null;

  private async toRailing(): Promise<void> {
    const { at } = this.stage.librarian;
    const angle =
      Math.abs(at.x) < APOTHEM
        ? Math.atan2(at.z, at.x)
        : at.x > 0
        ? 0
        : Math.PI;
    const r = SHAFT_RADIUS + 0.55;
    if (Math.hypot(at.x, at.z) < r + 1.2) return;
    await new Promise<void>((done) => {
      const spot = this.ground.nearest(
        { x: Math.cos(angle) * r, z: Math.sin(angle) * r },
        1.5
      );
      if (!spot || !this.walkTo(spot, done)) done();
      // never wait for someone who is stuck
      setTimeout(done, 5000);
    });
    this.stop();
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

  private fly(dt: number): void {
    const { librarian } = this.stage;
    const { at } = librarian;
    if (this.mode === "leap") {
      if (!this.leap) return;
      const { from, done } = this.leap;
      this.leap.t += dt / 0.62;
      const t = Math.min(1, this.leap.t);
      at.x = lerp(from.x, 0, t);
      at.z = lerp(from.z, 0, t);
      at.y = 4 * 1.25 * t * (1 - t);
      librarian.mood = t > 0.15 ? "fall" : "walk";
      librarian.speed = 0;
      if (t >= 1) {
        this.leap = null;
        this.fallSpeed = 3.5;
        done();
      }
      return;
    }

    const last = this.next && this.floor === this.next.floor;
    if (last && !this.landing) {
      const goal = this.goal?.goal;
      const spot = goal ? this.before(goal) : { x: -0.9, z: 3.35 };
      this.landing = {
        from: { x: at.x, z: at.z },
        to: this.ground.nearest(spot) ?? spot,
        wall: goal ? goal.wall : 0,
      };
    }
    // the coat opens like a parachute over the last floors
    const near = this.next ? this.floor - this.next.floor : 9;
    const top = near <= 0 ? 4.2 : near === 1 ? 9 : FALL;
    this.fallSpeed += clamp(top - this.fallSpeed, -30 * dt, 20 * dt);
    at.y -= this.fallSpeed * dt;
    this.sound.windSpeed(this.fallSpeed / FALL);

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
    this.landing = null;
    this.sound.wind(false);
    this.sound.thud();
    if (wall) {
      // turn until the bookcase can be seen
      const { normal } = CASES[wall - 1];
      for (let i = 0; i < 6; i++) {
        const yaw = this.yaw + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * TURN;
        if (normal.x * Math.sin(yaw) + normal.z * Math.cos(yaw) > 0.45) {
          this.yaw = yaw;
          break;
        }
      }
    }
    this.setMode("walk");
    this.watcher.moved(this.room);
    this.look();
    const { landed } = this;
    this.landed = () => undefined;
    landed();
  }

  // ---- the camera

  turn(steps: 1 | -1): void {
    if (this.mode !== "shelf") this.yaw += steps * TURN;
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
      y: at.y + 0.75,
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
    const speed = this.mode === "fall" ? 14 : 6;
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
    if (this.mode !== "shelf") return;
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
    return {
      wall: this.wall,
      shelf: Math.floor(best / 32) + 1,
      book: (best % 32) + 1,
    };
  }

  private point(mark: Shelfmark | null): void {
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
  take(mark: Shelfmark | null = this.pointedAt): void {
    if (!mark || this.mode !== "shelf" || this.taken) return;
    this.point(mark);
    this.taken = mark;
    this.sound.slide();
    this.watcher.take(mark);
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

  private browse(dx: number, dy: number): void {
    let { shelf, book } = this.pointedAt ?? { shelf: 3, book: 16 };
    if (this.pointedAt) {
      book += dx;
      shelf = clamp(shelf - dy, 1, 5);
      if (book < 1) book = 1;
      if (book > 32) book = 32;
    }
    const mark = { wall: this.wall, shelf, book };
    if (dy && this.pointedAt) {
      // the nearest book on the next shelf, not the one with the same number
      const { t } = this.bookAt(this.pointedAt);
      let least = Infinity;
      for (let b = 1; b <= 32; b++) {
        const d = Math.abs(this.bookAt({ ...mark, book: b }).t - t);
        if (d < least) {
          least = d;
          mark.book = b;
        }
      }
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
      this.take(mark);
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

  // ---- input

  private key(code: string): boolean {
    if (this.taken) return false;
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
      if (this.offer.stairs) this.climb(1);
    } else if (code === "PageDown" || code === "KeyF") {
      if (this.offer.stairs) this.climb(-1);
    } else return false;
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

  update(seconds: number): void {
    const dt = Math.min(seconds, 0.05);
    this.time += dt;
    const { librarian, cells, view } = this.stage;
    const { at } = librarian;

    if (this.mode === "walk") this.walk(dt);
    else if (this.mode === "climb") this.ride(dt, 2.5);
    else if (this.mode === "leap" || this.mode === "fall") this.fly(dt);
    else librarian.speed = 0;

    this.film(dt);
    view.fold(dt);
    view.apply();

    // between two floors the upper one is torn open around the librarian
    const between =
      this.mode === "fall" || (this.mode === "climb" && at.y > 0.0001);
    if (this.mode === "climb" || between) {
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
    librarian.light(
      [0, 0, cell.phase, 1],
      [
        cells.lamp(cell, 0, this.time),
        cells.lamp(cell, 1, this.time),
        cells.lamp(cells.at(this.column + 1, this.floor), 0, this.time),
      ]
    );
    librarian.update(dt);
    this.shelve(dt);
    this.stage.iris +=
      (this.irisGoal - this.stage.iris) * (1 - Math.exp(-dt * 3.2));
    this.stage.render(seconds);
  }
}
