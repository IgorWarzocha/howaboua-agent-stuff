import type { ElementTarget } from "../cdp/actions/element.ts";
import type { HistoryMove } from "../cdp/actions/page.ts";
import type { ScrollDirection } from "../cdp/actions/scroll.ts";
import type { WaitCondition } from "../cdp/actions/wait.ts";
import type { DialogAnswer } from "../cdp/effects.ts";
import type { SnapshotResponseLength } from "../cdp/snapshot-contract.ts";

export const BROWSER_ACTIONS = [
	"start",
	"tabs",
	"open",
	"show",
	"close",
	"find",
	"click",
	"type",
	"fill",
	"press",
	"hover",
	"scroll",
	"upload",
	"wait",
	"screenshot",
	"html",
	"navigate",
	"evaluate",
	"network",
	"load_all",
	"raw",
	"read_result",
	"discard_result",
	"stop",
] as const;

export type BrowserAction = (typeof BROWSER_ACTIONS)[number];

/** Actions a dialog can interrupt, with how to answer it. */
interface Answering {
	accept_dialog?: DialogAnswer | undefined;
}

export type BrowserOperation =
	| { action: "start" }
	| {
			action: "tabs";
			query?: string | undefined;
			offset: number;
			owned_only?: boolean | undefined;
	  }
	| {
			action: "open";
			ref_id: string;
			lineno: number;
			response_length: SnapshotResponseLength;
	  }
	| { action: "open"; url: string }
	| { action: "show" | "close"; ref_id: string }
	| {
			action: "find";
			ref_id: string;
			pattern: string;
			lineno: number;
			response_length: SnapshotResponseLength;
	  }
	| ({ action: "click"; ref_id: string } & Answering &
			(
				| (ElementTarget & { x?: never; y?: never })
				| { id?: never; selector?: never; x: number; y: number }
			))
	| ({
			action: "type";
			ref_id: string;
			id?: number | undefined;
			text: string;
	  } & Answering)
	| ({ action: "fill"; ref_id: string; value: string | boolean } & Answering &
			ElementTarget)
	| ({ action: "press"; ref_id: string; key: string } & Answering)
	| ({ action: "hover"; ref_id: string } & ElementTarget)
	| ({ action: "scroll"; ref_id: string } & (
			| (ElementTarget & { to?: never })
			| { to: ScrollDirection; id?: never; selector?: never }
	  ))
	| ({ action: "upload"; ref_id: string; files: string[] } & Answering &
			ElementTarget)
	| ({ action: "wait"; ref_id: string; timeout_ms: number } & WaitCondition)
	| {
			action: "screenshot";
			ref_id: string;
			id?: number | undefined;
			selector?: string | undefined;
	  }
	| {
			action: "html";
			ref_id: string;
			id?: number | undefined;
			selector?: string | undefined;
	  }
	| ({ action: "navigate"; ref_id: string } & Answering &
			({ url: string; go?: never } | { go: HistoryMove; url?: never }))
	| ({ action: "evaluate"; ref_id: string; expression: string } & Answering)
	| { action: "network"; ref_id: string }
	| ({
			action: "load_all";
			ref_id: string;
			selector: string;
			interval_ms: number;
	  } & Answering)
	| {
			action: "raw";
			ref_id: string;
			method: string;
			params: Record<string, unknown>;
	  }
	| { action: "read_result"; handle: string; offset: number }
	| { action: "discard_result"; handle: string }
	| { action: "stop"; ref_id?: string | undefined };
