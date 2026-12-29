import type { DiscordAdmission } from "../inbox/admission.ts";
import type { DiscordClientHooks } from "./ingress.ts";
import type { DiscordInbox } from "../inbox/inbox.ts";
import type { DiscordManagedThreads } from "../threads/managed-threads.ts";
import { retryDiscordWrite } from "../state/state-write.ts";

/** Route gateway events into the durable inbox and wake the admission owner. */
export function createGatewayIntakeHooks({
	inbox,
	threads,
	admission,
	sessionMessages,
	observing,
	accepting,
	adoptThread,
	onReconnected,
	onPresenceChange,
	name,
	report,
}: {
	inbox: DiscordInbox;
	threads: DiscordManagedThreads;
	admission: DiscordAdmission;
	sessionMessages: boolean;
	observing(): boolean;
	accepting(): boolean;
	adoptThread?:
		| ((
				parentId: string,
				threadId: string,
				triggerMessageId: string,
		  ) => Promise<boolean>)
		| undefined;
	onReconnected?(): void;
	onPresenceChange?(): void;
	name: string;
	report(message: string): void;
}): DiscordClientHooks {
	const intakeOpen = () => observing() && !inbox.paused;
	function heard(channelId: string, at: number) {
		void retryDiscordWrite(() => {
			if (!observing()) return;
			inbox.observe(channelId, Math.min(at, Date.now()));
			if (sessionMessages) admission.pump();
		}).catch(() => report("Could not retain Discord channel activity."));
	}
	return {
		sessionMessages,
		managedThreadParent: (channelId) => threads.parentOf(channelId),
		managedThreadIds: () => threads.threadIds(),
		waitForThreadBinding: () => threads.drain(),
		adoptThread,
		catchUp: inbox,
		intakeOpen,
		chatEnabled: () => accepting() && intakeOpen(),
		heard,
		processing: (channelId, pending) =>
			admission.processing(channelId, pending),
		sweeping: (pending) => admission.sweeping(pending),
		reconnected: () => {
			onReconnected?.();
			admission.pump();
		},
		observeActivity: (event) => {
			if (event.disposition !== "blocked" && event.channelId)
				heard(event.channelId, event.occurredAt);
		},
		enqueue(turn, bookmark) {
			if (!accepting() || !observing()) return "paused";
			const result = inbox.enqueue(turn, sessionMessages, bookmark);
			if (result === "accepted") onPresenceChange?.();
			if (result === "accepted" || (sessionMessages && result === "full"))
				admission.pump();
			if (result === "full")
				report(
					`A Discord ${turn.cause} wake could not be queued: capacity reached.`,
				);
			return result;
		},
		enqueueCatchUp: (turn) =>
			inbox.enqueueCatchUp(turn, sessionMessages, turn.sourceMessageId),
		updatePending: (id, edit) => inbox.edit(id, edit),
		withdrawPending: (id) => inbox.withdraw(id),
		removePending: (id) => inbox.remove(id),
		reacted: (reaction) => inbox.addReaction(reaction),
		unreacted: (...which) => inbox.removeReaction(...which),
		describeStatus: () =>
			`${name} is ${intakeOpen() ? "listening" : "paused"}.`,
		report: (message, level) => {
			if (level !== "info") report(message);
		},
	};
}
