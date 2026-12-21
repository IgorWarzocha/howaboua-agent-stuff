// Web facet of howaboua.browser: Settings panel, live screencast side pane, and translations.

import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ComputerIcon,
	ErrorLine,
	InputRow,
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
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { BrowserPaneView } from "./browser-pane.tsx";
import {
	BrowserSettingsKind,
	DEFAULT_CDP_URL,
	DEFAULT_SCREENCAST_FPS,
	DEFAULT_TIMEOUT_MS,
} from "./contract.ts";
import { BrowserPane, browserRoute } from "./contract.web.ts";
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
		}),
	]);
	self.contribute(Translations, messages.translations);
});

function useDraft<T>(saved: T) {
	const [baseline, setBaseline] = useState(saved);
	const [draft, setDraft] = useState(saved);
	if (saved !== baseline) {
		setBaseline(saved);
		setDraft(saved);
	}
	return [draft, setDraft] as const;
}

function BrowserSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof BrowserSettingsKind>) {
	const { t } = useMessages(messages);
	const readable = held.can.configure;
	const configure = readOnly ? undefined : readable;
	const enabled = useWatch(readable?.enabled);
	const cdpUrl = useWatch(readable?.cdpUrl);
	const launchCommand = useWatch(readable?.launchCommand);
	const profileDirectory = useWatch(readable?.profileDirectory);
	const headless = useWatch(readable?.headless);
	const timeoutMs = useWatch(readable?.timeoutMs);
	const screencastFps = useWatch(readable?.screencastFps);
	const action = useAction(held);

	const [urlDraft, setUrlDraft] = useDraft(cdpUrl ?? DEFAULT_CDP_URL);
	const [launchDraft, setLaunchDraft] = useDraft(launchCommand ?? "");
	const [profileDraft, setProfileDraft] = useDraft(profileDirectory ?? "");
	const [timeoutDraft, setTimeoutDraft] = useDraft(
		String(timeoutMs ?? DEFAULT_TIMEOUT_MS),
	);
	const [fpsDraft, setFpsDraft] = useDraft(
		String(screencastFps ?? DEFAULT_SCREENCAST_FPS),
	);
	const [localError, setLocalError] = useState<string>();

	if (enabled === undefined || headless === undefined) return null;

	const save = () => {
		if (!configure) return;
		const parsedTimeout = Math.trunc(Number(timeoutDraft));
		if (
			!Number.isFinite(parsedTimeout) ||
			parsedTimeout < 1000 ||
			parsedTimeout > 120_000
		) {
			setLocalError(t("invalidTimeout"));
			return;
		}
		const parsedFps = Math.trunc(Number(fpsDraft));
		if (!Number.isFinite(parsedFps) || parsedFps < 1 || parsedFps > 10) {
			setLocalError(t("invalidFps"));
			return;
		}
		setLocalError(undefined);
		void action.run((ctx) =>
			configure.setConfig(
				{
					cdpUrl: urlDraft.trim() || DEFAULT_CDP_URL,
					launchCommand: launchDraft.trim(),
					profileDirectory: profileDraft.trim(),
					headless,
					timeoutMs: parsedTimeout,
					screencastFps: parsedFps,
				},
				ctx,
			),
		);
	};

	const dirty =
		urlDraft !== (cdpUrl ?? DEFAULT_CDP_URL) ||
		launchDraft !== (launchCommand ?? "") ||
		profileDraft !== (profileDirectory ?? "") ||
		timeoutDraft !== String(timeoutMs ?? DEFAULT_TIMEOUT_MS) ||
		fpsDraft !== String(screencastFps ?? DEFAULT_SCREENCAST_FPS);

	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledLine")}
					label={t("enabled")}
					onChange={
						configure === undefined
							? undefined
							: (next) =>
									void action.run((ctx) =>
										configure.setEnabled({ enabled: next }, ctx),
									)
					}
				/>
				{configure ? (
					<>
						<InputRow
							label={t("cdpUrl")}
							onChange={setUrlDraft}
							onSubmit={save}
							placeholder={DEFAULT_CDP_URL}
							value={urlDraft}
						/>
						<InputRow
							label={t("launchCommand")}
							onChange={setLaunchDraft}
							onSubmit={save}
							placeholder="chromium"
							value={launchDraft}
						/>
						<InputRow
							label={t("profileDirectory")}
							onChange={setProfileDraft}
							onSubmit={save}
							placeholder="Default"
							value={profileDraft}
						/>
					</>
				) : (
					<>
						<ValueRow label={t("cdpUrl")} value={cdpUrl ?? DEFAULT_CDP_URL} />
						<ValueRow label={t("launchCommand")} value={launchCommand || "—"} />
						<ValueRow
							label={t("profileDirectory")}
							value={profileDirectory || "—"}
						/>
					</>
				)}
				<SwitchRow
					checked={headless}
					description={t("headlessLine")}
					label={t("headless")}
					onChange={
						configure === undefined
							? undefined
							: (next) =>
									void action.run((ctx) =>
										configure.setConfig(
											{
												cdpUrl: cdpUrl ?? DEFAULT_CDP_URL,
												screencastFps: screencastFps ?? DEFAULT_SCREENCAST_FPS,
												headless: next,
											},
											ctx,
										),
									)
					}
				/>
				{configure ? (
					<>
						<InputRow
							label={t("timeoutMs")}
							onChange={setTimeoutDraft}
							onSubmit={save}
							placeholder={String(DEFAULT_TIMEOUT_MS)}
							value={timeoutDraft}
						/>
						<InputRow
							label={t("screencastFps")}
							onChange={setFpsDraft}
							onSubmit={save}
							placeholder={String(DEFAULT_SCREENCAST_FPS)}
							value={fpsDraft}
						/>
					</>
				) : (
					<>
						<ValueRow
							label={t("timeoutMs")}
							value={String(timeoutMs ?? DEFAULT_TIMEOUT_MS)}
						/>
						<ValueRow
							label={t("screencastFps")}
							value={String(screencastFps ?? DEFAULT_SCREENCAST_FPS)}
						/>
					</>
				)}
			</RowList>
			{configure && dirty ? (
				<Button density="compact" disabled={action.pending} onClick={save}>
					{t("save")}
				</Button>
			) : null}
			<ErrorLine text={localError ?? action.error} />
		</Stack>
	);
}
