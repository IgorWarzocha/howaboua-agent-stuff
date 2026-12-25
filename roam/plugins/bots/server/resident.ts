// What makes a chat a bot: its settings entry, its pages and the first message in it.
import {
	invalid,
	obj,
	SessionId,
	type Static,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import {
	makeThing,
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
import { botsPlugin, type RoamFacetHost } from "../plugin.ts";
import { FIRST_SKILLS } from "../skills/first.ts";
import { CURIOUS, DECISIONS, hello, ME, PEOPLE } from "../tool-copy.ts";
import { BotStore } from "./store.ts";
import { Wakes } from "./wakes.ts";

const START = {
	me: { name: "Me", markdown: ME },
	people: { name: "People", markdown: PEOPLE },
	decisions: { name: "Decisions", markdown: DECISIONS },
	curious: { name: "Curious", markdown: CURIOUS },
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
	}),
	rest: Rest,
	rules: Rules,
	may: May,
});
const Resident = botsPlugin.thingValue(BotKind, "profile", {
	version: 7,
	// Version 1 had no quiet time, version 2 no rules, version 3 slept until called, versions 4 and 5 had no hours to start with, version 6 wasn't curious and had no switches.
	migrate: (old) => {
		const {
			rest,
			pages,
			rules = "",
			...others
		} = old as Omit<Static<typeof Profile>, "rules"> & { rules?: string };
		const { freshAt, away, prompt, wakes, hours } = { ...REST, ...rest };
		return {
			...others,
			may: others.may ?? MAY,
			pages: { ...pages, curious: pages.curious ?? NO_PAGE },
			rules,
			rest: { freshAt, away, prompt, wakes, hours },
		};
	},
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
		},
		rest: REST,
		rules: "",
		may: MAY,
	},
});

/** The same page after a retry, so none is made twice. */
const pageKey = (thing: string, page: string) =>
	`${botsPlugin.id(page)}:${thing}`;

export function serveResidents(host: RoamFacetHost) {
	thingServer(host, BotKind, {
		values: [Resident],
		making: async ({ thing, workspace, input }, ctx) => {
			const { handle, about = "" } = input;
			const held = await ctx.get(Workspace, { workspace });
			const { kind } = await until(held.info, () => true, ctx);
			if (kind !== SessionWorkspace.name)
				throw invalid("args", "Open the chat that should become a bot first");
			const session = workspace as unknown as SessionId;
			const pi = await (await ctx.get(Things, {})).pi({}, ctx);
			const page = (name: string) =>
				thingIdFor(pi, DocumentKind, pageKey(thing, name));
			const bot = { session, about, face: "" };
			await (
				await ctx.get(BotStore, {})
			).setBot({ ...bot, name: handle, thing, may: MAY }, ctx);
			await Resident.start(
				thing,
				{
					...bot,
					handle,
					pages: {
						me: page("me"),
						people: page("people"),
						decisions: page("decisions"),
						curious: page("curious"),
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
			for (const page of PAGES) {
				const { name, markdown } = START[page];
				await makeThing(
					things,
					DocumentKind,
					{
						workspace,
						name,
						input: { markdown },
						by,
						key: pageKey(thing, page),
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
			return {
				handle: () => self.derive([resident.value], ([value]) => value.handle),
				about: () => self.derive([resident.value], ([value]) => value.about),
				face: () => self.derive([resident.value], ([value]) => value.face),
				pages: () => self.derive([resident.value], ([value]) => value.pages),
				rest: () => self.derive([resident.value], ([value]) => value.rest),
				introduce: async (change, ctx) => {
					const { session, handle, about, face, may } = {
						...resident.value.value,
						...change,
					};
					await store.setBot(
						{ session, name: handle, about, face, thing, may },
						ctx,
					);
					await resident.update((value) => ({ ...value, ...change }), ctx);
					return null;
				},
				may: () => self.derive([resident.value], ([value]) => value.may),
				setMay: async (may, ctx) => {
					const { session, handle, about, face } = resident.value.value;
					await store.setBot(
						{ session, name: handle, about, face, thing, may },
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
