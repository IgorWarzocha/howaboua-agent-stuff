import type { FastModeConfig } from "../../shared/transport/request-policy.ts";
import { isObject, normalizeBoolean } from "./config-values.ts";

function normalizeFastModeValue(
	value: unknown,
	fallback: boolean | "ultrafast",
): boolean | "ultrafast" {
	return value === "ultrafast"
		? value
		: normalizeBoolean(value, fallback === "ultrafast" ? false : fallback);
}

export function normalizeFastMode(value: unknown): FastModeConfig {
	// Booleans applied to every model, including families we do not recognize.
	const fallback =
		typeof value === "boolean" || value === "ultrafast" ? value : false;
	const families = isObject(value) ? value : {};
	return {
		astra: normalizeFastModeValue(families["astra"] ?? fallback, fallback),
		sol: normalizeFastModeValue(families["sol"] ?? fallback, fallback),
		terra: normalizeFastModeValue(families["terra"] ?? fallback, fallback),
		luna: normalizeFastModeValue(families["luna"] ?? fallback, fallback),
		other: normalizeFastModeValue(families["other"] ?? fallback, fallback),
	};
}

export function allModelsFastModeState(
	fast: FastModeConfig,
): "on" | "off" | "ultrafast" | "mixed" {
	const values = Object.values(fast);
	return values.every((value) => value === "ultrafast")
		? "ultrafast"
		: values.every((value) => value === true)
			? "on"
			: values.every((value) => value === false)
				? "off"
				: "mixed";
}
