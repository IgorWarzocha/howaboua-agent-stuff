import {
	described,
	map,
	obj,
	oneOf,
	opt,
	type SessionId,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { CodeModeTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { HeldServer } from "./servers.ts";
import { EVENTS_TOOL, eventList } from "../shared/tool-copy.ts";
import { findServer, need, said, TOOL_NAMES } from "./tool-parts.ts";

export function eventsTool(
	servers: readonly HeldServer[],
	session: () => SessionId,
): CodeModeTool {
	return defineTool({
		name: TOOL_NAMES.events,
		description: EVENTS_TOOL.description,
		parameters: obj({
			action: oneOf("list", "subscribe", "unsubscribe", "status"),
			server: opt(described(str(), EVENTS_TOOL.server)),
			event: opt(described(str(), EVENTS_TOOL.event)),
			arguments: opt(map(unknown())),
			id: opt(described(str(), EVENTS_TOOL.id)),
		}),
		structuredOutputSchema: str(),
		async execute(args, api, context) {
			const owner = {
				session: session(),
				conversation: conversationKey(api.conversationId),
			};
			const here = await Promise.all(
				servers.map((server) =>
					server.here(api.conversationId, context).catch(() => undefined),
				),
			);
			const offering = here.filter(
				(server) => server?.use.offers.value.events === true,
			) as HeldServer[];
			switch (args.action) {
				case "list": {
					const from = args.server
						? [
								await findServer(servers, args.server).here(
									api.conversationId,
									context,
								),
							]
						: offering;
					const listed = await Promise.all(
						from.map(async ({ part, use }) =>
							(await use.listEvents({}, context)).map((type) => ({
								server: part,
								type,
							})),
						),
					);
					return said(eventList(listed.flat()));
				}
				case "subscribe": {
					const { part, use } = await findServer(servers, args.server).here(
						api.conversationId,
						context,
					);
					const id = await use.subscribe(
						{
							owner,
							label: part,
							event: need(args.event, "event"),
							arguments: args.arguments ?? {},
						},
						context,
					);
					return said(`Subscribed as ${id}. Events arrive as messages.`);
				}
				case "unsubscribe": {
					const id = need(args.id, "id");
					for (const { use } of offering)
						if (await use.unsubscribe({ owner, id }, context))
							return said(`Unsubscribed ${id}`);
					throw new Error(`No subscription ${id}`);
				}
				case "status": {
					const lines = await Promise.all(
						offering.map(async ({ part, use }) =>
							(await use.subscriptions({ owner }, context)).map(
								({ active, arguments: given, event, id }) =>
									`${id} ${part}/${event} ${JSON.stringify(given)}: ${active ? "active" : "waiting for the server to connect"}`,
							),
						),
					);
					return said(lines.flat().join("\n") || "No subscriptions.");
				}
			}
		},
	});
}
