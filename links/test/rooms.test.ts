import { env, exports } from "cloudflare:workers";
import { runInDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { expect, it } from "vite-plus/test";
import { roomId } from "../../src/room-link.ts";
import { BOOK_LENGTH } from "../../src/constants.ts";
import { keyFor, limits, overhead, Registry } from "../src/registry.ts";

const origin = "https://thelibraryofbabel.pages.dev";
const testHost = "https://example.com/rooms";
const seed = "0123456789abcdef";
const recipe = "~s" + seed + "1the_clock_struck_nine";
const random = "~r" + seed;
const size = random.length + overhead;
const small = { ...limits, maximum: 3 * size, target: 2 * size };

function post(body: string, from = origin, type = "text/plain") {
	return exports.default.fetch(testHost, {
		method: "POST",
		headers: { Origin: from, "Content-Type": type },
		body,
	});
}
function get(token: string) {
	return exports.default.fetch(testHost + "/" + token, { headers: { Origin: origin } });
}

it("round trips a short opaque link to exactly one immutable object", async () => {
	const res = await post(recipe);
	expect(res.status).toBe(200);
	const token = await res.text();
	expect(token).toMatch(/^[a-f0-9]{32}$/);
	expect(token).toBe(await roomId(recipe));
	expect(await (await post(recipe)).text()).toBe(token);
	const book = await get(token);
	expect(book.headers.get("Access-Control-Allow-Origin")).toBe(origin);
	expect(book.headers.get("Cache-Control")).toBe("no-store");
	expect(await book.text()).toBe(recipe);
	expect((await env.ROOMS.head(keyFor(token)))?.size).toBe(recipe.length);
	expect((await get("0".repeat(32))).status).toBe(404);
});

it("accepts full-book searches and random rooms, rejects oversized and malformed input", async () => {
	expect((await post(random)).status).toBe(200);
	const full = "~s" + seed + "2" + "a".repeat(BOOK_LENGTH);
	expect((await post(full)).status).toBe(200);
	expect((await post(full + "b")).status).toBe(413);
	expect((await post("invalid")).status).toBe(400);
	expect((await post(recipe, origin, "application/json")).status).toBe(415);
	expect((await post(recipe, "https://other.example")).status).toBe(403);
	expect((await get("../something")).status).toBe(404);
});

it("counts concurrent reservations once and preserves recently read rooms", async () => {
	const stub = exports.RoomIndex.getByName("test-lru");
	await runInDurableObject(stub, async (_, state) => {
		const index = new Registry(state.storage, env.ROOMS, small);
		expect(await Promise.all(["a", "b", "c", "c"].map((id) => index.register(id, random)))).toEqual(
			[200, 200, 200, 200],
		);
		expect(index.touch("a")).toBe(200);
		expect(await index.register("d", random)).toBe(200);
		expect(index.touch("b")).toBe(404);
		expect(index.touch("c")).toBe(404);
		expect(index.touch("a")).toBe(200);
		expect(await env.ROOMS.head(keyFor("b"))).toBeNull();
		expect(await env.ROOMS.head(keyFor("c"))).toBeNull();
		expect(await env.ROOMS.head(keyFor("d"))).toBeTruthy();
		expect(state.storage.sql.exec("SELECT bytes, writes FROM budget").one()).toEqual({
			bytes: 2 * size,
			writes: 4,
		});
	});
});

it("keeps deleting in bounded batches until the low mark", async () => {
	const stub = exports.RoomIndex.getByName("test-batches");
	await runInDurableObject(stub, async (_, state) => {
		const cap = { ...small, batch: 1 };
		const index = new Registry(state.storage, env.ROOMS, cap);
		for (const id of ["a", "b", "c", "d"]) {
			expect(await index.register(id, random)).toBe(200);
		}
		expect(await state.storage.getAlarm()).toBeTruthy();
		expect(index.touch("b")).toBe(200);
		const restarted = new Registry(state.storage, env.ROOMS, cap);
		await restarted.alarm();
		expect(restarted.touch("c")).toBe(404);
		expect(restarted.touch("b")).toBe(200);
		expect(state.storage.sql.exec("SELECT bytes, trimming FROM budget").one()).toEqual({
			bytes: 2 * size,
			trimming: 0,
		});
	});
	expect(await runDurableObjectAlarm(stub)).toBe(true);
});

it("rejects an upload that still cannot fit after one batch, even during a burst", async () => {
	const stub = exports.RoomIndex.getByName("test-pressure");
	await runInDurableObject(stub, async (_, state) => {
		const index = new Registry(state.storage, env.ROOMS, { ...small, batch: 1 });
		const results = await Promise.all(
			Array.from({ length: 12 }, (_, i) => index.register(String(i), random)),
		);
		expect(results.filter((status) => status === 503)).toHaveLength(4);
		expect(await index.register("big", recipe)).toBe(503);
		expect(await env.ROOMS.head(keyFor("big"))).toBeNull();
		expect(state.storage.sql.exec("SELECT bytes FROM budget").one()).toEqual({ bytes: 2 * size });
		expect(await index.register("big", recipe)).toBe(200);
		const usage = state.storage.sql.exec<{ bytes: number }>("SELECT bytes FROM budget").one().bytes;
		expect(usage).toBeLessThanOrEqual(small.maximum);
		expect(usage).toBe(size + recipe.length + overhead);
	});
});

it("holds space after ambiguous writes or failed deletes, then recovers", async () => {
	const stub = exports.RoomIndex.getByName("test-interruption");
	await runInDurableObject(stub, async (_, state) => {
		const storage = state.storage;
		const broken = new Registry(
			storage,
			{
				async put() {
					await env.ROOMS.put(keyFor("a"), random);
					throw new Error("lost response");
				},
				async delete() {
					throw new Error("unavailable");
				},
			},
			small,
		);
		await expect(broken.register("a", random)).rejects.toThrow("lost response");
		await expect(broken.register("b", random)).rejects.toThrow("unavailable");
		expect(broken.touch("a")).toBe(404);
		expect(storage.sql.exec("SELECT bytes FROM budget").one()).toEqual({ bytes: size });
		const recovered = new Registry(storage, env.ROOMS, small);
		expect(await recovered.register("b", random)).toBe(200);
		expect(await env.ROOMS.head(keyFor("a"))).toBeNull();
		expect(storage.sql.exec("SELECT bytes FROM budget").one()).toEqual({ bytes: size });
	});
});

it("limits reads, uploads and bytes independently without evicting on rejection", async () => {
	const stub = exports.RoomIndex.getByName("test-quota");
	await runInDurableObject(stub, async (_, state) => {
		const index = new Registry(state.storage, env.ROOMS, {
			...small,
			writes: 2,
			reads: 1,
			added: 2 * random.length,
		});
		expect(await index.register("a", random)).toBe(200);
		expect(await index.register("b", recipe)).toBe(429);
		expect(await index.register("b", random)).toBe(200);
		expect(await index.register("c", random)).toBe(429);
		expect(await index.register("a", random)).toBe(200);
		expect(index.touch("a")).toBe(200);
		expect(index.touch("b")).toBe(429);
	});
});
