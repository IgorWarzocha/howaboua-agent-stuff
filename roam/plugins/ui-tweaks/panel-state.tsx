import { Skeleton } from "@earendil-works/elanor-react";
import {
	type CommandResult,
	ErrorLine,
	NotAvailable,
} from "@earendil-works/pi-roam/v1/web";
import type { NotReady } from "@earendil-works/pi-roam/v1/web/sessions";

export type Submit = (run: () => CommandResult) => void;

export function Pending({ hold }: { hold: NotReady }) {
	switch (hold.kind) {
		case "loading":
			return <Skeleton />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "unavailable":
			return hold.why ? <ErrorLine text={hold.why} /> : <NotAvailable />;
	}
}
