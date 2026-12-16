import { statSync } from "node:fs";
import {
	compile,
	nul,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-schema";
import {
	agentCommsConfigPath,
	readOptionalJsonFile,
	writeAtomicJsonFile,
} from "./client-config.ts";
import {
	BOARD_SUMMARY_REASONING,
	resolveSummaryModel,
} from "./summary-model.ts";

const Settings = obj(
	{
		summary: union([
			nul(),
			obj(
				{
					model: str(),
					reasoning: opt(oneOf(BOARD_SUMMARY_REASONING)),
				},
				{ open: false },
			),
		]),
	},
	{ open: false },
);
export type BoardSettings = Static<typeof Settings>;
const validator = compile(Settings);

let cachedSettings:
	| {
			file: string;
			exists: boolean;
			mtimeMs: number;
			size: number;
			settings: BoardSettings;
	  }
	| undefined;

function cloneSettings(settings: BoardSettings): BoardSettings {
	return {
		summary: settings.summary ? { ...settings.summary } : null,
	};
}

function parseSettings(value: unknown): BoardSettings {
	const result = validator.validate(value);
	if (!result.ok)
		throw new Error(
			'Expected board settings as {"summary":null} or {"summary":{"model":"PROVIDER/MODEL","reasoning":"LEVEL"}}. Reasoning is optional.',
		);
	const { summary } = result.value;
	if (summary) resolveSummaryModel(summary.model, summary.reasoning);
	return result.value;
}

export function readBoardSettings(): BoardSettings {
	const file = agentCommsConfigPath("settings.json");
	try {
		let exists = true;
		let mtimeMs = 0;
		let size = 0;
		try {
			const stat = statSync(file);
			mtimeMs = stat.mtimeMs;
			size = stat.size;
		} catch (error) {
			if (
				error instanceof Error &&
				"code" in error &&
				error.code === "ENOENT"
			) {
				exists = false;
			} else {
				throw error;
			}
		}
		if (
			cachedSettings &&
			cachedSettings.file === file &&
			cachedSettings.exists === exists &&
			cachedSettings.mtimeMs === mtimeMs &&
			cachedSettings.size === size
		)
			return cloneSettings(cachedSettings.settings);
		const raw = exists ? readOptionalJsonFile(file) : undefined;
		const settings = raw === undefined ? { summary: null } : parseSettings(raw);
		cachedSettings = { file, exists, mtimeMs, size, settings };
		return cloneSettings(settings);
	} catch (error) {
		cachedSettings = undefined;
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Cannot read Comms settings at ${file}: ${message}`, {
			cause: error,
		});
	}
}

/** Validate and atomically replace the complete standalone settings document. */
export function writeBoardSettings(value: unknown): BoardSettings {
	const settings = parseSettings(value);
	const file = agentCommsConfigPath("settings.json");
	writeAtomicJsonFile(file, settings);
	try {
		const stat = statSync(file);
		cachedSettings = {
			file,
			exists: true,
			mtimeMs: stat.mtimeMs,
			size: stat.size,
			settings: cloneSettings(settings),
		};
	} catch {
		cachedSettings = undefined;
	}
	return settings;
}
