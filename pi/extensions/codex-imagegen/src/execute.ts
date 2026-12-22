import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { saveGeneratedImages } from "./artifacts.js";
import type { ImageGenerationToolOptions } from "./contract.js";
import type { ImagegenOutput } from "./output.js";
import { readImagegenSettings } from "./settings.js";
import { codexLoginDiagnostic } from "./shared/codex-runtime/auth-diagnostics.js";
import { IMAGE_MODEL } from "./shared/image-options.js";
import {
	buildImageRequest,
	type ImagegenArgs,
	MAX_IMAGE_BYTES,
} from "./shared/request.js";
import {
	imageRequestFailure,
	imageArtifactFailure,
	parseImageResponse,
	requireImageData,
} from "./shared/response.js";
import { imagegenUsage, type ImagegenUsage } from "./shared/usage.js";

export async function executeCodexImageGeneration(
	args: ImagegenArgs,
	ctx: ExtensionContext,
	signal: AbortSignal | undefined,
	options: ImageGenerationToolOptions = {},
	turnId?: string,
): Promise<ImagegenOutput & { usage?: ImagegenUsage }> {
	const result = await generateImageArtifacts(
		args,
		ctx,
		signal,
		false,
		options,
		turnId,
	);
	if ("error" in result) throw result.error;
	return {
		...result.details,
		...(result.usage ? { usage: result.usage } : {}),
	};
}

export async function generateImageArtifacts(
	args: ImagegenArgs,
	ctx: ExtensionContext,
	signal: AbortSignal | undefined,
	includeImageContent: boolean,
	options: ImageGenerationToolOptions,
	turnId?: string,
): Promise<
	| (Awaited<ReturnType<typeof saveGeneratedImages>> & {
			usage: ImagegenUsage | undefined;
	  })
	| { error: unknown; usage: ImagegenUsage }
> {
	if (signal?.aborted) throw new Error("imagegen aborted");
	const settings = readImagegenSettings();
	const { readCodexToolRouteConfig, resolveCodexToolModel } =
		await import("./shared/codex-runtime/config.js");
	const routeConfig =
		settings.access === "codex" ? readCodexToolRouteConfig() : undefined;
	const request = await buildImageRequest(
		args,
		routeConfig
			? {
					access: "codex",
					model: resolveCodexToolModel(routeConfig, ctx.model, IMAGE_MODEL),
				}
			: { access: "openai", ...settings.api },
		{
			history: () => ctx.sessionManager.buildSessionProjection().messages,
			async readLocal(value) {
				const path = resolve(ctx.cwd, value);
				const info = await stat(path);
				if (!info.isFile())
					throw new Error("edit image is not a file: " + value);
				if (info.size > MAX_IMAGE_BYTES)
					throw new Error(
						"edit image exceeds " + MAX_IMAGE_BYTES + " bytes: " + value,
					);
				return readFile(path, { signal });
			},
		},
	);
	const { resolveProvider } = await import("./shared/codex-runtime/resolve.js");
	const provider = routeConfig
		? await resolveProvider(ctx, options, routeConfig)
		: undefined;
	const { fetchCodexTool } = await import("./shared/codex-runtime/http.js");
	let headers: Headers;
	if (provider) {
		const { codexToolProviderHeaders } =
			await import("./shared/codex-http/auth.js");
		headers = codexToolProviderHeaders(provider);
	} else {
		const key = await ctx.modelRegistry.getApiKeyForProvider("openai");
		if (!key)
			throw new Error(
				"OpenAI API credentials unavailable. Ask the user to configure the openai provider or choose Codex access in /imagegen.",
			);
		headers = new Headers({
			authorization: "Bearer " + key,
			"content-type": "application/json",
		});
	}
	const endpoint =
		(provider?.baseUrl.replace(/\/+$/, "") ?? "https://api.openai.com/v1") +
		"/images/" +
		request.operation;
	headers.set("accept", "application/json");
	if (turnId && provider) headers.set("x-codex-image-turn-id", turnId);
	const response = await fetchCodexTool(endpoint, {
		authProvider: provider?.authProvider,
		method: "POST",
		headers,
		body: JSON.stringify(request.body),
		...(signal ? { signal } : {}),
	}).catch((error: unknown) => imageRequestFailure(error, signal));
	const parsed = parseImageResponse(
		response,
		settings.access === "openai",
		() =>
			provider?.route === "openai-codex" &&
			provider.authProvider === "openai-codex"
				? codexLoginDiagnostic(true)
				: settings.access === "openai"
					? "OpenAI API access rejected. Ask the user to check their openai credentials and image model access. No Codex request sent."
					: "Image generation access rejected. Ask the user to check configured provider access.",
	);
	const usage = imagegenUsage(
		parsed,
		settings.access === "openai" ? request.body.model : undefined,
	);
	try {
		const artifacts = await saveGeneratedImages(
			ctx.cwd,
			requireImageData(parsed, response),
			request.format,
			includeImageContent,
		);
		return { ...artifacts, usage };
	} catch (error) {
		// A successful remote request can consume tokens even when no artifact is usable.
		const failure = imageArtifactFailure(error);
		if (!usage) throw failure;
		return { error: failure, usage };
	}
}
