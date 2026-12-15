import {
	type ChildProcess,
	spawn,
	type SpawnOptions,
	spawnSync,
} from "node:child_process";
import { once } from "node:events";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { loadConfig, validateWorkers, type Worker } from "./config.ts";
import {
	checkConnections,
	checkLive,
	checkWorkerConnection,
} from "./health.ts";
import { initConfig } from "./init.ts";
import { listenForRestarts, requestRestart } from "./restart.ts";

function options(worker: Worker): Pick<SpawnOptions, "cwd" | "env" | "stdio"> {
	const {
		HOME,
		PATH,
		LANG,
		XDG_RUNTIME_DIR,
		XDG_CONFIG_HOME,
		XDG_STATE_HOME,
		XDG_DATA_HOME,
	} = process.env;
	return {
		cwd: worker.cwd,
		env: {
			HOME,
			PATH,
			LANG,
			XDG_RUNTIME_DIR,
			XDG_CONFIG_HOME,
			XDG_STATE_HOME,
			XDG_DATA_HOME,
			...worker.env,
		},
		stdio: ["ignore", "inherit", "inherit"],
	};
}

function superviseWorker(initial: Worker) {
	let worker = initial;
	let child: ChildProcess | undefined;
	let retry: NodeJS.Timeout | undefined;
	const shutdown = new AbortController();

	function terminate() {
		clearTimeout(retry);
		const current = child;
		if (!current) return;
		const closed = new Promise<void>((done) => {
			const timer = setTimeout(() => current.kill("SIGKILL"), 45_000);
			current.once("close", () => {
				clearTimeout(timer);
				done();
			});
		});
		child = undefined;
		current.kill("SIGTERM");
		return closed;
	}

	function launch(delay = 1000) {
		const started = performance.now();
		const current = spawn(process.execPath, worker.args, options(worker));
		child = current;
		current.on("error", (error) => console.error(worker.name, error.message));
		current.once("close", (code, signal) => {
			// Intentional stops detach this child before signalling it.
			if (child !== current) return;
			child = undefined;
			const wait = performance.now() - started >= 60_000 ? 1000 : delay;
			console.error(
				worker.name,
				"exited",
				signal ?? code,
				"retrying in",
				wait,
				"ms",
			);
			retry = setTimeout(() => launch(Math.min(wait * 2, 30_000)), wait);
		});
		return current;
	}

	launch();
	return {
		get worker() {
			return worker;
		},
		stop() {
			shutdown.abort();
			void terminate();
		},
		async restart(next: Worker) {
			accessSync(resolve(next.cwd, next.args[0]), constants.R_OK);
			validateWorkers([next]);
			await checkLive([next], options);
			shutdown.signal.throwIfAborted();
			await terminate();
			shutdown.signal.throwIfAborted();
			worker = next;
			const replacement = launch();
			await once(replacement, "spawn");
			const summary = await checkWorkerConnection(
				worker,
				options,
				shutdown.signal,
			);
			if (child !== replacement)
				throw new Error(worker.name + " exited during restart.");
			return summary;
		},
	};
}

async function supervise(workers: Worker[], config: string) {
	const services = new Map<string, ReturnType<typeof superviseWorker>>();
	const server = await listenForRestarts(config, async (name) => {
		const service = services.get(name);
		if (!service) throw new Error("Worker not running: " + name);
		const next = loadConfig(config).workers;
		const target = next.find((worker) => worker.name === name);
		if (
			!target ||
			next.length !== services.size ||
			next.some(
				(worker) =>
					worker !== target &&
					!isDeepStrictEqual(worker, services.get(worker.name)?.worker),
			)
		) {
			throw new Error(
				"Worker selection or sibling settings changed. Restart the whole service.",
			);
		}
		return service.restart(target);
	});

	function stop() {
		server.close();
		server.closeAllConnections();
		for (const service of services.values()) service.stop();
	}
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
	try {
		for (const worker of workers)
			services.set(worker.name, superviseWorker(worker));
	} catch (error) {
		stop();
		throw error;
	}
}

async function main() {
	const { positionals, values } = parseArgs({
		options: {
			config: {
				type: "string",
				short: "c",
			},
			// Legacy alias (requires `--` before it on Node 26 because Node reserves --env-file).
			"env-file": {
				type: "string",
			},
			enable: {
				type: "string",
			},
			force: {
				type: "boolean",
				default: false,
			},
		},
		allowPositionals: true,
	});
	const [command = "start"] = positionals;
	if (
		(command === "restart"
			? positionals.length !== 2
			: positionals.length > 1) ||
		![
			"start",
			"restart",
			"init",
			"check",
			"check:live",
			"check:connection",
			"install:enabled",
		].includes(command)
	) {
		throw new Error(
			"Usage: node service.ts [start|restart NAME|init|check|check:live|check:connection|install:enabled] [--config PATH] [--enable LIST] [--force]",
		);
	}
	const envFile = resolve(
		values.config ??
			values["env-file"] ??
			join(homedir(), ".config/agent-bridge/.env"),
	);
	if (command === "restart") return requestRestart(envFile, positionals[1]);
	if (command === "init") {
		initConfig(envFile, { enable: values.enable, force: values.force });
		return;
	}
	const { workers } = loadConfig(envFile);
	for (const worker of workers)
		accessSync(resolve(worker.cwd, worker.args[0]), constants.R_OK);
	console.log(
		"Agent Bridge workers:",
		workers.map((worker) => worker.name).join(", ") || "none",
	);
	if (command === "install:enabled") {
		for (const directory of new Set(workers.map((worker) => worker.cwd))) {
			const result = spawnSync(
				"npm",
				["ci", "--prefix", directory, "--ignore-scripts"],
				{ stdio: "inherit" },
			);
			if (result.error) throw result.error;
			if (result.status !== 0) throw new Error(`npm ci failed in ${directory}`);
		}
		return;
	}
	validateWorkers(workers);
	if (command === "check") return;
	if (!workers.length)
		throw new Error("Enable at least one Agent Bridge worker.");
	if (command === "start") return supervise(workers, envFile);
	if (command === "check:live") return checkLive(workers, options);
	await checkConnections(workers, options);
}

process.umask(0o077);
main().catch((error) => {
	console.error(
		error instanceof Error ? error.message : "Agent Bridge failed.",
	);
	process.exitCode = 1;
});
