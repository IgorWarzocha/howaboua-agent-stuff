// Who reads along in a chat, as faces in its message box.
import { IconButton, Menu } from "@earendil-works/elanor-react";
import { contribute, type defineFacet } from "@earendil-works/pi-roam/v1";
import {
	type ComposerButtonProps,
	type ComposerPart,
	ComposerParts,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, type ReactNode, useEffect } from "react";
import styles from "./readers.module.css";

type Facet = Parameters<Parameters<typeof defineFacet>[0]>;

/**
 * A place beside Send that is only taken while a chat on the page needs it. A phone fits two there and counts empty ones.
 * Answers the hook that says so.
 */
export function besideSend(
	host: Facet[0],
	part: string,
	component: ComponentType<ComposerButtonProps>,
) {
	const taken: ComposerPart[] = [{ slot: "controls", part, component }];
	const free: ComposerPart[] = [];
	let show: ((parts: ComposerPart[]) => void) | undefined;
	let chats = 0;
	contribute(host, part, (own) => {
		const parts = own.writable<ComposerPart[]>(chats ? taken : free);
		own.contribute(ComposerParts, parts);
		show = (now) => parts.set(now);
	});
	return function useNeeded(needed: boolean) {
		useEffect(() => {
			if (!needed) return;
			if (++chats === 1) show?.(taken);
			return () => {
				if (--chats === 0) show?.(free);
			};
		}, [needed]);
	};
}

export const ReaderAction = ({
	icon,
	label,
	disabled = false,
	onChoose,
}: {
	icon: ReactNode;
	label: string;
	disabled?: boolean;
	onChoose: () => void;
}) => (
	<Menu.Item disabled={disabled} onClick={onChoose}>
		<span className={styles["action"]}>
			{icon}
			{label}
		</span>
	</Menu.Item>
);

/** One of them. What it is doing and what can be done about it is a press away. */
export function Reader({
	face,
	says,
	state,
	children,
}: {
	face: ReactNode;
	says: string;
	state: "reading" | "busy" | "failed";
	/** `ReaderAction`s. */
	children: ReactNode;
}) {
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton aria-label={says} hierarchy="tertiary" title={says} />
				}
			>
				<span className={styles["reader"]} data-state={state}>
					{face}
				</span>
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" side="top">
					<Menu.Popup>
						<Menu.Group>
							<Menu.GroupLabel>{says}</Menu.GroupLabel>
							{children}
						</Menu.Group>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
