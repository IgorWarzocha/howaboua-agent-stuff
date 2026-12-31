// A skill as its page holds it.
import type { ThingSettingsProps } from "@earendil-works/pi-roam/v1/web";
import type { SkillKind } from "../skills/kind.ts";

export const SKILL_READ = ["details", "files", "versions"] as const;
export type SkillProps = ThingSettingsProps<
	typeof SkillKind,
	typeof SKILL_READ
>;
export type Held = SkillProps["held"];
