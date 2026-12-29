// Roam's look in OpenUI's names. What Roam has no word for keeps OpenUI's own light or dark default.
import type { ThemeProvider } from "@openuidev/intelligent-ui-library";
import type { ComponentProps } from "react";
import type { CardTheme } from "../frame-messages.ts";

type Theme = NonNullable<ComponentProps<typeof ThemeProvider>["lightTheme"]>;

const NAMES = {
	canvas: ["background", "foreground", "popoverBackground"],
	text: ["textNeutralPrimary"],
	muted: ["textNeutralSecondary"],
	link: ["textNeutralLink"],
	danger: ["textDangerPrimary"],
	border: ["borderDefault", "intelligentBorder"],
	strongBorder: ["borderInteractive", "intelligentBorderStrong"],
	accent: ["interactiveAccentDefault"],
	accentHover: ["interactiveAccentHover"],
	onAccent: ["textAccentPrimary"],
} as const;

export function openUiTheme({ colors, font }: CardTheme): Theme {
	const theme: Record<string, string> = {
		fontBody: font,
		fontHeading: font,
		fontLabel: font,
		fontNumbers: font,
	};
	for (const [name, theirs] of Object.entries(NAMES)) {
		const color = colors[name];
		if (color) for (const key of theirs) theme[key] = color;
	}
	return theme;
}
