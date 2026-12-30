type Props = Record<string, string | boolean | ((e: Event) => void)>;

/** Create an element: attributes, listeners as functions, then children. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props))
    if (typeof value === "function") element.addEventListener(name, value);
    else if (value === true) element.setAttribute(name, "");
    else if (value !== false) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

export const icon = (name: string) =>
  h("img", { src: `/art/icon-${name}.webp`, alt: "", draggable: "false" });

/** A square button with a drawing. Its name shows on hover and on focus. */
export const iconButton = (
  name: string,
  label: string,
  click: () => void,
  key = ""
) =>
  h(
    "button",
    {
      type: "button",
      class: "icon",
      "aria-label": label,
      "data-tip": key ? `${label} (${key})` : label,
      click,
    },
    icon(name)
  );

/** A modal window. It also closes with a click outside, if it is `loose`. */
export function modal(
  name: string,
  label: string,
  loose: boolean,
  ...children: (Node | string)[]
): HTMLDialogElement {
  const dialog = h(
    "dialog",
    {
      class: name,
      closedby: loose ? "any" : "closerequest",
      "aria-label": label,
    },
    ...children
  );
  if (loose && !("closedBy" in HTMLDialogElement.prototype))
    dialog.addEventListener("click", (e) => {
      if (e.target !== dialog) return;
      const { left, right, top, bottom } = dialog.getBoundingClientRect();
      const { clientX: x, clientY: y } = e;
      if (x < left || x > right || y < top || y > bottom) dialog.close();
    });
  document.body.append(dialog);
  return dialog;
}

let hiding = 0;
const note = h("div", { class: "toast", role: "status", popover: "manual" });

export function toast(text: string): void {
  if (!note.isConnected) document.body.append(note);
  // again on top of a window that was opened later
  if (note.matches(":popover-open")) note.hidePopover();
  note.showPopover();
  note.textContent = text;
  clearTimeout(hiding);
  hiding = window.setTimeout(() => note.hidePopover(), 3200);
}
