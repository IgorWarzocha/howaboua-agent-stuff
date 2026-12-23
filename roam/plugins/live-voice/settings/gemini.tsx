import {
	ActionRow,
	PickRow,
	RowList,
	SwitchRow,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { GeminiVoiceSection } from "../settings.ts";
import { GEMINI_VOICE_AUDITION_URL } from "../shared/settings.ts";
import { EditRow, type SettingsRows } from "./fields.tsx";
import { messages } from "./messages.ts";

export function GeminiRows({
	readOnly,
	value: config,
	save,
}: SettingsRows<GeminiVoiceSection>) {
	const { t } = useMessages(messages);
	const defaultOption = { value: "", label: t("default") } as const;
	const milliseconds =
		(field: "prefixPaddingMs" | "silenceDurationMs") =>
		async (text: string) => {
			if (!text) return save({ [field]: null });
			const value = Number(text);
			return Number.isInteger(value) && value >= 0 && value <= 2_147_483_647
				? save({ [field]: value })
				: t("invalidMs");
		};
	return (
		<RowList>
			<EditRow
				readOnly={readOnly}
				label={t("voiceId")}
				description={t("voiceNote")}
				value={config.voice}
				display={config.voice || t("default")}
				save={(voice) => save({ voice })}
			/>
			<ActionRow label={t("audition")} href={GEMINI_VOICE_AUDITION_URL} />
			<EditRow
				readOnly={readOnly}
				label={t("languageCode")}
				description={t("languageCodeNote")}
				value={config.languageCode}
				display={config.languageCode || t("default")}
				save={(languageCode) => save({ languageCode })}
			/>
			<SwitchRow
				disabled={readOnly}
				label={t("smart")}
				checked={config.smartDictation}
				onChange={(smartDictation) => void save({ smartDictation })}
			/>
			<SwitchRow
				disabled={readOnly}
				label={t("vocab")}
				description={t("vocabNote")}
				checked={config.customVocabulary}
				onChange={(customVocabulary) => void save({ customVocabulary })}
			/>
			{config.customVocabulary && (
				<EditRow
					readOnly={readOnly}
					label={t("terms")}
					description={t("termsNote")}
					display={t("termsCount", config.vocabulary.length)}
					value={config.vocabulary.join("\n")}
					multiline
					save={async (text) => {
						const vocabulary = [
							...new Set(
								text
									.split("\n")
									.map((term) => term.trim())
									.filter(Boolean),
							),
						];
						return vocabulary.length > 1000
							? t("tooMany")
							: save({ vocabulary });
					}}
				/>
			)}
			<PickRow<typeof config.thinkingLevel>
				presentation="dropdown"
				label={t("thinking")}
				value={config.thinkingLevel}
				options={[
					defaultOption,
					{ value: "MINIMAL", label: t("minimal") },
					{ value: "LOW", label: t("low") },
					{ value: "MEDIUM", label: t("medium") },
					{ value: "HIGH", label: t("high") },
				]}
				{...(!readOnly && {
					onPick: (thinkingLevel) => void save({ thinkingLevel }),
				})}
			/>
			<PickRow<typeof config.activityDetection>
				presentation="dropdown"
				label={t("detection")}
				description={
					config.activityDetection === "manual" ? t("manualNote") : undefined
				}
				value={config.activityDetection}
				options={[
					{ value: "automatic", label: t("automatic") },
					{ value: "manual", label: t("manual") },
				]}
				{...(!readOnly && {
					onPick: (activityDetection) => void save({ activityDetection }),
				})}
			/>
			{config.activityDetection === "automatic" && (
				<>
					<PickRow<typeof config.startOfSpeechSensitivity>
						presentation="dropdown"
						label={t("start")}
						value={config.startOfSpeechSensitivity}
						options={[
							defaultOption,
							{ value: "START_SENSITIVITY_HIGH", label: t("high") },
							{ value: "START_SENSITIVITY_LOW", label: t("low") },
						]}
						{...(!readOnly && {
							onPick: (startOfSpeechSensitivity) =>
								void save({ startOfSpeechSensitivity }),
						})}
					/>
					<PickRow<typeof config.endOfSpeechSensitivity>
						presentation="dropdown"
						label={t("end")}
						value={config.endOfSpeechSensitivity}
						options={[
							defaultOption,
							{ value: "END_SENSITIVITY_HIGH", label: t("high") },
							{ value: "END_SENSITIVITY_LOW", label: t("low") },
						]}
						{...(!readOnly && {
							onPick: (endOfSpeechSensitivity) =>
								void save({ endOfSpeechSensitivity }),
						})}
					/>
					<EditRow
						readOnly={readOnly}
						label={t("padding")}
						value={String(config.prefixPaddingMs ?? "")}
						display={String(config.prefixPaddingMs ?? t("default"))}
						save={milliseconds("prefixPaddingMs")}
					/>
					<EditRow
						readOnly={readOnly}
						label={t("duration")}
						description={t("durationNote")}
						value={String(config.silenceDurationMs ?? "")}
						display={String(config.silenceDurationMs ?? t("default"))}
						save={milliseconds("silenceDurationMs")}
					/>
				</>
			)}
			<PickRow<typeof config.activityHandling>
				presentation="dropdown"
				label={t("interrupt")}
				value={config.activityHandling}
				options={[
					defaultOption,
					{ value: "START_OF_ACTIVITY_INTERRUPTS", label: t("yes") },
					{ value: "NO_INTERRUPTION", label: t("no") },
				]}
				{...(!readOnly && {
					onPick: (activityHandling) => void save({ activityHandling }),
				})}
			/>
			<PickRow<typeof config.turnCoverage>
				presentation="dropdown"
				label={t("coverage")}
				value={config.turnCoverage}
				options={[
					defaultOption,
					{ value: "TURN_INCLUDES_ONLY_ACTIVITY", label: t("activity") },
					{ value: "TURN_INCLUDES_ALL_INPUT", label: t("input") },
					{
						value: "TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO",
						label: t("video"),
					},
				]}
				{...(!readOnly && {
					onPick: (turnCoverage) => void save({ turnCoverage }),
				})}
			/>
		</RowList>
	);
}
