// What makes a chat a bot: its settings entry, its pages and the first message in it.
import {
	invalid,
	obj,
	reportError,
	SessionId,
	type Static,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	makeThing,
	ServerRuntime,
	thingIdFor,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	DocumentId,
	DocumentKind,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	SessionControl,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	About,
	BotKind,
	BotName,
	Face,
	MAY,
	May,
	PAGES,
	REST,
	Rest,
	Rules,
	Welcome,
} from "../contract.ts";
import { placeOf } from "../place.ts";
import { botsPlugin, type RoamFacetHost } from "../plugin.ts";
import { FIRST_SKILLS } from "../skills/first.ts";
import {
	CURIOUS,
	DECISIONS,
	hello,
	ME,
	PEOPLE,
	WORKING_RULES,
} from "../tool-copy.ts";
import { BotStore } from "./store.ts";
import { Wakes } from "./wakes.ts";
import { residentPages } from "../shared/roam-resident/pages.ts";
import { botPage } from "../shared/roam-resident/page-contract.ts";

const START = {
	me: { key: "me", name: "Me", markdown: ME },
	people: { key: "people", name: "People", markdown: PEOPLE },
	decisions: { key: "decisions", name: "Decisions", markdown: DECISIONS },
	curious: { key: "curious", name: "Curious", markdown: CURIOUS },
	workingRules: {
		key: "working-rules",
		name: "Working Rules",
		markdown: WORKING_RULES,
	},
} as const;
const NO_PAGE = "" as DocumentId;

const Profile = obj({
	session: SessionId,
	handle: BotName,
	about: About,
	face: Face,
	pages: obj({
		me: DocumentId,
		people: DocumentId,
		decisions: DocumentId,
		curious: DocumentId,
		workingRules: DocumentId,
	}),
	rest: Rest,
	rules: Rules,
	may: May,
});

function migrateResident(old: unknown): Static<typeof Profile> {
	const {
		rest,
		pages,
		rules = "",
		...others
	} = old as Omit<Static<typeof Profile>, "rules" | "pages"> & {
		rules?: string;
		pages: Partial<Static<typeof Profile>["pages"]>;
	};
	const { freshAt, away, prompt, wakes, hours } = { ...REST, ...rest };
	return {
		...others,
		may: others.may ?? MAY,
		pages: {
			me: pages.me ?? NO_PAGE,
			people: pages.people ?? NO_PAGE,
			decisions: pages.decisions ?? NO_PAGE,
			curious: pages.curious ?? NO_PAGE,
			workingRules: pages.workingRules ?? NO_PAGE,
		},
		rules,
		rest: { freshAt, away, prompt, wakes, hours },
	};
}

const Resident = botsPlugin.thingValue(BotKind, "profile", {
	version: 8,
	// Version 1 had no quiet time, version 2 no rules, version 3 slept until called, versions 4 and 5 had no hours to start with, version 6 wasn't curious and had no switches, version 7 had no workingRules page.
	migrate: migrateResident,
	schema: Profile,
	empty: {
		session: "" as SessionId,
		handle: "",
		about: "",
		face: "",
		pages: {
			me: NO_PAGE,
			people: NO_PAGE,
			decisions: NO_PAGE,
			curious: NO_PAGE,
			workingRules: NO_PAGE,
		},
		rest: REST,
		rules: "",
		may: MAY,
	},
});

/** The same page after a retry, so none is made twice. */
const pageKey = (thing: string, page: string) =>
	`${botsPlugin.id(page)}:${thing}`;

