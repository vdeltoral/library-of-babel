/* Search and bookmarks. */

import { Place, SearchMode } from "../library";
import { h, iconButton, modal } from "./dom";

const MODES: [SearchMode, string][] = [
  ["empty", "On an empty page"],
  ["emptybook", "In an empty book"],
  ["chars", "Among random characters"],
  ["words", "Among random words"],
];

const head = (title: string, dialog: () => HTMLDialogElement) =>
  h(
    "header",
    {},
    h("h2", {}, title),
    iconButton("close", "Close", () => dialog().close(), "Esc")
  );

export function searchPanel(
  search: (text: string, mode: SearchMode) => void
): () => void {
  const text = h("textarea", {
    rows: "4",
    "aria-label": "Text",
    spellcheck: "false",
    autofocus: true,
    maxlength: "1312000",
  });
  const button = h("button", { type: "submit", class: "wide" }, "Search");
  const form = h(
    "form",
    {
      submit: (e) => {
        e.preventDefault();
        if (button.disabled) return;
        const mode = new FormData(form).get("mode") as SearchMode;
        dialog.close();
        search(text.value, mode);
      },
    },
    text,
    h(
      "div",
      { class: "modes", role: "radiogroup", "aria-label": "Surroundings" },
      ...MODES.map(([value, label], i) =>
        h(
          "label",
          {},
          h("input", { type: "radio", name: "mode", value, checked: i === 0 }),
          label
        )
      )
    ),
    button
  );
  text.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    form.requestSubmit(button.disabled ? null : button);
  });
  const update = () => {
    button.disabled = !/[a-z.,!?-]/i.test(text.value.normalize("NFKD"));
  };
  text.addEventListener("input", update);
  update();
  const dialog: HTMLDialogElement = modal(
    "panel search",
    "Search",
    true,
    head("Search", () => dialog),
    form
  );
  return () => {
    dialog.showModal();
    text.select();
  };
}

export type Bookmark = Place & { name: string };

const KEY = "babel.bookmarks";

const load = (): Bookmark[] => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

const save = (list: Bookmark[]) =>
  localStorage.setItem(KEY, JSON.stringify(list));

const same = (a: Place, b: Place) =>
  a.room === b.room &&
  a.page === b.page &&
  a.mark?.wall === b.mark?.wall &&
  a.mark?.shelf === b.mark?.shelf &&
  a.mark?.book === b.mark?.book;

export const addBookmark = (bookmark: Bookmark) =>
  save([bookmark, ...load().filter((other) => !same(other, bookmark))]);

const describe = ({ mark, page }: Place) =>
  mark
    ? `Wall ${mark.wall}, shelf ${mark.shelf}, book ${mark.book}, page ${page}`
    : "";

export function bookmarkPanel(
  go: (place: Place) => void,
  here: () => Bookmark
): () => void {
  const list = h("ul", { class: "scroll" });
  const row = (bookmark: Bookmark) => {
    const open = () => {
      dialog.close();
      go(bookmark);
    };
    const remove = () => {
      save(load().filter((other) => !same(other, bookmark)));
      fill();
    };
    return h(
      "li",
      {},
      h(
        "button",
        { type: "button", class: "go", click: open },
        h("strong", {}, `Room ${bookmark.name}`),
        h("span", {}, describe(bookmark))
      ),
      iconButton("close", "Delete", remove)
    );
  };
  const fill = () => {
    const rows = load().map(row);
    if (!rows.length) rows.push(h("li", { class: "none" }, "No bookmarks"));
    list.replaceChildren(...rows);
  };
  const add = () => {
    addBookmark(here());
    fill();
  };
  const dialog: HTMLDialogElement = modal(
    "panel bookmarks",
    "Bookmarks",
    true,
    head("Bookmarks", () => dialog),
    list,
    h("button", { type: "button", class: "wide", click: add }, "Add this room")
  );
  return () => {
    fill();
    dialog.showModal();
  };
}
