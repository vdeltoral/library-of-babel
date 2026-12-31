/* Search and bookmarks. */

import {
  formatPlace,
  parsePlace,
  Place,
  SearchMode,
  titleOf,
} from "../library";
import { h, iconButton, modal, toast } from "./dom";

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
    h(
      "small",
      {},
      "The library stores your search text. Anyone with the link can read it."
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

/** `go` returns whether there is such a room. */
export function roomPanel(go: (name: string) => boolean): () => void {
  const name = h("input", {
    type: "text",
    "aria-label": "Room name",
    placeholder: "Room name",
    spellcheck: "false",
    autocapitalize: "none",
    autocomplete: "off",
    enterkeyhint: "go",
    autofocus: true,
  });
  const button = h("button", { type: "submit", class: "wide" }, "Go");
  const fault = h("p", { class: "fault", role: "alert" });
  const form = h(
    "form",
    {
      submit: (e) => {
        e.preventDefault();
        if (go(name.value)) dialog.close();
        else {
          fault.textContent = "No such room";
          name.setAttribute("aria-invalid", "true");
          name.select();
        }
      },
    },
    name,
    fault,
    button
  );
  const clear = () => {
    fault.textContent = "";
    name.removeAttribute("aria-invalid");
    button.disabled = !name.value.trim();
  };
  name.addEventListener("input", clear);
  const dialog: HTMLDialogElement = modal(
    "panel rooms",
    "Go to room",
    true,
    head("Go to room", () => dialog),
    form
  );
  return () => {
    name.value = "";
    clear();
    dialog.showModal();
  };
}

export type Bookmark = Place & { name: string };

const KEY = "babel.bookmarks";

export const loadBookmarks = (): Bookmark[] => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.filter(
      (item) =>
        typeof item?.name === "string" &&
        typeof item.room === "string" &&
        parsePlace(formatPlace(item))
    );
  } catch {
    return [];
  }
};

function save(list: Bookmark[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    toast("Couldn't save bookmarks");
    return false;
  }
}

const same = (a: Place, b: Place) =>
  a.room === b.room &&
  a.page === b.page &&
  a.mark?.wall === b.mark?.wall &&
  a.mark?.shelf === b.mark?.shelf &&
  a.mark?.book === b.mark?.book;

export const addBookmark = (bookmark: Bookmark) =>
  save([
    bookmark,
    ...loadBookmarks().filter((other) => !same(other, bookmark)),
  ]);

const describe = ({ mark, page }: Place) =>
  mark ? `${titleOf(mark)}, Page ${page}` : "";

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
      save(loadBookmarks().filter((other) => !same(other, bookmark)));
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
    const rows = loadBookmarks().map(row);
    if (!rows.length) rows.push(h("li", { class: "none" }, "No bookmarks"));
    list.replaceChildren(...rows);
  };
  const add = () => {
    if (addBookmark(here())) {
      fill();
      list.scrollTop = 0;
    }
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
