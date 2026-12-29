import {
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import type { OpenAIResponsesKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { DEFAULT_OPENAI_OPTIONS } from "./responses/request.ts";
import { change, UseRecommended } from "./shared/roam-recommended/row.tsx";

/** How to compact stays the person's choice. Only what goes with it is suggested. */
export function RecommendedSettings({
	held,
}: Pick<ThingSettingsProps<typeof OpenAIResponsesKind>, "held">) {
	const { t } = useMessages(messages);
	const edit = held.can.edit;
	const manage = held.can.manageUsage;
	const compaction = useWatch(edit?.options)?.compaction;
	const resets = useWatch(manage?.resets);
	const action = useAction(held);
	const { keep } = DEFAULT_OPENAI_OPTIONS.compaction;
	const keepLess = compaction && compaction.method !== "pi";
	return (
		<UseRecommended
			changes={[
				...(keepLess
					? change(t("compactionKeep"), compaction.keep + "k", keep + "k")
					: []),
				...(resets
					? change(t("autoRedeem"), resets.enabled ? "On" : "Off", "On")
					: []),
			]}
			pending={action.pending}
			apply={() =>
				void action.run(async (ctx) => {
					if (edit && keepLess && compaction.keep !== keep)
						await edit.setCompaction({ ...compaction, keep }, ctx);
					if (manage && resets && !resets.enabled)
						await manage.setResets({ ...resets, enabled: true }, ctx);
				})
			}
		/>
	);
}
