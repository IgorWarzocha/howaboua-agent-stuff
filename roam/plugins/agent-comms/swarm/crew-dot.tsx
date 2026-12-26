import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import type { CrewState } from "./crew.ts";
import css from "./swarm.module.css";

/** An agent's state at a glance: it beats while the agent works. */
export function CrewDot({ state }: { readonly state: CrewState }) {
	const { t } = useMessages(messages);
	return (
		<span className={css["dot"]} data-state={state} title={t(state)}>
			<span className={css["srOnly"]}>{t(state)}</span>
		</span>
	);
}
