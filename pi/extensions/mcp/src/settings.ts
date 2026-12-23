// The extension's own file in Pi's agent directory. Servers and sign-ins stay in Pi's mcp.json.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { isObject } from "./shared/protocol.ts";

/** `open`: apps open in the browser. `link`: `/mcp-apps` opens them. `off`: servers aren't told about apps. */
export type AppsSetting = "open" | "link" | "off";

interface Settings {
	readonly apps: AppsSetting;
	/** Approved skill versions, by server and skill address. */
	readonly approvedSkills: Readonly<Record<string, string>>;
}

const settingsPath = () => join(getAgentDir(), "mcp-extensions.json");

export function readSettings(): Settings {
	let saved: unknown;
	try {
		saved = JSON.parse(readFileSync(settingsPath(), "utf8"));
	} catch {
		// None saved yet, or unreadable: nothing is approved.
	}
	const { apps, approvedSkills } = isObject(saved) ? saved : {};
	return {
		apps: apps === "link" || apps === "off" ? apps : "open",
		approvedSkills: isObject(approvedSkills)
			? Object.fromEntries(
					Object.entries(approvedSkills).flatMap(([skill, version]) =>
						typeof version === "string" ? [[skill, version]] : [],
					),
				)
			: {},
	};
}

function save(settings: Settings): void {
	const path = settingsPath();
	mkdirSync(dirname(path), { recursive: true });
	const draft = `${path}.${process.pid}.tmp`;
	writeFileSync(draft, `${JSON.stringify(settings, null, 2)}\n`, {
		mode: 0o600,
	});
	renameSync(draft, path);
}

export function approveSkill(skill: string, version: string): void {
	const settings = readSettings();
	save({
		...settings,
		approvedSkills: { ...settings.approvedSkills, [skill]: version },
	});
}

export function setApps(apps: AppsSetting): void {
	save({ ...readSettings(), apps });
}
