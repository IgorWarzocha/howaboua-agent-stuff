// Web facet of howaboua.browser: Settings panel, live screencast side pane, and translations.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	defineFacet,
	type ThingId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ComputerIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	requestForm,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import {
	SessionParts,
	type SideCommandsProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { BrowserPaneView, useArrival } from "./pane/browser-pane.tsx";
import {
	BrowserInputDescription,
	BrowserInputRequestForm,
} from "./pane/input-request.tsx";
import { BrowserShareNote } from "./pane/share.tsx";
import {
	BrowserInputRequest,
	type BrowserSettingsInput,
	BrowserSettingsKind,
	DEFAULT_CDP_URL,
} from "./contract.ts";
import { BrowserPane, browserRoute, type BrowserSpot } from "./contract.web.ts";
import { BROWSER_ACTION_CATALOG } from "./guardian-policy.ts";
import { messages } from "./messages.ts";
import { browserPlugin } from "./plugin.ts";
import { GuardianActionCatalog } from "./shared/roam-guardian-policy/policy.ts";

export default defineFacet((_host, self) => {
	thingPage(self, BrowserSettingsKind, {
		title: messages.message("kindTitle"),
		icon: ComputerIcon,
		views: [],
		configuration: true,
		make: { component: BrowserMake },
		settings: { component: BrowserSettings },
	});
	requestForm(self, BrowserInputRequest, BrowserInputRequestForm, {
		title: messages.message("inputRequestTitle"),
		icon: ComputerIcon,
		description: BrowserInputDescription,
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: browserPlugin.id("share"),
			order: 20,
			component: BrowserShareNote,
		},
		{
			slot: "invite",
			part: browserPlugin.id("invite"),
			order: 20,
			component: BrowserShareNote,
		},
	]);
	self.contribute(SessionParts, [
		sidePart({
			token: BrowserPane,
			title: messages.message("paneTitle"),
			icon: ComputerIcon,
			component: BrowserPaneView,
			route: browserRoute,
			opens: "menu",
			tabs: "one",
			keepMounted: false,
			commands: Arrivals,
		}),
	]);
	self.contribute(GuardianActionCatalog, BROWSER_ACTION_CATALOG);
	self.contribute(Translations, messages.translations);
});

/** Opens the pane beside the chat when an agent comes to the browser. */
const greeted = new Map<string, number>();
function Arrivals({ session, open }: SideCommandsProps<BrowserSpot>) {
	const arrived = useArrival(session);
	useEffect(() => {
		// Someone who closed the pane keeps it closed for the rest of this visit.
		if (!arrived || arrived === greeted.get(session)) return;
		greeted.set(session, arrived);
		open(undefined, { focus: false });
	}, [arrived, session, open]);
	return null;
}

function BrowserSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof BrowserSettingsKind>) {
	const { t } = useMessages(messages);
	const readable = held.can.configure;
	const configure = readOnly ? undefined : readable;
	const enabled = useWatch(readable?.enabled);
	const allowUser = useWatch(readable?.allowUser);
	const saved = {
		cdpUrl: useWatch(readable?.cdpUrl) ?? "",
		launchCommand: useWatch(readable?.launchCommand) ?? "",
		profileDirectory: useWatch(readable?.profileDirectory) ?? "",
	};
	const [draft, setDraft] = useState<Partial<typeof saved>>({});
	const action = useAction(held);
	if (enabled === undefined || allowUser === undefined) return null;
	const save = () => {
		if (!configure) return;
		void action
			.run((ctx) => configure.setConfig(draft, ctx))
			.then(({ kind }) => {
				if (kind === "done") setDraft({});
			});
	};
	const dirty = FIELDS.some(
		({ key }) => draft[key] !== undefined && draft[key] !== saved[key],
	);
	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledLine")}
					label={t("enabled")}
					{...(configure && {
						onChange: (next) =>
							void action.run((ctx) =>
								configure.setEnabled({ enabled: next }, ctx),
							),
					})}
				/>
				<SwitchRow
					checked={allowUser}
					description={t("allowUserLine")}
					label={t("allowUser")}
					{...(configure && {
						onChange: (next) =>
							void action.run((ctx) =>
								configure.setConfig({ allowUser: next }, ctx),
							),
					})}
				/>
			</RowList>
			<RowHeading>{t("yours")}</RowHeading>
			<RowList>
				{FIELDS.map(({ key, line, placeholder }) =>
					configure ? (
						<InputRow
							key={key}
							label={t(key)}
							{...(line && { description: t(line) })}
							onChange={(value) =>
								setDraft((prior) => ({ ...prior, [key]: value }))
							}
							onSubmit={save}
							placeholder={placeholder}
							value={draft[key] ?? saved[key]}
						/>
					) : (
						<ValueRow
							key={key}
							label={t(key)}
							value={saved[key] || t("notSet")}
						/>
					),
				)}
			</RowList>
			{configure && dirty ? (
				<Button density="compact" disabled={action.pending} onClick={save}>
					{t("save")}
				</Button>
			) : null}
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</Stack>
	);
}
const FIELDS = [
	{ key: "cdpUrl", line: "cdpUrlLine", placeholder: DEFAULT_CDP_URL },
	{
		key: "launchCommand",
		line: "launchCommandLine",
		placeholder: "chromium",
	},
	{ key: "profileDirectory", line: undefined, placeholder: "Default" },
] as const;

