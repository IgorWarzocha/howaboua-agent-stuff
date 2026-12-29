import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ChoiceRow,
	EditIcon,
	ErrorLine,
	RowList,
	RowSheet,
	useAction,
	useMessages,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import {
	ModelPicker,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import type { SuggestionModel } from "./contract.ts";
import { messages } from "./messages.ts";

export function SuggestionModelRow({
	model,
	save,
	workspace,
}: {
	readonly model: SuggestionModel;
	readonly save?: (model: SuggestionModel, ctx: Context) => Promise<unknown>;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const action = useAction();
	const place = useWorkspace(workspace, ["info"]);
	const ready = place.kind === "ready";
	const offered = useSessionModels(
		ready ? workspace : undefined,
		ready && place.held.data.info.kind === SessionWorkspace.name
			? "own"
			: "new",
	);
	const rows = offered.kind === "ready" ? offered.rows : undefined;
	const provider = rows?.find((row) => row.provider === model?.provider);
	const label = model
		? `${model.model}${provider ? ` (${provider.name})` : ""}`
		: t("sessionModel");
	const choose = (next: SuggestionModel, close: () => void) => {
		close();
		void action.run((ctx) => save?.(next, ctx) ?? Promise.resolve());
	};
	return (
		<>
			<RowList>
				<ValueRow
					description={t("modelNote")}
					label={t("model")}
					value={label}
					{...(save ? { onChoose: () => setOpen(true) } : {})}
				/>
			</RowList>
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
			{open ? (
				<RowSheet
					Icon={EditIcon}
					line={label}
					onClose={() => setOpen(false)}
					title={t("model")}
				>
					{({ close }) => (
						<>
							<RowList>
								<ChoiceRow
									current={model === null}
									Icon={undefined}
									name={t("sessionModel")}
									onChoose={() => choose(null, close)}
								/>
							</RowList>
							{offered.kind === "failed" || offered.kind === "unavailable" ? (
								<ErrorLine text={t("modelsUnavailable")} />
							) : (
								<RowList>
									<ModelPicker
										models={rows}
										onChange={({ model: id, provider: from }) =>
											choose({ provider: from, model: id }, close)
										}
										value={null}
										variant="rows"
									/>
								</RowList>
							)}
						</>
					)}
				</RowSheet>
			) : null}
		</>
	);
}
