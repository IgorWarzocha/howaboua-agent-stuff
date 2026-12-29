import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import type { ComponentProps, ReactNode } from "react";

type IconButtonProps = ComponentProps<typeof IconButton>;

export function TipIconButton({
	label,
	tooltip,
	children,
	...props
}: Omit<IconButtonProps, "aria-label"> & {
	readonly label: string;
	readonly tooltip?: string;
	readonly children: ReactNode;
}) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton aria-label={label} {...props}>
						{children}
					</IconButton>
				}
			/>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{tooltip ?? label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
