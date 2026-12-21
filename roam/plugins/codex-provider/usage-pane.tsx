import { Stack } from "@earendil-works/elanor-react";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	BoltIcon,
	plugin,
	RowHeading,
	RowList,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import {
	sidePart,
	type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { usageReport } from "./usage-report.ts";

export const usagePane = sidePart({
	token: plugin("howaboua.openai-responses").sidePart<undefined>("usage"),
	title: messages.message("usageTitle"),
	icon: BoltIcon,
	component: UsagePane,
});

const dollars = new Intl.NumberFormat(undefined, {
	style: "currency",
	currency: "USD",
	maximumFractionDigits: 6,
});

function UsagePane({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const feed = useHeld(AgentConversation, { session, conversation }, ["view"]);
	if (feed.kind === "failed") return <p>{feed.error}</p>;
	if (feed.kind === "loading") return <p>{t("usageLoading")}</p>;
	if (feed.kind === "unavailable")
		return <p>{feed.why ?? t("usageUnavailable")}</p>;
	const rows = usageReport(feed.held.data.view);
	if (!rows) return <p>{t("usageUnavailable")}</p>;
	if (!rows.length) return <p>{t("usageEmpty")}</p>;
	return (
		<div style={{ overflow: "auto", height: "100%", padding: "1rem" }}>
			<Stack gap="small">
				<p>{t("usageScope")}</p>
				{rows.map((row) => (
					<Stack key={row.model} gap="small">
						<RowHeading>{row.model}</RowHeading>
						<RowList>
							<ValueRow
								label={t("usageTotal")}
								value={row.tokens.toLocaleString()}
							/>
							<ValueRow
								label={t("usageInput")}
								value={row.input.toLocaleString()}
							/>
							<ValueRow
								label={t("usageRead")}
								value={row.cacheRead.toLocaleString()}
							/>
							<ValueRow
								label={t("usageWrite")}
								value={row.cacheWrite.toLocaleString()}
							/>
							<ValueRow
								label={t("usageOutput")}
								value={row.output.toLocaleString()}
							/>
							<ValueRow
								label={t("usageCost")}
								value={row.usd ? dollars.format(row.usd) : t("usageUnpriced")}
							/>
						</RowList>
					</Stack>
				))}
			</Stack>
		</div>
	);
}
