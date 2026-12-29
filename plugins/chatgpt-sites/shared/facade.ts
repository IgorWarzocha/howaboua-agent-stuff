import type { JsonSchema, SitesClient } from "./client.ts";
import { type GitOptions, resolveProjectHost } from "./host.ts";
import {
	acquireHostingLock,
	inspectCleanCommit,
	persistProjectId,
	projectContext,
	readHosting,
	resolveProjectId,
	type ProjectContext,
} from "./local-project.ts";
import {
	facadeError,
	openSchema,
	resolveOperation,
	type ResolvedOperation,
} from "./operations.ts";
import { isRecord } from "./result.ts";
import {
	newCheckoutPath,
	openSource,
	pushCommit,
	requireGitWorktreeEnvironment,
} from "./source-git.ts";

type Connector = Pick<SitesClient, "schema" | "call">;
const sourceCredentialTool = "create_source_repository_write_credential";

export async function call(
	request: unknown,
	client: Connector,
	...[cwd, options]:
		| [string, GitOptions]
		| [undefined, Pick<GitOptions, "signal">]
) {
	const { signal } = options;
	signal?.throwIfAborted();
	if (!isRecord(request)) {
		throw facadeError(
			"invalid_request",
			"sites expects one JSON object",
			"index",
		);
	}
	const operation = resolveOperation(request["resource"], request["action"]);

	const input = request["params"] === undefined ? {} : request["params"];
	if (!isRecord(input)) {
		throw facadeError(
			"invalid_params",
			"params must be an object",
			operation.topic,
		);
	}
	const params = { ...input };
	rejectKeys(
		params,
		["publish_on_push"],
		"publish_on_push is not supported; use explicit save/deploy",
	);

	if (
		cwd === undefined &&
		("project_dir" in params ||
			(operation.local && operation.local !== "deploy"))
	)
		throw new Error(
			"ChatGPT Sites project operations require a session machine / execution environment.",
		);

	if (cwd !== undefined && operation.local === "open") {
		validateAgainstSchema(params, openSchema);
		const host = resolveProjectHost(options);
		await requireGitWorktreeEnvironment(host);
		const projectId = params["project_id"];
		if (typeof projectId !== "string" || !projectId.trim()) {
			throw new Error("site.open requires the selected Site's project_id");
		}
		const destination = await newCheckoutPath(params["project_dir"], cwd, host);
		const credential = await siteSourceCredential(client, projectId, signal);
		return openSource(destination, projectId, credential, {
			...options,
			host,
		});
	}

	const tool = selectBackendTool(operation, params);
	const schema = await client.schema(tool, signal);
	const needsProjectId =
		schema?.properties?.["project_id"] && !params["project_id"];
	if (cwd !== undefined) {
		const project = await projectContext(params["project_dir"], cwd, options);
		delete params["project_dir"];
		signal?.throwIfAborted();
		if (operation.local === "create") {
			validateAgainstSchema(params, schema);
			return createSite(
				project,
				() => client.call(tool, params, signal),
				signal,
			);
		}
		if (operation.local === "save")
			return saveVersion(project, params, tool, schema, client, options);
		if (needsProjectId)
			params["project_id"] = resolveProjectId(
				params,
				await readHosting(project),
			);
	} else if (needsProjectId) {
		throw new Error(
			"Supply project_id outside a session machine / execution environment.",
		);
	}
	if (
		(tool === "list_sites" || tool === "list_site_versions") &&
		params["limit"] === undefined
	)
		params["limit"] = 20;
	validateAgainstSchema(params, schema);
	return selectResult(operation, await client.call(tool, params, signal));
}

async function createSite(
	project: ProjectContext,
	create: () => Promise<unknown>,
	signal?: AbortSignal,
) {
	const release = await acquireHostingLock(project);
	try {
		const manifest = await readHosting(project);
		if (manifest["project_id"]) {
			throw facadeError(
				"site_already_linked",
				".openai/hosting.json already has project_id; reuse that site",
				"site",
			);
		}
		const value = await create();
		const projectId = recordResult(value)?.["id"];
		if (typeof projectId !== "string" || !projectId) {
			throw new Error("Sites created a site but returned no project ID");
		}
		try {
			signal?.throwIfAborted();
			await persistProjectId(project, projectId);
		} catch (error) {
			throw facadeError(
				"manifest_persist_failed",
				`Site was created as ${projectId}, but ${project.manifestPath} could not be updated: ${error instanceof Error ? error.message : String(error)}`,
				"site",
				{ project_id: projectId, manifest_path: project.manifestPath },
			);
		}
		return value;
	} finally {
		await release();
	}
}

