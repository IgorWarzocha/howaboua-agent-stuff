import type { JsonObject } from "@earendil-works/pi-roam/v1";

export const shellContracts: {
	name: string;
	description: string;
	parameters: {
		type: string;
		properties: Record<string, { type: string }>;
		required: string[];
	};
}[] = [
	{
		name: "exec_command",
		description:
			"Run a shell process in the conversation environment. tty:true for input. Returns output and exit_code or session_id",
		parameters: {
			type: "object",
			properties: {
				cmd: { type: "string" },
				workdir: { type: "string" },
				shell: { type: "string" },
				tty: { type: "boolean" },
				yield_time_ms: { type: "number" },
				max_output_tokens: { type: "number" },
				login: { type: "boolean" },
			},
			required: ["cmd"],
		},
	},
	{
		name: "write_stdin",
		description:
			"Send input, read output or stop your shell process. Stop: only session_id and terminate:true",
		parameters: {
			type: "object",
			properties: {
				session_id: { type: "number" },
				chars: { type: "string" },
				yield_time_ms: { type: "number" },
				max_output_tokens: { type: "number" },
				terminate: { type: "boolean" },
			},
			required: ["session_id"],
		},
	},
];
export function parse(name: string, input: JsonObject) {
	const params = { ...input };
	if (name === "exec_command") {
		if (!("cmd" in params) && "command" in params)
			params["cmd"] = params["command"];
		if (!("workdir" in params) && "cwd" in params)
			params["workdir"] = params["cwd"];
		if (!("workdir" in params) && "working_directory" in params)
			params["workdir"] = params["working_directory"];
	}
	const spec = shellContracts.find((t) => t.name === name);
	if (!spec) throw new Error("Unknown shell tool");
	for (const [key, type] of Object.entries(spec.parameters.properties)) {
		if (
			(key in params || spec.parameters.required.includes(key)) &&
			typeof params[key] !== type.type
		)
			throw new Error(name + " expects " + key + ": " + type.type);
	}
	if (
		name === "write_stdin" &&
		params["terminate"] &&
		Object.keys(params).some((k) => k !== "session_id" && k !== "terminate")
	)
		throw new Error(
			"Pass only session_id and terminate: true to stop a process",
		);
	return params;
}

export function command(input: JsonObject) {
	const shell =
		typeof input["shell"] === "string" &&
		input["shell"] &&
		!/(^|[/\\])fish$/i.test(input["shell"])
			? input["shell"]
			: "/bin/bash";
	const cmd = String(input["cmd"]);
	const name = shell
		.split(/[/\\]/)
		.at(-1)
		?.replace(/\.exe$/i, "")
		.toLowerCase();
	if (name === "cmd") return [shell, "/d", "/s", "/c", cmd];
	if (name === "powershell" || name === "pwsh")
		return [shell, "-NoLogo", "-NoProfile", "-Command", cmd];
	return [shell, input["login"] === false ? "-c" : "-lc", cmd];
}
