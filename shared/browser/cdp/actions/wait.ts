import { sleep } from "../timing.ts";
import { evaluate } from "../evaluate.ts";
import { listFrames } from "../frames.ts";
import type { CdpConnection } from "../types.ts";
import { errorMessage } from "../types.ts";

export type WaitCondition = (
	| { selector: string }
	| { text: string }
	| { url_includes: string }
) & {
	/** Waits for it to go away instead. */
	gone?: boolean | undefined;
};

const POLL_INTERVAL_MS = 100;
const SUMMARY_LENGTH = 120;
const NAVIGATION_CONTEXT_ERRORS = [
	/(?:^|: )Execution context was destroyed\b/i,
	/(?:^|: )Cannot find context with specified id\b/i,
	/(?:^|: )Cannot find (?:default )?execution context\b/i,
	/(?:^|: )No execution context with given id\b/i,
];

function conditionDetails(condition: WaitCondition): {
	expression: string;
	label: string;
} {
	// Frames from the same site are part of the page to whoever reads it.
	const anywhere = (test: string) =>
		`(function any(document) {
			if (${test}) return true;
			return [...document.querySelectorAll('iframe')].some(frame => {
				try { return !!frame.contentDocument && any(frame.contentDocument); } catch { return false; }
			});
		})(document)`;
	if ("selector" in condition) {
		return {
			expression: anywhere(
				`document.querySelector(${JSON.stringify(condition.selector)})`,
			),
			label: `selector ${summary(condition.selector)}`,
		};
	}
	if ("text" in condition) {
		return {
			expression: anywhere(
				`document.body?.innerText.includes(${JSON.stringify(condition.text)})`,
			),
			label: `text ${summary(condition.text)}`,
		};
	}
	return {
		expression: `location.href.includes(${JSON.stringify(condition.url_includes)})`,
		label: `URL containing ${summary(condition.url_includes)}`,
	};
}

function summary(value: string): string {
	const normalized = value.replace(/\s+/g, " ").trim();
	const bounded =
		normalized.length > SUMMARY_LENGTH
			? `${normalized.slice(0, SUMMARY_LENGTH - 3)}...`
			: normalized;
	return JSON.stringify(bounded);
}

function isNavigationContextError(error: unknown): boolean {
	const message = errorMessage(error);
	return NAVIGATION_CONTEXT_ERRORS.some((pattern) => pattern.test(message));
}

export async function waitForCondition(
	cdp: CdpConnection,
	sessionId: string,
	condition: WaitCondition,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<string> {
	const details = conditionDetails(condition);
	const gone = condition.gone === true;
	const timeoutError = new Error(
		`Timed out after ${timeoutMs}ms waiting for ${details.label}` +
			(gone ? " to go away" : ""),
	);
	const present = async (abort: AbortSignal) => {
		if (await evaluate(cdp, sessionId, details.expression, abort)) return true;
		if ("url_includes" in condition) return false;
		const sessions = new Set(
			(await listFrames(cdp, sessionId, abort)).map((frame) => frame.sessionId),
		);
		sessions.delete(sessionId);
		for (const session of sessions)
			if (
				await evaluate(cdp, session, details.expression, abort).catch(() => {
					// The frame went away while we looked.
					abort.throwIfAborted();
					return false;
				})
			)
				return true;
		return false;
	};
	const deadline = Date.now() + timeoutMs;
	const controller = new AbortController();
	let timedOut = false;
	const abort = () => {
		controller.abort(signal?.reason ?? new Error("Wait aborted"));
	};
	if (signal?.aborted) {
		abort();
	} else {
		signal?.addEventListener("abort", abort, { once: true });
	}
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort(timeoutError);
	}, timeoutMs);

	try {
		while (Date.now() < deadline) {
			try {
				if ((await present(controller.signal)) !== gone)
					return (gone ? "Gone: " : "Found ") + details.label;
			} catch (error) {
				if (controller.signal.aborted) throw controller.signal.reason;
				if (!isNavigationContextError(error)) throw error;
			}

			const remaining = deadline - Date.now();
			if (remaining <= 0) break;
			await sleep(Math.min(POLL_INTERVAL_MS, remaining), controller.signal);
		}
		throw timeoutError;
	} catch (error) {
		if (timedOut) throw timeoutError;
		throw error;
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", abort);
	}
}
