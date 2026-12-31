# Room links for the Pages game

The browser computes each book. For a search or random book it posts a compact ASCII record to `POST /rooms`. The Worker validates it and returns the first 128 bits of its SHA-256 digest as 32 hex digits. `GET /rooms/<id>` returns the record. Both sides check the ID. The search text is recoverable by anyone with the link.

One SQLite Durable Object coordinates the dedicated private R2 bucket. The bucket and the object must stay together. Other writers, lifecycle rules or a second index would invalidate the accounting. The schema lives in `src/migrations`.

- The budget is 1,000,000,000 bytes, counting each record plus 256 bytes for its key and index. This allowance bounds the number of tiny records. Cloudflare meters the SQLite index and requests separately.
- A new write reserves space before the R2 upload. On overflow, the Worker removes the least recently used records first. A batch removes up to 500 objects. An alarm continues until the budget falls to 900,000,000 bytes or less. If one batch cannot make room, the upload fails and Share can retry.
- The index releases space only after R2 confirms deletion. Unfinished uploads or deletions stay charged. The next write or alarm cleans them up.
- Edge limits apply per IP and Cloudflare location. They allow 12 registration attempts and 120 lookups per minute. The index allows 20,000 new writes, 50 MB of uploaded records and 200,000 R2 reads per UTC day. These controls limit usage but cannot cap the entire Cloudflare bill.

## Local development

Use Node 24 and pnpm in this directory. Install with `pnpm install --frozen-lockfile`. Run `pnpm run check`, `pnpm run test --run` and `pnpm run build`. Start the local Worker with `pnpm run dev -- --host 127.0.0.1 --port 8787`.

From the repository root, build the Pages game and run `vite preview game --mode pages --host 127.0.0.1`. The loopback build uses the local Worker. Pass the preview origin to `uv run tools/test_room_links.py` for headless Chrome and WebKit checks. The test writes synthetic search records.

## Release

Deploy the Worker with `pnpm run deploy` from this directory before deploying the Pages build. The first release needs the dedicated Standard bucket `babel-room-links`. The Worker owns the SQLite namespace and applies the tracked schema at first use.

For a different host, set `VITE_ROOM_LINKS_URL` to the Worker origin at game build time and update the allowed game origin in `src/index.ts`. Only published IDs appear in the address bar. If registration fails, the game stays playable and Share retries.
