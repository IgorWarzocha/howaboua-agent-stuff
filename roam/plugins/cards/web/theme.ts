// Roam's look, read from the page so that a card follows themes and light or dark.
import type { CardTheme } from "../frame-messages.ts";
import { fontFaces } from "./fonts.ts";

const COLOR = "--semantic-color-";
const TOKENS = {
	canvas: "background-canvas",
	text: "text-primary",
	muted: "text-secondary",
	link: "text-link",
	danger: "text-negative",
	border: "border-secondary",
	strongBorder: "border-primary",
	accent: "background-fill-primary",
	accentHover: "background-fill-primary-hover",
	onAccent: "text-on-primary-fill",
} as const;

const device = () => matchMedia("(prefers-color-scheme: dark)");

export async function cardTheme(): Promise<CardTheme> {
	try {
		return await readTheme();
	} catch {
		// The frame still needs its first show message if the page theme is unavailable.
		return {
			dark: false,
			font: "system-ui",
			faces: "",
			radius: "6px",
			colors: {},
		};
	}
}

async function readTheme(): Promise<CardTheme> {
	const root = document.documentElement;
	const set = root.dataset["colorScheme"];
	const probe = document.createElement("span");
	probe.hidden = true;
	document.body.append(probe);
	const colors: Record<string, string> = {};
	try {
		for (const [name, token] of Object.entries(TOKENS)) {
			// Tokens can point at others. The browser works out the colour.
			probe.style.color = `var(${COLOR}${token})`;
			colors[name] = getComputedStyle(probe).color;
		}
	} finally {
		probe.remove();
	}
	const font = getComputedStyle(document.body).fontFamily;
	return {
		dark: set ? set === "dark" : device().matches,
		font,
		faces: await fontFaces(font),
		radius: getComputedStyle(root).getPropertyValue(
			"--semantic-dimension-radius-medium",
		),
		colors,
	};
}

export function onThemeChange(changed: () => void): () => void {
	const observer = new MutationObserver(changed);
	observer.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["data-color-scheme"],
	});
	const scheme = device();
	scheme.addEventListener("change", changed);
	return () => {
		observer.disconnect();
		scheme.removeEventListener("change", changed);
	};
}
