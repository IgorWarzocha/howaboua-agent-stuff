import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	BOARD_ID_PATTERN,
	DEFAULT_COMMS_PORT,
	listCommsClientHubs,
	normalizeServerUrl,
	readCommsClientFileConfig,
	upsertCommsClientHub,
} from "@howaboua/agent-comms-core";
import { getCommsServerJson } from "../../comms-server.js";
import {
	clearBoardServerOverride,
	findBoardServerOverride,
} from "../config.js";
import { binding } from "../identity.js";
import type { BoardRuntime } from "../runtime/coordinator.js";

interface HubStatusPayload {
	hub_id?: string | null;
	defaultBoardId?: string | null;
	boards?: Array<{ id?: unknown }>;
}

function savedHubFields(
	existing: ReturnType<typeof readCommsClientFileConfig>,
	normalizedUrl: string,
): { token?: string; boardId?: string; author?: string } {
	if (!existing) return {};
	const isTop = existing.url === normalizedUrl;
	const entry =
		existing.hubs && Object.hasOwn(existing.hubs, normalizedUrl)
			? existing.hubs[normalizedUrl]
			: undefined;
	const token = isTop ? (existing.token ?? entry?.token) : entry?.token;
	const boardId = isTop ? (existing.boardId ?? entry?.boardId) : entry?.boardId;
	const author = isTop ? (existing.author ?? entry?.author) : entry?.author;
	return {
		...(token ? { token } : {}),
		...(boardId ? { boardId } : {}),
		...(author ? { author } : {}),
	};
}

export async function configureBoardHub(
	ctx: ExtensionContext,
	board: BoardRuntime,
	initialUrl?: string,
): Promise<boolean> {
	if (!ctx.hasUI) {
		ctx.ui.notify(
			"Use /board connect in an interactive session or run `agent-comms hub add <url>`.",
			"warning",
		);
		return false;
	}
	const sessionId = ctx.sessionManager.getSessionId();
	const existing = readCommsClientFileConfig();
	const defaultUrl =
		initialUrl?.trim() ||
		existing?.url ||
		`http://127.0.0.1:${DEFAULT_COMMS_PORT}`;
	const rawUrl = await ctx.ui.input("Comms Hub URL", defaultUrl);
	if (rawUrl === undefined) return false;
	const trimmedUrl = rawUrl.trim() || defaultUrl;
	const normalizedUrl = normalizeServerUrl(trimmedUrl);

	const saved = savedHubFields(existing, normalizedUrl);
	const rawToken = await ctx.ui.input(
		saved.token
			? "Bearer token (leave blank to keep saved token)"
			: "Bearer token (optional)",
		"",
	);
	if (rawToken === undefined) return false;
	const token = rawToken.trim() || saved.token;

	const status = await getCommsServerJson<HubStatusPayload>(
		{ url: normalizedUrl, ...(token ? { token } : {}) },
		"/api/status",
		ctx.signal,
		"Comms Hub",
	);
	const hubId =
		typeof status?.hub_id === "string" && BOARD_ID_PATTERN.test(status.hub_id)
			? status.hub_id
			: undefined;
	if (!hubId) throw new Error("Comms Hub did not report a valid hub_id");

	let replaceHubIdConflict = false;
	let replacedDefault = false;
	const conflict = listCommsClientHubs().find(
		(item) => item.hubId === hubId && item.url !== normalizedUrl,
	);
	if (conflict) {
		const choice = await ctx.ui.select(
			`Hub ${hubId} is already saved at ${conflict.url}. Replace that route?`,
			["Replace old route", "Cancel"],
		);
		if (choice !== "Replace old route") return false;
		replaceHubIdConflict = true;
		replacedDefault = conflict.default;
	}

	const boardIds = Array.isArray(status.boards)
		? status.boards
				.map((item) => (typeof item?.id === "string" ? item.id : undefined))
				.filter((id): id is string => Boolean(id && BOARD_ID_PATTERN.test(id)))
		: [];
	const preferredBoard =
		(saved.boardId && boardIds.includes(saved.boardId)
			? saved.boardId
			: undefined) ??
		(typeof status.defaultBoardId === "string" &&
		BOARD_ID_PATTERN.test(status.defaultBoardId)
			? status.defaultBoardId
			: undefined) ??
		boardIds[0];

	let boardId = preferredBoard;
	if (boardIds.length > 1) {
		const ordered = preferredBoard
			? [preferredBoard, ...boardIds.filter((id) => id !== preferredBoard)]
			: boardIds;
		const chosen = await ctx.ui.select("Default Board on this Hub", ordered);
		if (chosen === undefined) return false;
		boardId = chosen;
	}

	let setDefault = true;
	if (existing && existing.url !== normalizedUrl && !replacedDefault) {
		const defaultLabel = "Default Hub (used by /board server)";
		const secondaryLabel = "Secondary Hub (hubs-only route for shared boards)";
		const choice = await ctx.ui.select("Save Hub route as", [
			existing.url ? secondaryLabel : defaultLabel,
			existing.url ? defaultLabel : secondaryLabel,
		]);
		if (choice === undefined) return false;
		setDefault = choice === defaultLabel;
	}

	const result = upsertCommsClientHub(
		{
			url: normalizedUrl,
			hubId,
			...(token ? { token } : {}),
			...(boardId ? { boardId } : {}),
			...(saved.author ? { author: saved.author } : {}),
		},
		{
			setDefault,
			...(replaceHubIdConflict ? { replaceHubIdConflict: true } : {}),
		},
	);

	let overrideNotice = "";
	if (result.isDefault && ctx.sessionManager.getSessionId() === sessionId) {
		const folder = ctx.sessionManager.getCwd();
		while (ctx.sessionManager.getSessionId() === sessionId) {
			const override = findBoardServerOverride(folder);
			if (!override) break;
			const choice = await ctx.ui.select(
				`board.server in ${override.path} (${override.url}) overrides client.json. Remove it so this Hub takes effect?`,
				["Remove board.server override", "Keep override"],
			);
			if (ctx.sessionManager.getSessionId() !== sessionId) break;
			if (choice === "Remove board.server override") {
				clearBoardServerOverride(folder, override.scope);
			} else {
				overrideNotice = ` Note: board.server in ${override.path} still overrides client.json.`;
				break;
			}
		}
	}

	if (ctx.sessionManager.getSessionId() === sessionId) {
		if (board.mode(ctx) === "server") {
			await board.reverify(ctx, ctx.signal);
		} else if (result.isDefault && !binding(ctx).upstream && ctx.isIdle()) {
			const switchChoice = await ctx.ui.select(
				"Switch Board mode to Server now?",
				["This session", "Globally", "Not now"],
			);
			if (ctx.sessionManager.getSessionId() !== sessionId) {
				ctx.ui.notify(
					`Saved default Hub ${result.url} (hub ${hubId}${boardId ? `, board ${boardId}` : ""}).${overrideNotice}`,
					"info",
				);
				return true;
			}
			if (switchChoice === "This session") {
				await board.setMode(ctx, "session", "server");
			} else if (switchChoice === "Globally") {
				await board.setMode(ctx, "global", "server");
			}
		}
	}

	ctx.ui.notify(
		`Saved ${result.isDefault ? "default " : "secondary "}Hub ${result.url} (hub ${hubId}${boardId ? `, board ${boardId}` : ""}).${overrideNotice}`,
		overrideNotice ? "warning" : "info",
	);
	return true;
}
