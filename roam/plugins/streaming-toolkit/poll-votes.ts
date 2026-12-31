import type { PollStore } from "./poll-store.ts";

type Batch = {
	id: string;
	choices: Map<string, number>;
	ack: PromiseWithResolvers<boolean>;
	timer: ReturnType<typeof setTimeout>;
};

// Share one snapshot, notification and acknowledgement across a burst.
// At close the server refuses any votes not yet committed to this poll.
export class PollVotes {
	private readonly pending = new Map<string, Batch>();
	private readonly store: PollStore;
	constructor(store: PollStore) {
		this.store = store;
	}

	vote(key: string, id: string, person: string, option: number) {
		const poll = this.store.get(key);
		if (
			!poll?.votes ||
			poll.id !== id ||
			!Number.isInteger(option) ||
			option < 0 ||
			option >= poll.options.length
		)
			return false;
		let batch = this.pending.get(key);
		if (batch && batch.id !== id) {
			this.flush(key);
			batch = undefined;
		}
		if (!batch) {
			batch = {
				id,
				choices: new Map(),
				ack: Promise.withResolvers<boolean>(),
				timer: setTimeout(
					() => this.flush(key),
					Math.min(250, Math.max(1, poll.closesAt - Date.now() - 10)),
				),
			};
			this.pending.set(key, batch);
		}
		batch.choices.set(person, option);
		return batch.ack.promise;
	}

	flush(key: string) {
		const batch = this.pending.get(key);
		if (!batch) return;
		this.pending.delete(key);
		clearTimeout(batch.timer);
		try {
			const poll = this.store.get(key);
			if (!poll?.votes || poll.id !== batch.id || poll.closesAt <= Date.now()) {
				batch.ack.resolve(false);
				return;
			}
			const votes = { ...poll.votes };
			const counts = [...poll.counts];
			let changed = false;
			for (const [person, option] of batch.choices) {
				const before = votes[person];
				if (before === option) continue;
				if (before !== undefined) counts[before]!--;
				counts[option]!++;
				votes[person] = option;
				changed = true;
			}
			if (changed) this.store.put(key, { ...poll, counts, votes });
			batch.ack.resolve(true);
		} catch (error) {
			batch.ack.reject(error);
		}
	}

	stop() {
		for (const key of this.pending.keys()) this.flush(key);
	}
}
