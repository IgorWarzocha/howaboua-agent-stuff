// Server-side Feed mention group listing and expansion backed by Roam's native roles and Groups.
import {
	Group,
	NO_THING,
	type PersonId,
	reaches,
	type Rung,
	ShareList,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import type { Actor, MentionGroup } from "../contract.ts";
import {
	isReservedMentionGroupHandle,
	ROLE_MENTION_RUNG,
} from "../mention-groups.ts";
import type { RoamContext } from "../plugin.ts";
import {
	AccessChecker,
	canActorReadWorkspace,
	type FeedCaller,
	isWorkspaceDescendant,
	workspaceOfSession,
} from "./access.ts";
import { allKnownActors } from "./actors.ts";
import { toHandle } from "./parse.ts";
import type { StoreEnv } from "./types.ts";

type RoamGroupInfo = {
	readonly id: string;
	readonly handle: string;
	readonly name: string;
	readonly members: ReadonlySet<PersonId>;
};

type PlaceRoleSnapshot = {
	readonly personRungs: ReadonlyMap<PersonId, Rung>;
	readonly groups: readonly RoamGroupInfo[];
};

function higherRung(current: Rung | undefined, next: Rung): Rung {
	if (!current) return next;
	return reaches(next, current) ? next : current;
}

async function loadPlaceRolesAndGroups(
	workspace: WorkspaceId | null,
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<PlaceRoleSnapshot> {
	try {
		return await runtime.host.root(async (root) => {
			const place =
				workspace ?? (await (await root.get(Things, {})).pi({}, root));
			const share = await root.get(ShareList, {
				workspace: place,
				thing: NO_THING,
			});
			const listWatch = await share.list.watch(root);
			let rows: readonly (typeof listWatch.value.rows)[number][] = [];
			try {
				rows = [...listWatch.value.rows];
			} finally {
				await listWatch.stop();
			}

			const personRungs = new Map<PersonId, Rung>();
			const groupEntries: {
				readonly id: string;
				readonly name: string;
				readonly role: Rung;
				readonly group: (typeof rows)[number]["party"] & { kind: "group" };
			}[] = [];

			for (const row of rows) {
				const effectiveRole: Rung = row.owner ? "admin" : row.role;
				if (row.party.kind === "person") {
					personRungs.set(
						row.party.person,
						higherRung(personRungs.get(row.party.person), effectiveRole),
					);
				} else if (row.party.kind === "group") {
					groupEntries.push({
						id: row.party.group,
						name: row.name,
						role: effectiveRole,
						group: row.party,
					});
				}
			}

			const groups: RoamGroupInfo[] = [];
			for (const entry of groupEntries) {
				const members = new Set<PersonId>();
				try {
					const groupRef = await root.get(Group, { group: entry.group.group });
					const membersWatch = await groupRef.members.watch(root);
					try {
						for (const member of membersWatch.value.rows) {
							members.add(member.person);
							personRungs.set(
								member.person,
								higherRung(personRungs.get(member.person), entry.role),
							);
						}
					} finally {
						await membersWatch.stop();
					}
				} catch {
					// Skip unreadable or removed group.
				}
				const handle = toHandle(entry.name, "group");
				if (!isReservedMentionGroupHandle(handle)) {
					groups.push({
						id: entry.id,
						handle,
						name: entry.name,
						members,
					});
				}
			}

			return { personRungs, groups };
		}, ctx);
	} catch {
		return { personRungs: new Map(), groups: [] };
	}
}

async function resolveScopeActors(
	env: StoreEnv,
	known: readonly Actor[],
	workspace: WorkspaceId | null,
	ctx: RoamContext,
): Promise<{
	readonly people: readonly Actor[];
	readonly bots: readonly Actor[];
	readonly guests: readonly Actor[];
}> {
	const runtime = env.runtime();
	const people: Actor[] = [];
	const bots: Actor[] = [];
	const guests: Actor[] = [];

	for (const actor of known) {
		if (
			actor.kind !== "person" &&
			actor.kind !== "bot" &&
			actor.kind !== "guest"
		) {
			continue;
		}
		if (
			workspace !== null &&
			!(await canActorReadWorkspace(actor, workspace, runtime, ctx))
		) {
			continue;
		}
		if (actor.kind === "person") {
			people.push(actor);
		} else if (actor.kind === "guest") {
			guests.push(actor);
		} else if (actor.kind === "bot") {
			if (workspace !== null) {
				const botHome =
					actor.workspace ??
					(actor.session ? workspaceOfSession(actor.session) : undefined);
				if (
					!botHome ||
					!(await isWorkspaceDescendant(botHome, workspace, runtime, ctx))
				) {
					continue;
				}
			}
			bots.push(actor);
		}
	}

	return { people, bots, guests };
}

function peopleWithRung(
	people: readonly Actor[],
	personRungs: ReadonlyMap<PersonId, Rung>,
	required: Rung,
): Actor[] {
	return people.filter((actor) => {
		if (!actor.person) return false;
		const rung = personRungs.get(actor.person);
		return rung !== undefined && reaches(rung, required);
	});
}

const ROLE_GROUP_SPECS: readonly {
	readonly handle: string;
	readonly name: string;
	readonly rung: Rung;
	readonly description: string;
}[] = [
	{
		handle: "admins",
		name: "Admins",
		rung: "admin",
		description: "Admins here",
	},
	{
		handle: "editors",
		name: "Editors",
		rung: "editor",
		description: "Editors and above here",
	},
	{
		handle: "participants",
		name: "Participants",
		rung: "participant",
		description: "Participants and above here",
	},
	{
		handle: "viewers",
		name: "Viewers",
		rung: "viewer",
		description: "Viewers and above here",
	},
];

export async function listMentionGroups(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	workspace: WorkspaceId | null,
	ctx: RoamContext,
): Promise<MentionGroup[]> {
	if (workspace !== null && caller.kind !== "server") {
		const access = new AccessChecker(caller, env.runtime(), ctx);
		if (!(await access.canReadWorkspace(workspace))) return [];
	}
	const known = await allKnownActors(env, viewerId, ctx, false, caller);
	const [{ people, bots, guests }, { personRungs, groups: roamGroups }] =
		await Promise.all([
			resolveScopeActors(env, known, workspace, ctx),
			loadPlaceRolesAndGroups(workspace, env.runtime(), ctx),
		]);

	const everyoneCount = people.length + bots.length + guests.length;
	const result: MentionGroup[] = [
		{
			id: "builtin:everyone",
			handle: "everyone",
			name: "Everyone",
			kind: "builtin",
			description: workspace ? "People & project bots" : "People & all bots",
			count: everyoneCount,
		},
		{
			id: "builtin:bots",
			handle: "bots",
			name: "Bots",
			kind: "builtin",
			description: workspace ? "Bots in this project" : "All reachable bots",
			count: bots.length,
		},
		{
			id: "builtin:people",
			handle: "people",
			name: "People",
			kind: "builtin",
			description: workspace ? "People with access" : "All people",
			count: people.length,
		},
	];

	for (const spec of ROLE_GROUP_SPECS) {
		const count = peopleWithRung(people, personRungs, spec.rung).length;
		if (count > 0) {
			result.push({
				id: `role:${spec.handle}`,
				handle: spec.handle,
				name: spec.name,
				kind: "role",
				description: spec.description,
				count,
			});
		}
	}

	const actorHandles = new Set(known.map((a) => a.handle.toLowerCase()));
	const seenGroupHandles = new Set<string>();
	for (const group of roamGroups) {
		if (seenGroupHandles.has(group.handle) || actorHandles.has(group.handle)) {
			continue;
		}
		seenGroupHandles.add(group.handle);
		const count = people.filter(
			(actor) => actor.person && group.members.has(actor.person),
		).length;
		result.push({
			id: `group:${group.id}`,
			handle: group.handle,
			name: group.name,
			kind: "group",
			description: "Roam group",
			count,
		});
	}

	return result;
}

export async function expandMentionGroups(
	env: StoreEnv,
	known: readonly Actor[],
	mentionHandles: readonly string[],
	explicitOverrideHandles: ReadonlySet<string>,
	workspace: WorkspaceId | null,
	ctx: RoamContext,
): Promise<{
	readonly targets: Actor[];
	readonly matchedHandles: Set<string>;
}> {
	if (mentionHandles.length === 0) {
		return { targets: [], matchedHandles: new Set() };
	}

	const actorHandles = new Set(known.map((a) => a.handle.toLowerCase()));
	const hasBuiltinOrRole = mentionHandles.some(
		(h) => isReservedMentionGroupHandle(h) && !explicitOverrideHandles.has(h),
	);
	const hasUnmatchedActorHandle = mentionHandles.some(
		(h) =>
			!isReservedMentionGroupHandle(h) &&
			!explicitOverrideHandles.has(h) &&
			!actorHandles.has(h),
	);
	if (!hasBuiltinOrRole && !hasUnmatchedActorHandle) {
		return { targets: [], matchedHandles: new Set() };
	}

	const needsRolesOrGroups =
		hasUnmatchedActorHandle ||
		mentionHandles.some(
			(h) => h in ROLE_MENTION_RUNG && !explicitOverrideHandles.has(h),
		);

	const [{ people, bots, guests }, roleSnapshot] = await Promise.all([
		resolveScopeActors(env, known, workspace, ctx),
		needsRolesOrGroups
			? loadPlaceRolesAndGroups(workspace, env.runtime(), ctx)
			: Promise.resolve<PlaceRoleSnapshot>({
					personRungs: new Map(),
					groups: [],
				}),
	]);

	const byId = new Map<string, Actor>();
	const matchedHandles = new Set<string>();
	const addAll = (handle: string, list: readonly Actor[]) => {
		matchedHandles.add(handle);
		for (const actor of list) byId.set(actor.id, actor);
	};

	const groupsByHandle = new Map<string, RoamGroupInfo[]>();
	for (const group of roleSnapshot.groups) {
		const list = groupsByHandle.get(group.handle) ?? [];
		list.push(group);
		groupsByHandle.set(group.handle, list);
	}

	for (const raw of mentionHandles) {
		const handle = raw.toLowerCase();
		if (explicitOverrideHandles.has(handle)) continue;
		if (handle === "everyone") {
			addAll(handle, [...people, ...bots, ...guests]);
			continue;
		}
		if (handle === "bots") {
			addAll(handle, bots);
			continue;
		}
		if (handle === "people") {
			addAll(handle, people);
			continue;
		}
		const roleRung = ROLE_MENTION_RUNG[handle];
		if (roleRung) {
			addAll(
				handle,
				peopleWithRung(people, roleSnapshot.personRungs, roleRung),
			);
			continue;
		}
		if (!actorHandles.has(handle)) {
			const matchedGroups = groupsByHandle.get(handle);
			if (matchedGroups?.length) {
				const memberIds = new Set<PersonId>();
				for (const g of matchedGroups) {
					for (const p of g.members) memberIds.add(p);
				}
				addAll(
					handle,
					people.filter((actor) => actor.person && memberIds.has(actor.person)),
				);
			}
		}
	}

	return { targets: [...byId.values()], matchedHandles };
}
