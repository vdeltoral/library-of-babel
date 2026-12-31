import { bindings, defineConfig, exports as workerExports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "babel-room-links",
		compatibilityDate: "2026-12-17",
		entrypoint,
		workersDev: true,
		previewUrls: false,
		observability: {
			enabled: true,
			logs: { enabled: true, headSamplingRate: 0.01 },
			traces: { enabled: true, headSamplingRate: 0.01 },
		},
		exports: { RoomIndex: workerExports.durableObject({ storage: "sqlite" }) },
		env: {
			ROOMS: bindings.r2({ name: "babel-room-links" }),
			CREATE: bindings.rateLimit({ namespace: "42009900", simple: { limit: 12, period: 60 } }),
			LOOKUP: bindings.rateLimit({ namespace: "42009901", simple: { limit: 120, period: 60 } }),
		},
	},
});
