import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ChoiceRow,
	EditIcon,
	ErrorLine,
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
import type { SideModel } from "../contract.ts";
import { settingsMessages } from "../messages.ts";

/** The model for threads and dreams, or the one the session uses. */
export function SideModelRow({
	model,
	onPick,
	workspace,
}: {
	readonly model: SideModel;
	readonly onPick?: (model: SideModel) => void;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(settingsMessages);
	const [open, setOpen] = useState(false);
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
		: t("sideModelSame");
	return (
		<>
			<ValueRow
				label={t("sideModel")}
				value={label}
				{...(onPick ? { onChoose: () => setOpen(true) } : {})}
			/>
			{open ? (
				<RowSheet
					Icon={EditIcon}
					line={label}
					onClose={() => setOpen(false)}
					title={t("sideModel")}
				>
					{({ close }) => {
						const choose = (next: SideModel) => {
							close();
							onPick?.(next);
						};
						return (
							<>
								<RowList>
									<ChoiceRow
										current={model === null}
										Icon={undefined}
										name={t("sideModelSame")}
										onChoose={() => choose(null)}
									/>
								</RowList>
								{offered.kind === "failed" || offered.kind === "unavailable" ? (
									<ErrorLine text={t("sideModelsUnavailable")} />
								) : (
									<RowList>
										<ModelPicker
											models={rows}
											onChange={({ model: id, provider: from }) =>
												choose({ provider: from, model: id })
											}
											value={null}
											variant="rows"
										/>
									</RowList>
								)}
							</>
						);
					}}
				</RowSheet>
			) : null}
		</>
	);
}
