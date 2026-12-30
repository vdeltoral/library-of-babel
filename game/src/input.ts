/* Keys, mouse and fingers, turned into walking, taps, drags and zooming. */

export type InputHandler = {
  tap(x: number, y: number): void;
  hover(x: number, y: number): void;
  drag(dx: number, dy: number): void;
  zoom(factor: number, x: number, y: number): void;
  key(code: string): boolean;
  /** Dragging moves the picture here, and does not steer the librarian. */
  pans(): boolean;
};

const SLOP = 10;
const STICK = 52;

const KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

type Pointer = {
  x: number;
  y: number;
  x0: number;
  y0: number;
  since: number;
  moved: boolean;
  touch: boolean;
};

export class Input {
  private readonly held = new Set<string>();
  private readonly pointers = new Map<number, Pointer>();
  private steering: number | null = null;
  private pinch = 0;
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly handler: InputHandler
  ) {
    this.stick = document.createElement("div");
    this.stick.className = "stick";
    this.stick.hidden = true;
    this.knob = document.createElement("div");
    this.stick.append(this.knob);
    canvas.after(this.stick);

    addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector("dialog:modal")) return;
      const onControl =
        e.target instanceof HTMLButtonElement &&
        (e.code === "Enter" || e.code === "Space");
      if (onControl) return;
      this.held.add(e.code);
      if (handler.key(e.code) || KEYS[e.code]) e.preventDefault();
    });
    addEventListener("keyup", (e) => this.held.delete(e.code));
    addEventListener("blur", () => this.release());

    canvas.addEventListener("pointerdown", (e) => this.down(e));
    canvas.addEventListener("pointermove", (e) => this.move(e));
    canvas.addEventListener("pointerup", (e) => this.up(e, true));
    canvas.addEventListener("pointercancel", (e) => this.up(e, false));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        handler.zoom(
          Math.exp(-step * (e.ctrlKey ? 0.01 : 0.0016)),
          e.clientX,
          e.clientY
        );
      },
      { passive: false }
    );
    // Safari zooms the page on its own otherwise
    for (const type of ["gesturestart", "touchmove"])
      canvas.addEventListener(type, (e) => e.preventDefault(), {
        passive: false,
      });
  }

  release(): void {
    this.held.clear();
    this.pointers.clear();
    this.steering = null;
    this.stick.hidden = true;
  }

  private down(e: PointerEvent): void {
    if (e.button > 0) return;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // the finger is already gone
    }
    this.pointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      x0: e.clientX,
      y0: e.clientY,
      since: performance.now(),
      moved: false,
      touch: e.pointerType !== "mouse",
    });
    if (this.pointers.size === 2) {
      this.pinch = this.spread();
      this.steering = null;
      this.stick.hidden = true;
      for (const p of this.pointers.values()) p.moved = true;
    }
  }

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private move(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === "mouse") this.handler.hover(e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;

    if (this.pointers.size === 2) {
      const spread = this.spread();
      const [a, b] = [...this.pointers.values()];
      this.handler.zoom(
        spread / Math.max(this.pinch, 1),
        (a.x + b.x) / 2,
        (a.y + b.y) / 2
      );
      this.pinch = spread;
      if (this.handler.pans()) this.handler.drag(dx / 2, dy / 2);
      return;
    }

    const first = !p.moved;
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > SLOP) p.moved = true;
    if (!p.moved) return;
    if (this.handler.pans()) {
      if (first) this.handler.drag(p.x - p.x0, p.y - p.y0);
      else this.handler.drag(dx, dy);
      return;
    }
    this.steering = e.pointerId;
    if (!p.touch) return;

    // the stick follows a thumb that leaves it
    const far = Math.hypot(p.x - p.x0, p.y - p.y0);
    if (far > STICK) {
      p.x0 += ((p.x - p.x0) * (far - STICK)) / far;
      p.y0 += ((p.y - p.y0) * (far - STICK)) / far;
    }
    this.stick.hidden = false;
    this.stick.style.translate = `${p.x0}px ${p.y0}px`;
    this.knob.style.translate = `${p.x - p.x0}px ${p.y - p.y0}px`;
  }

  private up(e: PointerEvent, finished: boolean): void {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (this.steering === e.pointerId) {
      this.steering = null;
      this.stick.hidden = true;
    }
    if (p && finished && !p.moved) this.handler.tap(e.clientX, e.clientY);
  }

  get running(): boolean {
    return this.held.has("ShiftLeft") || this.held.has("ShiftRight");
  }

  /**
   * Which way to walk on the screen, right and up, at most 1 long. A held mouse
   * button walks from the librarian, who is at `from`, to the pointer.
   */
  direction(from: { x: number; y: number }): [number, number] {
    let x = 0;
    let y = 0;
    for (const code of this.held) {
      const step = KEYS[code];
      if (step) {
        x += step[0];
        y += step[1];
      }
    }
    for (const [id, p] of this.pointers) {
      if (this.pointers.size > 1 || this.handler.pans()) break;
      if (p.touch) {
        if (this.steering !== id) continue;
        x += (p.x - p.x0) / STICK;
        y -= (p.y - p.y0) / STICK;
      } else if (p.moved || performance.now() - p.since > 260) {
        p.moved = true;
        const dx = p.x - from.x;
        const dy = p.y - from.y;
        const d = Math.hypot(dx, dy);
        if (d < 14) continue;
        x += dx / d;
        y -= dy / d;
      }
    }
    const length = Math.hypot(x, y);
    if (length < 0.12) return [0, 0];
    return length > 1 ? [x / length, y / length] : [x, y];
  }
}
