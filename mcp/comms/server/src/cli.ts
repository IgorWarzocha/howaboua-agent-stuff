#!/usr/bin/env node
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import {
	AUTHOR_LABEL_PATTERN,
	BOARD_ID_PATTERN,
	BoardStore,
	backfillCommsClientHubId,
	boardSessionDelivery,
	DEFAULT_COMMS_PORT,
	defaultBoardArchivePath,
	defaultNotesArchivePath,
	ensureArchiveBoard,
	listCommsClientHubs,
	normalizeServerUrl,
	openBoardArchive,
	readBoardSettings,
	readCommsClientFileConfig,
	readCommsServerConfig,
	removeCommsClientHub,
	resolveCommsArchiveEnv,
	resolveCommsClientConnection,
	resolveCommsClientConnectionByHubIdWithBackfill,
	serializeBoardResult,
	serializeNotesToolResult,
	upsertCommsClientHub,
	writeBoardSettings,
} from "@howaboua/agent-comms-core";
import { readAgyTaskBinding } from "./agy-bindings.ts";
import {
	BOARD_SUMMARY_REASONING,
	type CommsClientOptions,
	createCommsClient,
	listBoardSummaryModels,
} from "./api.ts";
import { resolveCommsArchivePaths } from "./archive-paths.ts";
import { RemoteCommsClient } from "./http-client.ts";
import { createMultiHubMcpTarget } from "./multi-hub-mcp.ts";

const usage = `Usage:
  agent-comms setup
  agent-comms hub list
  agent-comms hub add <URL> [--token TOKEN] [--board ID] [--author LABEL] [--default|--hubs-only] [--replace] [--offline]
  agent-comms hub sync
  agent-comms hub remove <URL|HUB_ID>
  agent-comms serve [--archive PATH] [--notes PATH] [--host HOST] [--port PORT] [--token TOKEN] [--board ID]
  agent-comms hook <claude|codex|antigravity>
  agent-comms task complete --task <UUID> --task-token <TOKEN> [--hub-id <ID>] --status <done|blocked> (--summary <TEXT> | --message <TEXT> | --stdin)
  agent-comms [--url URL] [--token TOKEN] [--board ID] [--author LABEL|--session REF] ['<JSON action>'|-]
  agent-comms post <channel> <text|-> [--notify <agent>] [--author LABEL] [--board ID] [--invocation-id ID]
  agent-comms reply <thread-id> <text|-> [--notify <agent>] [--author LABEL] [--board ID] [--invocation-id ID]
  agent-comms notes '<JSON action>'|-
  agent-comms [--archive PATH] [--notes PATH] [--board ID] [--author LABEL|--session REF] ['<JSON action>'|-]
  agent-comms [--url URL] [--token TOKEN] [--board ID] [--author LABEL] mcp [--app]
  agent-comms [--archive PATH] [--notes PATH] [--board ID] [--author LABEL|--session REF] mcp [--app]
  agent-comms boards [create [ID]]
  agent-comms models [--local]
  agent-comms settings [-] [--local]

Run \`agent-comms setup\` to configure a server, client connection and harness hooks.
Pass '{}' for available actions and arguments; '-' reads one JSON action (or text for post/reply) from stdin.
Use --invocation-id ID for board post, reply or status retries.
Summary overrides (local --archive): --model PROVIDER/MODEL, --reasoning ${BOARD_SUMMARY_REASONING.join("|")}.`;

function parseNotifyList(values: string[] | undefined): string[] | undefined {
	if (!values?.length) return undefined;
	const entries = values
		.flatMap((value) => value.split(","))
		.map((value) => value.trim())
		.filter(Boolean);
	return entries.length ? entries : undefined;
}

