import { spawn, type SpawnOptions, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Worker } from "./config.ts";

type WorkerOptions = (
	worker: Worker,
) => Pick<SpawnOptions, "cwd" | "env" | "stdio">;

function writableLocation(path: string, label: string) {
	let current = resolve(path);
	while (!existsSync(current)) {
		const parent = dirname(current);
		if (parent === current) break;
		current = parent;
	}
	accessSync(current, constants.R_OK | constants.W_OK);
	if (!existsSync(path)) {
		accessSync(current, constants.X_OK);
	} else {
		accessSync(path, constants.R_OK | constants.W_OK);
	}
	return `${label} state writable`;
}

function loopbackHost(host: string | undefined) {
	const value = host?.trim();
	if (!value || value === "0.0.0.0") return "127.0.0.1";
	if (value === "::") return "[::1]";
	return value.includes(":") && !value.startsWith("[") ? `[${value}]` : value;
}

function portOf(env: Record<string, string>, key: string, fallback: number) {
	return Number(env[key] ?? fallback);
}

async function probeListener(
	url: string,
	init: {
		method: "GET" | "POST";
		body?: string;
		token?: string;
		expectedStatus: number;
		waitMs?: number;
	},
	signal?: AbortSignal,
) {
	const deadline = Date.now() + (init.waitMs ?? 15_000);
	const headers: Record<string, string> = {};
	if (init.body !== undefined) {
		headers["content-type"] = "application/json";
		headers["content-length"] = String(Buffer.byteLength(init.body));
	}
	if (init.token) headers.authorization = `Bearer ${init.token}`;
	while (true) {
		try {
			const response = await fetch(url, {
				method: init.method,
				redirect: "error",
				headers,
				body: init.body,
				signal: signal
					? AbortSignal.any([signal, AbortSignal.timeout(5000)])
					: AbortSignal.timeout(5000),
			});
			const text = await response.text();
			if (response.status !== init.expectedStatus) {
				throw new Error(
					`${init.method} ${url} returned HTTP ${response.status}, expected ${init.expectedStatus}`,
				);
			}
			return text;
		} catch (error) {
			const code =
				error instanceof Error &&
				"cause" in error &&
				error.cause &&
				typeof error.cause === "object" &&
				"code" in error.cause
					? String(error.cause.code)
					: undefined;
			if (code !== "ECONNREFUSED" || Date.now() >= deadline) {
				if (code) {
					throw new Error(`${init.method} ${url} failed (${code})`);
				}
				throw error;
			}
			await delay(200, undefined, { signal });
		}
	}
}

function assertSubscriptionCount(raw: string, label: string) {
	const data = JSON.parse(raw);
	if (
		!data ||
		typeof data !== "object" ||
		typeof data.subscriptions !== "number"
	) {
		throw new Error(`${label} status response missing numeric subscriptions`);
	}
}

function hasJsonEntries(value: string | undefined) {
	return Boolean(value && value.trim() && value.trim() !== "[]");
}

function runHerdrScriptAsync(
	args: string[],
	label: string,
	options: SpawnOptions,
) {
	return new Promise<void>((resolvePromise, reject) => {
		const child = spawn(process.execPath, args, options);
		child.once("error", reject);
		child.once("close", (code, signal) => {
			if (code === 0) resolvePromise();
			else reject(new Error(`Herdr ${label} failed (${signal ?? code}).`));
		});
	});
}

