import {
	ArchivedList,
	forbidden,
	Me,
	PI_WORKSPACE,
	RolePlaces,
	type SessionId,
	until,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { RoamContext } from "./plugin.ts";

export interface InventoryRow {
	session: SessionId;
	project: WorkspaceId;
	name: string;
	archived: boolean;
}

async function admin(ctx: RoamContext): Promise<boolean> {
	if (ctx.principal?.kind !== "person") return false;
	const { me } = await ctx.get(Me, {});
	return me.value.kind === "person" && me.value.owner;
}

async function archiveRows(ctx: RoamContext) {
	const ref = await ctx.get(ArchivedList, {
		workspace: PI_WORKSPACE,
		screen: uuidv7(),
	});
	const list = await ref.list.watch(ctx);
	try {
		let page = list.value;
		while (page.moreAfter) {
			const previous = page;
			await ref.more(ctx);
			page = await until(ref.list, (value) => value !== previous, ctx);
		}
		return page.rows;
	} finally {
		await list.stop();
	}
}

export async function inventory(ctx: RoamContext): Promise<InventoryRow[]> {
	if (!(await admin(ctx))) throw forbidden("Profile requires a Pi owner");
	const archive = await archiveRows(ctx);
	const places = await ctx.get(RolePlaces, {
		under: PI_WORKSPACE,
		kind: "",
		activity: false,
		containers: false,
		makes: "",
	});
	const listed = await places.list.watch(ctx);
	try {
		const rows = listed.value.rows;
		const names = new Map(rows.map((row) => [row.workspace, row.name]));
		const sessions: InventoryRow[] = [];
		for (const { workspace, path, kind } of rows) {
			if (kind !== SessionWorkspace.name) continue;
			const parent = path.at(-2);
			if (parent)
				sessions.push({
					session: workspace as SessionId,
					project: parent.workspace,
					name: parent.name,
					archived: false,
				});
		}
		// Only restore roots have visible metadata. Archived descendants are not listed.
		for (const { workspace, parent, kind } of archive) {
			const name = names.get(parent);
			if (
				kind === SessionWorkspace.name &&
				name !== undefined &&
				!names.has(workspace)
			)
				sessions.push({
					session: workspace as SessionId,
					project: parent,
					name,
					archived: true,
				});
		}
		return sessions;
	} finally {
		await listed.stop();
	}
}
