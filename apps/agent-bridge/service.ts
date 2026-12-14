import {
	type ChildProcess,
	spawn,
	type SpawnOptions,
	spawnSync,
} from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig, validateWorkers, type Worker } from "./config.ts";
import { checkConnections, checkLive } from "./health.ts";
import { initConfig } from "./init.ts";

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

function supervise(workers: Worker[]) {
	const children = new Set<ChildProcess>();
	const retries = new Set<NodeJS.Timeout>();
	let stopping = false;

	function stop() {
		if (stopping) return;
		stopping = true;
		for (const timer of retries) clearTimeout(timer);
		for (const child of children) child.kill("SIGTERM");
		setTimeout(() => {
			for (const child of children) child.kill("SIGKILL");
		}, 45_000).unref();
	}

	function launch(worker: Worker, delay = 1000) {
		const started = performance.now();
		const child = spawn(process.execPath, worker.args, options(worker));
		children.add(child);
		child.on("error", (error) => console.error(worker.name, error.message));
		child.once("close", (code, signal) => {
			children.delete(child);
			if (stopping) return;
			const wait = performance.now() - started >= 60_000 ? 1000 : delay;
			console.error(
				worker.name,
				"exited",
				signal ?? code,
				"retrying in",
				wait,
				"ms",
			);
			const timer = setTimeout(() => {
				retries.delete(timer);
				launch(worker, Math.min(wait * 2, 30_000));
			}, wait);
			retries.add(timer);
		});
	}

	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
	for (const worker of workers) launch(worker);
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
		positionals.length > 1 ||
		![
			"start",
			"init",
			"check",
			"check:live",
			"check:connection",
			"install:enabled",
		].includes(command)
	) {
		throw new Error(
			"Usage: node service.ts [start|init|check|check:live|check:connection|install:enabled] [--config PATH] [--enable LIST] [--force]",
		);
	}
	const envFile = resolve(
		values.config ??
			values["env-file"] ??
			join(homedir(), ".config/agent-bridge/.env"),
	);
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
	if (command === "start") return supervise(workers);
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
