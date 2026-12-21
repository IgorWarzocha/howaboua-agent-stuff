import {
	type JsonSchema,
	type SitesClient,
	SitesOperationUnavailable,
} from "./client.ts";
import docs from "./shared/docs.json" with { type: "json" };
import { openSchema } from "./facade.ts";
import {
	operationForTopic,
	operationSchemaNote,
	type ResolvedOperation,
} from "./shared/operations.ts";
export async function documentation(
	input = "index",
	client: Pick<SitesClient, "schema">,
) {
	const requested = input.trim() || "index";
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
							),
							shared: await liveDocumentationSchema(
								client,
								operation.tool,
								operation,
							),
						}
					: await liveDocumentationSchema(client, operation.tool, operation);
		return boundedDocumentation(
			`${guide}\n\n## Current params schema for ${operation.key}\n\n` +
				`${operationSchemaNote(operation)}\n\n\`\`\`json\n${JSON.stringify(schemas, null, 2)}\n\`\`\`\n`,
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
			`Unknown Sites documentation topic. Call sites_documentation({}) to list topics.`,
		);
	}
	return readTopic(topic);
}

async function liveDocumentationSchema(
	client: Pick<SitesClient, "schema">,
	tool: string,
	operation: ResolvedOperation,
) {
	let schema: JsonSchema | undefined;
	try {
		schema = await client.schema(tool);
	} catch (error) {
		if (error instanceof SitesOperationUnavailable) return null;
		throw error;
	}
	if (!schema) return null;
	const projected: JsonSchema = JSON.parse(
		JSON.stringify(schema, (key, value) =>
			(key === "description" || key === "title") && typeof value === "string"
				? undefined
				: value,
		),
	);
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

async function readTopic(topic: string) {
	const guides: Record<string, string> = docs;
	const text = Object.hasOwn(guides, topic) ? guides[topic] : undefined;
	if (text === undefined) throw new Error("Unknown Sites documentation topic");
	return boundedDocumentation(text);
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
