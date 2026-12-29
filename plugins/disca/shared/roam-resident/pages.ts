import {
	contribute,
	forbidden,
	invalid,
	plugin,
	type SessionId,
	type ThingId,
	until,
	untilAborted,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	callerKey,
	Gives,
	OwnerAccess,
} from "@earendil-works/pi-roam/v1/server";
import {
	type AdoptPage,
	botPage,
	type ResidentPages,
	type SharedPage,
} from "./page-contract.ts";

const bots = plugin("howaboua.bots");
const disca = plugin("howaboua.disca");
type Context = Parameters<ReturnType<typeof bots.thingValue>["start"]>[2];
type Reader = (
	workspace: WorkspaceId,
	thing: ThingId,
	ctx: Context,
) => Promise<ResidentPages | undefined>;
const Readers = bots.registry<
	Reader,
	{ bots: Reader; disca: Reader } | undefined
>("page-readers", { version: 1 });

// Each plugin reads its own live references, including any previously chosen by the owner.
export function residentPages(
	host: Parameters<typeof contribute>[0],
	own: "bots" | "disca",
	read: Reader,
) {
	if (own === "bots")
		host.serve(Readers, {
			compose: (table) => {
				const other = table[0]?.value;
				return other ? { bots: read, disca: other } : undefined;
			},
		});
	let current: (() => Reader | undefined) | undefined;
	contribute(
		host,
		(own === "bots" ? bots : disca).id("page-lookup"),
		(part) => {
			if (own === "disca") part.contribute(Readers, read);
			const readers = part.registry(Readers);
			part.onLive(async (ctx) => {
				current = () => readers.value?.[own === "bots" ? "disca" : "bots"];
				try {
					await untilAborted(ctx);
				} finally {
					current = undefined;
				}
			});
		},
	);

	async function peerPages(
		session: SessionId,
		ctx: Context,
	): Promise<Partial<ResidentPages>> {
		const reader = current?.();
		if (!reader) return {};
		const workspace = session as unknown as WorkspaceId;
		const kind = own === "disca" ? bots.id("resident") : disca.id("settings");
		const access = await ctx.get(Gives, {
			workspace,
			callerKey: callerKey({ kind: "worker", session }),
		});
		const answers = await until(access.answers, () => true, ctx);
		const rows = Object.keys(answers).filter((id) => {
			const row = answers[id];
			return row?.depth === 0 && row.kind === kind && row.ticks.includes("use");
		});
		const [thing] = rows;
		if (rows.length !== 1 || !thing) return {};
		const selected = await reader(workspace, thing as ThingId, ctx);
		if (!selected) return {};
		const pages: Partial<ResidentPages> = {};
		for (const page of Object.keys(botPage) as SharedPage[]) {
			const id = selected[page];
			const doc = answers[id];
			if (
				doc?.depth === 0 &&
				doc.kind === DocumentKind.name &&
				doc.ticks.includes("read")
			)
				pages[page] = id;
		}
		return pages;
	}

	async function checkAdoption(args: AdoptPage, ctx: Context) {
		if (ctx.principal?.kind !== "person")
			throw forbidden("Only a person can choose a shared page.");
		const access = await ctx.get(OwnerAccess, {
			callerKey: callerKey(ctx.principal),
		});
		if (!(await until(access.owner, () => true, ctx)))
			throw forbidden("Only a Pi owner can choose a shared page.");
		const pages = await peerPages(args.session, ctx);
		if (!args.replacement || pages[args.page] !== args.replacement)
			throw invalid("args", "The other page is unavailable. Reopen settings.");
	}
	return { peerPages, checkAdoption };
}
