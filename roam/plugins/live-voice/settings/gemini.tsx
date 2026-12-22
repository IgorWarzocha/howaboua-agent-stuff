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
				label={t("voiceId")}
				description={t("voiceNote")}
				value={config.voice}
				display={config.voice || t("default")}
				save={(voice) => save({ voice })}
			/>
			<ActionRow label={t("audition")} href={GEMINI_VOICE_AUDITION_URL} />
			<EditRow
				label={t("languageCode")}
				description={t("languageCodeNote")}
				value={config.languageCode}
				display={config.languageCode || t("default")}
				save={(languageCode) => save({ languageCode })}
			/>
			<SwitchRow
				label={t("smart")}
				checked={config.smartDictation}
				onChange={(smartDictation) => void save({ smartDictation })}
			/>
			<SwitchRow
				label={t("vocab")}
				description={t("vocabNote")}
				checked={config.customVocabulary}
				onChange={(customVocabulary) => void save({ customVocabulary })}
			/>
			{config.customVocabulary && (
				<EditRow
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
			<PickRow
				label={t("thinking")}
				value={config.thinkingLevel}
				options={[
					defaultOption,
					{ value: "MINIMAL", label: t("minimal") },
					{ value: "LOW", label: t("low") },
					{ value: "MEDIUM", label: t("medium") },
					{ value: "HIGH", label: t("high") },
				]}
				onPick={(thinkingLevel) => void save({ thinkingLevel })}
			/>
			<PickRow
				label={t("detection")}
				description={
					config.activityDetection === "manual" ? t("manualNote") : undefined
				}
				value={config.activityDetection}
				options={[
					{ value: "automatic", label: t("automatic") },
					{ value: "manual", label: t("manual") },
				]}
				onPick={(activityDetection) => void save({ activityDetection })}
			/>
			{config.activityDetection === "automatic" && (
				<>
					<PickRow
						label={t("start")}
						value={config.startOfSpeechSensitivity}
						options={[
							defaultOption,
							{ value: "START_SENSITIVITY_HIGH", label: t("high") },
							{ value: "START_SENSITIVITY_LOW", label: t("low") },
						]}
						onPick={(startOfSpeechSensitivity) =>
							void save({ startOfSpeechSensitivity })
						}
					/>
					<PickRow
						label={t("end")}
						value={config.endOfSpeechSensitivity}
						options={[
							defaultOption,
							{ value: "END_SENSITIVITY_HIGH", label: t("high") },
							{ value: "END_SENSITIVITY_LOW", label: t("low") },
						]}
						onPick={(endOfSpeechSensitivity) =>
							void save({ endOfSpeechSensitivity })
						}
					/>
					<EditRow
						label={t("padding")}
						value={String(config.prefixPaddingMs ?? "")}
						display={String(config.prefixPaddingMs ?? t("default"))}
						save={milliseconds("prefixPaddingMs")}
					/>
					<EditRow
						label={t("duration")}
						description={t("durationNote")}
						value={String(config.silenceDurationMs ?? "")}
						display={String(config.silenceDurationMs ?? t("default"))}
						save={milliseconds("silenceDurationMs")}
					/>
				</>
			)}
			<PickRow
				label={t("interrupt")}
				value={config.activityHandling}
				options={[
					defaultOption,
					{ value: "START_OF_ACTIVITY_INTERRUPTS", label: t("yes") },
					{ value: "NO_INTERRUPTION", label: t("no") },
				]}
				onPick={(activityHandling) => void save({ activityHandling })}
			/>
			<PickRow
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
				onPick={(turnCoverage) => void save({ turnCoverage })}
			/>
		</RowList>
	);
}
