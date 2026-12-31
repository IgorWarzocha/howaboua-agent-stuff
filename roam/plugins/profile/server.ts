import { setTimeout as delay } from "node:timers/promises";
import {
	arr,
	bool,
	type Context,
	contribute,
	defineFacet,
	evolveTable,
	checkValue,
	eq,
	forbidden,
	inArray,
	int,
	json,
	method,
	obj,
	PersonId,
	query,
	reportError,
	SessionId,
	str,
	withCancel,
	nullable,
	uuidv7,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import {
	admitOwner,
	thingIdFor,
	PersonsRemoved,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { collect, list } from "./collector.ts";
import { Profile, Schedule, Snapshot } from "./profile.ts";
import { profilePlugin } from "./plugin.ts";
import { clock, defaults, due } from "./schedule.ts";
import { Progress, ProgressV1, empty } from "./totals.ts";
import { serveSharing } from "./share-server.ts";
import { SharedProfileKind } from "./sharing.ts";
import { report } from "./report.ts";

const Settings = profilePlugin.table("settings", {
	version: 1,
	columns: {
		id: int(),
		person: PersonId,
		schedule: json(Schedule, { version: 1 }),
		last: str(),
		checked: int(),
		revision: int(),
	},
	key: ["id"],
});
const SessionsV1 = profilePlugin.table("sessions", {
	version: 1,
	columns: {
		scope: int(),
		session: SessionId,
		value: json(ProgressV1, { version: 1 }),
	},
	key: ["session"],
});
const Sessions = evolveTable(SessionsV1, (t) =>
	t.json(
		"value",
		json(Progress, {
			version: 2,
			migrate: (legacy) => {
				if (checkValue(ProgressV1, legacy))
					throw new Error("Invalid Profile cursor");
				return { ...empty(), legacy: legacy as Progress["legacy"] };
			},
		}),
	),
);
// A new publication after disabling collection must not revive old grants.
const Publication = profilePlugin.table("publication", {
	version: 1,
	columns: { id: int(), generation: str(), thing: ThingId },
	key: ["id"],
});
export const Index = profilePlugin.local("index", {
	version: 3,
	params: {},
	members: {
		schedule: method(obj({ person: PersonId }), Schedule),
		publish: method(obj({ person: PersonId, create: bool() }), nullable(str())),
		publisher: method(obj({ thing: ThingId }), PersonId),
		configure: method(obj({ person: PersonId, schedule: Schedule }), Schedule),
		read: method(
			obj({ person: PersonId, project: str(), refresh: bool() }),
			Snapshot,
		),
		remove: method(obj({ session: SessionId })),
		forget: method(obj({ persons: arr(PersonId) })),
	},
});
const key = { id: 1 };
function service(self: Parameters<Parameters<typeof contribute>[2]>[0]) {
	const runtime = self.registry(ServerRuntime);
	const things = self.get(Things, {});
	const publication = self.table(Publication);
	const settings = self.table(Settings),
		sessions = self.table(Sessions);
	let active:
		| {
				person: PersonId;
				revision: number;
				done: Promise<void>;
				cancel: () => void;
				removed: Set<SessionId>;
		  }
		| undefined;
	let live: Context | undefined;
	function refresh(person: PersonId, revision: number) {
		if (active?.person === person && active.revision === revision)
			return active.done;
		active?.cancel();
		if (!live) throw new Error("Profile not ready");
		const { context: ctx, cancel } = withCancel(live);
		const removed = new Set<SessionId>();
		const done = collect(
			runtime.value,
			person,
			ctx,
			async (session) => (await sessions.get({ session }, ctx))?.value,
			(session, value) =>
				self.tx(async (tx) => {
					const config = await tx.get(settings, key);
					if (
						!config?.schedule.enabled ||
						config.person !== person ||
						config.revision !== revision ||
						removed.has(session)
					)
						return false;
					tx.put(sessions, { scope: 1, session, value });
					return true;
				}, ctx),
			removed,
			// A project can be archived between pages of a long backfill. A session
			// already archived on its own is readable only while its parent stays live.
			async ({ session, project, archived }) => {
				const standing = await things.archivedOf(
					{ workspaces: [session, project] },
					ctx,
				);
				return (
					standing.some((row) => row.workspace === project && !row.archived) &&
					standing.some(
						(row) => row.workspace === session && row.archived === archived,
					)
				);
			},
		)
			.then(() =>
				self.tx(async (tx) => {
					const config = await tx.get(settings, key);
					if (config?.revision === revision && config.person === person)
						tx.update(settings, key, { checked: Date.now() });
				}, ctx),
			)
			.catch((error) => {
				if (!ctx.abortSignal?.aborted) throw error;
			})
			.finally(() => {
				if (active?.done === done) active = undefined;
				cancel();
			});
		active = { person, revision, done, cancel, removed };
		return done;
	}

	self.onLive(async (ctx) => {
		live = ctx;
		try {
			while (!ctx.abortSignal?.aborted) {
				try {
					const config = await settings.get(key, ctx);
					if (config?.schedule.enabled) {
						const date = due(config.schedule, Date.now());
						if (date > config.last) {
							await refresh(config.person, config.revision);
							await self.tx(async (tx) => {
								if ((await tx.get(settings, key))?.revision === config.revision)
									tx.update(settings, key, { last: date });
							}, ctx);
						}
					}
				} catch {
					if (!ctx.abortSignal?.aborted)
						reportError(
							"Profile",
							new Error("Scheduled refresh unavailable"),
							ctx,
						);
				}
				await delay(60000 - (Date.now() % 60000), undefined, {
					signal: ctx.abortSignal,
				});
			}
		} catch (error) {
			if (!ctx.abortSignal?.aborted) throw error;
		} finally {
			live = undefined;
		}
	});

	// Unpublishing is committed with the settings change. A moved, archived
	// Thing may be unreachable for cleanup, but can no longer serve data.
	async function retire(thing: ThingId | null, ctx: Context) {
		if (!thing) return;
		try {
			await things.remove({ thing }, ctx);
		} catch {
			if (!ctx.abortSignal?.aborted)
				reportError(
					"Profile",
					new Error("Shared profile cleanup unavailable"),
					ctx,
				);
		}
	}
	async function configFor(person: PersonId, ctx: Context) {
		const config = await settings.get(key, ctx);
		if (config?.schedule.enabled && config.person !== person)
			throw forbidden("This profile is private");
		return config;
	}
	return {
		publish: async (
			{ person, create }: { person: PersonId; create: boolean },
			ctx: Context,
		) => {
			const pi = await things.pi({}, ctx);
			return self.tx(async (tx) => {
				const config = await tx.get(settings, key);
				if (!config?.schedule.enabled || config.person !== person)
					throw forbidden("Profile not available");
				const old = await tx.get(publication, key);
				if (old) return old.generation;
				if (!create) return null;
				const generation = uuidv7();
				tx.put(publication, {
					...key,
					generation,
					thing: thingIdFor(pi, SharedProfileKind, generation),
				});
				return generation;
			}, ctx);
		},
		publisher: ({ thing }: { thing: ThingId }, ctx: Context) =>
			self.tx(async (tx) => {
				const config = await tx.get(settings, key);
				if (
					!config?.schedule.enabled ||
					(await tx.get(publication, key))?.thing !== thing
				)
					throw forbidden("Profile not available");
				return config.person;
			}, ctx),
		schedule: async ({ person }: { person: PersonId }, ctx: Context) =>
			(await configFor(person, ctx))?.schedule ?? defaults,
		configure: (
			{ person, schedule }: { person: PersonId; schedule: Schedule },
			ctx: Context,
		) => {
			clock(schedule);
			return self
				.tx(async (tx) => {
					const old = await tx.get(settings, key);
					if (old?.schedule.enabled && old.person !== person)
						throw forbidden("This profile is private");
					const retired = schedule.enabled
						? undefined
						: await tx.get(publication, key);
					if (!schedule.enabled) {
						tx.delete(publication, key);
						tx.deleteWhere(sessions, (r) => eq(r.scope, 1));
					}
					tx.put(settings, {
						...key,
						person,
						schedule,
						last: due(schedule, Date.now()),
						checked: schedule.enabled ? (old?.checked ?? 0) : 0,
						revision: (old?.revision ?? 0) + 1,
					});
					return retired?.thing ?? null;
				}, ctx)
				.then(async (retired) => {
					active?.cancel();
					await retire(retired, ctx);
					return schedule;
				});
		},
		read: async (
			{
				person,
				project,
				refresh: fresh,
			}: { person: PersonId; project: string; refresh: boolean },
			ctx: Context,
		) => {
			const config = await configFor(person, ctx);
			const states = new Map<string, Progress>();
			if (!config?.schedule.enabled)
				return report(config?.schedule ?? defaults, [], project, states);
			if (fresh) await refresh(person, config.revision);
			const inventory = await list(runtime.value, person, ctx);
			const saved = new Map<string, Progress>();
			if (project) {
				const ids = inventory
					.filter((row) => row.project === project)
					.map((row) => row.session);
				for (let at = 0; at < ids.length; at += 64) {
					const subset = ids.slice(at, at + 64);
					for await (const row of sessions.rows(
						query(Sessions).where((r) => inArray(r.session, subset)),
						ctx,
					))
						states.set(row.session, row.value);
				}
			} else {
				// No hidden project or session is added to the scanner's inventory. The owner can
				// keep an existing total only while Roam confirms its session still stands in archive.
				const listed = new Set(inventory.map((row) => row.session));
				const hidden = new Map<SessionId, Progress>();
				for await (const row of sessions.rows(query(Sessions), ctx)) {
					if (listed.has(row.session)) states.set(row.session, row.value);
					else if (
						row.value.legacy?.conversations.length ||
						row.value.conversations.length
					)
						hidden.set(row.session, row.value);
				}
				const candidates = [...hidden.keys()];
				for (let at = 0; at < candidates.length; at += 64) {
					const standing = await things.archivedOf(
						{ workspaces: candidates.slice(at, at + 64) },
						ctx,
					);
					for (const { workspace, archived } of standing) {
						const value = hidden.get(workspace as SessionId);
						if (archived && value) saved.set(workspace, value);
					}
				}
			}
			const current = await configFor(person, ctx);
			if (current?.revision !== config.revision)
				return report(defaults, [], project, new Map());
			return {
				...report(config.schedule, inventory, project, states, saved),
				asOf: current.checked,
			};
		},
		remove: ({ session }: { session: SessionId }, ctx: Context) =>
			self.tx((tx) => {
				tx.delete(sessions, { session });
				active?.removed.add(session);
				return null;
			}, ctx),
		forget: async (
			{ persons }: { persons: readonly PersonId[] },
			ctx: Context,
		) => {
			const retired = await self.tx(async (tx) => {
				const old = await tx.get(settings, key);
				if (!old || !persons.includes(old.person)) return null;
				const current = await tx.get(publication, key);
				active?.cancel();
				tx.delete(settings, key);
				tx.delete(publication, key);
				tx.deleteWhere(sessions, (r) => eq(r.scope, 1));
				return current?.thing ?? null;
			}, ctx);
			await retire(retired, ctx);
			return null;
		},
	};
}

export default defineFacet((host, self) => {
	serveSharing(host, Index);
	host.serve(Index, (_params, object) => service(object));
	contribute(host, profilePlugin.id("schedule"), (part) => {
		const index = part.get(Index, {});
		part.contribute(PersonsRemoved, async (persons, ctx) => {
			await index.forget({ persons: [...persons] }, ctx);
		});
	});
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(Index, {})).remove({ session }, ctx);
	});
	host.serve(
		Profile,
		(_params, principal, _admission, object) => {
			if (principal.kind !== "person")
				throw forbidden("Profile requires a Pi owner");
			const { person } = principal;
			const index = object.get(Index, {});
			return {
				schedule: (_, ctx) => index.schedule({ person }, ctx),
				configure: (schedule, ctx) =>
					index.configure({ person, schedule }, ctx),
				read: (args, ctx) => index.read({ ...args, person }, ctx),
			};
		},
		{ admit: admitOwner },
	);
});
