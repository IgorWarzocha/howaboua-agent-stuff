import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ChoiceRow,
	SwitchRow,
	EditIcon,
	ErrorLine,
	PickRow,
	RowList,
	RowSheet,
	useMessages,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import {
	ModelPicker,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import type { VoiceSettings } from "../settings.ts";
import { VOICE_CONTEXT_REASONING_LEVELS } from "../shared/settings.ts";
import type { SettingsRows } from "./fields.tsx";
import { messages } from "./messages.ts";

export function ContextRows({
	codexDefault,
	workspace,
	readOnly,
	value: {
		model,
		reasoning,
		forwardReasoningSummaries,
		refreshAfterCompaction,
	},
	save,
}: SettingsRows<VoiceSettings["context"]> & {
	workspace: WorkspaceId;
	codexDefault: boolean;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const place = useWorkspace(workspace, ["info"]);
	const offered = useSessionModels(
		place.kind === "ready" ? workspace : undefined,
		place.kind === "ready" &&
			place.held.data.info.kind === SessionWorkspace.name
			? "own"
			: "new",
	);
	const rows = offered.kind === "ready" ? offered.rows : undefined;
	const error =
		place.kind === "failed"
			? place.error
			: place.kind === "unavailable"
				? (place.why ?? t("modelsUnavailable"))
				: offered.kind === "failed"
					? offered.error
					: offered.kind === "unavailable"
						? offered.why
						: undefined;
	const provider =
		typeof model === "object"
			? rows?.find((row) => row.provider === model.provider)
			: undefined;
	const currentLabel = t(codexDefault ? "codexDefault" : "current");
	const label =
		typeof model === "string"
			? model === "current"
				? currentLabel
				: t(model)
			: model.modelId + " (" + (provider?.name ?? model.provider) + ")";
	return (
		<>
			<ValueRow
				label={t("contextModel")}
				description={t("contextNote")}
				value={label}
				{...(!readOnly && { onChoose: () => setOpen(true) })}
			/>
			<PickRow<typeof reasoning>
				presentation="dropdown"
				label={t("contextReasoning")}
				options={VOICE_CONTEXT_REASONING_LEVELS.map((value) => ({
					value,
					label: value,
				}))}
				value={reasoning}
				{...(!readOnly && { onPick: (reasoning) => void save({ reasoning }) })}
			/>
			<SwitchRow
				label={t("speakProgress")}
				description={t("speakProgressNote")}
				checked={forwardReasoningSummaries ?? true}
				disabled={readOnly || model === "off"}
				onChange={(forwardReasoningSummaries) =>
					void save({ forwardReasoningSummaries })
				}
			/>
			<SwitchRow
				label={t("refresh")}
				description={t("refreshNote")}
				checked={refreshAfterCompaction ?? true}
				disabled={readOnly || model === "off"}
				onChange={(refreshAfterCompaction) =>
					void save({ refreshAfterCompaction })
				}
			/>
			{!readOnly && open && (
				<RowSheet
					Icon={EditIcon}
					title={t("contextModel")}
					line={label}
					onClose={() => setOpen(false)}
				>
					{({ close }) => {
						function pick(model: VoiceSettings["context"]["model"]) {
							close();
							void save({ model });
						}
						return (
							<>
								<RowList>
									{(["current", "off"] as const).map((choice) => (
										<ChoiceRow
											key={choice}
											Icon={undefined}
											name={choice === "current" ? currentLabel : t(choice)}
											current={model === choice}
											onChoose={() => pick(choice)}
										/>
									))}
								</RowList>
								{error ? (
									<ErrorLine text={error} />
								) : (
									<RowList>
										{/* The separate reasoning row applies to every model, including Current. */}
										<ModelPicker
											variant="rows"
											models={rows}
											value={null}
											onChange={({ provider, model }) =>
												pick({ provider, modelId: model })
											}
										/>
									</RowList>
								)}
							</>
						);
					}}
				</RowSheet>
			)}
		</>
	);
}
