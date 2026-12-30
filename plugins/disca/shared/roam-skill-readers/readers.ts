// Shared optional worker registry for agents that use skills but never write them.
import { plugin } from "@earendil-works/pi-roam/v1";

/** True when the agent here answers strangers, as Disca does. Skills steer other agents, so it can't write any. */
export const SkillReaders = plugin("howaboua.skills").registry<
	boolean,
	boolean
>("readers", { version: 1 });
