// The way in for a guest: its key, its tools and its calls. Agent Bridge comes over HTTP, our own service directly.
import {
	type Context,
	type FacetSelf,
	type JsonValue,
	type Reference,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import {
	Http,
	type HttpRoute,
	matchesHash,
	ServerRuntime,
} from "@earendil-works/pi-roam/v1/server";
import { guestsPlugin } from "../plugin.ts";
import type { FeedBridgeService } from "../feed.ts";
import { Reachability } from "./reachability.ts";
import type { Guest } from "./state.ts";
import { GuestStore } from "./store.ts";
import { runTool } from "./tools.ts";

const PATH = guestsPlugin.route("seat");
const MAX_BYTES = 256 * 1024;
const NOT_FOUND = { kind: "error", status: 404 } as const;

export function seats(
	store: Reference<typeof GuestStore>,
	reachability: Reference<typeof Reachability>,
	runtime: () => ServerRuntime,
	feedBridge?: () => FeedBridgeService | undefined,
) {
	const find = (id: ThingId) =>
		store.known.value.guests.find(({ guest }) => guest === id);
	return {
		ask(
			guest: Guest,
			tool: string,
			args: Record<string, unknown>,
			ctx: Context,
		) {
			const { host } = runtime();
			const { person, name } = guest;
			return host.root(
				(root) =>
					host.root(
						(own) =>
							runTool(tool, args, { guest, store, root, own, feedBridge }),
						root,
						{
							principal: { kind: "person", person, name },
						},
					),
				ctx,
			);
		},
		find,
		byKey: (key: string) =>
			store.known.value.guests.find(
				({ hash }) => hash && matchesHash(key, hash),
			),
		wait: (guest: ThingId, ready: boolean, ctx: Context) =>
			runtime().host.root(
				(root) => reachability.wait({ guest, ready }, root),
				ctx,
			),
		rung: (guest: ThingId, id: string, reached: boolean, ctx: Context) =>
			runtime().host.root(
				(root) => store.rung({ guest, id, reached }, root),
				ctx,
			),
	};
}
export type Seats = ReturnType<typeof seats>;

export function serveSeat(self: FacetSelf, open: Seats) {
	const seat: HttpRoute = async (request, ctx) => {
		// Agent Bridge runs beside Roam. Nobody else gets as far as a key.
		if (request.provenance.kind !== "local") return NOT_FOUND;
		const key = /^Bearer (\S+)$/.exec(
			request.headers.get("authorization") ?? "",
		)?.[1];
		const guest = key ? open.byKey(key) : undefined;
		// One that is reached from here is not also called over there.
		if (guest?.reach.through !== "bridge")
			return { kind: "error", status: 401 };
		const body = await request.json(MAX_BYTES);
		if (!body || typeof body !== "object" || Array.isArray(body))
			return { kind: "error", status: 400 };
		const { tool, args, wait, ready, rung, reached } = body as Record<
			string,
			JsonValue
		>;
		if (wait === true)
			return {
				kind: "json",
				value: {
					calls: [...(await open.wait(guest.guest, ready === true, ctx))],
				},
			};
		if (typeof rung === "string") {
			await open.rung(guest.guest, rung, reached === true, ctx);
			return { kind: "json", value: {} };
		}
		if (typeof tool !== "string") return { kind: "error", status: 400 };
		return {
			kind: "json",
			value: await open.ask(
				guest,
				tool,
				args && typeof args === "object" && !Array.isArray(args) ? args : {},
				ctx,
			),
		};
	};
	self.contribute(Http, {
		routes: { [`POST ${PATH}`]: { public: true, handler: seat } },
	});
}
