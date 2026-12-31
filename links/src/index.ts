import { DurableObject, env, exports } from "cloudflare:workers";
import { BOOK_LENGTH } from "../../src/constants.ts";
import { roomId, SPELLED } from "../../src/room-link.ts";
import { keyFor, Registry } from "./registry.ts";

const site = "https://thelibraryofbabel.pages.dev";
const local = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/;
const maxBytes = BOOK_LENGTH + 19;

export class RoomIndex extends DurableObject<Cloudflare.Env> {
	private readonly registry = new Registry(this.ctx.storage, this.env.ROOMS);

	lookup(id: string): number {
		return this.registry.touch(id);
	}

	register(id: string, recipe: string): Promise<number> {
		return this.registry.register(id, recipe);
	}

	override alarm(): Promise<void> {
		return this.registry.alarm();
	}
}

async function readRecipe(request: Request): Promise<string | null> {
	if (!request.body) {
		return "";
	}
	if (Number(request.headers.get("content-length")) > maxBytes) {
		return null;
	}
	const reader = request.body.getReader();
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	for (;;) {
		const part = await reader.read();
		if (part.done) {
			return text + decoder.decode();
		}
		if (!ArrayBuffer.isView(part.value)) {
			return null;
		}
		size += part.value.byteLength;
		if (size > maxBytes) {
			await reader.cancel();
			return null;
		}
		text += decoder.decode(part.value, { stream: true });
	}
}

export default {
	async fetch(request): Promise<Response> {
		const url = new URL(request.url);
		const origin = request.headers.get("Origin");
		if (origin !== site && !(origin && local.test(url.origin) && local.test(origin))) {
			return new Response(null, { status: 403 });
		}
		const reply = (status: number, body: BodyInit | null = null) =>
			new Response(body, {
				status,
				headers: {
					"Access-Control-Allow-Origin": origin,
					"Cache-Control": "no-store",
					"Content-Type": "text/plain;charset=utf-8",
					"X-Content-Type-Options": "nosniff",
					Vary: "Origin",
				},
			});
		const create = request.method === "POST" && url.pathname === "/rooms";
		const id = /^\/rooms\/([0-9a-f]{32})$/.exec(url.pathname)?.[1];
		if (!create && !(request.method === "GET" && id)) {
			return reply(404);
		}
		try {
			const key = request.headers.get("CF-Connecting-IP") ?? "local";
			const limiter = create ? env.CREATE : env.LOOKUP;
			if (!(await limiter.limit({ key })).success) {
				return reply(429);
			}
			const index = exports.RoomIndex.getByName("babel-room-links");
			if (create) {
				if (request.headers.get("Content-Type")?.split(";")[0] !== "text/plain") {
					return reply(415);
				}
				const recipe = await readRecipe(request);
				if (recipe === null) {
					return reply(413);
				}
				if (!SPELLED.test(recipe)) {
					return reply(400);
				}
				const token = await roomId(recipe);
				const status = await index.register(token, recipe);
				return reply(status, status === 200 ? token : null);
			}
			if (!id) {
				return reply(404);
			}
			const status = await index.lookup(id);
			if (status !== 200) {
				return reply(status);
			}
			const item = await env.ROOMS.get(keyFor(id));
			return item ? reply(200, item.body) : reply(404);
		} catch {
			return reply(503);
		}
	},
} satisfies ExportedHandler;
