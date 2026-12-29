import { Button, Field, Stack, TextArea } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowNote,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { defaultPrompt, promptText } from "../prompt.ts";
import type { VoiceSettings } from "../settings.ts";
import type { SettingsRows } from "./fields.tsx";
import { messages } from "./messages.ts";

export function PromptTab({
	value,
	save,
	readOnly,
}: SettingsRows<VoiceSettings>) {
	const { t } = useMessages(messages);
	const saved = value.prompt ?? defaultPrompt;
	const [draft, setDraft] = useState<string>();
	const [error, setError] = useState<string>();
	const text = draft ?? saved.text;
	const outdated = saved.version !== defaultPrompt.version;
	function change(next: string) {
		setDraft(next);
		setError(undefined);
	}
	async function commit() {
		try {
			promptText(text);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : t("required"));
			return;
		}
		const trimmed = text.trim();
		const prompt =
			trimmed === defaultPrompt.text
				? null
				: { text: trimmed, version: defaultPrompt.version };
		const problem = await save({ prompt });
		setError(problem);
		if (!problem) setDraft(undefined);
	}
	return (
		<Stack gap="medium">
			<Field.Root>
				<Field.Label>{t("systemPrompt")}</Field.Label>
				<Field.Description>{t("promptNote")}</Field.Description>
				<TextArea
					value={text}
					rows={20}
					maxLength={40000}
					readOnly={readOnly}
					onValueChange={change}
				/>
			</Field.Root>
			{outdated && <RowNote>{t("outdated")}</RowNote>}
			{error && <ErrorLine text={error} />}
			{!readOnly && (
				<Stack direction="row" gap="small">
					<Button
						hierarchy="secondary"
						disabled={text === defaultPrompt.text}
						onClick={() => change(defaultPrompt.text)}
					>
						{t("restore")}
					</Button>
					<Button
						disabled={!outdated && text === saved.text}
						onClick={() => void commit()}
					>
						{t("save")}
					</Button>
				</Stack>
			)}
		</Stack>
	);
}
