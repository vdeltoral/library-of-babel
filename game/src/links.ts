/* Keep the room recipe in the browser's save. Only a confirmed ID belongs
 * in the address bar. Wall, shelf, book, page and relative steps stay visible. */

import { roomId, SPELLED } from "../../src/room-link";

const service =
  import.meta.env.VITE_ROOM_LINKS_URL ||
  (location.origin === "https://thelibraryofbabel.pages.dev"
    ? "https://babel-room-links.vdeltoral.workers.dev"
    : ["localhost", "127.0.0.1"].includes(location.hostname)
    ? "http://127.0.0.1:8787"
    : null);
const published = new Map<string, { id: string | null; time: number }>();
const pending = new Map<string, Promise<void>>();
const inline = /^@(~[a-z0-9_]+)(.*)$/;
const shared = /^@([0-9a-f]{32})([+-]\d+)?$/;

function remember(recipe: string, id: string | null) {
  published.set(recipe, { id, time: Date.now() });
}

async function exchange(path: string, body?: string): Promise<string> {
  if (!service) throw new Error("Link service unavailable");
  let response: Response;
  try {
    response = await fetch(service + "/rooms" + path, {
      method: body ? "POST" : "GET",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(5000),
      body,
    });
  } catch {
    throw new Error("Can't reach the link service");
  }
  if (response.status === 404) throw new Error("This link has expired");
  if (response.status === 429)
    throw new Error("Too many requests. Try again later.");
  if (!response.ok) throw new Error("Link service unavailable");
  return response.text();
}

export function publicRoom(room: string): string | null {
  const match = inline.exec(room);
  if (!match) return room;
  const entry = published.get(match[1]);
  return entry?.id ? "@" + entry.id + match[2] : null;
}

/** One request per new origin. An explicit Share can renew an old mapping. */
export function publish(
  room: string,
  renew = false
): Promise<void> | undefined {
  const recipe = inline.exec(room)?.[1];
  if (!LOCAL_ENGINE || !recipe) return;
  const running = pending.get(recipe);
  if (running) return running;
  const entry = published.get(recipe);
  // If the service is down, page turns must not trigger a stream of retries.
  if (entry && (!renew || (entry.id && Date.now() - entry.time < 60_000)))
    return;
  if (!entry) remember(recipe, null);
  const upload = exchange("", recipe)
    .then(async (id) => {
      if (id !== (await roomId(recipe))) throw new Error("Invalid room link");
      remember(recipe, id);
    })
    .finally(() => pending.delete(recipe));
  pending.set(recipe, upload);
  return upload;
}

/** Full references can also open from the local save while R2 is unavailable. */
export async function referenceRoom(room: string): Promise<string> {
  const match = inline.exec(room);
  if (!match) return room;
  return publicRoom(room) ?? "@" + (await roomId(match[1])) + match[2];
}

export async function resolveRoom(
  room: string,
  saved?: string
): Promise<string> {
  const match = shared.exec(room);
  if (!LOCAL_ENGINE || !match) return room;
  const [, id, steps = ""] = match;
  if (saved && (await referenceRoom(saved)) === room) return saved;
  const recipe = await exchange("/" + id);
  if (!SPELLED.test(recipe) || (await roomId(recipe)) !== id)
    throw new Error("Invalid room link");
  remember(recipe, id);
  return "@" + recipe + steps;
}
