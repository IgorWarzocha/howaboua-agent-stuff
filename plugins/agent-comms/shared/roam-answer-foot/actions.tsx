// Shared optional Layer 1 composable `AnswerFoot` coordinator isolated per web `host`.
import { contribute } from "@earendil-works/pi-roam/v1";
import {
	Components,
	PageConnection,
	componentOf,
} from "@earendil-works/pi-roam/v1/web";
import {
	AnswerFoot,
	type AnswerFootProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useSyncExternalStore } from "react";

type AnswerFootSlot = "actions" | "meta";

export type AnswerFootItem = {
	readonly id: string;
	readonly slot: AnswerFootSlot;
	readonly order: number;
	readonly render: ComponentType<AnswerFootProps>;
};

type OwnerCallback = (owns: boolean) => void;
type FacetHost = Parameters<typeof contribute>[0];

type Coordinator = {
	readonly composed: ComponentType<AnswerFootProps>;
	readonly subscribe: (listener: () => void) => () => void;
	readonly snapshot: () => readonly AnswerFootItem[];
	add(item: AnswerFootItem, setOwns: OwnerCallback): void;
	remove(id: string): void;
};

const COORDINATOR_KEY = Symbol.for("howaboua.roam.answer-foot.v1");

function createCoordinator(): Coordinator {
	const items = new Map<string, AnswerFootItem>();
	const owners = new Map<string, OwnerCallback>();
	const listeners = new Set<() => void>();
	let cached: readonly AnswerFootItem[] = [];
	let leaderId: string | undefined;

	function notify() {
		cached = [...items.values()].sort(
			(a, b) => a.order - b.order || a.id.localeCompare(b.id),
		);
		for (const listener of listeners) listener();
	}

	function elect() {
		const nextLeader = [...owners.keys()].sort()[0];
		if (nextLeader === leaderId) return;
		const previous = leaderId;
		leaderId = nextLeader;
		if (previous !== undefined) {
			try {
				owners.get(previous)?.(false);
			} catch {
				// Ignore teardown races on closing writables.
			}
		}
		if (nextLeader !== undefined) {
			try {
				owners.get(nextLeader)?.(true);
			} catch {
				// Ignore teardown races on closing writables.
			}
		}
	}

	const subscribe = (listener: () => void) => {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	};
	const snapshot = () => cached;

	const composed: ComponentType<AnswerFootProps> = function ComposedAnswerFoot(
		props,
	) {
		const active = useSyncExternalStore(subscribe, snapshot, snapshot);
		const actions = active.filter((item) => item.slot === "actions");
		const meta = active.filter((item) => item.slot === "meta");
		return (
			<props.BuiltIn
				{...props}
				quoteButton={
					actions.length > 0 ? (
						<>
							{props.quoteButton}
							{actions.map(({ id, render: Render }) => (
								<Render key={id} {...props} />
							))}
						</>
					) : (
						props.quoteButton
					)
				}
				timeNode={
					meta.length > 0 ? (
						<>
							{props.timeNode}
							{meta.map(({ id, render: Render }) => (
								<Render key={id} {...props} />
							))}
						</>
					) : (
						props.timeNode
					)
				}
			/>
		);
	};

	return {
		composed,
		subscribe,
		snapshot,
		add(item, setOwns) {
			items.set(item.id, item);
			owners.set(item.id, setOwns);
			notify();
			elect();
			if (leaderId === item.id) {
				try {
					setOwns(true);
				} catch {
					// Ignore teardown races on closing writables.
				}
			}
		},
		remove(id) {
			items.delete(id);
			owners.delete(id);
			notify();
			elect();
		},
	};
}

function coordinatorFor(host: object): Coordinator {
	const store = globalThis as Record<
		symbol,
		WeakMap<object, Coordinator> | undefined
	>;
	let map = store[COORDINATOR_KEY];
	if (!map) {
		map = new WeakMap<object, Coordinator>();
		store[COORDINATOR_KEY] = map;
	}
	let coordinator = map.get(host);
	if (!coordinator) {
		coordinator = createCoordinator();
		map.set(host, coordinator);
	}
	return coordinator;
}

/**
 * Registers a composable item in Roam's `AnswerFoot` row for `host`.
 * Leadership of the single `{ replaces: true }` `AnswerFoot` contribution is elected
 * deterministically per `host` with zero hardcoded sibling plugin checks.
 */
export function registerAnswerFootItem(
	host: FacetHost,
	item: AnswerFootItem,
): void {
	contribute(host, `${item.id}-answer-foot`, (owner) => {
		// Chord creates a facet wrapper per plugin, but the page's registry
		// watchable is shared by every plugin on this host across reloads.
		const coordinator = coordinatorFor(owner.registry(PageConnection));
		const replacement = [
			componentOf(AnswerFoot, coordinator.composed, { replaces: true }),
		];
		const components = owner.writable<typeof replacement>([]);
		owner.contribute(Components, components);
		owner.open(
			async () => {
				coordinator.add(item, (owns) => {
					components.set(owns ? replacement : []);
				});
				return () => {
					coordinator.remove(item.id);
					components.set([]);
				};
			},
			(dispose) => {
				dispose();
			},
		);
	});
}
