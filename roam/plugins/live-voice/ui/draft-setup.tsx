import { IconButton, Popover } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	providerChoices,
	useDraftPreference,
} from "../settings/draft-access.tsx";
import { messages } from "../settings/messages.ts";
import { AudioIcon } from "./icons.tsx";
import styles from "./draft-setup.module.css";

export function DraftSetup(destination: {
	workspace: WorkspaceId;
	thing: ThingId;
}) {
	const { t } = useMessages(messages);
	const { feed, options, selected, set } = useDraftPreference(destination);
	const action = useAction();
	const choices = providerChoices(options, null, t("draftMissing")).filter(
		(item) => item.value !== selected,
	);
	if (!choices.length) return null;
	const label = t("setupDraft");
	return (
		<Popover.Root>
			<Popover.Trigger
				render={<IconButton density="default" hierarchy="tertiary" />}
				aria-label={label}
				title={label}
				className={styles["setup"]}
			>
				<AudioIcon kind="mic" off />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner side="top" sideOffset={6}>
					<Popover.Popup className={styles["choices"]} aria-label={label}>
						<strong>{feed ? t("draftWithFeed") : t("draftPreference")}</strong>
						<span>{feed ? t("draftBillingFeed") : t("draftBilling")}</span>
						{choices.map(({ value, label: name }) => (
							<button
								key={value}
								type="button"
								disabled={action.pending}
								onClick={() => void action.run((ctx) => set(value, ctx))}
							>
								{name}
							</button>
						))}
						{action.error && <ErrorLine text={action.error} />}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
