// Roam Markdown document access for guests, running strictly as the guest's own person under Roam RBAC.
import {
	isChordError,
	matches,
	mayMake,
	PI_WORKSPACE,
	RolePlaces,
	type ThingId,
	ThingsList,
	until,
	withTicks,
	Workspace,
	type WorkspaceId,
	wordsOf,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { placeOf } from "../place.ts";
import type { RoamContext } from "../plugin.ts";
import { Refusal } from "./refusal.ts";
import type { Visit } from "./tools.ts";

const MAX_PLACES = 30;
const MAX_DOCS = 50;

type Args = Record<string, unknown>;
const textOf = (args: Args, name: string) => {
	const value = args[name];
	return typeof value === "string" ? value.trim() : "";
};
const rawText = (args: Args, name: string) => {
	const value = args[name];
	return typeof value === "string" ? value : "";
};

async function candidateWorkspaces(visit: Visit): Promise<WorkspaceId[]> {
	const { own, guest, store } = visit;
	const seen = new Set<WorkspaceId>([guest.place]);
	for (const row of store.known.value.follows)
		if (row.guest === guest.guest && row.on) seen.add(placeOf(row.chat));
	const addPlaces = async (kind: string, containers: boolean) => {
		const ref = await own
			.get(RolePlaces, {
				under: PI_WORKSPACE,
				kind,
				containers,
				makes: "",
				activity: false,
			})
			.catch(() => undefined);
		if (!ref) return;
		try {
			const { rows } = await until(ref.list, () => true, own);
			for (const row of rows) seen.add(row.workspace);
		} finally {
			ref.release();
		}
	};
	await Promise.all([
		addPlaces("", true),
		addPlaces(SessionWorkspace.name, false),
	]);
	return [...seen].slice(0, MAX_PLACES);
}

async function listAt(
	own: RoamContext,
	workspace: WorkspaceId,
	from: "" | "here",
) {
	const ref = await own
		.get(ThingsList, { workspace, kind: DocumentKind.name, from })
		.catch(() => undefined);
	if (!ref) return [];
	try {
		const { rows } = await until(ref.list, () => true, own);
		return rows.filter((row) => row.available && !row.hidden && row.letIn);
	} finally {
		ref.release();
	}
}

async function listDocs(visit: Visit, args: Args) {
	const { own } = visit;
	const workspace = textOf(args, "workspace") as WorkspaceId | "";
	const words = wordsOf(textOf(args, "query"));
	const entries: {
		thing: ThingId;
		name: string;
		workspace: WorkspaceId;
		writable: boolean;
	}[] = [];
	const seen = new Set<ThingId>();
	const workspaces = workspace ? [workspace] : await candidateWorkspaces(visit);
	const batches = await Promise.all(
		workspaces.map(async (ws) => ({
			ws,
			rows: await listAt(own, ws, workspace ? "" : "here"),
		})),
	);
	for (const { ws, rows } of batches) {
		for (const row of rows) {
			if (seen.has(row.thing) || !matches(row.name, words)) continue;
			seen.add(row.thing);
			entries.push({
				thing: row.thing,
				name: row.name,
				workspace: row.from ?? ws,
				writable: row.ticks.includes("write"),
			});
		}
	}
	if (!entries.length) return "No documents found.";
	const shown = entries.slice(0, MAX_DOCS);
	const lines = shown.map(
		({ thing, name, workspace: ws, writable }) =>
			`- ${thing} ${name} (workspace ${ws}, ${writable ? "read/write" : "read"})`,
	);
	if (entries.length > MAX_DOCS)
		lines.push(
			`${entries.length - MAX_DOCS} more: narrow with workspace or query.`,
		);
	return lines.join("\n");
}

async function openDoc(visit: Visit, args: Args) {
	const document = textOf(args, "document") as ThingId | "";
	if (!document)
		throw new Refusal("document is required (ID from roam_docs list)");
	const explicit = textOf(args, "workspace") as WorkspaceId | "";
	const workspaces = explicit ? [explicit] : await candidateWorkspaces(visit);
	for (const workspace of workspaces) {
		try {
			const ref = await visit.own.get(DocumentKind.contract, {
				workspace,
				thing: document,
			});
			return ref;
		} catch {
			if (explicit) break;
		}
	}
	throw new Refusal(
		"Document not found or not accessible. Pass workspace from roam_docs list.",
	);
}

async function readDoc(visit: Visit, args: Args) {
	const ref = await openDoc(visit, args);
	try {
		const readable = withTicks(ref, "read");
		if (!readable) throw new Refusal("No read access to that document");
		const { markdown } = await readable.readText({}, visit.own);
		return markdown || "(empty)";
	} catch (error) {
		if (error instanceof Refusal) throw error;
		if (isChordError(error)) throw new Refusal(error.message);
		throw error;
	} finally {
		ref.release();
	}
}

async function writeDoc(visit: Visit, args: Args) {
	const markdown = rawText(args, "markdown");
	if (!markdown.trim()) throw new Refusal("markdown is required");
	const ref = await openDoc(visit, args);
	try {
		const writable = withTicks(ref, "write");
		if (!writable) throw new Refusal("No write access to that document");
		await writable.writeText({ markdown }, visit.own);
		return "Saved";
	} catch (error) {
		if (error instanceof Refusal) throw error;
		if (isChordError(error)) throw new Refusal(error.message);
		throw error;
	} finally {
		ref.release();
	}
}

async function editDoc(visit: Visit, args: Args) {
	const oldText = rawText(args, "old_text");
	if (!oldText.trim()) throw new Refusal("old_text is required");
	const newText = rawText(args, "new_text");
	const ref = await openDoc(visit, args);
	try {
		const writable = withTicks(ref, "write");
		if (!writable) throw new Refusal("No write access to that document");
		await writable.edit({ edits: [{ old: oldText, new: newText }] }, visit.own);
		return "Updated";
	} catch (error) {
		if (error instanceof Refusal) throw error;
		if (isChordError(error)) throw new Refusal(error.message);
		throw error;
	} finally {
		ref.release();
	}
}

async function makeDoc(visit: Visit, args: Args) {
	const name = textOf(args, "name");
	if (!name) throw new Refusal("name is required");
	const markdown = rawText(args, "markdown");
	const workspace = (textOf(args, "workspace") ||
		visit.guest.place) as WorkspaceId;
	const place = await visit.own
		.get(Workspace, { workspace })
		.catch(() => undefined);
	if (!place) throw new Refusal("Workspace not found or not accessible");
	try {
		if (!place.makes || !mayMake(place.makes.value, DocumentKind))
			throw new Refusal("You cannot create documents in that workspace");
		const { thing } = await place.makeThing!(
			{ kind: DocumentKind.name, name, input: { markdown } },
			visit.own,
		);
		return `Created document ${thing} "${name}" in workspace ${workspace}`;
	} catch (error) {
		if (error instanceof Refusal) throw error;
		if (isChordError(error)) throw new Refusal(error.message);
		throw error;
	} finally {
		place.release();
	}
}

export async function runDocsTool(visit: Visit, args: Args) {
	const action = textOf(args, "action") || "list";
	switch (action) {
		case "list":
			return listDocs(visit, args);
		case "read":
			return readDoc(visit, args);
		case "write":
			return writeDoc(visit, args);
		case "edit":
			return editDoc(visit, args);
		case "make":
			return makeDoc(visit, args);
		default:
			throw new Refusal(`Unknown docs action "${action}"`);
	}
}
