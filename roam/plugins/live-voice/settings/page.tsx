import { Stack, Tabs } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import type { VoiceSettingsKind } from "../contract.ts";
import type { VoiceSettings } from "../settings.ts";
import { VOICE_PROVIDER_LABELS, VOICE_PROVIDERS } from "../shared/settings.ts";
import { ContextRows } from "./context.tsx";
import { PromptTab } from "./prompt.tsx";
import { GeminiRows } from "./gemini.tsx";
import { messages } from "./messages.ts";
import { OpenAIRows, GrokRows } from "./providers.tsx";

export function VoiceSettingsPage({
	held,
	workspace,
	readOnly,
}: ThingSettingsProps<typeof VoiceSettingsKind>) {
	const { t } = useMessages(messages);
	const configure = held.can.configure;
	const settings = useWatch(configure?.settings);
	const action = useAction(held);
	if (!configure || !settings) return null;
	const save = async (change: Partial<VoiceSettings>) => {
		if (readOnly) return t("unavailable");
		const result = await action.run((ctx) =>
			configure.setSettings({ ...settings, ...change }, ctx),
		);
		if (result.kind === "failed") return result.error;
		if (result.kind === "busy") return t("saving");
	};
	const { provider, openai, grok, gemini } = settings;
	return (
		<div inert={action.pending}>
			<Tabs.Root defaultValue="general">
				<Stack gap="medium">
					<Tabs.List aria-label={t("title")}>
						<Tabs.Tab value="general">{t("general")}</Tabs.Tab>
						<Tabs.Tab value="prompt">{t("systemPrompt")}</Tabs.Tab>
						<Tabs.Indicator />
					</Tabs.List>
					<Tabs.Panel value="general" keepMounted>
						<Stack gap="xxSmall">
							<RowNote>{t("intro")}</RowNote>
							<RowList>
								<PickRow<typeof provider>
									label={t("provider")}
									options={VOICE_PROVIDERS.map((value) => ({
										value,
										label: VOICE_PROVIDER_LABELS[value],
									}))}
									value={provider}
									{...(!readOnly && {
										onPick: (provider) => void save({ provider }),
									})}
								/>
								<PickRow<typeof settings.dictationMode>
									label={t("dictationMode")}
									options={[
										{ value: "push", label: t("push") },
										{ value: "toggle", label: t("toggle") },
									]}
									value={settings.dictationMode}
									{...(!readOnly && {
										onPick: (dictationMode) => void save({ dictationMode }),
									})}
								/>
								<ContextRows
									codexDefault={
										provider === "openai" && openai.model !== "api-live-1.1"
									}
									workspace={workspace}
									readOnly={readOnly}
									value={settings.context}
									save={(change) =>
										save({ context: { ...settings.context, ...change } })
									}
								/>
							</RowList>
							<RowHeading>{VOICE_PROVIDER_LABELS[provider]}</RowHeading>
							{provider === "openai" ? (
								<OpenAIRows
									readOnly={readOnly}
									value={openai}
									save={(change) => save({ openai: { ...openai, ...change } })}
								/>
							) : provider === "grok" ? (
								<GrokRows
									readOnly={readOnly}
									value={grok}
									save={(change) => save({ grok: { ...grok, ...change } })}
								/>
							) : (
								<GeminiRows
									readOnly={readOnly}
									value={gemini}
									save={(change) => save({ gemini: { ...gemini, ...change } })}
								/>
							)}
						</Stack>
					</Tabs.Panel>
					<Tabs.Panel value="prompt" keepMounted>
						<PromptTab
							key={provider}
							value={settings}
							save={save}
							readOnly={readOnly}
						/>
					</Tabs.Panel>
					{action.error && <ErrorLine text={action.error} />}
				</Stack>
			</Tabs.Root>
		</div>
	);
}
