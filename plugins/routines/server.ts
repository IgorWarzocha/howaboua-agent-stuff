import {
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	type SessionId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	admitOwner,
	serveRequestTypes,
} from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	OwnRoutines,
	type Routine,
	RoutinesKind,
	RoutinesPage,
	type Run,
	Suggestion,
	SWITCHES,
} from "./contract.ts";
import {
	FeedBridge,
	type FeedBridgeService,
} from "./shared/roam-feed-actors/bridge.ts";
import { RoutineEvents } from "./shared/roam-routines/events.ts";
import { routinesPlugin } from "./plugin.ts";
import { followSuggestions } from "./server/suggestions.ts";
import { RoutineStore, serveStore } from "./server/store.ts";

const Switches = routinesPlugin.thingValue(
	RoutinesKind,
	"switches",
	switchesValue(SWITCHES),
);

type Draft = Omit<
	Routine,
	| "id"
	| "session"
	| "state"
	| "why"
	| "paused"
	| "nextAt"
	| "runs"
	| "quiet"
	| "recent"
> & { said?: Run | undefined };

function made(
	session: SessionId,
	{ said, ...draft }: Draft,
	why: string,
): Routine {
	const state = why ? "suggested" : "on";
	return {
		...draft,
		id: "",
		session,
		state,
		why,
		paused: state !== "on",
		// The store works it out.
		nextAt: 0 as Routine["nextAt"],
		runs: 0,
		quiet: 0,
		recent: said ? [said] : [],
	};
}

export default defineFacet((host, self) => {
	let feedBridge: FeedBridgeService | undefined;
	contribute(host, routinesPlugin.id("feed-bridge"), (part) => {
		const bridge = part.registry(FeedBridge);
		part.on(bridge, ({ value }) => {
			feedBridge = value;
		});
		part.onLive(async (ctx) => {
			feedBridge = bridge.value;
			try {
				await untilAborted(ctx);
			} finally {
				feedBridge = undefined;
			}
		});
	});
	host.serve(RoutineEvents, {
		compose(table) {
			return table.find(({ value }) => value)?.value;
		},
	});
	serveToolSwitches(host, RoutinesKind, SWITCHES, Switches);
	serveRequestTypes(self, [Suggestion]);
	serveStore(host, () => feedBridge);
	contribute(host, routinesPlugin.id("events"), (part) => {
		const store = part.get(RoutineStore, {});
		part.contribute(RoutineEvents, {
			emit: (event, ctx) =>
				store.emit(
					{
						source: event.source,
						topic: event.topic,
						session: event.session,
						dedupeKey: event.dedupeKey,
						summary: event.summary,
						payloadJson: JSON.stringify(event.payload),
					},
					ctx,
				),
		});
	});
	followSuggestions(host);
	self.contribute(SessionRemoved, async (session: SessionId, ctx) => {
		const store = await ctx.get(RoutineStore, {});
		await store.removeSession({ session }, ctx);
	});

	host.serve(
		OwnRoutines,
		(_params, _principal, { session }, object) => {
			const store = object.get(RoutineStore, {});
			return {
				save: ({ why, ...draft }, ctx) =>
					store.save({ routine: made(session, draft, why) }, ctx),
				list: (_args, ctx) => store.of({ session }, ctx),
				pause: ({ name }, ctx) =>
					store.pause({ session, name, paused: true }, ctx),
				resume: ({ name }, ctx) =>
					store.pause({ session, name, paused: false }, ctx),
				run: ({ name }, ctx) => store.run({ session, name }, ctx),
				remove: ({ name }, ctx) => store.remove({ session, name }, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("A session's own agent only"),
				),
		},
	);

	host.serve(
		RoutinesPage,
		(_params, _principal, _admitted, object) => {
			const store = object.get(RoutineStore, {});
			return {
				routines: object.derive([store.all], ([all]) =>
					all.filter(({ state }) => state !== "declined"),
				),
				pause: async (chosen, ctx) => {
					await store.pause({ ...chosen, paused: true }, ctx);
					return null;
				},
				resume: async (chosen, ctx) => {
					await store.pause({ ...chosen, paused: false }, ctx);
					return null;
				},
				run: async (chosen, ctx) => {
					await store.run(chosen, ctx);
					return null;
				},
				remove: (chosen, ctx) => store.remove(chosen, ctx),
			};
		},
		{ admit: admitOwner },
	);
});
