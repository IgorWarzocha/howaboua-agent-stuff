import {
	type Held,
	useAction,
	useHost,
	useMe,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { OpenAIResponsesKind } from "../contract.ts";
import type { QuotaSummary } from "./contract.ts";

type Manage = Held<typeof OpenAIResponsesKind.contract>["can"]["manageUsage"];
type Snapshot = { quota: QuotaSummary | undefined; next: number };
const interval = 5 * 60_000;

// A visit can end during the read. Roam's useAction keeps the provider held
// until it settles; retain only the promise for the rest of this refresh cycle.
type Entry = { pending: Promise<Snapshot>; expires: number };
const hosts = new WeakMap<object, Map<string, Entry>>();
function sharedRead(
	host: object,
	key: string,
	read: () => Promise<QuotaSummary | undefined>,
) {
	const cache = hosts.get(host) ?? new Map<string, Entry>();
	hosts.set(host, cache);
	const current = cache.get(key);
	if (current && current.expires > Date.now()) return current.pending;
	const pending = read().then((quota) => {
		entry.expires = Date.now() + interval;
		setTimeout(() => {
			if (cache.get(key) === entry) cache.delete(key);
		}, interval);
		return { quota, next: entry.expires };
	});
	const entry: Entry = { pending, expires: Infinity };
	cache.set(key, entry);
	return pending;
}

export function useQuotaUsage(provider: string | undefined, manage: Manage) {
	const host = useHost();
	const me = useMe();
	const signIn = useWatch(manage?.resets)?.signIn;
	const key =
		me?.kind === "person" && provider && signIn
			? JSON.stringify([me.person, provider, signIn])
			: undefined;
	const { overlap } = useAction(manage);
	const [last, setLast] = useState<{
		host: object;
		key: string;
		quota: QuotaSummary | undefined;
	}>();
	useEffect(() => {
		if (!key || !manage) return;
		let closed = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const refresh = () => void load();
		const load = async () => {
			clearTimeout(timer);
			if (closed || document.hidden) return;
			const { quota, next } = await sharedRead(host, key, async () => {
				const result = await overlap((ctx) => manage.refreshUsage({}, ctx));
				return result.kind === "done" ? result.value : undefined;
			});
			if (closed || document.hidden) return;
			clearTimeout(timer);
			setLast({ host, key, quota });
			timer = setTimeout(refresh, Math.max(0, next - Date.now()));
		};
		refresh();
		document.addEventListener("visibilitychange", refresh);
		return () => {
			closed = true;
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [host, key, manage, overlap]);
	return manage && last?.host === host && last.key === key
		? last.quota
		: undefined;
}
