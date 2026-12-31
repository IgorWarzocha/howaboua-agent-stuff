import { Menu, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useState } from "react";

export function useHubMenu(
	run: (action: "expand" | "collapse" | "focus", hub: string | null) => void,
) {
	const popup = usePopup();
	const { onOpenChange } = popup;
	const [opening, setOpening] = useState<{
		hub: string | null;
		anchor: { getBoundingClientRect(): DOMRect };
	}>();
	const open = useCallback(
		(event: MouseEvent | PointerEvent, hub: string | null) => {
			const point = new DOMRect(event.clientX, event.clientY);
			setOpening({ hub, anchor: { getBoundingClientRect: () => point } });
			onOpenChange(true, { event });
		},
		[onOpenChange],
	);

	if (!opening) return { menu: null, open };
	const { hub, anchor } = opening;
	const menu = (
		<Menu.Root
			modal={false}
			popup={popup}
			onOpenChangeComplete={(visible) => {
				if (!visible) setOpening(undefined);
			}}
		>
			<Menu.Portal>
				<Menu.Positioner anchor={anchor} align="start" sideOffset={2}>
					<Menu.Popup aria-label="Graph groups" finalFocus={false}>
						<Menu.Item onClick={() => run("expand", hub)}>Expand all</Menu.Item>
						<Menu.Item onClick={() => run("collapse", hub)}>
							Collapse all
						</Menu.Item>
						{hub !== null && (
							<Menu.Item onClick={() => run("focus", hub)}>
								Focus group
							</Menu.Item>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
	return { menu, open };
}
