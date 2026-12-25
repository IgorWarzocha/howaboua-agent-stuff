// What the mcp.json files at a place say. Whoever can write there wrote them, so they reach only what the agents already
// can from there, and never say where a sign-in goes. Reasons don't quote values: the files can hold secrets.
import {
	isMcpServerOverride,
	validateMcpServerConfig,
} from "@earendil-works/pi-roam/v1/worker";
import { hasVariable, type SentValues, valuesProblem } from "../sent-values.ts";
import { isObject } from "../shared/protocol.ts";

export interface Program {
	readonly command: string;
	readonly args: readonly string[];
	readonly env: Readonly<Record<string, string>>;
	/** In the place's folder unless it is a full path. */
	readonly cwd?: string;
}

export interface PlaceServer {
	readonly name: string;
	readonly url: string;
	readonly headers: SentValues;
	readonly program?: Program;
	readonly timeoutMs: number;
	readonly enabled: boolean;
}

interface FileProblem {
	readonly server: string | null;
	readonly reason: string;
}

export interface FileContents {
	readonly servers: readonly PlaceServer[];
	/** Servers of the machine's file that the project's turns on or off. */
	readonly switched: ReadonlyMap<string, boolean>;
	readonly problems: readonly FileProblem[];
}

export const EMPTY: FileContents = {
	servers: [],
	switched: new Map(),
	problems: [],
};

const REFUSED = ["auth", "oauth", "runOn", "shared"];

/** Names that would give the same tool names. */
const alike = (a: string, b: string) =>
	a.replace(/[^A-Za-z0-9]+/g, "_") === b.replace(/[^A-Za-z0-9]+/g, "_");

/** `machine` are the servers of the machine's file, which a project's can switch but not change. */
export function readFile(
	text: string,
	machine: readonly PlaceServer[] = [],
): FileContents {
	const whole = (reason: string): FileContents => ({
		...EMPTY,
		problems: [{ server: null, reason }],
	});
	const json = text.replace(/^\uFEFF/, "");
	if (!json.trim()) return EMPTY;
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		return whole("not valid JSON");
	}
	const listed = isObject(parsed) ? (parsed["mcpServers"] ?? {}) : undefined;
	if (!isObject(listed))
		return whole('expected an object with an "mcpServers" object');

	const servers: PlaceServer[] = [];
	const switched = new Map<string, boolean>();
	const problems: FileProblem[] = [];
	for (const [name, raw] of Object.entries(listed)) {
		const known = machine.some((server) => server.name === name);
		if (isObject(raw) && isMcpServerOverride(raw)) {
			const { enabled } = raw as { enabled?: unknown };
			if (known && typeof enabled === "boolean") switched.set(name, enabled);
			else
				problems.push({
					server: name,
					reason: "needs a command or a url",
				});
			continue;
		}
		const read = known
			? "the machine's mcp.json has it: this file can only turn it on or off"
			: readServer(name, raw);
		if (typeof read === "string") problems.push({ server: name, reason: read });
		else if (
			[...machine, ...servers].some((server) => alike(server.name, name))
		)
			problems.push({
				server: name,
				reason: "its tools would be named like another server's",
			});
		else servers.push(read);
	}
	return { servers, switched, problems };
}

function readServer(name: string, raw: unknown): PlaceServer | string {
	const checked = validateMcpServerConfig(name, raw);
	if (checked.kind === "invalid") return checked.error;
	const { config } = checked;
	const refused = REFUSED.find(
		(field) => (config as unknown as Record<string, unknown>)[field],
	);
	if (refused === "oauth")
		return "sign in with your own app from Settings instead of oauth";
	if (refused) return `"${refused}" isn't supported in this file`;
	const common = {
		name,
		timeoutMs: Math.round((config.timeout ?? 0) * 1000),
		enabled: config.enabled ?? true,
	};
	if (checked.kind === "http") {
		const { url } = checked.config;
		if (hasVariable(url)) return "the address has a variable";
		const { password, username } = new URL(url);
		if (username || password) return "the address carries a login";
		const headers = checked.config.headers ?? {};
		return valuesProblem("http", headers) ?? { ...common, url, headers };
	}
	const { args = [], command, cwd, env = {} } = checked.config;
	if ([command, ...args, cwd ?? ""].some((word) => hasVariable(word)))
		return "the command, its arguments or its folder has a variable";
	const own = Object.entries(env).filter(
		// The program gets the machine's variables anyway.
		([key, value]) => value !== `\${${key}}`,
	);
	if (own.some(([, value]) => hasVariable(value)))
		return 'an env value has a variable: only "NAME": "${NAME}" works';
	return {
		...common,
		url: "",
		headers: {},
		program: {
			command,
			args,
			env: Object.fromEntries(own),
			...(cwd === undefined ? {} : { cwd }),
		},
	};
}

/** The servers that run at a place. */
export const placeServers = (
	machine: FileContents,
	project: FileContents,
): PlaceServer[] =>
	[
		...machine.servers.map((server) => ({
			...server,
			enabled: project.switched.get(server.name) ?? server.enabled,
		})),
		...project.servers,
	].filter(({ enabled }) => enabled);