export async function checkLive(workers: Worker[], options: WorkerOptions) {
	for (const worker of workers) {
		const { name, env } = worker;
		switch (name) {
			case "discord":
				writableLocation(env.DATABASE_PATH, "discord");
				console.log("ok: discord preflight");
				break;
			case "relay":
				writableLocation(env.DOT_RELAY_DB, "relay");
				console.log("ok: relay preflight");
				break;
			case "whatsapp": {
				accessSync(env.WACLI_STORE_DIR, constants.R_OK);
				writableLocation(env.DOT_WA_STATE_DIR, "whatsapp");
				const probeWacli = spawnSync("wacli", ["--help"], {
					...options(worker),
					stdio: "ignore",
					timeout: 5000,
				});
				if (probeWacli.error) {
					throw new Error(
						`whatsapp preflight failed: cannot execute wacli (${probeWacli.error.message})`,
					);
				}
				console.log("ok: whatsapp preflight");
				break;
			}
			case "github":
				writableLocation(env.GITHUB_DB, "github");
				console.log("ok: github preflight");
				break;
			case "herdr-events":
				writableLocation(env.HERDR_DB, "herdr-events");
				console.log("ok: herdr-events preflight");
				break;
			case "roam":
				writableLocation(env.ROAM_STATE_DIR, "roam");
				console.log("ok: roam preflight");
				break;
			case "herdr": {
				// Let the bounded smoke finish even during shutdown. Its finally
				// blocks stop both private Core servers and remove fixture state.
				await runHerdrScriptAsync(
					["scripts/check-live.mjs"],
					"check:live",
					options(worker),
				);
				console.log("ok: herdr live preflight");
				break;
			}
		}
	}
}

