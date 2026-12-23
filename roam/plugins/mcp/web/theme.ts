// Pi's look as an app gets it: the spec's names for Pi's own tokens.
import type { JsonObject } from "../shared/protocol.ts";

const TOKENS: Readonly<Record<string, string>> = {
	"--color-background-primary": "--semantic-color-background-canvas",
	"--color-background-secondary": "--semantic-color-background-surface",
	"--color-text-primary": "--semantic-color-text-primary",
	"--color-text-secondary": "--semantic-color-text-secondary",
	"--color-text-danger": "--semantic-color-text-negative",
	"--color-border-primary": "--semantic-color-border-secondary",
	"--border-radius-sm": "--semantic-dimension-radius-small",
	"--border-radius-md": "--semantic-dimension-radius-medium",
};

const scheme = () => matchMedia("(prefers-color-scheme: dark)");

export function hostTheme(): JsonObject {
	const root = document.documentElement;
	const set = root.dataset["colorScheme"];
	const computed = getComputedStyle(root);
	const variables = Object.fromEntries(
		Object.entries(TOKENS).flatMap(([name, token]) => {
			const value = computed.getPropertyValue(token).trim();
			return value ? [[name, value]] : [];
		}),
	);
	const dark = set ? set === "dark" : scheme().matches;
	return {
		theme: dark ? "dark" : "light",
		styles: {
			variables: {
				...variables,
				"--font-sans": getComputedStyle(document.body).fontFamily,
			},
		},
	};
}

export function onThemeChange(changed: () => void): () => void {
	const observer = new MutationObserver(changed);
	observer.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["data-color-scheme"],
	});
	const device = scheme();
	device.addEventListener("change", changed);
	return () => {
		observer.disconnect();
		device.removeEventListener("change", changed);
	};
}
