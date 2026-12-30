/* The library without a server. */

import { GMPFunctions, init, mpz_ptr } from "gmp-wasm";
import numbersUrl from "virtual:numbers";
import { ALPHA, BOOK_LENGTH } from "../../src/constants";
import { Library, LibraryError } from "../../src/library";
import { Service } from "../../src/service";

/** C and I, one after the other. */
async function load(): Promise<Uint8Array> {
  const response = await fetch(numbersUrl);
  if (!response.ok) throw new Error(response.statusText);
  return new Uint8Array(await response.arrayBuffer());
}

const HEX = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, "0")
);

function numberOf(g: GMPFunctions, bytes: Uint8Array): mpz_ptr {
  const digits = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i++) digits[i] = HEX[bytes[i]];
  const x = g.mpz_t();
  g.mpz_init(x);
  g.mpz_set_string(x, digits.join(""), 16);
  return x;
}

async function open(): Promise<Service> {
  const [bytes, { binding: g }] = await Promise.all([load(), init()]);
  const half = bytes.length / 2;
  const C = numberOf(g, bytes.subarray(0, half));
  const I = numberOf(g, bytes.subarray(half));
  const N = g.mpz_t();
  g.mpz_init(N);
  g.mpz_set_ui(N, 1);
  g.mpz_mul_2exp(N, N, BOOK_LENGTH * Math.log2(ALPHA.length));
  g.mpz_sub_ui(N, N, 1);
  return new Service(new Library(g, { N, C, I }, null));
}

let opened: Promise<Service> | null = null;

function ready(): Promise<Service> {
  opened ??= open().catch(() => {
    // the next question tries again
    opened = null;
    throw new LibraryError("No internet connection", 503);
  });
  return opened;
}

async function answer(path: string, body: unknown): Promise<unknown> {
  const service = await ready();
  const [what, ...rest] = path.split("/").map(decodeURIComponent);
  if (what === "room") return service.room(rest[0]);
  if (what === "book") return service.book(rest[0], rest[1], rest[2]);
  if (what === "number") return service.number(rest[0]);
  if (what === "random") return service.random();
  if (what === "search") return service.search(body);
  throw new LibraryError("Not found", 404);
}

addEventListener("message", async ({ data: { id, path, body } }) => {
  try {
    postMessage({ id, data: await answer(path, body) });
  } catch (e) {
    if (!(e instanceof LibraryError)) console.error(e);
    postMessage({
      id,
      error: e instanceof LibraryError ? e.message : "Page not calculated",
    });
  }
});

// before the first question
ready().catch(() => undefined);