export async function checkWorkerConnection(
	worker: Worker,
	options: WorkerOptions,
	signal?: AbortSignal,
): Promise<string> {
	const { name, env } = worker;
	const probe = (url: string, init: Parameters<typeof probeListener>[1]) =>
		probeListener(url, init, signal);
	switch (name) {
		case "discord": {
			let checked = 0;
			// Discord binds listeners only after login, ClientReady and command sync.
			if (env.DOT_BRIDGE_KEY) {
				const port = portOf(env, "DOT_ACTIVATION_PORT", 8797);
				await probe(`http://127.0.0.1:${port}/internal/dot/activate`, {
					method: "POST",
					body: "{}",
					expectedStatus: 401,
					waitMs: 30_000,
				});
				checked++;
			}
			const hasPublicHttp =
				Boolean(env.CALLBACK_BASE_URL) ||
				hasJsonEntries(env.ROOM_GRANTS) ||
				hasJsonEntries(env.WAKE_WORD_GRANTS);
			if (hasPublicHttp) {
				const base = `http://${loopbackHost(env.HTTP_HOST)}:${portOf(env, "HTTP_PORT", 8787)}`;
				await probe(`${base}/`, {
					method: "GET",
					expectedStatus: 404,
					waitMs: 30_000,
				});
				if (hasJsonEntries(env.ROOM_GRANTS)) {
					await probe(`${base}/read_room`, {
						method: "POST",
						body: "{}",
						expectedStatus: 401,
						waitMs: 5000,
					});
				}
				if (hasJsonEntries(env.DM_GRANTS)) {
					await probe(`${base}/recipients`, {
						method: "POST",
						body: "{}",
						expectedStatus: 401,
						waitMs: 5000,
					});
				}
				if (hasJsonEntries(env.WAKE_WORD_GRANTS)) {
					await probe(`${base}/wake_words`, {
						method: "POST",
						body: "{}",
						expectedStatus: 401,
						waitMs: 5000,
					});
				}
				checked++;
			}
			if (!checked) {
				return "discord: no local HTTP listener configured; skipping loopback probe";
			}
			return "ok: discord listeners ready";
		}
		case "relay": {
			const pub = `http://127.0.0.1:${portOf(env, "DOT_PUBLIC_PORT", 8795)}`;
			const internal = `http://127.0.0.1:${portOf(env, "DOT_RELAY_PORT", 8796)}`;
			await probe(`${pub}/status`, {
				method: "POST",
				body: "{}",
				expectedStatus: 401,
			});
			if (env.DOT_RELAY_TOKEN) {
				const raw = await probe(`${pub}/status`, {
					method: "POST",
					body: "{}",
					token: env.DOT_RELAY_TOKEN,
					expectedStatus: 200,
				});
				assertSubscriptionCount(raw, "relay");
			}
			if (env.DOT_WHATSAPP_TOKEN) {
				const raw = await probe(`${pub}/whatsapp/status`, {
					method: "POST",
					body: "{}",
					token: env.DOT_WHATSAPP_TOKEN,
					expectedStatus: 200,
				});
				assertSubscriptionCount(raw, "relay whatsapp");
			}
			await probe(`${internal}/internal/dot/deliver`, {
				method: "POST",
				body: "{}",
				expectedStatus: 401,
			});
			return "ok: relay public and internal listeners ready";
		}
		case "whatsapp": {
			const port = portOf(env, "DOT_WA_PORT", 47991);
			await probe(`http://127.0.0.1:${port}/`, {
				method: "POST",
				body: "{}",
				expectedStatus: 401,
			});
			return "ok: whatsapp watcher listener ready";
		}
		case "github": {
			const base = `http://127.0.0.1:${portOf(env, "GITHUB_PORT", 8798)}`;
			await probe(`${base}/status`, {
				method: "POST",
				body: "{}",
				expectedStatus: 401,
			});
			const statusRaw = await probe(`${base}/status`, {
				method: "POST",
				body: "{}",
				token: env.DOT_GITHUB_TOKEN,
				expectedStatus: 200,
			});
			assertSubscriptionCount(statusRaw, "github");
			const watchesRaw = await probe(`${base}/watches`, {
				method: "POST",
				body: JSON.stringify({ action: "list" }),
				token: env.GITHUB_MANAGEMENT_TOKEN,
				expectedStatus: 200,
			});
			const watches = JSON.parse(watchesRaw);
			if (!watches || !Array.isArray(watches.watches)) {
				throw new Error("github watches probe returned invalid payload");
			}
			return "ok: github listener and watch store ready";
		}
		case "herdr-events": {
			const pub = `http://127.0.0.1:${portOf(env, "HERDR_PORT", 8801)}`;
			const ingest = `http://127.0.0.1:${portOf(env, "HERDR_INGEST_PORT", 8802)}`;
			await probe(`${pub}/status`, {
				method: "POST",
				body: "{}",
				expectedStatus: 401,
			});
			const raw = await probe(`${pub}/status`, {
				method: "POST",
				body: "{}",
				token: env.DOT_HERDR_TOKEN,
				expectedStatus: 200,
			});
			assertSubscriptionCount(raw, "herdr-events");
			await probe(`${ingest}/ingest`, {
				method: "POST",
				body: "{}",
				expectedStatus: 401,
			});
			return "ok: herdr-events public and ingest listeners ready";
		}
		case "roam":
			await probe(`http://127.0.0.1:${portOf(env, "ROAM_PORT", 8803)}/mcp`, {
				method: "POST",
				body: "{}",
				expectedStatus: 401,
			});
			return "ok: roam listener ready";
		case "herdr":
			await runHerdrScriptAsync(
				["scripts/check-connection.mjs", "--local"],
				"check:connection",
				{ ...options(worker), timeout: 90_000, signal },
			);
			return "ok: herdr connection verified";
		default:
			throw new Error(`Unknown Agent Bridge worker: ${name}`);
	}
}

export async function checkConnections(
	workers: Worker[],
	options: WorkerOptions,
) {
	const results = await Promise.allSettled(
		workers.map(async (worker) => ({
			name: worker.name,
			summary: await checkWorkerConnection(worker, options),
		})),
	);
	const failures: string[] = [];
	for (let i = 0; i < results.length; i++) {
		const outcome = results[i];
		if (outcome.status === "fulfilled") {
			console.log(outcome.value.summary);
		} else {
			const message =
				outcome.reason instanceof Error
					? outcome.reason.message
					: String(outcome.reason);
			failures.push(`${workers[i].name}: ${message}`);
		}
	}
	if (failures.length) {
		throw new Error(
			`Agent Bridge connection check failed:\n${failures.join("\n")}`,
		);
	}
}
