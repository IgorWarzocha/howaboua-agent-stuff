import { SITES_TOOL } from "./contract.ts";
import type {
	ActionClassifier,
	ActionPreset,
	SemanticAction,
} from "./shared/roam-guardian-policy/policy.ts";

export const SITES_ACTION_CATALOG: readonly ActionPreset[] = [
	{
		action: "sites.deploy",
		label: "Sites: deploy / publish",
		targetPlaceholder: "project_id",
	},
	{
		action: "sites.access",
		label: "Sites: change access",
		targetPlaceholder: "project_id",
	},
	{
		action: "sites.env",
		label: "Sites: update environment variables",
		targetPlaceholder: "project_id",
	},
	{
		action: "sites.domain",
		label: "Sites: add or remove custom domain",
		targetPlaceholder: "example.com",
	},
	{
		action: "sites.write",
		label: "Sites: create, update, save, or schedule",
		targetPlaceholder: "project_id",
	},
	{
		action: "sites.*",
		label: "Sites: all mutating actions",
		targetPlaceholder: "project_id",
	},
];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strField(
	record: Readonly<Record<string, unknown>>,
	key: string,
): string | undefined {
	const value = record[key];
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed ? trimmed : undefined;
}

function classifySitesCall(
	args: Readonly<Record<string, unknown>>,
): readonly SemanticAction[] {
	try {
		const resource = strField(args, "resource");
		const action = strField(args, "action");
		if (!resource || !action) return [];

		const params = isRecord(args["params"]) ? args["params"] : {};
		const projectId = strField(params, "project_id");
		const projectDir = strField(params, "project_dir");
		const key = `${resource}.${action}`;

		if (key === "deployment.deploy" || key === "version.publish_private") {
			const target = projectId ?? projectDir ?? "site";
			const visibility =
				key === "version.publish_private"
					? "private"
					: (strField(params, "visibility") ?? "default");
			return [
				{
					action: "sites.deploy",
					target,
					summary: `Sites: deploy ${target} (${visibility})`,
				},
			];
		}

		if (key === "access.update") {
			const target = projectId ?? "site";
			return [
				{
					action: "sites.access",
					target,
					summary: `Sites: change access on ${target}`,
				},
			];
		}

		// Never inspect or include environment variable values in target or summary.
		if (key === "environment.update") {
			const target = projectId ?? "site";
			return [
				{
					action: "sites.env",
					target,
					summary: `Sites: update environment variables on ${target}`,
				},
			];
		}

		if (key === "domain.add" || key === "domain.remove") {
			const domain = strField(params, "domain");
			const target = domain ?? projectId ?? "site";
			return [
				{
					action: "sites.domain",
					target,
					summary: `Sites: ${action} domain ${target}`,
				},
			];
		}

		if (
			key === "site.create" ||
			key === "site.update" ||
			key === "site.slug" ||
			key === "version.save" ||
			key === "schedule.create"
		) {
			const target =
				projectId ??
				strField(params, "slug") ??
				strField(params, "name") ??
				projectDir ??
				"site";
			return [
				{
					action: "sites.write",
					target,
					summary: `Sites: ${key} ${target}`,
				},
			];
		}

		return [];
	} catch {
		return [];
	}
}

export const SITES_GUARDIAN_CLASSIFIER: ActionClassifier = {
	tools: [SITES_TOOL, "sites"],
	classify: (_tool, args) => classifySitesCall(args),
};
