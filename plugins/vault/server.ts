import {
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	invalid,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { VaultApi, VaultWorkerApi } from "./contract.ts";
import { vaultPlugin } from "./plugin.ts";
import { VaultBridge } from "./registries.ts";
import { serveVaultKind } from "./server/kind.ts";
import {
	serveVaultService,
	type VaultService,
	VaultServiceHost,
} from "./server/store.ts";

export default defineFacet((host, _self) => {
	let service: VaultService | undefined;
	const readyWaiters = new Set<(svc: VaultService) => void>();

	const requireService = () => {
		if (!service) throw invalid("args", "Vault is still starting");
		return service;
	};

	const waitForService = async (
		ctx: Parameters<typeof untilAborted>[0],
	): Promise<VaultService | undefined> => {
		if (service) return service;
		let onReady: ((svc: VaultService) => void) | undefined;
		try {
			return await Promise.race([
				new Promise<VaultService>((resolve) => {
					onReady = resolve;
					readyWaiters.add(resolve);
				}),
				untilAborted(ctx).then(() => undefined),
			]);
		} finally {
			if (onReady) readyWaiters.delete(onReady);
		}
	};

	host.serve(VaultBridge, {
		compose(table) {
			return table.find(({ value }) => value)?.value;
		},
	});

	serveVaultKind(host);
	serveVaultService(host, {
		onReady: (ready) => {
			service = ready;
			for (const waiter of readyWaiters) waiter(ready);
			readyWaiters.clear();
		},
	});

	// Keep VaultServiceHost alive at host lifetime so VaultBridge works even with zero open tabs/workers.
	contribute(host, vaultPlugin.id("service"), (part) => {
		part.get(VaultServiceHost, {});
		part.contribute(VaultBridge, {
			listNotes: async (opts, ctx) =>
				(await requireService().overview({ kind: "server" }, opts, ctx)).notes,
			getNote: async (ref, ctx) => {
				try {
					return await requireService().getNote({ kind: "server" }, ref, ctx);
				} catch {
					return null;
				}
			},
			saveNote: ({ author, ...input }, ctx) =>
				requireService().saveNote({ kind: "server" }, input, ctx, author),
			graph: (opts, ctx) =>
				requireService().graph({ kind: "server" }, opts, ctx),
		});
	});

	host.serve(
		VaultApi,
		(_params, _principal, { person, name }, object) => {
			object.get(VaultServiceHost, {});
			const caller = { kind: "person" as const, person, name };
			const revW = object.writable(service?.getRevision() ?? 0);
			const revision = object.derive([revW], ([v]) => v);
			object.onLive(async (ctx) => {
				const svc = await waitForService(ctx);
				if (!svc) return;
				revW.set(svc.getRevision());
				const unsub = svc.subscribeRevision((rev) => revW.set(rev));
				try {
					await untilAborted(ctx);
				} finally {
					unsub();
				}
			});

			return {
				revision,
				overview: (args, ctx) => requireService().overview(caller, args, ctx),
				getNote: ({ id }, ctx) => requireService().getNote(caller, { id }, ctx),
				getNoteByPath: ({ space, path }, ctx) =>
					requireService().getNoteByPath(caller, space, path, ctx),
				saveNote: (input, ctx) => requireService().saveNote(caller, input, ctx),
				togglePin: ({ id, pinned }, ctx) =>
					requireService().togglePin(caller, id, pinned, ctx),
				openDaily: (args, ctx) => requireService().openDaily(caller, args, ctx),
				search: async (args, ctx) => ({
					hits: await requireService().search(caller, args, ctx),
				}),
				graph: (args, ctx) => requireService().graph(caller, args, ctx),
				resolveTarget: (args, ctx) =>
					requireService().resolveTarget(caller, args, ctx),
				diagnose: async (args, ctx) => ({
					diagnostics: await requireService().diagnose(caller, args, ctx),
				}),
				unlinkedMentions: async ({ noteId }, ctx) => ({
					mentions: await requireService().unlinkedMentions(
						caller,
						noteId,
						ctx,
					),
				}),
				linkMention: (args, ctx) =>
					requireService().linkMention(caller, args, ctx),
				embed: (args, ctx) => requireService().embed(caller, args, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({
								person: principal.person,
								name: principal.name ?? "Person",
							})
						: deny("People only"),
				),
		},
	);

	host.serve(
		VaultWorkerApi,
		(_params, _principal, { session }, object) => {
			object.get(VaultServiceHost, {});
			const caller = { kind: "session" as const, session };
			return {
				overview: (args, ctx) => requireService().overview(caller, args, ctx),
				openDaily: (args, ctx) => requireService().openDaily(caller, args, ctx),
				search: async (args, ctx) => ({
					hits: await requireService().search(caller, args, ctx),
				}),
				graph: (args, ctx) => requireService().graph(caller, args, ctx),
				diagnose: async (args, ctx) => ({
					diagnostics: await requireService().diagnose(caller, args, ctx),
				}),
				unlinkedMentions: async ({ noteId }, ctx) => ({
					mentions: await requireService().unlinkedMentions(
						caller,
						noteId,
						ctx,
					),
				}),
				linkMention: (args, ctx) =>
					requireService().linkMention(caller, args, ctx),
				complete: async (args, ctx) => ({
					items: await requireService().complete(caller, args, ctx),
				}),
				embed: (args, ctx) => requireService().embed(caller, args, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("Session workers only"),
				),
		},
	);
});
