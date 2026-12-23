import type { JsonSchema, SitesClient } from "./client.ts";
import { SitesOperationUnavailable } from "./connector-result.ts";
import {
	operationForTopic,
	operationSchemaNote,
	openSchema,
	type ResolvedOperation,
} from "./operations.ts";

export async function documentation(
	input: string | undefined,
	readTopic: (topic: string) => string | Promise<string>,
	client: Pick<SitesClient, "schema">,
	signal?: AbortSignal,
) {
	const requested = input?.trim() || "index";
	const topic = requested.replace(/^['"]|['"]$/g, "");
	const operation = operationForTopic(topic);
	if (operation) {
		const guide = await readTopic(operation.topic);
		const schemas =
			operation.local === "open"
				? openSchema
				: operation.local === "deploy"
					? {
							private: await liveDocumentationSchema(
								client,
								"deploy_private_site_version",
								operation,
								signal,
							),
							shared: await liveDocumentationSchema(
								client,
								operation.tool,
								operation,
								signal,
							),
						}
					: await liveDocumentationSchema(
							client,
							operation.tool,
							operation,
							signal,
						);
		return boundedDocumentation(
			`${guide}\n\n## Current params schema for ${operation.key}\n\n` +
				`${operationSchemaNote(operation)}\n\n\`\`\`json\n${JSON.stringify(schemas, compactSchema, 2)}\n\`\`\`\n`,
		);
	}
	const known = new Set([
		"index",
		"workflow",
		"site",
		"version",
		"deployment",
		"access",
		"environment",
		"domains",
		"analytics",
		"mcp",
		"building",
		"identity",
		"diagnostics",
		"database",
		"schedules",
	]);
	if (!known.has(topic)) {
		throw new Error(
			"Unknown Sites documentation topic. Call sites_documentation({}) to list topics.",
		);
	}
	return boundedDocumentation(await readTopic(topic));
}

function compactSchema(key: string, value: unknown) {
	return (key === "description" || key === "title") && typeof value === "string"
		? undefined
		: value;
}

async function liveDocumentationSchema(
	client: Pick<SitesClient, "schema">,
	tool: string,
	operation: ResolvedOperation,
	signal?: AbortSignal,
) {
	let schema: JsonSchema | undefined;
	try {
		schema = await client.schema(tool, signal);
	} catch (error) {
		if (error instanceof SitesOperationUnavailable) return null;
		throw error;
	}
	if (!schema) return null;
	const projected = structuredClone(schema);
	const blocked = [
		"publish_on_push",
		...(operation.local === "save" ? ["commit_sha", "archive"] : []),
	];
	for (const key of blocked) delete projected.properties?.[key];
	if (projected.required)
		projected.required = projected.required.filter(
			(key) => !blocked.includes(key),
		);
	return projected;
}

function boundedDocumentation(text: string) {
	const max = 16_000;
	if (Buffer.byteLength(text) <= max) return text;
	const suffix = "\n\n[Documentation truncated; request the narrower topic.]\n";
	const budget = max - Buffer.byteLength(suffix);
	let prefix = Buffer.from(text).subarray(0, budget).toString("utf8");
	while (Buffer.byteLength(prefix) > budget) prefix = prefix.slice(0, -1);
	return `${prefix}${suffix}`;
}
