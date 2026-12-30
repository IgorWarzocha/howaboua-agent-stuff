import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingInterface } from "@earendil-works/pi-roam/v1/server";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

export default defineFacet((host) => {
	thingInterface(host, PluginSettings);
});
