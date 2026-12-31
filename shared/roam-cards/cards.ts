// Shared Layer 1 optional cross-plugin registry tokens for Cards validation & rendering.
// Wire names preserve backwards compatibility with existing `howaboua.feed` installs.
import { plugin } from "@earendil-works/pi-roam/v1";

const feed = plugin("howaboua.feed");

export type CardValidatorService = {
	validate(code: string): string[];
};

export const CardValidator = feed.registry<
	CardValidatorService | undefined,
	CardValidatorService | undefined
>("card-validator", { version: 1 });

export type CardRendererProps = {
	readonly id: string;
	readonly code: string;
	readonly title?: string;
	readonly onSay: (text: string) => void;
	readonly onFailed?: (reason: string) => void;
};

export type CardRendererService = {
	render(props: CardRendererProps): unknown;
};

export const CardRenderer = feed.registry<
	CardRendererService | undefined,
	CardRendererService | undefined
>("card-renderer", { version: 1 });