async function readJsonInput(maxBytes = 512 * 1024) {
	const chunks: Buffer[] = [];
	let bytes = 0;
	for await (const chunk of process.stdin) {
		if (!Buffer.isBuffer(chunk)) throw new Error("Expected UTF-8 JSON input");
		bytes += chunk.length;
		if (bytes > maxBytes)
			throw new Error(`JSON input exceeds ${maxBytes / 1024} KiB`);
		chunks.push(chunk);
	}
	return new TextDecoder("utf-8", { fatal: true }).decode(
		Buffer.concat(chunks, bytes),
	);
}

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			archive: { type: "string" },
			notes: { type: "string" },
			board: { type: "string" },
			author: { type: "string" },
			session: { type: "string" },
			"invocation-id": { type: "string" },
			model: { type: "string" },
			reasoning: { type: "string" },
			url: { type: "string" },
			token: { type: "string" },
			host: { type: "string" },
			port: { type: "string" },
			local: { type: "boolean" },
			app: { type: "boolean" },
			task: { type: "string" },
			"task-token": { type: "string" },
			"hub-id": { type: "string" },
			status: { type: "string" },
			summary: { type: "string" },
			message: { type: "string" },
			stdin: { type: "boolean" },
			default: { type: "boolean" },
			"hubs-only": { type: "boolean" },
			replace: { type: "boolean" },
			offline: { type: "boolean" },
			notify: { type: "string", multiple: true },
			help: { type: "boolean", short: "h" },
		},
	});
	if (values.help) {
		console.log(usage);
		return;
	}
	const [argument, second, third] = positionals;
	if (argument === undefined) {
		if (
			Object.keys(values).length === 0 &&
			process.stdin.isTTY &&
			process.stdout.isTTY
		) {
			const { runCommsSetup } = await import("./setup.ts");
			await runCommsSetup();
			return;
		}
		throw new Error(usage);
	}

	if (argument === "setup") {
		if (positionals.length !== 1) throw new Error("Usage: agent-comms setup");
		const { runCommsSetup } = await import("./setup.ts");
		await runCommsSetup();
		return;
	}

	if (argument === "hub") {
		if (second === "list" && positionals.length === 2) {
			console.log(JSON.stringify({ hubs: listCommsClientHubs() }, null, 2));
			return;
		}
		if (second === "add" && positionals.length === 3 && third) {
			if (values.default && values["hubs-only"])
				throw new Error("Pass either --default or --hubs-only, not both");
			const normalizedUrl = normalizeServerUrl(third);
			const existing = readCommsClientFileConfig();
			const existingTop = existing?.url === normalizedUrl;
			const existingHubEntry =
				existing?.hubs && Object.hasOwn(existing.hubs, normalizedUrl)
					? existing.hubs[normalizedUrl]
					: undefined;
			const savedToken = existingTop
				? (existing?.token ?? existingHubEntry?.token)
				: existingHubEntry?.token;
			const token = values.token?.trim() || savedToken;
			const savedBoardId = existingTop
				? (existing?.boardId ?? existingHubEntry?.boardId)
				: existingHubEntry?.boardId;
			const savedAuthor = existingTop
				? (existing?.author ?? existingHubEntry?.author)
				: existingHubEntry?.author;
			const author = values.author?.trim() || savedAuthor;
			if (author !== undefined && !AUTHOR_LABEL_PATTERN.test(author))
				throw new Error(
					"Author label must be 1-64 letters, digits, underscores or hyphens",
				);
			let hubId = existingTop
				? (existing?.hubId ?? existingHubEntry?.hubId)
				: existingHubEntry?.hubId;
			let boardId = values.board?.trim() || savedBoardId;
			if (!values.offline) {
				const probe = new RemoteCommsClient({
					url: normalizedUrl,
					...(token ? { token } : {}),
				});
				const status = await probe.status();
				if (
					typeof status.hub_id !== "string" ||
					!BOARD_ID_PATTERN.test(status.hub_id)
				)
					throw new Error("Comms server did not report a valid hub_id");
				hubId = status.hub_id;
				if (!boardId)
					boardId = status.defaultBoardId ?? status.boards[0]?.id ?? undefined;
			}
			if (boardId !== undefined && !BOARD_ID_PATTERN.test(boardId))
				throw new Error("Invalid Board ID");
			const saved = upsertCommsClientHub(
				{
					url: normalizedUrl,
					...(hubId ? { hubId } : {}),
					...(token ? { token } : {}),
					...(boardId ? { boardId } : {}),
					...(author ? { author } : {}),
				},
				{
					...(values.default
						? { setDefault: true }
						: values["hubs-only"]
							? { setDefault: false }
							: {}),
					...(values.replace ? { replaceHubIdConflict: true } : {}),
				},
			);
			console.log(
				JSON.stringify(
					{
						url: saved.url,
						...(hubId ? { hubId } : {}),
						...(boardId ? { boardId } : {}),
						...(author ? { author } : {}),
						default: saved.isDefault,
						hasToken: Boolean(token),
					},
					null,
					2,
				),
			);
			return;
		}
		if (second === "sync" && positionals.length === 2) {
			const hubs = listCommsClientHubs();
			const existing = readCommsClientFileConfig();
			const probed = await Promise.all(
				hubs.map(async (item) => {
					const token =
						item.default && existing?.url === item.url
							? (existing.token ?? existing.hubs?.[item.url]?.token)
							: existing?.hubs?.[item.url]?.token;
					try {
						const probe = new RemoteCommsClient({
							url: item.url,
							...(token ? { token } : {}),
						});
						const status = await probe.status();
						const reported =
							typeof status.hub_id === "string" &&
							BOARD_ID_PATTERN.test(status.hub_id)
								? status.hub_id
								: undefined;
						if (!reported)
							return {
								item,
								kind: "error" as const,
								error: "Server did not report hub_id",
							};
						return { item, kind: "probed" as const, reported };
					} catch (error) {
						return {
							item,
							kind: "unreachable" as const,
							error: error instanceof Error ? error.message : String(error),
						};
					}
				}),
			);
			const savedHubIds = new Set(
				hubs
					.map((item) => item.hubId)
					.filter((id): id is string => Boolean(id)),
			);
			const unsetCounts = new Map<string, number>();
			for (const entry of probed) {
				if (entry.kind !== "probed" || entry.item.hubId) continue;
				unsetCounts.set(
					entry.reported,
					(unsetCounts.get(entry.reported) ?? 0) + 1,
				);
			}
			const results = probed.map((entry) => {
				if (entry.kind === "unreachable") {
					return {
						url: entry.item.url,
						...(entry.item.hubId ? { hubId: entry.item.hubId } : {}),
						status: "unreachable",
						error: entry.error,
					};
				}
				if (entry.kind === "error") {
					return {
						url: entry.item.url,
						status: "error",
						error: entry.error,
					};
				}
				if (entry.item.hubId) {
					if (entry.item.hubId !== entry.reported) {
						return {
							url: entry.item.url,
							hubId: entry.item.hubId,
							reportedHubId: entry.reported,
							status: "mismatch",
						};
					}
					return { url: entry.item.url, hubId: entry.item.hubId, status: "ok" };
				}
				if (
					savedHubIds.has(entry.reported) ||
					unsetCounts.get(entry.reported) !== 1
				) {
					return {
						url: entry.item.url,
						hubId: entry.reported,
						status: "conflict",
					};
				}
				try {
					const updated = backfillCommsClientHubId(
						entry.item.url,
						entry.reported,
					);
					return {
						url: entry.item.url,
						hubId: entry.reported,
						status: updated ? "updated" : "conflict",
					};
				} catch (error) {
					return {
						url: entry.item.url,
						hubId: entry.reported,
						status: "conflict",
						error: error instanceof Error ? error.message : String(error),
					};
				}
			});
			console.log(JSON.stringify({ hubs: results }, null, 2));
			if (
				results.some(
					(item) => item.status !== "ok" && item.status !== "updated",
				)
			)
				process.exitCode = 1;
			return;
		}
		if (second === "remove" && positionals.length === 3 && third) {
			const removed = removeCommsClientHub(third);
			console.log(JSON.stringify(removed, null, 2));
			return;
		}
		throw new Error(
			"Usage: agent-comms hub <list | add <URL> [--token TOKEN] [--board ID] [--author LABEL] [--default|--hubs-only] [--replace] [--offline] | sync | remove <URL|HUB_ID>>",
		);
	}

	if (argument === "hook") {
		if (
			positionals.length !== 2 ||
			(second !== "claude" && second !== "codex" && second !== "antigravity")
		)
			throw new Error("Usage: agent-comms hook <claude|codex|antigravity>");
		const { runCommsHook } = await import("./hooks.ts");
		await runCommsHook(second);
		return;
	}

	if (argument === "task") {
		if (second !== "complete" || positionals.length !== 2)
			throw new Error(
				"Usage: agent-comms task complete --task <UUID> --task-token <TOKEN> [--hub-id <ID>] --status <done|blocked> (--summary <TEXT> | --message <TEXT> | --stdin)",
			);
		const taskId = values.task?.trim();
		const taskToken = values["task-token"]?.trim();
		const status = values.status?.trim();
		const summary = values.stdin
			? (await readJsonInput(512 * 1024)).trim()
			: (values.summary ?? values.message)?.trim();
		if (
			!taskId ||
			!taskToken ||
			(status !== "done" && status !== "blocked") ||
			!summary
		)
			throw new Error(
				"Usage: agent-comms task complete --task <UUID> --task-token <TOKEN> [--hub-id <ID>] --status <done|blocked> (--summary <TEXT> | --message <TEXT> | --stdin)",
			);
		const payload = {
			task_id: taskId,
			task_token: taskToken,
			status: status as "done" | "blocked",
			summary,
		};
		const useLocal = Boolean(values.local || values.archive);
		const explicitTaskHub = values["hub-id"]?.trim() || undefined;
		if (explicitTaskHub && !BOARD_ID_PATTERN.test(explicitTaskHub))
			throw new Error("Invalid --hub-id");
		const envTaskHub = process.env["AGENT_COMMS_HUB_ID"]?.trim() || undefined;
		if (envTaskHub && !BOARD_ID_PATTERN.test(envTaskHub))
			throw new Error("Invalid AGENT_COMMS_HUB_ID");
		const specifiedTaskHub = explicitTaskHub ?? envTaskHub;
		let cachedTaskHub: string | undefined;
		if (!useLocal) {
			if (specifiedTaskHub) {
				try {
					cachedTaskHub = readAgyTaskBinding(taskId)?.hubId;
				} catch (error) {
					console.error(
						`Agent Comms: unable to cross-check AGY route cache: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			} else {
				cachedTaskHub = readAgyTaskBinding(taskId)?.hubId;
			}
		}
		if (specifiedTaskHub && cachedTaskHub && specifiedTaskHub !== cachedTaskHub)
			throw new Error(
				`Task ${taskId} is bound to hub ${cachedTaskHub}, which conflicts with requested hub ${specifiedTaskHub}.`,
			);
		const requestedTaskHub = specifiedTaskHub ?? cachedTaskHub;
		const taskRemoteResolved = useLocal
			? undefined
			: (resolveCommsClientConnection({
					...(values.url ? { url: values.url } : {}),
					...(requestedTaskHub ? { hubId: requestedTaskHub } : {}),
					...(values.token ? { token: values.token } : {}),
					...(values.board ? { boardId: values.board } : {}),
				}) ??
				(requestedTaskHub && !values.url
					? await resolveCommsClientConnectionByHubIdWithBackfill(
							requestedTaskHub,
							{
								...(values.board ? { boardId: values.board } : {}),
							},
						)
					: undefined));
		const remoteConnection = taskRemoteResolved
			? {
					...taskRemoteResolved,
					...(values.token ? { token: values.token } : {}),
					...(requestedTaskHub ? { hubId: requestedTaskHub } : {}),
				}
			: undefined;
		if (remoteConnection) {
			const remote = new RemoteCommsClient(remoteConnection);
			console.log(JSON.stringify(await remote.completeWorkerTask(payload)));
			return;
		}
		if (!useLocal && requestedTaskHub)
			throw new Error("No trusted route for the requested Agent Comms Hub");
		if (
			!useLocal &&
			!resolveCommsArchiveEnv() &&
			listCommsClientHubs().length > 0
		)
			throw new Error(
				"No default Agent Comms Hub configured and task is not bound to a known Hub.",
			);
		const archivePath =
			values.archive ?? resolveCommsArchiveEnv() ?? defaultBoardArchivePath();
		const store = new BoardStore(archivePath, true);
		try {
			if (explicitTaskHub) store.assertHubId(explicitTaskHub);
			console.log(JSON.stringify(store.completeHubWorkerTask(payload)));
		} finally {
			store.close();
		}
		return;
	}

	if (argument === "serve") {
		if (positionals.length !== 1)
			throw new Error(
				"Usage: agent-comms serve [--archive PATH] [--notes PATH] [--host HOST] [--port PORT] [--token TOKEN] [--board ID]",
			);
		const saved = readCommsServerConfig();
		const { archivePath, notesPath } = resolveCommsArchivePaths(
			values.archive ?? saved?.archivePath ?? defaultBoardArchivePath(),
			values.notes ??
				saved?.notesPath ??
				(values.archive ? undefined : defaultNotesArchivePath()),
		);
		const host = values.host ?? saved?.host ?? "127.0.0.1";
		const port =
			values.port !== undefined
				? Number.parseInt(values.port, 10)
				: (saved?.port ?? DEFAULT_COMMS_PORT);
		if (!Number.isInteger(port) || port < 1 || port > 65535)
			throw new Error("Invalid port number");
		const token = values.token ?? saved?.token;
		const defaultBoardId = values.board ?? saved?.defaultBoardId;
		if (defaultBoardId !== undefined && !BOARD_ID_PATTERN.test(defaultBoardId))
			throw new Error("Invalid Board ID");
		if (!existsSync(archivePath))
			ensureArchiveBoard(archivePath, defaultBoardId ?? "default");
		else if (defaultBoardId !== undefined)
			ensureArchiveBoard(archivePath, defaultBoardId);
		const { startCommsHttpServer } = await import("./http-server.ts");
		const running = await startCommsHttpServer({
			archivePath,
			notesPath,
			host,
			port,
			...(token ? { token } : {}),
			...(defaultBoardId ? { defaultBoardId } : {}),
		});
		const bound = running.address;
		const shownHost = typeof bound === "object" && bound ? bound.address : host;
		const shownPort = typeof bound === "object" && bound ? bound.port : port;
		console.log(
			`Agent Comms server listening on http://${shownHost}:${shownPort} (board: ${archivePath}, notes: ${notesPath})`,
		);
		await new Promise<void>((resolveStop) => {
			let stopping = false;
			const stop = () => {
				if (stopping) return;
				stopping = true;
				void running.close().finally(resolveStop);
			};
			process.once("SIGINT", stop);
			process.once("SIGTERM", stop);
		});
		return;
	}

	const explicitCliHub = values["hub-id"]?.trim() || undefined;
	if (explicitCliHub && !BOARD_ID_PATTERN.test(explicitCliHub))
		throw new Error("Invalid --hub-id");
	const requestedHub =
		explicitCliHub ?? (process.env["AGENT_COMMS_HUB_ID"]?.trim() || undefined);
	const remoteOverrides = {
		...(values.url === undefined ? {} : { url: values.url }),
		...(requestedHub === undefined ? {} : { hubId: requestedHub }),
		...(values.token === undefined ? {} : { token: values.token }),
		...(values.board === undefined ? {} : { boardId: values.board }),
		...(values.author === undefined ? {} : { author: values.author }),
	};
	const explicitRemoteUrl =
		values.url ?? (process.env["AGENT_COMMS_URL"]?.trim() || requestedHub);
	const effectiveArchive =
		values.archive ??
		(!explicitRemoteUrl ? resolveCommsArchiveEnv() : undefined);
	const effectiveNotes =
		values.notes ??
		(effectiveArchive
			? process.env["AGENT_COMMS_NOTES"] || undefined
			: undefined);
	const effectiveBoard =
		values.board ?? (process.env["AGENT_COMMS_BOARD_ID"] || undefined);
	const effectiveAuthor =
		values.author ?? (process.env["AGENT_COMMS_AUTHOR"]?.trim() || undefined);
	const resolvedRemote =
		!effectiveArchive && !effectiveNotes && !values.local
			? (resolveCommsClientConnection(remoteOverrides) ??
				(requestedHub && values.url === undefined
					? await resolveCommsClientConnectionByHubIdWithBackfill(
							requestedHub,
							{
								...(values.board === undefined
									? {}
									: { boardId: values.board }),
								...(values.author === undefined
									? {}
									: { author: values.author }),
							},
						)
					: undefined))
			: undefined;
	const remoteConnection =
		resolvedRemote && values.token !== undefined
			? { ...resolvedRemote, token: values.token }
			: resolvedRemote;
	if (requestedHub && !values.local && !values.archive && !remoteConnection)
		throw new Error("No trusted route for the requested Agent Comms Hub");
	const createRemoteClient = () =>
		remoteConnection
			? new RemoteCommsClient(remoteConnection, values.session, {
					explicitBoardId: values.board !== undefined,
				})
			: RemoteCommsClient.fromEnvironment({
					...remoteOverrides,
					...(values.session === undefined
						? {}
						: { sessionRef: values.session }),
				});

	if (argument === "settings") {
		if (
			positionals.length !== 1 &&
			(positionals.length !== 2 || second !== "-")
		)
			throw new Error("Usage: agent-comms settings [-] [--local]");
		if (remoteConnection) {
			const remote = new RemoteCommsClient(remoteConnection);
			const settings =
				second === "-"
					? await remote.writeSettings(JSON.parse(await readJsonInput()))
					: await remote.readSettings();
			console.log(JSON.stringify(settings));
			return;
		}
		const settings =
			second === "-"
				? writeBoardSettings(JSON.parse(await readJsonInput()))
				: readBoardSettings();
		console.log(JSON.stringify(settings));
		return;
	}

	if (argument === "models") {
		if (positionals.length !== 1)
			throw new Error("Usage: agent-comms models [--local]");
		if (remoteConnection) {
			const remote = new RemoteCommsClient(remoteConnection);
			console.log(JSON.stringify(await remote.listModels()));
			return;
		}
		console.log(JSON.stringify(await listBoardSummaryModels()));
		return;
	}

	if (argument === "boards") {
		if (positionals.length === 1) {
			if (remoteConnection) {
				const remote = new RemoteCommsClient(remoteConnection);
				console.log(JSON.stringify(await remote.listBoards()));
				return;
			}
			const archive = effectiveArchive ?? readCommsServerConfig()?.archivePath;
			if (!archive)
				throw new Error("Pass --archive PATH or configure a Comms server.");
			const reader = openBoardArchive(archive);
			try {
				console.log(JSON.stringify(reader.index()));
			} finally {
				reader.close();
			}
			return;
		}
		if (second === "create" && positionals.length <= 3) {
			if (remoteConnection) {
				const remote = new RemoteCommsClient(remoteConnection);
				console.log(JSON.stringify(await remote.createBoard(third)));
				return;
			}
			const archive = effectiveArchive ?? readCommsServerConfig()?.archivePath;
			if (!archive)
				throw new Error("Pass --archive PATH or configure a Comms server.");
			console.log(JSON.stringify(ensureArchiveBoard(archive, third)));
			return;
		}
		throw new Error("Usage: agent-comms boards [create [ID]]");
	}

	if (argument === "notes") {
		if (positionals.length !== 2)
			throw new Error("Usage: agent-comms notes '<JSON action>'|-");
		const rawInput = second === "-" ? await readJsonInput(Infinity) : second!;
		const request: unknown = JSON.parse(rawInput);
		if (!effectiveArchive && !effectiveNotes) {
			const remote = createRemoteClient();
			console.log(serializeNotesToolResult(await remote.callNotes(request)));
			return;
		}
		const client = createCommsClient({
			archivePath: effectiveArchive ?? defaultBoardArchivePath(),
			...(effectiveNotes ? { notesPath: effectiveNotes } : {}),
			...(effectiveBoard === undefined ? {} : { boardId: effectiveBoard }),
			...(effectiveAuthor === undefined ? {} : { author: effectiveAuthor }),
			...(values.session === undefined ? {} : { sessionRef: values.session }),
		});
		console.log(serializeNotesToolResult(await client.callNotes(request)));
		return;
	}

	if (argument === "post" || argument === "reply") {
		if (positionals.length !== 3 || !second || !third) {
			throw new Error(
				argument === "post"
					? "Usage: agent-comms post <channel> <text|-> [--notify <agent>] [--author <label>]"
					: "Usage: agent-comms reply <thread-id> <text|-> [--notify <agent>] [--author <label>]",
			);
		}
		const text = third === "-" ? await readJsonInput() : third;
		const notify = parseNotifyList(values.notify);
		const request: Record<string, unknown> =
			argument === "post"
				? {
						action: "post",
						channel: second,
						text,
						...(notify ? { notify } : {}),
					}
				: {
						action: "reply",
						thread: second,
						text,
						...(notify ? { notify } : {}),
					};
		if (!effectiveArchive) {
			const remote = createRemoteClient();
			console.log(
				serializeBoardResult(
					await remote.call(request, values["invocation-id"]),
				),
			);
			return;
		}
		const client = createCommsClient({
			archivePath: effectiveArchive,
			...(effectiveNotes ? { notesPath: effectiveNotes } : {}),
			...(effectiveBoard === undefined ? {} : { boardId: effectiveBoard }),
			...(effectiveAuthor === undefined ? {} : { author: effectiveAuthor }),
			...(values.session === undefined ? {} : { sessionRef: values.session }),
			useSavedSettings: true,
		});
		console.log(
			serializeBoardResult(await client.call(request, values["invocation-id"])),
		);
		return;
	}

	if (positionals.length !== 1) throw new Error(usage);

	if (argument === "session-delivery") {
		if (!effectiveArchive || !effectiveBoard)
			throw new Error(
				"Usage: agent-comms --archive PATH --board ID session-delivery",
			);
		console.log(
			serializeBoardResult(
				boardSessionDelivery(
					effectiveArchive,
					effectiveBoard,
					JSON.parse(await readJsonInput()),
				),
			),
		);
		return;
	}

	if (!effectiveArchive) {
		if (argument === "mcp") {
			if (values["invocation-id"] !== undefined)
				throw new Error(
					"Send invocation_id with the MCP action, not as a server option",
				);
			const { startStdioMcpTarget } = await import("./mcp.ts");
			const explicitScope = Boolean(
				values.url ||
				values.token ||
				process.env["AGENT_COMMS_URL"]?.trim() ||
				requestedHub ||
				values.session ||
				values.notes ||
				values.local,
			);
			const configuredHubs = listCommsClientHubs();
			if (!explicitScope && (remoteConnection || configuredHubs.length > 0)) {
				const multiTarget = createMultiHubMcpTarget({
					...(remoteConnection ? { defaultConnection: remoteConnection } : {}),
					...(values.board !== undefined
						? { explicitBoardId: values.board }
						: {}),
				});
				await startStdioMcpTarget(multiTarget, {
					enableApp: Boolean(values.app),
					rememberSession:
						Boolean(remoteConnection) && configuredHubs.length <= 1,
				});
				return;
			}
			const remote = createRemoteClient();
			await startStdioMcpTarget(remote, { enableApp: Boolean(values.app) });
			return;
		}
		const remote = createRemoteClient();
		const request: unknown = JSON.parse(
			argument === "-" ? await readJsonInput() : argument,
		);
		console.log(
			serializeBoardResult(await remote.call(request, values["invocation-id"])),
		);
		return;
	}

	const clientOptions: CommsClientOptions = {
		archivePath: effectiveArchive,
		...(effectiveNotes ? { notesPath: effectiveNotes } : {}),
		...(effectiveBoard === undefined ? {} : { boardId: effectiveBoard }),
		...(effectiveAuthor === undefined ? {} : { author: effectiveAuthor }),
		...(values.session === undefined ? {} : { sessionRef: values.session }),
		useSavedSettings: true,
		summary: {
			...(values.model === undefined ? {} : { model: values.model }),
			...(values.reasoning === undefined
				? {}
				: { reasoning: values.reasoning }),
		},
	};
	if (argument === "mcp") {
		if (values["invocation-id"] !== undefined)
			throw new Error(
				"Send invocation_id with the MCP action, not as a server option",
			);
		const { startCommsMcp } = await import("./mcp.ts");
		await startCommsMcp(clientOptions, { enableApp: Boolean(values.app) });
		return;
	}
	const client = createCommsClient(clientOptions);
	const request: unknown = JSON.parse(
		argument === "-" ? await readJsonInput() : argument,
	);
	console.log(
		serializeBoardResult(await client.call(request, values["invocation-id"])),
	);
}

try {
	await main();
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
