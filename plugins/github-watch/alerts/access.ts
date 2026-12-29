import {
	callerKeyOf,
	forbidden,
	type PersonId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { OwnerAccess, Things } from "@earendil-works/pi-roam/v1/server";
import type { RoamContext } from "../plugin.ts";
import type { FeedBridgeService } from "../shared/roam-feed-actors/bridge.ts";

export async function projects(ctx: RoamContext) {
	const things = await ctx.get(Things, {});
	const queue = [await things.pi({}, ctx)];
	const projects = [];
	for (const workspace of queue) {
		const parent = await ctx.get(Workspace, { workspace });
		const children = await parent.children.watch(ctx);
		try {
			for (const row of children.value.rows) {
				if (row.kind === Project.name)
					projects.push({ workspace: row.workspace, name: row.name });
				if (!row.leaf && !queue.includes(row.workspace))
					queue.push(row.workspace);
			}
		} finally {
			await children.stop();
		}
	}
	return projects;
}

export async function eligible(
	person: PersonId,
	workspace: WorkspaceId | null,
	bridge: FeedBridgeService | undefined,
	ctx: RoamContext,
) {
	const callerKey = callerKeyOf({ kind: "person", person });
	const access = await ctx.get(OwnerAccess, { callerKey });
	if (!(await until(access.owner, () => true, ctx)))
		throw forbidden("Pi owner required");
	let destination = "Global";
	if (workspace !== null) {
		const things = await ctx.get(Things, {});
		const answer = await things.answerOf(
			{ workspace, thing: workspace, callerKey },
			ctx,
		);
		const [state] = await things.archivedOf({ workspaces: [workspace] }, ctx);
		if (!answer?.ticks.length || !state || state.archived)
			throw forbidden("Project unavailable");
		// answerOf describes the common Workspace contract, not the place kind.
		const place = await ctx.get(Workspace, { workspace });
		const info = await until(place.info, () => true, ctx);
		if (info.kind !== Project.name) throw forbidden("Project unavailable");
		destination = info.name;
	}
	if (!bridge?.mentionableBots)
		throw forbidden("Feed with bot mentions is unavailable");
	return {
		destination,
		bots: await bridge.mentionableBots(person, workspace, ctx),
		bridge,
	};
}
