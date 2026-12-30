import {
	EpochMs,
	SessionId,
	str,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { Runner } from "../contract.ts";
import { type RoamContext, routinesPlugin } from "../plugin.ts";

// Save the first failure with its run. Retry only the alert, never the script.
export const Alerts = routinesPlugin.table("failure-alerts", {
	version: 1,
	columns: {
		id: str(),
		session: SessionId,
		name: str(),
		request: str(),
		text: str(),
		at: EpochMs,
	},
	key: ["id"],
	indexes: { by_due: ["at"] },
});

export function deliverAlert(
	{
		session,
		name,
		text,
		request,
	}: { session: SessionId; name: string; text: string; request: string },
	runtime: ServerRuntime,
	ctx: RoamContext,
) {
	return runtime.host.root(async (root) => {
		const things = await root.get(Things, {});
		const [state] = await things.archivedOf(
			{ workspaces: [session as unknown as WorkspaceId] },
			root,
		);
		if (!state || state.archived) return true;
		const runner = await root.get(Runner, { session });
		return runner.steerAlert({ name, text, request }, root);
	}, ctx);
}
