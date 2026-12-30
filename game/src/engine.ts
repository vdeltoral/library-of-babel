/* Who knows what is written in the books: a server, or a worker of this page. */

type Answer = { id: number; data?: unknown; error?: string };

const calls = new Map<number, (answer: Answer) => void>();
let worker: Worker | null = null;

/** Start to load the numbers that the worker needs. */
export function prepareEngine(): void {
  if (!LOCAL_ENGINE || worker) return;
  worker = new Worker(new URL("./engine.worker.ts", import.meta.url), {
    type: "module",
  });
  const settle = (answer: Answer) => {
    calls.get(answer.id)?.(answer);
    calls.delete(answer.id);
  };
  worker.addEventListener("message", (e: MessageEvent<Answer>) =>
    settle(e.data)
  );
  worker.addEventListener("error", () => {
    worker = null;
    for (const id of [...calls.keys()])
      settle({ id, error: "Library not loaded" });
  });
}

function askWorker<T>(path: string, body?: unknown): Promise<T> {
  prepareEngine();
  const id = Math.random();
  return new Promise((resolve, reject) => {
    calls.set(id, ({ data, error }) =>
      error ? reject(new Error(error)) : resolve(data as T)
    );
    worker?.postMessage({ id, path, body });
  });
}

async function askServer<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("No internet connection");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(data?.error ?? "No response from server");
  return data as T;
}

export const request = LOCAL_ENGINE ? askWorker : askServer;
