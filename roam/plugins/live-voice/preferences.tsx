import { Stack } from "@earendil-works/elanor-react";
import { type FacetSelf } from "@earendil-works/pi-roam/v1";
import {
	MyPreferences,
	readPreferenceValue,
} from "@earendil-works/pi-roam/v1/preferences";
import {
	ChatBubbleIcon,
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import {
	LiveVoicePreference,
	parseVoiceSettings,
	type VoiceSettings,
} from "./settings.ts";
import { VOICE_PROVIDER_LABELS, VOICE_PROVIDERS } from "./shared/settings.ts";
import { messages } from "./settings/messages.ts";
import { OpenAIRows, GrokRows } from "./settings/providers.tsx";
import { GeminiRows } from "./settings/gemini.tsx";

export function registerPreferences(self: FacetSelf) {
	preferenceSection(self, {
		name: "live-voice",
		title: messages.message("title"),
		icon: ChatBubbleIcon,
		component: VoicePreferences,
	});
}

// usePreference returns defaults while loading. A call must not start on a
// different account or share conversation text while the opt-out is unknown.
const current = ["current"] as const;
function useVoicePreference() {
	return useHeld(MyPreferences, { key: LiveVoicePreference.name }, current);
}
function readSettings(hold: ReturnType<typeof useVoicePreference>) {
	if (
		hold.kind !== "ready" ||
		hold.held.data.current.version !== LiveVoicePreference.version
	)
		return;
	return readPreferenceValue(LiveVoicePreference, hold.held.data.current);
}
export function useVoiceSettings(): VoiceSettings | undefined {
	return readSettings(useVoicePreference());
}

function VoicePreferences() {
	const { t } = useMessages(messages);
	const hold = useVoicePreference();
	const settings = readSettings(hold);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	if (hold.kind !== "ready" || !settings)
		return (
			<RowNote>
				{t(hold.kind === "loading" ? "loading" : "unavailable")}
			</RowNote>
		);
	const { held } = hold;
	async function save(value: VoiceSettings) {
		const result = await action.run((ctx) =>
			held.plain.set(
				{
					version: LiveVoicePreference.version,
					value: parseVoiceSettings(value),
				},
				ctx,
			),
		);
		if (result.kind === "failed") return result.error;
		if (result.kind === "busy") return t("saving");
	}
	const { provider, openai, grok, gemini } = settings;
	const pending = action.pending;
	return (
		<div inert={pending}>
			<Stack gap="xxSmall">
				<RowNote>{t("intro")}</RowNote>
				<RowList>
					<PickRow
						label={t("provider")}
						options={VOICE_PROVIDERS.map((value) => ({
							value,
							label: VOICE_PROVIDER_LABELS[value],
						}))}
						value={provider}
						onPick={(value) => void save({ ...settings, provider: value })}
					/>
					<SwitchRow
						label={t("share")}
						description={t("shareNote")}
						checked={settings.shareContext}
						disabled={pending}
						onChange={(shareContext) =>
							void save({ ...settings, shareContext })
						}
					/>
					<PickRow
						label={t("dictationMode")}
						options={[
							{ value: "push", label: t("push") },
							{ value: "toggle", label: t("toggle") },
						]}
						value={settings.dictationMode}
						onPick={(dictationMode) =>
							void save({ ...settings, dictationMode })
						}
					/>
				</RowList>
				<RowHeading>{VOICE_PROVIDER_LABELS[provider]}</RowHeading>
				{provider === "openai" ? (
					<OpenAIRows
						value={openai}
						save={(change) =>
							save({ ...settings, openai: { ...openai, ...change } })
						}
					/>
				) : provider === "grok" ? (
					<GrokRows
						value={grok}
						save={(change) =>
							save({ ...settings, grok: { ...grok, ...change } })
						}
					/>
				) : (
					<GeminiRows
						value={gemini}
						save={(change) =>
							save({ ...settings, gemini: { ...gemini, ...change } })
						}
					/>
				)}
				{action.error && <ErrorLine text={action.error} />}
			</Stack>
		</div>
	);
}
