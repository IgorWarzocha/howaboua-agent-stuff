import type { JsonValue } from "@earendil-works/pi-roam/v1";

export const jsonResult = (value: Record<string, JsonValue>) => ({
	output: [{ type: "text" as const, text: JSON.stringify(value) }],
	structuredOutput: value,
});
