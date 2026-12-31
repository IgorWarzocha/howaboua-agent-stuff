import { RowNote, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { messages } from "../messages.ts";
import { ResidentHome } from "./home.tsx";

export function DiscaShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	return thing === undefined ? (
		<ResidentHome
			workspace={workspace}
			purpose="share"
			match={() => (
				<RowNote data={{ "data-disca-share": "" }}>{t("shareWarning")}</RowNote>
			)}
		/>
	) : null;
}