export function serveResidents(
	host: RoamFacetHost,
	currentGlobalRules: () => string = () => "",
) {
	const ensuringWorkingRules = new Map<string, Promise<void>>();
	const { peerPages, checkAdoption } = residentPages(
		host,
		"bots",
		async (workspace, thing, ctx) => {
			const ref = await ctx.get(BotKind.contract, { thing, workspace });
			const read = withTicks(ref, "use") ?? withTicks(ref, "configure");
			if (!read) return;
			const { me, people, workingRules, curious } = await until(
				read.pages,
				() => true,
				ctx,
			);
			return { identity: me, members: people, workingRules, curious };
		},
	);

	thingServer(host, BotKind, {
		values: [Resident],
		accepts: {
			8: {
				state: {
					sharedRules: () => currentGlobalRules(),
					pages: ({ me, people, decisions, curious }) => ({
						me,
						people,
						decisions,
						curious,
					}),
				},
			},
		},
		making: async ({ thing, workspace, input }, ctx) => {
			const { handle } = input;
			const held = await ctx.get(Workspace, { workspace });
			const { kind } = await until(held.info, () => true, ctx);
			if (kind !== SessionWorkspace.name)
				throw invalid("args", "Open the chat that should become a bot first");
			const session = workspace as unknown as SessionId;
			const pi = await (await ctx.get(Things, {})).pi({}, ctx);
			const shared = await peerPages(session, ctx);
			const page = (name: (typeof PAGES)[number]) =>
				thingIdFor(pi, DocumentKind, pageKey(thing, START[name].key));
			const bot = { session, about: "", face: "" };
			await (
				await ctx.get(BotStore, {})
			).setBot({ ...bot, name: handle, thing, may: MAY }, ctx);
			await Resident.start(
				thing,
				{
					...bot,
					handle,
					pages: {
						me: shared.identity ?? page("me"),
						people: shared.members ?? page("people"),
						decisions: page("decisions"),
						curious: shared.curious ?? page("curious"),
						workingRules: shared.workingRules ?? page("workingRules"),
					},
					rest: REST,
					rules: "",
					may: MAY,
				},
				ctx,
			);
		},
		made: async ({ thing, workspace, input, by }, ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const ref = await ctx.get(BotKind.contract, { thing, workspace });
			const read = withTicks(ref, "use") ?? withTicks(ref, "configure");
			if (!read) throw invalid("args", "Cannot read the new bot's pages.");
			const pages = await until(read.pages, () => true, ctx);
			for (const page of PAGES) {
				const { key, name, markdown } = START[page];
				if (pages[page] !== thingIdFor(pi, DocumentKind, pageKey(thing, key)))
					continue;
				await makeThing(
					things,
					DocumentKind,
					{
						workspace,
						name,
						input: { markdown },
						by,
						key: pageKey(thing, key),
					},
					ctx,
				);
			}
			for (const { key, name, markdown } of FIRST_SKILLS)
				await makeThing(
					things,
					DocumentKind,
					{
						workspace,
						name,
						input: { markdown },
						by,
						key: pageKey(thing, `skill-${key}`),
					},
					ctx,
				);
			const session = workspace as unknown as SessionId;
			const control = await ctx.get(SessionControl, { session });
			await control.send(
				{
					text: hello(input.handle, input.idea),
					author: { kind: "plugin", plugin: botsPlugin.name, name: "Bots" },
					entry: { kind: Welcome.kind, data: {} },
					requestId: `${botsPlugin.id("hello")}:${thing}`,
					whenBusy: "followUp",
				},
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(BotStore, {})).forgetBot({ thing }, ctx);
		},
		implement: ({ self, thing }) => {
			const resident = Resident.at(self, thing);
			const store = self.get(BotStore, {});
			const wakes = self.get(Wakes, {});
			const runtime = self.registry(ServerRuntime);
			self.onLive(async (ctx) => {
				const { session, pages } = resident.value.value;
				if (!session || pages.workingRules !== NO_PAGE) return;
				let work = ensuringWorkingRules.get(thing);
				if (!work) {
					work = runtime.value.host
						.root(async (root) => {
							const now = resident.value.value;
							if (!now.session || now.pages.workingRules !== NO_PAGE) return;
							const workspace = placeOf(now.session);
							const things = await root.get(Things, {});
							const [state] = await things.archivedOf(
								{ workspaces: [workspace] },
								root,
							);
							if (!state || state.archived) return;
							const shared = await peerPages(now.session, root);
							const docId =
								shared.workingRules ??
								(
									await makeThing(
										things,
										DocumentKind,
										{
											workspace,
											name: START.workingRules.name,
											input: { markdown: START.workingRules.markdown },
											by: { kind: "plugin", plugin: botsPlugin.name },
											key: pageKey(thing, START.workingRules.key),
										},
										root,
									)
								).thing;
							await resident.update(
								(value) =>
									value.pages.workingRules !== NO_PAGE
										? value
										: {
												...value,
												pages: { ...value.pages, workingRules: docId },
											},
								ctx,
							);
						}, ctx)
						.catch((error: unknown) => {
							if (!ctx.abortSignal?.aborted)
								reportError(
									"bots: could not create Working Rules page",
									error,
									ctx,
								);
						})
						.finally(() => {
							ensuringWorkingRules.delete(thing);
						});
					ensuringWorkingRules.set(thing, work);
				}
				await work;
			});
			return {
				handle: () => self.derive([resident.value], ([value]) => value.handle),
				about: () => self.derive([resident.value], () => ""),
				face: () => self.derive([resident.value], ([value]) => value.face),
				pages: () => self.derive([resident.value], ([value]) => value.pages),
				adoptPage: async (args, ctx) => {
					await checkAdoption(args, ctx);
					const key = botPage[args.page];
					return resident.update((value) => {
						if (
							value.session !== args.session ||
							value.pages[key] !== args.expected
						)
							throw invalid(
								"args",
								"The bot's pages changed. Reopen settings.",
							);
						return {
							...value,
							pages: { ...value.pages, [key]: args.replacement },
						};
					}, ctx);
				},
				rest: () => self.derive([resident.value], ([value]) => value.rest),
				introduce: async (change, ctx) => {
					const { session, handle, face, may } = {
						...resident.value.value,
						...change,
					};
					await store.setBot(
						{ session, name: handle, about: "", face, thing, may },
						ctx,
					);
					await resident.update(
						(value) => ({ ...value, ...change, about: "" }),
						ctx,
					);
					return null;
				},
				may: () => self.derive([resident.value], ([value]) => value.may),
				setMay: async (may, ctx) => {
					const { session, handle, face } = resident.value.value;
					await store.setBot(
						{ session, name: handle, about: "", face, thing, may },
						ctx,
					);
					await resident.update((value) => ({ ...value, may }), ctx);
					return null;
				},
				rules: () => self.derive([resident.value], ([value]) => value.rules),
				setRules: async ({ rules }, ctx) => {
					await resident.update((value) => ({ ...value, rules }), ctx);
					return null;
				},
				setRest: async (rest, ctx) => {
					const before = resident.value.value.rest.hours;
					await resident.update((value) => ({ ...value, rest }), ctx);
					const { session } = resident.value.value;
					if (JSON.stringify(before) !== JSON.stringify(rest.hours))
						await wakes.startWith({ bot: session, hours: rest.hours }, ctx);
					await wakes.set(
						{
							bot: session,
							on: rest.wakes,
						},
						ctx,
					);
					return null;
				},
			};
		},
	});
}
