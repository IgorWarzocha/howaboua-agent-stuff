// What is kept for the servers of mcp.json files: sign-ins and approved skills with the mcp.json thing, so every
// session has them, and subscriptions with the session.
import {
	arr,
	bool,
	type Context,
	int,
	keyed,
	map,
	method,
	obj,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { checkLocks, policySnapshot } from "@earendil-works/pi-roam/v1/server";
import {
	FIRST_SWITCHES,
	McpFilesId,
	McpFilesKind,
	McpFilesSwitches,
	SomeSwitches,
} from "../files-kind.ts";
import { mcpPlugin, type RoamFacetHost } from "../plugin.ts";
import { StoredSubscription } from "./store.ts";

const Files = obj({
	switches: McpFilesSwitches,
	/** Secrets tokens by server key, and earlier ones not removed yet. */
	signIns: map(str()),
	retired: arr(str()),
	/** The approved version of each skill, by server key and address. */
	skills: map(map(str())),
});
type Files = Static<typeof Files>;

const FileLink = obj({
	session: SessionId,
	files: McpFilesId,
	machine: MachineId,
	folder: str(),
	name: str(),
	key: str(),
	/** `""` for a program. */
	url: str(),
	version: str(),
	timeoutMs: int({ min: 0 }),
	/** Its headers' Secrets token, with the mcp.json thing's; `""` for none. */
	values: str(),
	subscriptions: arr(StoredSubscription),
});
export type FileLink = Static<typeof FileLink>;

const FilesDocument = mcpPlugin.document("files", {
	schema: Files,
	version: 1,
	keyed: true,
	persist: true,
	initial: (): Files => ({
		switches: FIRST_SWITCHES,
		signIns: {},
		retired: [],
		skills: {},
	}),
	checkpointWhen: () => true,
});

const LinksDocument = mcpPlugin.document("file-links", {
	schema: map(FileLink),
	version: 1,
	persist: true,
	initial: (): Record<string, FileLink> => ({}),
	checkpointWhen: () => true,
});

export const McpFilesStore = mcpPlugin.local("files-store", {
	version: 1,
	params: {},
	members: {
		files: keyed(Files),
		links: map(FileLink),
		set: method(obj({ files: McpFilesId, switches: SomeSwitches })),
		setSignIn: method(obj({ files: McpFilesId, key: str(), token: str() })),
		dropSignIn: method(obj({ files: McpFilesId, key: str() })),
		forgetTokens: method(obj({ files: McpFilesId, tokens: arr(str()) })),
		approveSkill: method(
			obj({ files: McpFilesId, key: str(), uri: str(), version: str() }),
		),
		clear: method(obj({ files: McpFilesId })),
		/** The session's servers are these now. Others of it go, but for those at the places in `keep`. */
		setLinks: method(
			obj({
				session: SessionId,
				links: map(FileLink),
				keep: arr(obj({ machine: MachineId, folder: str() })),
			}),
		),
		saveSubscription: method(
			obj({
				link: str(),
				subscription: StoredSubscription,
				added: bool(),
			}),
		),
		removeSubscription: method(obj({ link: str(), id: str() })),
	},
});

export function serveFilesStore(host: RoamFacetHost): void {
	host.serve(McpFilesStore, (_params, self) => {
		const files = self.document(FilesDocument);
		const links = self.document(LinksDocument);
		const policy = policySnapshot(self);
		const change = async (
			id: McpFilesId,
			with_: (draft: Files) => void,
			ctx: Context,
		) => {
			await files.change(id, with_, ctx);
			return null;
		};
		const retire = (draft: Files, key: string) => {
			const token = draft.signIns[key];
			if (token === undefined) return;
			draft.retired.push(token);
			delete draft.signIns[key];
		};
		return {
			files,
			links,
			set: ({ files: id, switches }, ctx) =>
				self.tx(async (tx) => {
					const draft = await tx.draft(files, id);
					const changes = (["machineFile", "projectFile"] as const).flatMap(
						(field) => {
							const to = switches[field];
							const from = draft.switches[field];
							if (to === undefined) return [];
							draft.switches[field] = to;
							return [{ field, from, to }];
						},
					);
					tx.check(() =>
						checkLocks(policy, McpFilesKind.name, id, changes, ctx),
					);
					return null;
				}, ctx),
			setSignIn: ({ files: id, key, token }, ctx) =>
				change(
					id,
					(draft) => {
						retire(draft, key);
						draft.signIns[key] = token;
					},
					ctx,
				),
			dropSignIn: ({ files: id, key }, ctx) =>
				change(id, (draft) => retire(draft, key), ctx),
			forgetTokens: ({ files: id, tokens }, ctx) =>
				change(
					id,
					(draft) => {
						draft.retired = draft.retired.filter(
							(token) => !tokens.includes(token),
						);
					},
					ctx,
				),
			approveSkill: ({ files: id, key, uri, version }, ctx) =>
				change(
					id,
					(draft) => {
						(draft.skills[key] ??= {})[uri] = version;
					},
					ctx,
				),
			clear: async ({ files: id }, ctx) => {
				await files.retire(id, ctx);
				return null;
			},
			setLinks: async ({ keep, links: next, session }, ctx) => {
				const kept = ({ folder, machine }: FileLink) =>
					keep.some((at) => at.folder === folder && at.machine === machine);
				await links.change((draft) => {
					for (const [id, link] of Object.entries(draft))
						if (link.session === session && !next[id] && !kept(link))
							delete draft[id];
					for (const [id, link] of Object.entries(next)) {
						const old = draft[id];
						// Another address or program is another server: nothing subscribed to there goes on here.
						const same = old?.url === link.url && old.version === link.version;
						const subscriptions = same ? old.subscriptions : [];
						const now = { ...link, subscriptions };
						if (JSON.stringify(old) !== JSON.stringify(now)) draft[id] = now;
					}
				}, ctx);
				return null;
			},
			saveSubscription: async ({ added, link, subscription }, ctx) => {
				await links.change((draft) => {
					const saved = draft[link]?.subscriptions;
					if (!saved) return;
					const at = saved.findIndex(({ id }) => id === subscription.id);
					if (at >= 0) saved[at] = subscription;
					else if (added) saved.push(subscription);
				}, ctx);
				return null;
			},
			removeSubscription: async ({ id, link }, ctx) => {
				await links.change((draft) => {
					const own = draft[link];
					if (own)
						own.subscriptions = own.subscriptions.filter(
							(subscription) => subscription.id !== id,
						);
				}, ctx);
				return null;
			},
		};
	});
}
