import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { defineConfig, Plugin } from "vite";

const SOURCE =
  "https://github.com/vdeltoral/library-of-babel/tree/feature/isometric-game";
const root = import.meta.dirname;

/** Base-32 digits as bytes, five bits each. */
function pack(digits: string): Buffer {
  const bytes = Buffer.alloc(Math.ceil((digits.length * 5) / 8));
  let bits = 0;
  let held = 0;
  let at = bytes.length;
  for (let i = digits.length - 1; i >= 0; i--) {
    held |= parseInt(digits[i], 32) << bits;
    bits += 5;
    if (bits < 8) continue;
    bytes[--at] = held & 255;
    held >>= 8;
    bits -= 8;
  }
  if (bits > 0 && at > 0) bytes[--at] = held;
  return bytes;
}

/**
 * What the site without a server needs: the two numbers in a compact file, only
 * the words that random books are made of, and a link to the source.
 */
function standalone(): Plugin {
  const NUMBERS = "\0virtual:numbers";
  const WORDS = "\0virtual:words";
  return {
    name: "standalone",
    enforce: "pre",
    resolveId(id) {
      if (id === "virtual:numbers") return NUMBERS;
      if (id === "popular-english-words") return WORDS;
      return null;
    },
    load(id) {
      if (id === NUMBERS) {
        const [, C, I] = readFileSync(`${root}/../numbers`, "utf8").split("\n");
        const size = 1312000;
        const file = this.emitFile({
          type: "asset",
          name: "numbers.bin",
          source: Buffer.concat(
            [C, I].map((digits) => pack(digits.trim().padStart(size, "0")))
          ),
        });
        return `export default import.meta.ROLLUP_FILE_URL_${file};`;
      }
      if (id === WORDS) {
        const { words } = createRequire(import.meta.url)(
          "popular-english-words"
        );
        const list = JSON.stringify(words.getMostPopular(5000).join(" "));
        return `const list = ${list}.split(" ");
          export const words = { getMostPopular: (n) => list.slice(0, n) };`;
      }
      return null;
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source:
          "/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n",
      });
    },
    transformIndexHtml: (html) =>
      html.replace(
        '<a href="/text">Text version</a>',
        `<a href="${SOURCE}">Source code</a>`
      ),
  };
}

/** With a server, the worker and its numbers stay out of the build. */
const served = (): Plugin => ({
  name: "served",
  enforce: "pre",
  load: (id) =>
    id === `${root}/src/new-worker.ts`
      ? "export const newWorker = () => null;"
      : null,
});

export default defineConfig(({ mode }) => {
  const alone = mode === "pages";
  return {
    root,
    define: { LOCAL_ENGINE: alone },
    plugins: alone ? [standalone()] : [served()],
    resolve: {
      alias: alone
        ? {
            "gmp-wasm": fileURLToPath(
              new URL(
                "../node_modules/gmp-wasm/dist/mini.esm.min.js",
                import.meta.url
              )
            ),
          }
        : {},
    },
    worker: { format: "es", plugins: () => (alone ? [standalone()] : []) },
    build: {
      outDir: alone ? "../dist/pages" : "../dist/game",
      emptyOutDir: true,
      target: ["es2022", "safari16"],
      chunkSizeWarningLimit: 900,
    },
    server: {
      fs: { allow: [".."] },
      proxy: { "/api": "http://127.0.0.1:3000" },
    },
  };
});
