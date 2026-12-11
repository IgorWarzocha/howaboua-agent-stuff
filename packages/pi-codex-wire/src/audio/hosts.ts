import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
interface AudioCapableModelLike {
	id?: string | undefined;
	input?: readonly string[] | undefined;
}

const GPT_63_ASTRA_ID = /^gpt-6\.3-astra(?:$|[-@])/i;

export function supportsAudioInput(
	model: AudioCapableModelLike | null | undefined,
): boolean {
	if (!model) return false;
	if (Array.isArray(model.input) && model.input.includes("audio")) return true;
	const leaf = model.id?.split("/").at(-1)?.trim();
	return Boolean(leaf && GPT_63_ASTRA_ID.test(leaf));
}

const TOOL_AUDIO_HOSTS = "pi-codex:tool-audio-hosts:v1";
type AudioHost = (ctx: ExtensionContext) => boolean;
interface AudioHostRequest {
	protocol: 1;
	accept(host: AudioHost): void;
}

export function registerToolAudioHost(
	pi: ExtensionAPI,
	supports: AudioHost,
): () => void {
	return pi.events.on(TOOL_AUDIO_HOSTS, (request) => {
		if (
			request &&
			typeof request === "object" &&
			"protocol" in request &&
			request.protocol === 1 &&
			"accept" in request &&
			typeof request.accept === "function"
		)
			request.accept(supports);
	});
}

// Stock Pi drops tool details. A capable model also needs a provider that projects them.
export function hasToolAudioHost(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
): boolean {
	if (!supportsAudioInput(ctx.model)) return false;
	const hosts: AudioHost[] = [];
	pi.events.emit(TOOL_AUDIO_HOSTS, {
		protocol: 1,
		accept: (host) => hosts.push(host),
	} satisfies AudioHostRequest);
	return hosts.some((supports) => supports(ctx));
}
