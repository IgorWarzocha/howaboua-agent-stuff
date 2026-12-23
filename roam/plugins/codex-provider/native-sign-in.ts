import { withTicks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	builtInModelProvider,
	type RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import type { NativeSignIn } from "./contract.ts";
import type { RoamContext } from "./plugin.ts";

const providers = {
	codex: builtInModelProvider("openai-codex"),
	direct: builtInModelProvider("openai"),
};

// Only the requesting session can use a linked sign-in. Never hold it as the
// server, including for background usage checks or reset redemption.
export async function authorizeNative(
	link: NativeSignIn,
	workspace: WorkspaceId,
	ctx: RoamContext,
): Promise<RequestAuth> {
	if (ctx.principal?.kind !== "worker")
		throw new Error("A session must request the linked OpenAI sign-in.");
	const kind = providers[link.mode];
	const ref = await ctx.get(kind.contract, { workspace, thing: link.provider });
	const use = withTicks(ref, "use");
	if (!use)
		throw new Error("Grant this session Use on the linked OpenAI provider.");
	const check = () => {
		const info = ref.info.value;
		if (
			ref.source.value.kind !== "stored" ||
			info.status !== "signedIn" ||
			info.method !== "oauth" ||
			info.providerType !== (link.mode === "codex" ? "openai-codex" : "openai")
		)
			throw new Error("Sign in with ChatGPT on the linked OpenAI provider.");
	};
	check();
	// The built-in rejects unbound authorization for custom configurations.
	const { auth } = await use.authorize({}, ctx);
	check();
	if (
		!auth.apiKey ||
		auth.baseUrl !== undefined ||
		Object.keys(auth.headers ?? {}).length
	)
		throw new Error(
			"Expected a standard OpenAI sign-in without endpoint or header overrides.",
		);
	return { auth: { apiKey: auth.apiKey } };
}
