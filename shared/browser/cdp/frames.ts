import { asRecord, type CdpConnection } from "./types.ts";

/** A document in the tab: the page itself or an embedded frame. */
export interface Frame {
	frameId: string;
	loaderId: string;
	url: string;
	/** The CDP session that can see inside it. A cross-site frame has its own. */
	sessionId: string;
	parent?: Frame | undefined;
}

interface Children {
	/** Sessions of cross-site frames and what embeds them, by the frame's id. */
	readonly sessions: Map<string, { sessionId: string; parentId: unknown }>;
}

const MAX_FRAMES = 24;
const attached = new WeakMap<CdpConnection, Map<string, Promise<Children>>>();

/** Attaches to cross-site frames under `sessionId`, now and as they appear. */
function children(
	cdp: CdpConnection,
	sessionId: string,
	signal?: AbortSignal,
): Promise<Children> {
	let sessions = attached.get(cdp);
	if (!sessions) attached.set(cdp, (sessions = new Map()));
	const known = sessions.get(sessionId);
	if (known) return known;
	const found: Children = { sessions: new Map() };
	cdp.onEvent("Target.attachedToTarget", (params, owner) => {
		const event = asRecord(params);
		const target = asRecord(event["targetInfo"]);
		if (
			owner === sessionId &&
			target["type"] === "iframe" &&
			typeof target["targetId"] === "string" &&
			typeof event["sessionId"] === "string"
		)
			found.sessions.set(target["targetId"], {
				sessionId: event["sessionId"],
				parentId: target["parentFrameId"],
			});
	});
	cdp.onEvent("Target.detachedFromTarget", (params) => {
		const gone = asRecord(params)["sessionId"];
		for (const [frame, child] of found.sessions)
			if (child.sessionId === gone) found.sessions.delete(frame);
	});
	const ready = cdp
		.send(
			"Target.setAutoAttach",
			{
				autoAttach: true,
				waitForDebuggerOnStart: false,
				flatten: true,
				filter: [{ type: "iframe" }, { exclude: true }],
			},
			sessionId,
			signal,
		)
		.then(() => found);
	sessions.set(sessionId, ready);
	ready.catch(() => sessions.delete(sessionId));
	return ready;
}

function collect(tree: unknown, sessionId: string, parent: Frame | undefined) {
	const node = asRecord(tree, "frame tree");
	const record = asRecord(node["frame"], "frame");
	const frame: Frame = {
		frameId: String(record["id"]),
		loaderId: String(record["loaderId"]),
		url: String(record["url"] ?? ""),
		sessionId,
		parent,
	};
	const frames = [frame];
	if (Array.isArray(node["childFrames"]))
		for (const child of node["childFrames"])
			frames.push(...collect(child, sessionId, frame));
	return frames;
}

/** The page first, then every frame an agent could see into. */
export async function listFrames(
	cdp: CdpConnection,
	sessionId: string,
	signal?: AbortSignal,
	parent?: Frame,
	depth = 0,
): Promise<Frame[]> {
	const [response, { sessions }] = await Promise.all([
		cdp.send("Page.getFrameTree", {}, sessionId, signal),
		children(cdp, sessionId, signal),
	]);
	const frames = collect(
		asRecord(response, "frame tree response")["frameTree"],
		sessionId,
		parent,
	);
	const local = new Map(frames.map((frame) => [frame.frameId, frame]));
	if (depth < 4)
		for (const [frameId, child] of sessions) {
			if (local.has(frameId) || frames.length >= MAX_FRAMES) continue;
			const owner = local.get(String(child.parentId)) ?? frames[0];
			try {
				frames.push(
					...(await listFrames(cdp, child.sessionId, signal, owner, depth + 1)),
				);
			} catch {
				// The frame went away while we looked.
				signal?.throwIfAborted();
			}
		}
	return frames.slice(0, MAX_FRAMES);
}

/** The element that embeds `frame`, seen from its parent's session. */
export async function frameOwner(
	cdp: CdpConnection,
	frame: Frame,
	signal?: AbortSignal,
): Promise<number> {
	const { backendNodeId } = asRecord(
		await cdp.send(
			"DOM.getFrameOwner",
			{ frameId: frame.frameId },
			frame.parent?.sessionId,
			signal,
		),
		"frame owner",
	);
	if (typeof backendNodeId !== "number")
		throw new Error("The frame is no longer on the page; run open again");
	return backendNodeId;
}

/** Where a frame's top left corner is in the page's viewport. */
export async function frameOrigin(
	cdp: CdpConnection,
	frame: Frame,
	signal?: AbortSignal,
): Promise<{ x: number; y: number }> {
	const { parent } = frame;
	if (!parent) return { x: 0, y: 0 };
	const response = asRecord(
		await cdp.send(
			"DOM.getBoxModel",
			{ backendNodeId: await frameOwner(cdp, frame, signal) },
			parent.sessionId,
			signal,
		),
		"frame box",
	);
	const content = asRecord(response["model"], "frame box model")["content"];
	const [x, y] = Array.isArray(content) ? content : [];
	if (typeof x !== "number" || typeof y !== "number")
		throw new Error("The frame is not visible");
	// Boxes are measured from the session's outermost document.
	let root = parent;
	while (root.parent?.sessionId === root.sessionId) root = root.parent;
	const outer = await frameOrigin(cdp, root, signal);
	return { x: x + outer.x, y: y + outer.y };
}
