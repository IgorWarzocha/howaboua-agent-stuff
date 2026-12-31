// The fold our plugins' settings share in a place's Settings and in the sidebar. UI Tweaks owns it and gives it its
// name. Without UI Tweaks each stays a row of its own.
import { plugin } from "@earendil-works/pi-roam/v1";

/** For settings that give agents no tools. Those that do implement Roam's `AgentTools` and fold there. */
export const PluginSettings = plugin("howaboua.ui-tweaks").interface(
	"settings",
	{ version: 1, ticks: {} },
);
