/* Apart from engine.ts, so that the build for a server can leave it out. */

export const newWorker = () =>
  new Worker(new URL("./engine.worker.ts", import.meta.url), {
    type: "module",
  });
