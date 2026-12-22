// Web facet of howaboua.browser: Settings panel, live screencast side pane, and translations.

import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ComputerIcon,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import {
	SessionParts,
	type SideCommandsProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { BrowserPaneView, useArrival } from "./pane/browser-pane.tsx";
import { BrowserSettingsKind, DEFAULT_CDP_URL } from "./contract.ts";
import { BrowserPane, browserRoute, type BrowserSpot } from "./contract.web.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, BrowserSettingsKind, {
		title: messages.message("kindTitle"),
		icon: ComputerIcon,
		views: [],
		configuration: true,
		settings: { component: BrowserSettings },
	});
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
