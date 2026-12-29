// Where a server's program runs.
import {
	type Caller,
	type Context,
	forbidden,
	invalid,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type MachineId,
	ThisDevice,
} from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	machineAnswer,
	machineAvailable,
	placedLocation,
} from "@earendil-works/pi-roam/v1/server/environments";
import type { McpTransport, McpTransportInput } from "../contract.ts";
import { messages } from "../messages.ts";
import type { RoamContext } from "../plugin.ts";

/** A program runs on This device: only for whoever may use it there, in a folder that exists. */
export async function placed(
	transport: McpTransportInput,
	workspace: WorkspaceId,
	caller: Caller,
	ctx: RoamContext,
	context: Context = ctx,
): Promise<McpTransport> {
	if (transport.kind === "http") {
		if (URL.canParse(transport.url)) return transport;
		throw invalid("args", "mcp: not a web address", {
			message: messages.message("missingUrl"),
		});
	}
	const refused = () =>
		forbidden("mcp: the caller may not run programs on This device here", {
			message: messages.message("stdioNeedsDevice"),
		});
	const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing
		.value;
	if (caller.kind !== "server") {
		const answer =
			device === ""
				? undefined
				: await machineAnswer(
						await ctx.get(Things, {}),
						workspace,
						device,
						caller,
						ctx,
					);
		if (!machineAvailable(caller, answer)) throw refused();
	}
	const { folder, ...program } = transport;
	if (folder === undefined) return program;
	if (device === "") throw refused();
	const at = await placedLocation(
		workspace,
		{ machine: device as MachineId, folder },
		ctx,
		context,
	);
	return { ...program, folder: at.folder };
}
