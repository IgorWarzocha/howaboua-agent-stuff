// Shared optional Layer 1 worker registry signalling that a resident agent owns session memory/rollover.
import { plugin } from "@earendil-works/pi-roam/v1";

/** True when a resident agent (e.g. Disca) owns its own memory and rollover on this session. */
export const MemoryOwners = plugin("howaboua.comms").registry<boolean, boolean>(
	"memory-owners",
	{ version: 1 },
);
