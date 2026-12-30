/* An open book: two pages next to each other, or one on a small screen. */

import { CHARS, LINES, PAGES, PAGE_LENGTH } from "../../../src/constants";
import {
  addressOf,
  formatPlace,
  Goal,
  Room,
  Shelfmark,
  titleOf,
  Volume,
} from "../library";
import { Sound } from "../sound";
import { findWords, loadWords, Range } from "../words";
import { h, icon, iconButton, modal, toast } from "./dom";

/** Where the choice to highlight words is kept. */
const KEY = "babel.words";

const FONT = '"IM Fell DW Pica"';

export type ReaderActions = {
  share(): void;
  bookmark(): void;
  /** Take the book along. */
  carry(): void;
  /** Take it along with all books of its shelf. */
  carryShelf(): void;
  /** Send the book in the arm back to its shelf. */
  giveBack(): void;
  turned(page: number): void;
  closed(): void;
};

type Mark = Goal["mark"];

const canvas = document
  .createElement("canvas")
  .getContext("2d") as CanvasRenderingContext2D;

/** The smallest type, in pixels. Below it, the page scrolls instead. */
const SMALLEST = 13.5;

/** Set a page in lines of equal length, as large as the paper allows. */
function typeset(
  into: HTMLElement,
  text: string,
  page: number,
  mark: Mark,
  words: Range[]
): void {
  const width = into.clientWidth;
  const height = into.clientHeight;
  if (!width || !height) return;
  canvas.font = `100px ${FONT}`;

  // the library's own lines have 80 letters: keep them where they fit
  let chars = CHARS;
  if (width / CHARS < 5.2 || height / LINES < 13) {
    let best = 0;
    for (let n = 24; n <= CHARS; n++) {
      const size = Math.min(
        width / n / 0.465,
        height / Math.ceil(PAGE_LENGTH / n) / 1.2
      );
      if (size > best) {
        best = size;
        chars = n;
      }
    }
  }
  let lineHeight = height / Math.ceil(PAGE_LENGTH / chars);
  let size = Math.min(width / chars / 0.455, lineHeight / 1.14);
  if (size < SMALLEST && !into.closest(".spread")) {
    chars = Math.min(CHARS, Math.floor(width / SMALLEST / 0.455));
    size = Math.min(width / chars / 0.455, 17);
    lineHeight = size * 1.3;
  }
  const lines = Math.ceil(PAGE_LENGTH / chars);

  const from = mark ? mark.start - (page - 1) * PAGE_LENGTH : 0;
  const to = mark ? from + mark.length : 0;
  const rows: HTMLElement[] = [];
  /** A piece of a row, with its words highlighted. */
  const piece = (start: number, end: number): (Node | string)[] => {
    const parts: (Node | string)[] = [];
    let at = start;
    for (const word of words) {
      const a = Math.max(at, word.start);
      const b = Math.min(end, word.end);
      if (b <= a) continue;
      parts.push(
        text.slice(at, a),
        h("span", { class: "word" }, text.slice(a, b))
      );
      at = b;
    }
    return [...parts, text.slice(at, end)];
  };
  for (let i = 0; i < lines; i++) {
    const start = i * chars;
    const row = text.slice(start, start + chars);
    const line = h("div", { class: "line" });
    if (row.trim()) {
      const natural = (canvas.measureText(row).width * size) / 100;
      const wanted = width * (row.length / chars);
      const space = (wanted - natural) / row.length;
      line.style.letterSpacing = `${space.toFixed(3)}px`;
    }
    const a = Math.max(0, Math.min(row.length, from - start));
    const b = Math.max(0, Math.min(row.length, to - start));
    if (b > a)
      line.append(
        ...piece(start, start + a),
        h("mark", {}, ...piece(start + a, start + b)),
        ...piece(start + b, start + row.length)
      );
    else line.append(...piece(start, start + row.length));
    rows.push(line);
  }
  into.style.fontSize = `${size}px`;
  into.style.lineHeight = `${lineHeight}px`;
  into.replaceChildren(...rows);
  into.scrollTop = 0;
  into
    .querySelector("mark")
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

type Sheet = { root: HTMLElement; text: HTMLElement; number: HTMLElement };

const sheet = (side: string): Sheet => {
  const text = h("div", { class: "text" });
  const number = h("div", { class: "folio" });
  const root = h("div", { class: `sheet ${side}` }, text, number);
  return { root, text, number };
};

const isCalm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Reader {
  private readonly dialog: HTMLDialogElement;
  private readonly left = sheet("left");
  private readonly right = sheet("right");
  private readonly leafFront = sheet("right");
  private readonly leafBack = sheet("left");
  private readonly leaf: HTMLElement;
  private readonly book: HTMLElement;
  private readonly title = h("h2");
  private readonly input: HTMLInputElement;
  private readonly carry = h("button", { type: "button", class: "action" });
  private readonly whole = h(
    "button",
    { type: "button", class: "action" },
    icon("shelf"),
    h("span", {}, "Take shelf")
  );
  private readonly words = h(
    "button",
    {
      type: "button",
      class: "action",
      "aria-label": "Highlight English words",
      click: () => void this.highlight(),
    },
    icon("words"),
    h("span", {}, "Highlight English words")
  );
  private readonly reference = h(
    "a",
    { class: "action", target: "_blank", "aria-label": "Full reference" },
    icon("reference"),
    h("span", {}, "Full reference")
  );
  private readonly back: HTMLButtonElement;
  private readonly forward: HTMLButtonElement;
  private volume: Volume | null = null;
  private mark: Mark;
  private highlights = localStorage.getItem(KEY) === "on";
  private page = 1;
  private turning = false;
  private request = 0;

  constructor(
    private readonly actions: ReaderActions,
    private readonly sound: Sound
  ) {
    this.leaf = h(
      "div",
      { class: "leaf", hidden: true },
      h("div", { class: "face front" }, this.leafFront.root),
      h("div", { class: "face back" }, this.leafBack.root)
    );
    this.book = h(
      "div",
      { class: "book" },
      this.left.root,
      this.right.root,
      this.leaf
    );
    this.input = h("input", {
      type: "text",
      inputmode: "numeric",
      autocomplete: "off",
      "aria-label": "Page",
      focus: () => this.input.select(),
      blur: () => this.numbers(),
    });
    const jump = h(
      "form",
      {
        class: "jump",
        submit: (e) => {
          e.preventDefault();
          const page = Number(this.input.value);
          this.input.blur();
          this.jump(page);
        },
      },
      h("span", {}, "Page"),
      this.input,
      h("span", {}, `of ${PAGES}`)
    );
    this.back = iconButton(
      "next",
      "Previous page",
      () => void this.turn(-1),
      "←"
    );
    this.back.classList.add("flip");
    this.forward = iconButton(
      "next",
      "Next page",
      () => void this.turn(1),
      "→"
    );

    this.dialog = modal(
      "reader",
      "Book",
      false,
      h(
        "header",
        {},
        h("div", { class: "takes" }, this.carry, this.whole),
        this.title,
        h(
          "div",
          { class: "tools" },
          iconButton("bookmark", "Bookmark", actions.bookmark),
          iconButton("share", "Share", actions.share),
          iconButton("close", "Close", () => this.dialog.close(), "Esc")
        )
      ),
      this.book,
      h(
        "footer",
        {},
        this.words,
        h("div", { class: "turns" }, this.back, jump, this.forward),
        this.reference
      )
    );
    this.words.ariaPressed = `${this.highlights}`;
    this.dialog.addEventListener("close", () => {
      this.volume = null;
      actions.closed();
    });
    this.dialog.addEventListener("keydown", (e) => {
      if (e.target === this.input) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") void this.turn(1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") void this.turn(-1);
      else return;
      e.preventDefault();
    });

    // a swipe turns the page, and so does a tap near its outer edge
    let x0 = 0;
    let y0 = 0;
    this.book.addEventListener("pointerdown", (e) => {
      x0 = e.clientX;
      y0 = e.clientY;
    });
    this.book.addEventListener("pointerup", (e) => {
      const dx = e.clientX - x0;
      if (Math.abs(e.clientY - y0) > 60) return;
      if (Math.abs(dx) > 40) void this.turn(dx < 0 ? 1 : -1);
      else if (Math.abs(dx) < 8) {
        const { left, width } = this.book.getBoundingClientRect();
        const at = (e.clientX - left) / width;
        if (at > 0.7) void this.turn(1);
        else if (at < 0.3) void this.turn(-1);
      }
    });
    addEventListener("resize", () => {
      if (this.volume) void this.show(this.page);
    });
  }

  /** Whether two pages fit next to each other. */
  private get spread(): boolean {
    return innerWidth >= 900 && innerHeight >= 600 && innerWidth > innerHeight;
  }

  open(
    room: Room,
    at: Shelfmark,
    page: number,
    mark: Mark | undefined,
    carried: boolean
  ): void {
    this.volume = new Volume(room, at);
    this.mark = mark;
    this.title.textContent = titleOf(at);
    this.carry.replaceChildren(
      icon(carried ? "volume" : "take"),
      h("span", {}, carried ? "Put back" : "Take")
    );
    this.carry.onclick = () => {
      if (carried) this.actions.giveBack();
      else this.actions.carry();
      this.dialog.close();
    };
    this.whole.hidden = carried;
    this.whole.onclick = () => {
      this.actions.carryShelf();
      this.dialog.close();
    };
    for (const side of [this.left, this.right]) {
      side.text.replaceChildren();
      side.number.textContent = "";
    }
    this.dialog.showModal();
    // start with the keys on the book, without a ring around a button
    this.dialog.tabIndex = -1;
    this.dialog.focus({ preventScroll: true });
    void this.show(page);
  }

  private numbers(): void {
    this.input.value = `${this.page}`;
    this.back.disabled = this.page <= 1;
    this.forward.disabled = this.page + (this.spread ? 1 : 0) >= PAGES;
  }

  private async fill(target: Sheet, page: number): Promise<void> {
    if (!this.volume || page < 1 || page > PAGES) {
      target.text.replaceChildren();
      target.number.textContent = "";
      return;
    }
    const text = await this.volume.page(page);
    const words = this.highlights ? await loadWords().catch(() => null) : null;
    target.number.textContent = `${page}`;
    typeset(
      target.text,
      text,
      page,
      this.mark,
      words ? findWords(text, words) : []
    );
  }

  private async show(page: number): Promise<void> {
    const { volume, spread } = this;
    const request = ++this.request;
    this.page = spread ? page - ((page - 1) % 2) : page;
    this.dialog.classList.toggle("spread", spread);
    this.numbers();
    this.actions.turned(page);
    if (volume) {
      const place = { room: addressOf(volume.room), mark: volume.mark, page };
      this.reference.href = `/fullref.html#${formatPlace(place)}`;
    }
    this.book.classList.add("waiting");
    try {
      await document.fonts.load(`20px ${FONT}`);
      if (spread)
        await Promise.all([
          this.fill(this.left, this.page),
          this.fill(this.right, this.page + 1),
        ]);
      else await this.fill(this.right, this.page);
      volume?.prepare(this.page + 2);
      volume?.prepare(this.page - 1);
    } catch (e) {
      toast((e as Error).message);
    }
    if (request === this.request) this.book.classList.remove("waiting");
  }

  /** Highlight the English words, or stop it. */
  private async highlight(): Promise<void> {
    const on = !this.highlights;
    try {
      if (on) await loadWords();
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    this.highlights = on;
    this.words.ariaPressed = `${on}`;
    try {
      localStorage.setItem(KEY, on ? "on" : "off");
    } catch {
      // no space left, or not allowed
    }
    const { scrollTop } = this.right.text;
    await Promise.all(
      this.spread
        ? [
            this.fill(this.left, this.page),
            this.fill(this.right, this.page + 1),
          ]
        : [this.fill(this.right, this.page)]
    ).catch((e: Error) => toast(e.message));
    this.right.text.scrollTop = scrollTop;
  }

  private jump(page: number): void {
    if (!Number.isInteger(page) || page < 1 || page > PAGES) return;
    if (page === this.page) return;
    this.sound.page();
    void this.show(page);
  }

  private async turn(direction: 1 | -1): Promise<void> {
    if (this.turning || !this.volume) return;
    const next = this.page + direction * (this.spread ? 2 : 1);
    if (next < 1 || next > PAGES) return;
    this.turning = true;
    try {
      this.sound.page();
      if (!isCalm())
        await (this.spread
          ? this.turnLeaf(this.volume, direction, next)
          : this.slideLeaf(this.volume, direction, next));
      await this.show(next);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      this.leaf.hidden = true;
      this.leaf.style.visibility = "";
      this.turning = false;
    }
  }

  /** The leaf carries one old page and one new page across the middle. */
  private async turnLeaf(
    volume: Volume,
    direction: 1 | -1,
    next: number
  ): Promise<void> {
    const { leaf } = this;
    const forward = direction > 0;
    leaf.style.visibility = "hidden";
    leaf.hidden = false;
    await Promise.all([
      this.fill(this.leafFront, forward ? this.page + 1 : next + 1),
      this.fill(this.leafBack, forward ? next : this.page),
      volume.page(Math.min(next + 1, PAGES)),
      volume.page(next),
    ]);
    leaf.style.visibility = "";
    void (forward
      ? this.fill(this.right, next + 1)
      : this.fill(this.left, next));
    const angles = forward ? [0, -180] : [-180, 0];
    await leaf.animate(
      angles.map((angle) => ({ transform: `rotateY(${angle}deg)` })),
      { duration: 520, easing: "cubic-bezier(.45,.05,.35,1)", fill: "both" }
    ).finished;
    // fill the pages below before the leaf goes away
    await Promise.all([
      this.fill(this.left, next),
      this.fill(this.right, next + 1),
    ]);
    for (const animation of leaf.getAnimations()) animation.cancel();
  }

  /** A single page slides off the pile, or back onto it. */
  private async slideLeaf(
    volume: Volume,
    direction: 1 | -1,
    next: number
  ): Promise<void> {
    const { leaf } = this;
    const forward = direction > 0;
    leaf.style.visibility = "hidden";
    leaf.hidden = false;
    await volume.page(next);
    await this.fill(this.leafFront, forward ? this.page : next);
    if (forward) this.leafFront.text.scrollTop = this.right.text.scrollTop;
    leaf.style.visibility = "";
    if (forward) await this.fill(this.right, next);
    const frames = [
      { transform: "none" },
      { transform: "translateX(-112%) rotate(-4deg)" },
    ];
    await leaf.animate(forward ? frames : frames.reverse(), {
      duration: 300,
      easing: forward ? "ease-in" : "ease-out",
      fill: "both",
    }).finished;
    await this.fill(this.right, next);
    for (const animation of leaf.getAnimations()) animation.cancel();
  }
}
