import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { ProcessIdentity } from "../backend.js";
import type { ResolvedHarness } from "../harness.js";
import {
	rollbackCreatedLocation,
	type StartAgentParams,
	type StartedAgent,
	UnstartedAgentLaunchError,
} from "../launch-contract.js";
import type { CoreConnection } from "./backend.js";
import { piExecutable } from "./pi-executable.mjs";
import { object } from "./protocol.js";
import { CORE_EXTERNAL_HARNESS_LABEL } from "./registration.js";
import { RemoteCoreEndpoint } from "./remote-endpoint.js";
import { terminalPane, terminalSnapshot } from "./terminal.js";

export async function startCoreAgent(
	client: CoreConnection,
	params: StartAgentParams,
	cwd: string,
	args: string[],
	signal?: AbortSignal,
	external?: ResolvedHarness,
): Promise<StartedAgent> {
	signal?.throwIfAborted();
	const labels: Record<string, string> = {};
	if (params.placement === "new_tab") {
		const snapshot = terminalSnapshot(
			await client.core.request("terminal.list"),
		);
		if (
			!params.workspace ||
			!snapshot.workspaces.some(
				(space) => space.workspace_id === params.workspace,
			)
		)
			throw new UnstartedAgentLaunchError(
				"new_tab requires a space ID advertised by a live terminal on this Core; use list to find it, or choose new_workspace/terminal placement",
			);
		labels["herdr.space"] = params.workspace;
		labels["herdr.tab"] = `tb${randomUUID().replaceAll("-", "")}`;
	} else if (params.placement === "new_workspace") {
		labels["herdr.space"] = `sp${randomUUID().replaceAll("-", "")}`;
		labels["herdr.tab"] = `tb${randomUUID().replaceAll("-", "")}`;
	} else if (params.placement !== "terminal") {
		throw new UnstartedAgentLaunchError(
			"Choose terminal, new_tab or new_workspace placement for Core",
		);
	}
	if (external) {
		if (params.name) labels["pi.shepherdr.name"] = params.name;
		labels[CORE_EXTERNAL_HARNESS_LABEL] = external.kind;
	}
	const command = external?.command ?? (await piCommand(client, cwd, args));
	signal?.throwIfAborted();
	const result = object(
		await client.core.request("terminal.run", {
			argv: command,
			name: params.name,
			cwd,
			caller: process.env["HC_TERMINAL_ID"],
			...(params.outliveParent ? { outlive_parent: true } : {}),
			no_notify: true,
			// Labels request adoption only by a window connected to this Core.
			labels,
			env: external
				? {
						PATH: process.env["PATH"],
						...(external.env
							? Object.fromEntries(
									Object.entries(external.env).map(([k, v]) => [k, v ?? ""]),
								)
							: {}),
					}
				: process.env,
		}),
	);
	const terminal = result["address"];
	if (typeof terminal !== "string" || !/^t[0-9a-z]+$/.test(terminal))
		throw new Error(
			"Core launch returned no local terminal address; inspect Core terminals before retrying",
		);
	const cleanup = { id: terminal };
	try {
		signal?.throwIfAborted();
		if (external) {
			const { agent, processIdentity } = await waitExternalCoreReady(
				client,
				terminal,
				external.kind,
				signal,
			);
			return {
				id: terminal,
				cleanup,
				agent: { ...agent, cwd },
				processIdentity,
			};
		}
		await client.core.request("terminal.label", {
			terminal,
			labels: { "pi.shepherdr.name": params.name },
		});
		const agent = await waitReady(client, terminal, signal);
		signal?.throwIfAborted();
		return { agent, id: terminal, cleanup };
	} catch (error) {
		return rollbackCreatedLocation(client, cleanup, error);
	}
}

async function piCommand(client: CoreConnection, cwd: string, args: string[]) {
	const executable =
		client.core instanceof RemoteCoreEndpoint
			? await client.core.call({ op: "pi-executable", cwd })
			: await piExecutable(cwd);
	if (typeof executable !== "string" || !executable)
		throw new Error("Could not find the agent program on the target machine");
	return [executable, ...args];
}

async function waitExternalCoreReady(
	client: CoreConnection,
	terminal: string,
	harness: ResolvedHarness["kind"],
	signal?: AbortSignal,
): Promise<{
	agent: ReturnType<typeof terminalPane>;
	processIdentity: ProcessIdentity;
}> {
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		signal?.throwIfAborted();
		const probe = await client.probeProcess(terminal, signal);
		if (probe.status === "exited") {
			const tail = await client
				.readTerminal(terminal, 20, signal)
				.then((result) => result.text.trim())
				.catch(() => "");
			const excerpt = tail ? `: ${tail.slice(-400)}` : "";
			throw new Error(
				`Core terminal ${terminal} exited before ${harness} was ready${excerpt}`,
			);
		}
		if (
			probe.status === "live" &&
			client.hasRequiredProcessIdentity(probe.identity)
		) {
			const agent = await client.getAgent(terminal, signal);
			return { agent, processIdentity: probe.identity };
		}
		await delay(100, undefined, { ...(signal ? { signal } : {}) });
	}
	throw new Error(
		`Timed out waiting for ${harness} in Core terminal ${terminal}`,
	);
}

async function waitReady(
	client: CoreConnection,
	terminal: string,
	signal?: AbortSignal,
) {
	const abort = new AbortController();
	let chain = Promise.resolve();
	let resolve!: (agent: ReturnType<typeof terminalPane>) => void;
	let reject!: (error: unknown) => void;
	const ready = new Promise<ReturnType<typeof terminalPane>>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	const cancelled = () =>
		reject(signal?.reason ?? new Error("Agent launch cancelled"));
	signal?.addEventListener("abort", cancelled, { once: true });
	if (signal?.aborted) cancelled();
	const inspect = (value: unknown) => {
		const record = object(value);
		if (record["state"] !== "live")
			throw new Error(
				`Core terminal ${terminal} exited before publishing its session; inspect its output`,
			);
		const agent = terminalPane(record);
		if (agent.agent_status === "blocked")
			throw new Error(
				`Core terminal ${terminal} is blocked during startup; inspect its output`,
			);
		if (agent.interactive_ready) resolve(agent);
	};
	const timer = setTimeout(
		() =>
			reject(
				new Error(
					`Timed out waiting for ${terminal} to publish its session; inspect its output`,
				),
			),
		30_000,
	);
	try {
		const subscribed = client.core
			.subscribe(
				{ terminal },
				(message) => {
					if (message.method === "snapshot" || message.method === "missed") {
						// Remote mirrors may not contain an acknowledged launch yet.
						if (message.terminals.length === 0)
							chain = chain
								.then(async () =>
									inspect(
										await client.core.request(
											"terminal.get",
											{ terminal },
											{ signal: abort.signal },
										),
									),
								)
								.catch(reject);
						for (const record of message.terminals) inspect(record);
					} else if (message.method === "event") {
						chain = chain
							.then(async () =>
								inspect(
									await client.core.request(
										"terminal.get",
										{ terminal },
										{ signal: abort.signal },
									),
								),
							)
							.catch(reject);
					}
				},
				{ signal: abort.signal },
			)
			.then((sub) => {
				void sub.closed.then((error) => {
					if (error) reject(error);
				});
				return sub;
			});
		const [, agent] = await Promise.all([subscribed, ready]);
		return agent;
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", cancelled);
		abort.abort();
	}
}
