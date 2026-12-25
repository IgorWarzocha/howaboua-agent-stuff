import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { chatgptAccountId } from "./shared/codex-auth/account.ts";
import type { AudiogenAuth } from "./shared/types.ts";

const PROVIDER_RESOLVER_CHANNEL =
	"@howaboua/pi-codex-conversion.provider-resolver/v1";

interface HostedProvider {
	route?: string;
	token?: string;
	accountId?: string;
}

type ProviderResolver = (ctx: ExtensionContext) => Promise<HostedProvider>;

export const PI_AUDIOGEN_LOGIN_MESSAGE =
	"Audiogen requires a ChatGPT Codex OAuth sign-in. Ask the user to run /login openai-codex or connect @howaboua/pi-codex-provider.";

async function resolveHostedProvider(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
): Promise<AudiogenAuth | undefined> {
	let resolver: ProviderResolver | undefined;
	pi.events.emit(PROVIDER_RESOLVER_CHANNEL, {
		use(candidate: ProviderResolver) {
			resolver ??= candidate;
		},
	});
	if (!resolver) return undefined;
	const codexModel =
		ctx.model?.provider === "openai-codex"
			? ctx.model
			: (ctx.modelRegistry
					.getAvailable()
					.find((m) => m.provider === "openai-codex") ??
				ctx.modelRegistry.getAll().find((m) => m.provider === "openai-codex"));
	if (!codexModel) return undefined;
	try {
		const provider = await resolver({ ...ctx, model: codexModel });
		if (
			provider.route === "openai-codex" &&
			typeof provider.token === "string" &&
			provider.token
		) {
			const accountId =
				provider.accountId?.trim() || chatgptAccountId(provider.token);
			if (accountId) return { token: provider.token, accountId };
		}
	} catch {
		return undefined;
	}
	return undefined;
}

export async function getAudiogenAuth(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
): Promise<AudiogenAuth> {
	const hosted = await resolveHostedProvider(pi, ctx);
	if (hosted) return hosted;
	const token = await ctx.modelRegistry.getApiKeyForProvider("openai-codex");
	const accountId = token && chatgptAccountId(token);
	if (!token || !accountId) throw new Error(PI_AUDIOGEN_LOGIN_MESSAGE);
	return { token, accountId };
}
