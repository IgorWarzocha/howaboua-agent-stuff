import {
	IconButton,
	Tooltip,
	type IconButtonProps,
} from "@earendil-works/elanor-react";
import type { ReactNode } from "react";

export function VoiceButton({
	label,
	shortcut,
	children,
	...props
}: IconButtonProps & {
	label: string;
	shortcut?: string | null | undefined;
	children: ReactNode;
}) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						density="default"
						hierarchy="tertiary"
						aria-label={label}
						{...props}
					/>
				}
			>
				{children}
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side="top">
					<Tooltip.Popup>
						{shortcut ? label + " · " + shortcut : label}
					</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

/** Live Voice in lists, beside Roam’s own icons. */
export function VoiceIcon() {
	return <AudioIcon kind="waveform" />;
}

// Match the composer's outline icons. Roam's icon set has no audio controls.
export function AudioIcon({
	kind,
	off = false,
}: {
	kind: "mic" | "speaker" | "waveform" | "resume";
	off?: boolean;
}) {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			{kind === "waveform" && (
				<path d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4" />
			)}
			{kind === "mic" && (
				<>
					<path
						d={
							off
								? "M9 5a3 3 0 0 1 6 0v6M9 10v1a3 3 0 0 0 4 2.83"
								: "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0Z"
						}
					/>
					<path
						d={
							off
								? "M5 11a7 7 0 0 0 11.5 5.36M19 11q0 1-.25 1.85M12 18v3"
								: "M5 11a7 7 0 0 0 14 0M12 18v3"
						}
					/>
				</>
			)}
			{kind === "speaker" && (
				<>
					<path d="M3 9h4l5-4v14l-5-4H3Z" />
					{!off && <path d="M16 9a4.5 4.5 0 0 1 0 6m3-9a8.5 8.5 0 0 1 0 12" />}
				</>
			)}
			{kind === "resume" && <path d="m7 4 12 8-12 8Z" fill="currentColor" />}
			{off && <path d="M3 3l18 18" />}
		</svg>
	);
}
