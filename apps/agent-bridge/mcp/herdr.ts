import { schema } from "./actions.ts";
import type { PluginEnv } from "./relay.ts";

const scope = {
	machine: {
		type: "string",
		maxLength: 256,
		description: "Name or permanent ID",
	},
	workspace: {
		type: "string",
		maxLength: 4096,
		description: "Absolute working directory",
	},
} as const;
const target = {
	type: "string",
	pattern: "^core:(?:[a-f0-9]{32}/)?t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$",
} as const;
const jobId = {
	type: "string",
	pattern: "^job-[a-f0-9]{32}$",
} as const;
const request = {
	type: "string",
	pattern: "^[A-Za-z0-9_-]{1,80}$",
} as const;

const jobPage = schema(
	{
		id: jobId,
		request,
		offset: {
			type: "integer",
			minimum: 0,
			maximum: Number.MAX_SAFE_INTEGER,
			description: "next_offset",
		},
	},
	["id", "request", "offset"],
);

type GatewayPath =
	| "skill"
	| "targets"
	| "read"
	| "jobs"
	| "result"
	| "conversation"
	| "watch"
	| "delegate"
	| "cancel"
	| "spawn"
	| "close";

const readOnlyPaths = new Set<GatewayPath>([
	"skill",
	"targets",
	"read",
	"jobs",
	"result",
	"conversation",
]);

function operation(
	path: GatewayPath,
	gatewayToken: string,
	description: string,
	inputSchema: ReturnType<typeof schema>,
) {
	const readOnlyHint = readOnlyPaths.has(path);
	return {
		path,
		gatewayToken,
		failure: readOnlyHint ? "Herdr unavailable." : "Action unconfirmed.",
		tool: {
			name: "herdr_" + path,
			description,
			annotations: { readOnlyHint, openWorldHint: true },
			inputSchema,
		},
	};
}

function gatewayTokens(env: PluginEnv) {
	if (!env.DOT_HERDR_GATEWAY_URL) return {};
	const read = env.DOT_HERDR_READ_TOKEN;
	const delegate = env.DOT_HERDR_DELEGATE_TOKEN;
	const distinct = (token: string | undefined, other?: string) =>
		token && token !== env.DOT_HERDR_TOKEN && token !== other
			? token
			: undefined;
	return {
		read: distinct(read, delegate),
		delegate: distinct(delegate, read),
	};
}

export function herdrTools(env: PluginEnv) {
	const { read, delegate } = gatewayTokens(env);
	const tools = [];
	if (read) {
		tools.push(
			operation(
				"skill",
				read,
				"Core: terminals. App: layout. Setup: coordinator template",
				schema({
					topic: {
						type: "string",
						enum: ["core", "app", "setup"],
					},
				}),
			),
			operation(
				"targets",
				read,
				"Agent addresses, status and queue depth",
				schema(
					{
						...scope,
						include_all: {
							type: "boolean",
							description: "Include non-agent terminals",
						},
					},
					["machine", "workspace", "include_all"],
				),
			),
			operation(
				"read",
				read,
				"Terminal output",
				schema(
					{
						target,
						lines: {
							type: "integer",
							minimum: 1,
							maximum: 200,
							description: "Default 80",
						},
						source: {
							type: "string",
							enum: ["recent", "visible"],
							description: "Default: recent",
						},
					},
					["lines", "source"],
				),
			),
			operation(
				"jobs",
				read,
				"Gateway assignments, 50 per page",
				schema(
					{
						state: {
							type: "string",
							enum: [
								"active",
								"queued",
								"completed",
								"failed",
								"stopped",
								"all",
							],
						},
						target,
						request,
						offset: {
							type: "integer",
							minimum: 0,
							maximum: Number.MAX_SAFE_INTEGER,
						},
					},
					["state", "target", "request", "offset"],
				),
			),
			operation(
				"result",
				read,
				"Receipt and verified reply by ID or request key",
				jobPage,
			),
			operation(
				"conversation",
				read,
				"Shared Pi messages. Verified reply: job.answer_message_id",
				jobPage,
			),
		);
	}
	if (delegate) {
		tools.push(
			operation(
				"delegate",
				delegate,
				"Target from herdr_targets. Busy agents queue tasks",
				schema(
					{
						request: { ...request, description: "Unique key per assignment" },
						target,
						...scope,
						task: { type: "string", minLength: 1, maxLength: 16000 },
					},
					["machine", "workspace"],
				),
			),
			operation(
				"watch",
				delegate,
				"Job notifications on or off",
				schema({ id: jobId, request, enabled: { type: "boolean" } }, [
					"id",
					"request",
				]),
			),
			operation(
				"cancel",
				delegate,
				"Queued: removed. Active: tracking stops",
				schema(
					{
						id: jobId,
						request,
						interrupt: {
							type: "boolean",
							description: "Also attempt to stop active work",
						},
					},
					["id", "request", "interrupt"],
				),
			),
			operation(
				"spawn",
				delegate,
				"New agent in the project workspace",
				schema(
					{
						program: {
							type: "string",
							maxLength: 256,
							description: "Executable or Core template",
						},
						args: {
							type: "array",
							minItems: 1,
							maxItems: 32,
							items: { type: "string", maxLength: 4096 },
						},
						workspace: scope.workspace,
						machine: scope.machine,
						name: {
							type: "string",
							pattern: "^[a-z0-9_-]{1,32}$",
						},
						keep: {
							type: "boolean",
							description: "Keep terminal across Core restarts",
						},
					},
					["args", "machine", "name", "keep"],
				),
			),
			operation(
				"close",
				delegate,
				"Terminals created by herdr_spawn",
				schema({ target }),
			),
		);
	}
	return tools;
}
