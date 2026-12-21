import {
	BACKGROUND_CONTEXT,
	awaitWithContext,
	type Context,
	type JsonObject,
	type JsonValue,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type {
	Agent,
	ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import { Host } from "psychoscript";
import { ExecutionMetadata } from "./execution-metadata.ts";
import {
	notebookContract,
	notebookControl,
	type NotebookExecute,
} from "./notebook-actions.ts";
import { shellContracts } from "./shell/command.ts";
import type { ShellSessions } from "./shell/sessions.ts";
import {
	translate,
	patchToolName,
	contract,
	resolveCall,
	actionTool,
	memberContract,
	groupSignatures,
} from "./translation.ts";

function isArguments(value: unknown): value is JsonObject {
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		Object.getPrototypeOf(value) === Object.prototype
	);
}

type Invocation = {
	readonly api: ToolExecutionApi;
	readonly context: Context;
	readonly pending: Set<Promise<unknown>>;
};

// Durable owns nested calls only until their parent execute() returns. Stop admitting
// work before yielding, drain admitted calls, then use the next wait's authority.
export class CellTools {
	readonly activity: ExecutionMetadata;
	#invocation: Invocation | undefined;
	#draining = false;
	#ready = Promise.withResolvers<void>();
	#catalog = translate([]);
	#public = translate([]);
	#raw = new Map<string, Agent["callable"][number]>();
	#initial: Map<string, string> | undefined;

	identity(name: string) {
		return this.#initial?.get(name);
	}
	pin(aliases: Map<string, string>) {
		for (const [name, id] of this.#initial ?? [])
			if (!aliases.has(name)) aliases.set(name, id);
	}
	readonly #allowShell: () => boolean;

	readonly #shells: ShellSessions;
	readonly #notebook: NotebookExecute | undefined;
	constructor(
		allowShell: () => boolean,
		shells: ShellSessions,
		source: string,
		notebook?: NotebookExecute,
	) {
		this.activity = new ExecutionMetadata(source);
		this.#shells = shells;
		this.#notebook = notebook;
		this.#allowShell = allowShell;
	}

	attach(api: ToolExecutionApi, context: Context, callable: Agent["callable"]) {
		if (this.#invocation || this.#draining)
			throw new Error("Another invocation is already waiting for this cell");
		this.#public = translate(callable);
		this.#catalog = new Map(this.#public);
		this.#raw = new Map(callable.map((t) => [t.name, t]));
		for (const [name, tool] of this.#raw)
			if (
				!this.#catalog.has(name) &&
				!["shell", "exec_command", "write_stdin"].includes(name)
			)
				this.#catalog.set(name, { name, members: [tool], grouped: false });
		const current = new Map(
			Array.from(this.#catalog, ([name, route]) => [
				name,
				JSON.stringify([
					route.grouped,
					route.members.map((t) => t.name).sort(),
				]),
			]),
		);
		if (this.#notebook) current.set("notebook", "private:notebook");
		if (this.#allowShell())
			for (const tool of shellContracts)
				current.set(tool.name, "private:shell");
		this.#initial ??= current;
		for (const [name, id] of current)
			if (this.identity(name) !== id) this.#catalog.delete(name);
		this.#invocation = { api, context, pending: new Set() };
		this.#ready.resolve();
	}

	async detach() {
		const current = this.#invocation;
		this.#invocation = undefined;
		this.#ready = Promise.withResolvers<void>();
		this.#draining = true;
		try {
			if (current) await Promise.allSettled(current.pending);
		} finally {
			this.#draining = false;
		}
	}

	contracts() {
		const entries: JsonValue[] = JSON.parse(
			JSON.stringify(Array.from(this.#public.values(), contract)),
		);
		entries.push(...JSON.parse(JSON.stringify(this.#builtins())));
		return entries;
	}

	#builtins() {
		return [
			...(this.#allowShell() ? shellContracts : []),
			...(this.#notebook ? [notebookContract] : []),
		];
	}

	inspect(args: readonly unknown[]) {
		const [name, action] = args;
		const builtins = this.#builtins();
		if (!args.length)
			return [...this.#public.keys(), ...builtins.map((t) => t.name)]
				.filter(
					(n) => this.#catalog.has(n) || builtins.some((t) => t.name === n),
				)
				.sort()
				.join(" ");
		if (
			args.length > 2 ||
			typeof name !== "string" ||
			!name ||
			(args.length === 2 && typeof action !== "string")
		)
			throw Host.fail(
				"TypeError",
				"Use api(), api(name) or api(group, action)",
			);
		const route = this.#catalog.get(name);
		if (action !== undefined) {
			const tool = route && actionTool(route, action);
			if (!route || !tool)
				throw Host.fail(
					"Error",
					"Unknown action " + name + "." + String(action),
				);
			return memberContract(route, tool);
		}
		const builtin = builtins.find((t) => t.name === name);
		if (builtin) return builtin;
		if (route) return route.grouped ? groupSignatures(route) : contract(route);
		// Native Roam sections can refer to a registered namespace.
		if (name.includes("__")) {
			const members = [...this.#raw.values()].filter(
				(t) => t.name.startsWith(name + "__") && this.#catalog.has(t.name),
			);
			if (members.length)
				return members.map((t) =>
					contract({ name: t.name, members: [t], grouped: false }),
				);
		}
		throw Host.fail("Error", "Unknown tool: " + name);
	}

	names() {
		return [...this.#catalog.keys(), ...this.#builtins().map((t) => t.name)];
	}

	async invoke(name: string, args: readonly unknown[], signal: AbortSignal) {
		while (!this.#invocation) {
			await awaitWithContext(
				this.#ready.promise,
				withAbortSignal(signal, BACKGROUND_CONTEXT),
			);
		}
		const { api, context, pending } = this.#invocation;
		signal.throwIfAborted();
		context.abortSignal?.throwIfAborted();
		// A saved function or a cell resumed after a permission change must use this invocation's catalog.
		const route = this.#catalog.get(name);
		const argument = args.length === 0 ? {} : args[0];
		const input =
			typeof argument === "string" && route?.members[0]?.name === patchToolName
				? { input: argument }
				: argument;
		if (args.length > 1 || !isArguments(input))
			throw Host.fail("TypeError", name + " expects one argument object");
		const activeSignal = context.abortSignal
			? AbortSignal.any([context.abortSignal, signal])
			: signal;
		const notebook = name === "notebook" ? this.#notebook : undefined;
		if (
			notebook ||
			(this.#allowShell() && shellContracts.some((t) => t.name === name))
		) {
			const end = this.activity.start(name, input, {
				envId: api.env?.id,
				cwd: api.env?.cwd,
			});
			const call = notebook
				? inspectNotebook(
						input,
						notebook,
						api,
						withAbortSignal(activeSignal, context),
					)
				: this.#shells.invoke(name, input, api, activeSignal);
			pending.add(call);
			try {
				const result = await call;
				end(result, false);
				return result;
			} catch (error) {
				end(undefined, true);
				throw Host.fail(
					"Error",
					error instanceof Error ? error.message : String(error),
				);
			} finally {
				pending.delete(call);
			}
		}
		if (!route) throw Host.fail("Error", "Unavailable tool: " + name);
		const resolved = resolveCall(route, input);
		if ("discovery" in resolved) return resolved.discovery;
		const end = this.activity.start(
			resolved.target,
			resolved.input,
			route.grouped ? {} : { cellName: name },
		);
		const call = api.executeTool(
			resolved.target,
			resolved.input,
			withAbortSignal(activeSignal, context),
		);
		pending.add(call);
		try {
			const result = await call.catch((error: unknown) => {
				end(undefined, true);
				throw error;
			});
			end(result.structuredOutput, result.isError, result.subject);
			if (
				result.isError &&
				!(result.structured && result.structuredOutput !== undefined)
			) {
				const message = result.diagnostics
					.filter((d) => d.severity === "error")
					.map((d) => d.message)
					.join("\n");
				throw Host.fail(
					"Error",
					message ||
						(typeof result.structuredOutput === "string" &&
							result.structuredOutput) ||
						name + " failed",
				);
			}
			return result.structuredOutput;
		} finally {
			pending.delete(call);
		}
	}
}

async function inspectNotebook(
	input: JsonObject,
	execute: NotebookExecute,
	api: ToolExecutionApi,
	context: Context,
) {
	const agent = await api.agent(context);
	if (!agent.tools.some((tool) => tool.name === "notebook"))
		throw new Error("Unavailable tool: notebook");
	return notebookControl(input, true, (request) =>
		execute(request, api, context),
	);
}

export function toolGlobals(
	current: (key?: string) => CellTools | undefined,
	resolved: Map<string, string>,
) {
	return {
		api: Host.fn((args: readonly unknown[], call) =>
			current(call.key)?.inspect(args),
		),
		tools: Host.namespace({
			keys: (path) => (path.length ? [] : (current()?.names() ?? [])),
			resolve: (path) => {
				const name = path[0];
				const active = current();
				if (
					path.length !== 1 ||
					!name ||
					!(active ? active.names().includes(name) : resolved.has(name))
				)
					return Host.missing("Unknown tool: " + path.join("."));

				return Host.fn(
					async (args: readonly unknown[], call) => {
						const cell = current(call.key);
						if (!cell) throw Host.fail("Error", "No active cell");
						if (
							!cell.names().includes(name) ||
							cell.identity(name) !== resolved.get(name)
						)
							throw Host.fail(
								"Error",
								"Changed tool: " +
									name +
									". Use its registered name or reset the session.",
							);
						return cell.invoke(name, args, call.signal);
					},
					{ type: "async" },
				);
			},
		}),
	};
}
