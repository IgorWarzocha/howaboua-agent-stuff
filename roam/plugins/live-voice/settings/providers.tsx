import {
	PickRow,
	RowList,
	SwitchRow,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { GrokVoiceSection, OpenAIVoiceSection } from "../settings.ts";
import {
	GROK_MODELS,
	GROK_SPEEDS,
	GROK_VOICES,
	OPENAI_VOICE_MODEL_OPTIONS,
	OPENAI_VOICE_CHOICES,
	OPENAI_VOICE_MODELS,
	OPENAI_SPEECH_EAGERNESS_LEVELS,
} from "../shared/settings.ts";
import { EditRow, type SettingsRows } from "./fields.tsx";
import { messages } from "./messages.ts";

export function OpenAIRows({
	value: config,
	save,
}: SettingsRows<OpenAIVoiceSection>) {
	const { t } = useMessages(messages);
	const { kind } = OPENAI_VOICE_MODEL_OPTIONS[config.model];
	const { primary, voices } = OPENAI_VOICE_CHOICES[kind];
	return (
		<RowList>
			<PickRow
				label={t("voiceModel")}
				description={t("modelNote")}
				value={config.model}
				options={OPENAI_VOICE_MODELS.map((value) => ({
					value,
					label: OPENAI_VOICE_MODEL_OPTIONS[value].label,
				}))}
				onPick={(model) => void save({ model })}
			/>
			{kind !== "codex" && (
				<EditRow
					label={t("api")}
					description={t("apiNote")}
					value={config.apiProvider}
					save={async (apiProvider) =>
						apiProvider ? save({ apiProvider }) : t("required")
					}
				/>
			)}
			<PickRow
				key={kind}
				label={t("voice")}
				value={config[primary]}
				options={voices.map((value) => ({
					value,
					label: value.slice(0, 1).toUpperCase() + value.slice(1),
				}))}
				onPick={(voice) => void save({ [primary]: voice })}
			/>
			{kind === "live" && (
				<PickRow
					label={t("eagerness")}
					description={t("eagernessNote")}
					value={config.speechEagerness}
					options={OPENAI_SPEECH_EAGERNESS_LEVELS.map((value) => ({
						value,
						label: t(value),
					}))}
					onPick={(speechEagerness) => void save({ speechEagerness })}
				/>
			)}
			{kind === "codex" && (
				<SwitchRow
					label={t("ack")}
					checked={config.delegationAcknowledgements}
					onChange={(delegationAcknowledgements) =>
						void save({ delegationAcknowledgements })
					}
				/>
			)}
		</RowList>
	);
}

export function GrokRows({
	value: config,
	save,
}: SettingsRows<GrokVoiceSection>) {
	const { t } = useMessages(messages);
	const required =
		(field: "model" | "voice" | "language") => async (text: string) =>
			text ? save({ [field]: text }) : t("required");
	return (
		<RowList>
			<PickRow
				label={t("access")}
				description={t("accessNote")}
				value={config.access}
				options={[
					{ value: "oauth", label: t("oauth") },
					{ value: "api_key", label: t("key") },
				]}
				onPick={(access) => void save({ access })}
			/>
			<EditRow
				label={t("model")}
				value={config.model}
				options={GROK_MODELS}
				save={required("model")}
			/>
			<EditRow
				label={t("voice")}
				value={config.voice}
				options={GROK_VOICES}
				save={required("voice")}
			/>
			<PickRow
				label={t("reasoning")}
				value={config.reasoning}
				options={[
					{ value: "high", label: t("high") },
					{ value: "none", label: t("none") },
				]}
				onPick={(reasoning) => void save({ reasoning })}
			/>
			<EditRow
				label={t("speed")}
				options={GROK_SPEEDS.map(String)}
				value={String(config.speed)}
				save={async (text) => {
					const speed = Number(text);
					return Number.isFinite(speed) && speed > 0
						? save({ speed })
						: t("invalidSpeed");
				}}
			/>
			<EditRow
				label={t("language")}
				description={t("languageNote")}
				value={config.language}
				save={required("language")}
			/>
			<EditRow
				label={t("silence")}
				description={t("silenceNote")}
				value={String(config.silenceSeconds)}
				save={async (text) => {
					const silenceSeconds = Number(text);
					return text &&
						Number.isFinite(silenceSeconds * 1000) &&
						silenceSeconds >= 0
						? save({ silenceSeconds })
						: t("invalidTime");
				}}
			/>
			<SwitchRow
				label={t("resume")}
				description={t("resumeNote")}
				checked={config.autoResume}
				onChange={(autoResume) => void save({ autoResume })}
			/>
			<SwitchRow
				label={t("search")}
				description={t("searchNote")}
				checked={config.webSearch}
				onChange={(webSearch) => void save({ webSearch })}
			/>
		</RowList>
	);
}