async function saveVersion(
	project: ProjectContext,
	params: Record<string, unknown>,
	tool: string,
	schema: JsonSchema | undefined,
	client: Connector,
	options: GitOptions,
) {
	const { signal } = options;
	rejectKeys(
		params,
		["commit_sha", "archive"],
		"Source save derives commit_sha and does not accept archives",
	);
	const manifest = await readHosting(project);
	if (typeof manifest["project_id"] !== "string" || !manifest["project_id"]) {
		throw facadeError(
			"unbound_repository",
			"Source save requires project_id in the repository's .openai/hosting.json",
			"version",
		);
	}
	const projectId = resolveProjectId(params, manifest);
	params["project_id"] = projectId;
	const { root, commitSha } = await inspectCleanCommit(
		project,
		projectId,
		options,
	);
	params["commit_sha"] = commitSha;
	// Reject invalid inputs before a source push. Both save routes share this owner.
	validateAgainstSchema(params, schema);
	const credential = await siteSourceCredential(client, projectId, signal);
	if (recordResult(credential)?.["publish_on_push_accepted"] === true) {
		throw facadeError(
			"automatic_publication_unsupported",
			"Sites returned an auto-publishing credential; source was not pushed",
			"version",
		);
	}
	await pushCommit(root, commitSha, credential, options);
	try {
		return await client.call(tool, params, signal);
	} catch (error) {
		const failure =
			error instanceof Error ? error : new Error("Save outcome unknown.");
		const details = "details" in failure ? failure.details : undefined;
		const saved = isRecord(details) && details["saved_version_id"];
		const status = saved ? "" : " Check version.list before retrying.";
		throw Object.assign(
			new Error(
				"Pushed commit " + commitSha + ". " + failure.message + status,
				{ cause: error },
			),
			{
				details,
				topic: "topic" in failure && failure.topic ? failure.topic : "version",
				termsUrl: "termsUrl" in failure ? failure.termsUrl : undefined,
				code: "code" in failure ? failure.code : "outcome_uncertain",
			},
		);
	}
}

function selectBackendTool(
	operation: ResolvedOperation,
	params: Record<string, unknown>,
) {
	if (operation.local !== "deploy") return operation.tool;
	const visibility = params["visibility"];
	if (visibility !== "private" && visibility !== "shared") {
		throw facadeError(
			"visibility_required",
			'deployment.deploy requires params.visibility as "private" or "shared"',
			"deployment",
		);
	}
	delete params["visibility"];
	return visibility === "private"
		? "deploy_private_site_version"
		: operation.tool;
}

async function siteSourceCredential(
	client: Pick<SitesClient, "call">,
	projectId: string,
	signal?: AbortSignal,
) {
	return unwrapResult(
		await client.call(sourceCredentialTool, { project_id: projectId }, signal),
	);
}

function rejectKeys(
	params: Record<string, unknown>,
	keys: string[],
	message: string,
) {
	if (keys.some((key) => key in params)) throw new Error(message);
}

function validateAgainstSchema(
	params: Record<string, unknown>,
	schema: JsonSchema | undefined,
) {
	const properties = schema?.properties ?? {};
	const unknown = Object.keys(params).filter(
		(key) => !Object.hasOwn(properties, key),
	);
	if (unknown.length > 0) {
		throw new Error(
			`Unknown parameter${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}`,
		);
	}
	const missing = (schema?.required ?? []).filter(
		(key) => params[key] === undefined,
	);
	if (missing.length > 0) {
		throw new Error(
			`Missing required parameter${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
		);
	}
}

function selectResult(operation: ResolvedOperation, value: unknown) {
	if (operation.select !== "access") return value;
	const site = recordResult(value);
	return {
		result: {
			id: site?.["id"],
			title: site?.["title"],
			current_live_url: site?.["current_live_url"],
			access_mode: site?.["access_mode"],
			access_policy: site?.["access_policy"],
			available_access_modes: site?.["available_access_modes"],
		},
	};
}

function unwrapResult(value: unknown): unknown {
	return isRecord(value) ? (value["result"] ?? value) : value;
}
function recordResult(value: unknown): Record<string, unknown> | undefined {
	const result = unwrapResult(value);
	return isRecord(result) ? result : undefined;
}