type MakeFields = {
	readonly enabled: boolean;
	readonly allowUser: boolean;
	readonly cdpUrl: string;
	readonly launchCommand: string;
	readonly profileDirectory: string;
};

const MAKE_DEFAULTS: MakeFields = {
	enabled: true,
	allowUser: true,
	cdpUrl: DEFAULT_CDP_URL,
	launchCommand: "",
	profileDirectory: "",
};

const MAKE_READ = [
	"enabled",
	"allowUser",
	"cdpUrl",
	"launchCommand",
	"profileDirectory",
] as const;

type BrowserMakeProps = MakeProps<BrowserSettingsInput>;

function mergePrefill(
	start: MakeFields,
	prefill?: Partial<BrowserSettingsInput>,
): MakeFields {
	if (!prefill) return start;
	return {
		enabled: prefill.enabled ?? start.enabled,
		allowUser: prefill.allowUser ?? start.allowUser,
		cdpUrl: prefill.cdpUrl ?? start.cdpUrl,
		launchCommand: prefill.launchCommand ?? start.launchCommand,
		profileDirectory: prefill.profileDirectory ?? start.profileDirectory,
	};
}

function BrowserMake({ overrides, ...props }: BrowserMakeProps) {
	return overrides === undefined ? (
		<BrowserMakeForm {...props} start={MAKE_DEFAULTS} />
	) : (
		<BrowserMakeFromThing {...props} thing={overrides} />
	);
}

function BrowserMakeFromThing({
	thing,
	...props
}: BrowserMakeProps & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		BrowserSettingsKind,
		props.workspace,
		thing,
		MAKE_READ,
		(data): MakeFields => ({
			enabled: data.enabled,
			allowUser: data.allowUser,
			cdpUrl: data.cdpUrl,
			launchCommand: data.launchCommand,
			profileDirectory: data.profileDirectory,
		}),
		MAKE_DEFAULTS,
	);
	return start === undefined ? null : (
		<BrowserMakeForm {...props} start={start} />
	);
}

function BrowserMakeForm({
	blocked,
	onState,
	prefill,
	start,
}: BrowserMakeProps & { readonly start: MakeFields }) {
	const { t } = useMessages(messages);
	const [fields, setFields] = useState<MakeFields>(() =>
		mergePrefill(start, prefill),
	);
	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: {
				enabled: fields.enabled,
				allowUser: fields.allowUser,
				cdpUrl: fields.cdpUrl,
				launchCommand: fields.launchCommand,
				profileDirectory: fields.profileDirectory,
			},
		}),
		[fields],
	);
	return (
		<Stack gap="small">
			<RowList>
				<CheckRow
					checked={fields.enabled}
					description={t("enabledLine")}
					label={t("enabled")}
					{...(!blocked && {
						onChange: (enabled: boolean) =>
							setFields((prev) => ({ ...prev, enabled })),
					})}
				/>
				<CheckRow
					checked={fields.allowUser}
					description={t("allowUserLine")}
					label={t("allowUser")}
					{...(!blocked && {
						onChange: (allowUser: boolean) =>
							setFields((prev) => ({ ...prev, allowUser })),
					})}
				/>
			</RowList>
			<RowHeading>{t("yours")}</RowHeading>
			<RowList>
				{FIELDS.map(({ key, line, placeholder }) => (
					<InputRow
						key={key}
						label={t(key)}
						{...(line && { description: t(line) })}
						onChange={(value: string) => {
							if (!blocked) setFields((prev) => ({ ...prev, [key]: value }));
						}}
						placeholder={placeholder}
						value={fields[key]}
					/>
				))}
			</RowList>
		</Stack>
	);
}
