import { cardsPlugin } from "./plugin.ts";
import { RENDERER_VERSION } from "./shared/card-renderer-version.ts";

export const FRAME = cardsPlugin.route("frame");
/** A new address for every build: browsers keep the old one for good. */
export const RENDERER = cardsPlugin.route(`renderer-${RENDERER_VERSION}`);
