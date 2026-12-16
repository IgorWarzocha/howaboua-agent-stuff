import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { CoreClient } from "../core/client.js";
import type { CoreIdentity } from "../core/registration.js";

// The label carries only an invalidation token. Board text stays on the
// coordinator's machine until a Herdr pane reads this session's private view.
export function swarmPublisher(
	identity: CoreIdentity,
	file: string,
	warn: (error: unknown) => void,
) {
	const terminal = identity.terminalId;
	const path = `${file}.${terminal}.swarm.json`;
	const core = new CoreClient(identity.socketPath);
	let pending: string | undefined;
	let published: string | undefined;
	let writing: Promise<void> | undefined;
	let closed = false;
	const mark = (revision: string) =>
		core.request(
			"terminal.label",
			{
				terminal,
				labels: { "pi.shepherdr.swarm": revision },
			},
			{ timeoutMs: 2000 },
		);
	async function flush() {
		try {
			while (!closed && pending !== undefined) {
				const current = pending;
				pending = undefined;
				if (current === published) continue;
				const revision = randomUUID();
				const temp = `${path}.${revision}`;
				try {
					await writeFile(
						temp,
						`{"revision":"${revision}","data":${current}}`,
						{ mode: 0o600, flag: "wx" },
					);
					await rename(temp, path);
					await mark(revision);
					published = current;
				} catch (error) {
					published = undefined;
					await rm(temp, { force: true }).catch(() => {});
					if (!closed && pending === undefined) warn(error);
				}
			}
		} finally {
			writing = undefined;
		}
	}
	return {
		update(data: object) {
			if (closed) return;
			pending = JSON.stringify(data);
			if (!writing && pending === published) {
				pending = undefined;
				return;
			}
			writing ??= flush();
		},
		async close() {
			closed = true;
			await writing;
			try {
				await Promise.allSettled([mark(""), rm(path, { force: true })]);
			} finally {
				core.close();
			}
		},
	};
}
