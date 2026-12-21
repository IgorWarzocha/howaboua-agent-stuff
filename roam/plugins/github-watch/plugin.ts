// Plugin identity helper for howaboua.github-watch.

import { plugin } from "@earendil-works/pi-roam/v1";

export const githubWatchPlugin = plugin("howaboua.github-watch");

export const WatchNotice = githubWatchPlugin.entry<{ summary: string }>(
	"notice",
);
