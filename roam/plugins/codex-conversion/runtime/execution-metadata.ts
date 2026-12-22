import type { JsonObject } from "@earendil-works/pi-roam/v1";
import { parse } from "../shell/command.ts";

// One exec/wait observation. Keep dispatch order even when calls settle in parallel.
// Durable bounds subjects separately; never copy arbitrary arguments or output.
export class ExecutionMetadata {
	#calls: JsonObject[] = [];
	#omitted = 0;
	readonly #source: string;

	constructor(source: string) {
		this.#source = source;
	}

	// A runtime argument can embed credentials read inside the cell. Never publish
	// its expansion (even a prefix) to transcript readers or discovery hooks.
	#visible(value: string) {
		return ["'", '"', "`"].some((quote) =>
			this.#source.includes(quote + value + quote),
		);
	}

	start(
		name: string,
		input: JsonObject,
		{
			envId,
			cwd,
			cellName,
		}: {
			envId?: string | undefined;
			cwd?: string | undefined;
			cellName?: string;
		} = {},
	) {
		if (this.#calls.length >= 32) {
			this.#omitted++;
			return () => {};
		}
		const started = performance.now();
		const call: JsonObject = { name };
		if (cellName && cellName !== name) call["cellName"] = cellName;
		if (
			name === "howaboua__pcc__settings__view_media" &&
			typeof input["path"] === "string" &&
			input["path"].length <= 1024 &&
			this.#visible(input["path"])
		)
			call["path"] = input["path"];
		this.#calls.push(call);
		return (result: unknown, failed: boolean, subject?: JsonObject) => {
			call["durationMs"] = Math.round(performance.now() - started);
			call["failed"] = failed;
			if (subject) call["subject"] = subject;
			if (name !== "exec_command" && name !== "write_stdin") return;
			if (name === "write_stdin") {
				if (typeof input["session_id"] === "number")
					call["sessionId"] = input["session_id"];
				if (input["terminate"] === true) call["terminate"] = true;
			}
			if (failed || !result || typeof result !== "object") return;
			if ("exit_code" in result && typeof result.exit_code === "number")
				call["exitCode"] = result.exit_code;
			if ("session_id" in result && typeof result.session_id === "number")
				call["sessionId"] = result.session_id;
			if (name !== "exec_command") return;
			const { cmd, workdir } = parse(name, input);
			if (
				typeof cmd === "string" &&
				cmd.length <= 2048 &&
				this.#visible(cmd) &&
				(!workdir ||
					(typeof workdir === "string" &&
						workdir.length <= 1024 &&
						this.#visible(workdir)))
			) {
				call["cmd"] = cmd;
				if (typeof workdir === "string") call["workdir"] = workdir;
				if (envId) call["envId"] = envId;
				if (cwd) call["cwd"] = cwd;
			}
		};
	}

	take(cellId: string, yielded: boolean, notebook?: string): JsonObject {
		const details: JsonObject = {
			cellId,
			yielded,
			calls: this.#calls,
			omitted: this.#omitted,
		};
		if (notebook) details["notebook"] = notebook;
		this.#calls = [];
		this.#omitted = 0;
		return details;
	}
}
