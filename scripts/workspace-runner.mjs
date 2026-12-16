import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";

export function resolveConcurrency(value) {
	const raw = value?.trim();
	if (raw && /^\d+$/.test(raw)) {
		const parsed = Number.parseInt(raw, 10);
		if (parsed >= 1) return parsed;
	}
	return Math.min(8, Math.max(1, availableParallelism()));
}

export function runBuffered(command, args, cwd) {
	return new Promise((resolve) => {
		const chunks = [];
		const child = spawn(command, args, {
			cwd,
			env: process.env,
			stdio: ["ignore", "pipe", "pipe"],
		});
		child.stdout.on("data", (chunk) => chunks.push(chunk));
		child.stderr.on("data", (chunk) => chunks.push(chunk));
		child.on("error", (error) => {
			chunks.push(Buffer.from(`${error.message}\n`));
			resolve({ status: 1, output: Buffer.concat(chunks).toString("utf8") });
		});
		child.on("close", (code, signal) => {
			resolve({
				status: code ?? (signal ? 1 : 0),
				output: Buffer.concat(chunks).toString("utf8"),
			});
		});
	});
}

export async function runPool(items, concurrency, worker) {
	let cursor = 0;
	const runners = Array.from(
		{ length: Math.min(concurrency, items.length) },
		async () => {
			while (cursor < items.length) {
				const item = items[cursor++];
				await worker(item);
			}
		},
	);
	await Promise.all(runners);
}
