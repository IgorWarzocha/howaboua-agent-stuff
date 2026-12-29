import {
	arr,
	int,
	lit,
	method,
	obj,
	oneOf,
	opt,
	Session,
	SessionId,
	str,
	union,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { GitHubWatchSettingsId } from "./contract.ts";
import { githubWatchPlugin } from "./plugin.ts";

const revision = { id: str(), version: str() };
export const SnapshotFields = {
	ci: opt(str()),
	headSha: str(),
	conversation: arr(obj(revision)),
	reviewQuota: arr(obj(revision)),
	unresolved: arr(obj({ ...revision, url: str() })),
};

export const Pin = obj({ machine: MachineId, account: str() });
export const TargetSchema = obj({
	repo: str(),
	number: int(),
	url: str(),
	kind: oneOf("pr", "issue", "run"),
});
const Request = obj({
	conversation: ConversationKey,
	host: str(),
	timeoutSeconds: int(),
	settings: GitHubWatchSettingsId,
	thread: str(),
	pin: opt(Pin),
	environment: opt(str()),
});
export type Request = Static<typeof Request>;
export const GitHubReader = githubWatchPlugin.remote("reader", {
	version: 5,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		deliver: method(
			obj({
				input: Request,
				text: str(),
				summary: str(),
				requestId: str(),
				noticeOnly: opt(lit(true)),
			}),
		),
		check: method(
			Request,
			union([
				obj({
					target: TargetSchema,
					pin: Pin,
					snapshot: obj(SnapshotFields),
					terminal: opt(obj({ text: str(), summary: str() })),
				}),
				obj({ retry: lit(true) }),
			]),
		),
	},
});
