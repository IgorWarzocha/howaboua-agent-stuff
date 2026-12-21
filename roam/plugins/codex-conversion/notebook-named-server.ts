import { createHash } from "node:crypto";
import {
	allow,
	checkValue,
	constant,
	deny,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { pccPlugin } from "./plugin.ts";
import { NotebookShelf, Operation, Reply } from "./notebook-named-contract.ts";
import {
	Book,
	commitBook,
	history,
	recover,
} from "./notebook-named-revisions.ts";

const Books = pccPlugin.document("named-books", {
	version: 2,
	schema: Book,
	migrate(old, from) {
		if (from !== 1 || checkValue(Book, old) !== undefined)
			throw new Error("Incompatible notebook revision data");
		return old as Static<typeof Book>;
	},
	persist: true,
	keyed: true,
	initial: () => ({ created: false, versions: [], candidates: [], drafts: [] }),
	checkpointWhen: (_doc, _ops, info) => info.deltasSinceBase >= 16,
});
const Profiles = pccPlugin.document("notebook-profiles", {
	version: 1,
	schema: obj({ snapshot: str() }),
	persist: true,
	keyed: true,
	initial: () => ({ snapshot: "" }),
	checkpointWhen: () => true,
});
const Shelf = pccPlugin.local("notebook-storage", {
	version: 1,
	params: {},
	members: {
		request: method(obj({ scope: str(), operation: Operation }), Reply),
	},
});

function checkName(kind: string, name: string) {
	if (kind === "book") {
		if (!/^[\w-]{1,64}$/.test(name))
			throw new Error("Use a short notebook name: letters, digits, _ or -");
	} else if (
		!/^[\w.-]{1,80}$/.test(name) ||
		name === "." ||
		name === ".." ||
		name.startsWith("candidate-") !== (kind === "candidate")
	)
		throw new Error("Invalid " + kind + " name");
}

export function serveNotebooks(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Shelf, (_, self) => {
		const books = self.document(Books);
		const profiles = self.document(Profiles);
		return {
			async request({ scope, operation: op }, ctx) {
				const kind = "kind" in op ? op.kind : "book";
				const prefix = scope + ":" + kind + ":";
				if (op.action === "list") {
					const names: string[] = [];
					for await (const key of (kind === "book" ? books : profiles).keys(
						ctx,
					))
						if (key.startsWith(prefix)) names.push(key.slice(prefix.length));
					return { names };
				}
				checkName(kind, op.name);
				const key = prefix + op.name;
				if (op.action === "read") {
					const saved = await profiles.get(key, ctx);
					return saved ? { snapshot: saved.snapshot } : {};
				}
				if (op.action === "write") {
					await profiles.change(
						key,
						(d) => {
							d.snapshot = op.snapshot;
						},
						ctx,
					);
					return {};
				}
				if (op.action === "open" || op.action === "history") {
					let book = await books.get(key, ctx);
					if (!book && op.action === "open" && op.revision === undefined) {
						await books.change(key, (d) => commitBook(d, op), ctx);
						book = await books.get(key, ctx);
					}
					if (!book) throw new Error("Unknown notebook");
					return op.action === "history"
						? history(book)
						: recover(book, op.revision);
				}
				return books.change(key, (d) => commitBook(d, op), ctx);
			},
		};
	});

	const grant = allow({});
	const refuse = deny(
		"Notebook storage requires the session agent’s Work grant",
	);
	host.serve(
		NotebookShelf,
		({ machine, session }, _principal, _admitted, self) => {
			const shelf = self.get(Shelf, {});
			const sessionPlace = self.get(Workspace, { workspace: session });
			return {
				request: async ({ workspace, project, operation }, ctx) => {
					// A session can move without changing either machine or folder.
					const parent = sessionPlace.info.value.parent;
					if (!parent || workspace !== parent)
						throw new Error("Notebook workspace changed");
					const scope = createHash("sha256")
						.update(JSON.stringify([parent, machine, project]))
						.digest("hex");
					return shelf.request({ scope, operation }, ctx);
				},
			};
		},
		{
			admit: ({ session, machine }, principal, self) => {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "agent" || caller.session !== session)
					return constant(refuse);
				return self.derive([givesTo(self, session, caller)], ([answers]) => {
					const answer = Object.hasOwn(answers, machine)
						? answers[machine]
						: undefined;
					return answer?.implements === Machine.name &&
						machineAvailable(caller, answer)
						? grant
						: refuse;
				});
			},
		},
	);
}
