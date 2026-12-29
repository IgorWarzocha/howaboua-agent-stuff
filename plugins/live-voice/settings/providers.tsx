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
	readOnly,
	value: config,
	save,
}: SettingsRows<OpenAIVoiceSection>) {
	const { t } = useMessages(messages);
	const { kind } = OPENAI_VOICE_MODEL_OPTIONS[config.model];
	const { primary, voices } = OPENAI_VOICE_CHOICES[kind];
	return (
		<RowList>
			<PickRow<typeof config.model>
				presentation="dropdown"
				label={t("voiceModel")}
				description={t("modelNote")}
				value={config.model}
				options={OPENAI_VOICE_MODELS.map((value) => ({
					value,
					label: OPENAI_VOICE_MODEL_OPTIONS[value].label,
				}))}
				{...(!readOnly && { onPick: (model) => void save({ model }) })}
			/>
			{kind !== "codex" && (
				<EditRow
					readOnly={readOnly}
					label={t("api")}
					description={t("apiNote")}
					value={config.apiProvider}
					save={async (apiProvider) =>
						apiProvider ? save({ apiProvider }) : t("required")
					}
				/>
			)}
			<PickRow<(typeof voices)[number]>
				presentation="dropdown"
				key={kind}
				label={t("voice")}
				value={config[primary]}
				options={voices.map((value) => ({
					value,
					label: value.slice(0, 1).toUpperCase() + value.slice(1),
				}))}
				{...(!readOnly && {
					onPick: (voice) => void save({ [primary]: voice }),
				})}
			/>
			{kind === "live" && (
				<PickRow<typeof config.speechEagerness>
					presentation="dropdown"
					label={t("eagerness")}
					description={t("eagernessNote")}
					value={config.speechEagerness}
					options={OPENAI_SPEECH_EAGERNESS_LEVELS.map((value) => ({
						value,
						label: t(value),
					}))}
					{...(!readOnly && {
						onPick: (speechEagerness) => void save({ speechEagerness }),
					})}
				/>
			)}
			{kind === "codex" && (
				<SwitchRow
					disabled={readOnly}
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
	readOnly,
	value: config,
	save,
}: SettingsRows<GrokVoiceSection>) {
	const { t } = useMessages(messages);
	const required =
		(field: "model" | "voice" | "language") => async (text: string) =>
			text ? save({ [field]: text }) : t("required");
	return (
		<RowList>
			<PickRow<typeof config.access>
				presentation="dropdown"
				label={t("access")}
				description={t("accessNote")}
				value={config.access}
				options={[
					{ value: "oauth", label: t("oauth") },
					{ value: "api_key", label: t("key") },
				]}
				{...(!readOnly && { onPick: (access) => void save({ access }) })}
			/>
			<EditRow
				readOnly={readOnly}
				label={t("model")}
				value={config.model}
				options={GROK_MODELS}
				save={required("model")}
			/>
			<EditRow
				readOnly={readOnly}
				label={t("voice")}
				value={config.voice}
				options={GROK_VOICES}
				save={required("voice")}
			/>
			<PickRow<typeof config.reasoning>
				presentation="dropdown"
				label={t("reasoning")}
				value={config.reasoning}
				options={[
					{ value: "high", label: t("high") },
					{ value: "none", label: t("none") },
				]}
				{...(!readOnly && { onPick: (reasoning) => void save({ reasoning }) })}
			/>
			<EditRow
				readOnly={readOnly}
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
				readOnly={readOnly}
				label={t("language")}
				description={t("languageNote")}
				value={config.language}
				save={required("language")}
			/>
			<EditRow
				readOnly={readOnly}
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
				disabled={readOnly}
				label={t("resume")}
				description={t("resumeNote")}
				checked={config.autoResume}
				onChange={(autoResume) => void save({ autoResume })}
			/>
			<SwitchRow
				disabled={readOnly}
				label={t("search")}
				description={t("searchNote")}
				checked={config.webSearch}
				onChange={(webSearch) => void save({ webSearch })}
			/>
		</RowList>
	);
}
