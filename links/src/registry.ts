import { initialSchema } from "./migrations/001-index.ts";

export const limits = {
	maximum: 1_000_000_000,
	target: 900_000_000,
	writes: 20_000,
	added: 50_000_000,
	reads: 200_000,
	batch: 500,
};

// Count an allowance for each key and index entry, even for 18-byte rooms.
export const overhead = 256;
export const keyFor = (id: string) => "v1/" + id;

type Budget = {
	bytes: number;
	day: number;
	writes: number;
	added: number;
	reads: number;
	trimming: number;
};

type Row = { id: string; bytes: number };
type Bucket = Pick<R2Bucket, "put" | "delete">;

/** One writer owns the bucket's byte budget. Reads only need a synchronous
 * index update and can proceed during uploads and background eviction. */
export class Registry {
	private readonly sql: SqlStorage;
	private writer = Promise.resolve();
	private waiting = 0;

	constructor(
		private readonly storage: DurableObjectStorage,
		private readonly bucket: Bucket,
		private readonly cap = limits,
	) {
		this.sql = storage.sql;
		this.sql.exec(initialSchema);
	}

	private budget(): Budget {
		const row = this.sql.exec<Budget>("SELECT * FROM budget").one();
		const day = Math.floor(Date.now() / 86_400_000);
		if (row.day === day) {
			return row;
		}
		return this.sql
			.exec<Budget>("UPDATE budget SET day=?, writes=0, added=0, reads=0 RETURNING *", day)
			.one();
	}

	private next(read = false): number {
		return this.sql
			.exec<{ sequence: number }>(
				"UPDATE budget SET sequence=sequence+1, reads=reads+? RETURNING sequence",
				Number(read),
			)
			.one().sequence;
	}

	/** A successful GET or duplicate POST moves the record to the newest end. */
	touch(id: string, read = true): number {
		if (
			this.sql.exec("SELECT 1 FROM rooms WHERE id=? AND state='ready'", id).toArray().length === 0
		) {
			return 404;
		}
		if (read && this.budget().reads >= this.cap.reads) {
			return 429;
		}
		this.storage.transactionSync(() => {
			this.sql.exec("UPDATE rooms SET used=? WHERE id=?", this.next(read), id);
		});
		return 200;
	}

	private async exclusive(action: () => Promise<number>): Promise<number> {
		// Bound queued request bodies even if R2 stalls.
		if (this.waiting >= 8) {
			return 503;
		}
		this.waiting++;
		const previous = this.writer;
		const { promise, resolve } = Promise.withResolvers<void>();
		this.writer = promise;
		try {
			await previous;
			return await action();
		} finally {
			this.waiting--;
			resolve();
		}
	}

	/** Reservations survive restarts. If a write or delete was interrupted, its
	 * key stays charged until R2 acknowledges deletion. Repeating it is safe. */
	private async cleanup(): Promise<void> {
		const rows = this.sql
			.exec<Row>("SELECT id, bytes FROM rooms WHERE state IN ('pending','deleting')")
			.toArray();
		if (rows.length === 0) {
			return;
		}
		await this.storage.sync();
		await this.bucket.delete(rows.map((row) => keyFor(row.id)));
		this.storage.transactionSync(() => {
			this.sql.exec("DELETE FROM rooms WHERE state IN ('pending','deleting')");
			this.sql.exec(
				"UPDATE budget SET bytes=bytes-?",
				rows.reduce((n, row) => n + row.bytes, 0),
			);
		});
	}

	private async trim(incoming: number): Promise<void> {
		let bytes = this.budget().bytes + incoming;
		const oldest = this.sql
			.exec<{ used: number; bytes: number }>(
				"SELECT used, bytes FROM rooms WHERE state='ready' ORDER BY used LIMIT ?",
				this.cap.batch,
			)
			.toArray();
		let through = 0;
		for (const row of oldest) {
			if (bytes <= this.cap.target) {
				break;
			}
			through = row.used;
			bytes -= row.bytes;
		}
		this.sql.exec("UPDATE rooms SET state='deleting' WHERE state='ready' AND used<=?", through);
		await this.cleanup();
		if (bytes <= this.cap.target) {
			this.sql.exec("UPDATE budget SET trimming=0");
		}
	}

	async alarm(): Promise<void> {
		const status = await this.exclusive(async () => {
			await this.cleanup();
			if (this.budget().trimming) {
				await this.trim(0);
			}
			return 200;
		});
		if (status !== 200 || this.budget().trimming) {
			await this.storage.setAlarm(Date.now() + 1000);
		}
	}

	register(id: string, recipe: string): Promise<number> {
		return this.exclusive(async () => {
			await this.cleanup();
			if (this.touch(id, false) === 200) {
				return 200;
			}
			const budget = this.budget();
			// Input is ASCII. The R2 object is exactly one compact recipe.
			const bytes = recipe.length + overhead;
			if (bytes > this.cap.maximum) {
				return 413;
			}
			if (budget.writes >= this.cap.writes || budget.added + recipe.length > this.cap.added) {
				return 429;
			}

			if (budget.bytes + bytes > this.cap.maximum) {
				await this.storage.setAlarm(Date.now() + 1000);
				this.sql.exec("UPDATE budget SET trimming=1");
				// At most one batch per request. The alarm continues to the low mark.
				await this.trim(bytes);
				if (this.budget().bytes + bytes > this.cap.maximum) {
					return 503;
				}
			}
			this.storage.transactionSync(() => {
				this.sql.exec("INSERT INTO rooms VALUES (?, ?, ?, 'pending')", id, bytes, this.next());
				this.sql.exec(
					"UPDATE budget SET bytes=bytes+?, writes=writes+1, added=added+?",
					bytes,
					recipe.length,
				);
			});
			await this.storage.sync();
			await this.bucket.put(keyFor(id), recipe);
			this.sql.exec("UPDATE rooms SET state='ready' WHERE id=?", id);
			return 200;
		});
	}
}
