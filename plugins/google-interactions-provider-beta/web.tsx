import { Stack, Tabs } from "@earendil-works/elanor-react";
import {
	agentTool,
	defineFacet,
	type InputOf,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ActionRow,
	BoltIcon,
	ErrorLine,
	type MakeProps,
	PiSettings,
	RefreshIcon,
	RowHeading,
	RowList,
	RowNote,
	thingPage,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useThings,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import {
	ModelsRow,
	PromptCacheSettings,
} from "@earendil-works/pi-roam/v1/web/providers";
import {
	ShareParts,
	type SharePartProps,
} from "@earendil-works/pi-roam/v1/web/things";
import {
	type CardCall,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { GoogleKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { googlePlugin } from "./plugin.ts";
import { UltraSettingsRow } from "./ultra-settings.tsx";
import type { UltraUsage } from "./usage.ts";

function pathArg(call: CardCall): string | undefined {
	if (call.args.kind !== "object") return undefined;
	const value = call.args.value["path"];
	return typeof value === "string" && value.trim() ? value : undefined;
}

const flow = flowOf(GoogleKind);
export default defineFacet((_host, self) => {
	toolCard(self, agentTool(GoogleKind.name, "view-media"), {
		describe: () => ({
			kind: "file",
			verb: messages.message("viewedMedia"),
		}),
		running: () => ({
			kind: "file",
			verb: messages.message("viewingMedia"),
		}),
		file: pathArg,
		description: pathArg,
	});
	self.contribute(PiSettings, [
		{
			slot: "this-pi",
			part: googlePlugin.id("ultra-settings"),
			order: 26,
			component: UltraSettingsRow,
		},
	]);
	thingPage(self, GoogleKind, {
		title: messages.message("kindTitle"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		make: { component: GoogleMake },
		settings: { component: GoogleSettings },
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: googlePlugin.id("share"),
			order: 26,
			component: GoogleShareNote,
		},
		{
			slot: "invite",
			part: googlePlugin.id("invite"),
			order: 26,
			component: GoogleShareNote,
		},
	]);
	self.contribute(Translations, messages.translations);
});

function GoogleShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: GoogleKind });
	if (listed.kind !== "ready") return null;
	const applies =
		thing !== undefined
			? listed.rows.some((row) => row.thing === thing)
			: listed.rows.some((row) => row.available && !row.hidden);
	return applies ? <RowNote>{t("shareWarning")}</RowNote> : null;
}

function GoogleMake({
	onState,
	blocked,
}: MakeProps<InputOf<typeof GoogleKind>>) {
	const { t } = useMessages(messages);
	const [attempt, setAttempt] = useState<AttemptId>();
	useMakeState(
		onState,
		() =>
			attempt === undefined
				? { kind: "missing", line: t("finishSignIn") }
				: { kind: "ready", input: { attempt } },
		[attempt, t],
	);
	return (
		<div inert={blocked}>
			<SignInResume value="started-here">
				<SignInForm
					flow={flow}
					name={t("kindTitle")}
					onDone={setAttempt}
					onUndone={() => setAttempt(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}

type Settings = ThingSettingsProps<typeof GoogleKind>;
function GoogleSettings({ thing, held, readOnly }: Settings) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const info = useWatch(read?.info);
	const models = useWatch(read?.models);
	const cache = useWatch(read?.promptCache);
	const manage = readOnly ? undefined : held.can.manage;
	const signIn = useAction(held);
	if (!info) return null;
	const ultra = info.method === "oauth";
	const general = (
		<Stack gap="small">
			<RowList>
				<ValueRow
					label={t("account")}
					value={ultra ? t("ultra") : t("studio")}
				/>
				<ValueRow
					label={t("status")}
					value={info.status === "signedIn" ? t("signedIn") : t("signInAgain")}
				/>
				{models ? (
					<ModelsRow models={models.rows} providerName={info.providerName} />
				) : null}
				{manage ? (
					<SignInForm
						flow={flow}
						name={info.providerName}
						press="row"
						label={t("signInAgainAction")}
						onDone={(attempt) =>
							void signIn.run((ctx) => manage.signInAgain({ attempt }, ctx))
						}
					/>
				) : null}
			</RowList>
			{signIn.error !== undefined ? <ErrorLine text={signIn.error} /> : null}
			{cache ? (
				<PromptCacheSettings
					promptCache={cache}
					provider={thing}
					set={manage?.setPromptCache}
				/>
			) : null}
		</Stack>
	);
	if (!ultra || info.status !== "signedIn" || readOnly || !held.can.manageUsage)
		return general;
	return (
		<Tabs.Root defaultValue="general">
			<Stack gap="medium">
				<Tabs.List aria-label={t("kindTitle")}>
					<Tabs.Tab value="general">{t("general")}</Tabs.Tab>
					<Tabs.Tab value="usage">{t("usage")}</Tabs.Tab>
					<Tabs.Indicator />
				</Tabs.List>
				<Tabs.Panel value="general" keepMounted>
					{general}
				</Tabs.Panel>
				<Tabs.Panel value="usage">
					<Usage key={thing} held={held} />
				</Tabs.Panel>
			</Stack>
		</Tabs.Root>
	);
}

const percent = new Intl.NumberFormat(undefined, {
	style: "percent",
	maximumFractionDigits: 1,
});
function Usage({ held }: Pick<Settings, "held">) {
	const { t } = useMessages(messages);
	const [usage, setUsage] = useState<UltraUsage>();
	const action = useAction(held);
	const manage = held.can.manageUsage;
	if (!manage) return null;
	return (
		<Stack gap="small">
			<RowList>
				<ActionRow
					label={t("manageUsage")}
					Icon={RefreshIcon}
					disabled={action.pending}
					onChoose={() =>
						void action.run(async (ctx) => {
							setUsage(undefined);
							setUsage(await manage.refreshUsage({}, ctx));
						})
					}
				/>
				{usage ? (
					<ValueRow
						label={t("remaining")}
						value={percent.format(usage.remainingPercentage / 100)}
					/>
				) : null}
				{usage && usage.resetAtMs !== null ? (
					<ValueRow
						label={t("resets")}
						value={new Date(usage.resetAtMs).toLocaleString(undefined, {
							dateStyle: "medium",
							timeStyle: "short",
						})}
					/>
				) : null}
			</RowList>
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
			{usage?.modelUsages.length ? (
				<>
					<RowHeading>{t("used")}</RowHeading>
					<RowList>
						{usage.modelUsages.map(({ modelId, usedPercentage }) => (
							<ValueRow
								key={modelId}
								label={modelId}
								value={percent.format(usedPercentage / 100)}
							/>
						))}
					</RowList>
				</>
			) : null}
		</Stack>
	);
}
