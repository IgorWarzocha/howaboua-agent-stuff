import { routinesPlugin } from "./plugin.ts";

/** Who a routine's messages come from. */
export const author = (name: string) => ({
	kind: "plugin" as const,
	plugin: routinesPlugin.name,
	name: `Routine: ${name}`,
});
