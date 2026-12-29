import {
	RowHeading,
	RowList,
	SwitchRow,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { May } from "../contract.ts";
import { messages } from "../messages.ts";

const LABELS = [
	["agents", "mayAgents"],
	["ideas", "mayIdeas"],
	["curious", "mayCurious"],
] as const;

/** On: the bot does it when it finds it useful. Off: it can't. */
export function MaySettings({
	may,
	save,
}: {
	may: May;
	/** Not given: read only. */
	save?: ((may: May) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<RowHeading>{t("may")}</RowHeading>
			<RowList>
				{LABELS.map(([what, label]) => (
					<SwitchRow
						checked={may[what]}
						disabled={!save}
						key={what}
						label={t(label)}
						onChange={(on) => save?.({ ...may, [what]: on })}
					/>
				))}
			</RowList>
		</>
	);
}
