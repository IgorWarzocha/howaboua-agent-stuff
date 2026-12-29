import { evaluate } from "./evaluate.ts";
import type { ElementRefs } from "./refs.ts";
import { readPage } from "./snapshot.ts";
import { sleep } from "./timing.ts";
import { asRecord, type CdpConnection, errorMessage } from "./types.ts";

/** How to answer a dialog the page opens: accept or not, or what to type into it. */
export type DialogAnswer = boolean | string;

/** What the page did because of an action. */
export type Effects = {
	/** Dialogs the page opened, and how they were answered. */
	dialogs?: string[];
	/** Pages opened in new tabs. */
	new_tabs?: string[];
	url?: string;
	title?: string;
	changes?: string;
};

const MAX_CHANGES = 25;
const MAX_CHANGE_CHARS = 2_500;
const QUIET_MS = 100;
const SETTLE_MS = 800;
const LOAD_MS = 5_000;
const ANSWER_MS = 5_000;

class PageWatch {
	answer: DialogAnswer = false;
	acting = false;
	dialogs: string[] = [];
	tabs: string[] = [];
	navigating = false;
	#waiting: { type: string; message: string } | undefined;
	readonly #cdp: CdpConnection;
	readonly #page: string;

	constructor(cdp: CdpConnection, page: string) {
		this.#cdp = cdp;
		this.#page = page;
		const on = (
			method: string,
			handler: (event: Record<string, unknown>) => void,
		) =>
			cdp.onEvent(method, (params, sessionId) => {
				if (sessionId === page) handler(asRecord(params));
			});
		on("Page.javascriptDialogOpening", ({ type, message }) => {
			this.#waiting = { type: String(type), message: String(message ?? "") };
			// Outside an action the dialog belongs to whoever is using the page.
			if (this.acting) void this.reply().catch(() => undefined);
		});
		on("Page.javascriptDialogClosed", () => {
			this.#waiting = undefined;
		});
		on("Page.windowOpen", ({ url }) => this.tabs.push(String(url ?? "")));
		on("Page.frameStartedNavigating", ({ frameId, navigationType }) => {
			if (!/sameDocument/i.test(String(navigationType))) this.#started(frameId);
		});
		on("Page.frameRequestedNavigation", ({ frameId, disposition }) => {
			if (disposition === "currentTab") this.#started(frameId);
		});
		on("Page.domContentEventFired", () => {
			this.navigating = false;
		});
		// A download or an empty answer leaves the page as it was.
		on("Page.frameStoppedLoading", ({ frameId }) => {
			if (frameId === this.#main) this.navigating = false;
		});
	}

	#main: string | undefined;
	#started(frameId: unknown) {
		if (this.#main === undefined || frameId === this.#main)
			this.navigating = true;
	}

	async begin(
		answer: DialogAnswer,
		earlier: readonly string[],
		signal?: AbortSignal,
	) {
		this.dialogs = [...earlier];
		this.tabs = [];
		this.navigating = false;
		this.acting = true;
		// The answer is for this action. A dialog from before gets the safe one.
		this.answer = false;
		await this.reply();
		this.answer = answer;
		// A dialog nobody listened for blocks the page for good.
		const enabled = this.#cdp.send("Page.enable", {}, this.#page, signal);
		enabled.catch(() => undefined);
		const answered = await Promise.race([
			enabled.then(() => true),
			sleep(ANSWER_MS, signal).then(() => false),
		]);
		if (!answered)
			throw new Error(
				"The tab isn't answering. It may be showing a dialog: ask the user to answer it, or close the tab and open it again",
			);
		if (this.#main === undefined) {
			const { frameTree } = asRecord(
				await this.#cdp.send("Page.getFrameTree", {}, this.#page, signal),
			);
			this.#main = String(asRecord(asRecord(frameTree)["frame"])["id"]);
		}
	}

	async reply() {
		const dialog = this.#waiting;
		if (!dialog) return;
		this.#waiting = undefined;
		const accept = this.answer !== false || dialog.type === "alert";
		this.dialogs.push(describeDialog(dialog, accept));
		// The page stays, so nothing will load.
		if (dialog.type === "beforeunload" && !accept) this.navigating = false;
		await this.#cdp.send(
			"Page.handleJavaScriptDialog",
			{
				accept,
				...(typeof this.answer === "string" && { promptText: this.answer }),
			},
			this.#page,
		);
	}
}

/** Tells the agent what a dialog said and how it was answered. */
export function describeDialog(
	{ type, message }: { type: string; message: string },
	accept: boolean,
): string {
	return (
		(type === "beforeunload"
			? "leave page without saving?: "
			: `${type} ${JSON.stringify(message.slice(0, 500))}: `) +
		(type === "alert"
			? "closed"
			: accept
				? "accepted"
				: "dismissed. To accept it, repeat the action with accept_dialog")
	);
}

const watches = new WeakMap<CdpConnection, Map<string, PageWatch>>();
function watchOf(cdp: CdpConnection, page: string) {
	let pages = watches.get(cdp);
	if (!pages) watches.set(cdp, (pages = new Map()));
	let watch = pages.get(page);
	if (!watch) pages.set(page, (watch = new PageWatch(cdp, page)));
	return watch;
}

/** Runs while the page's dialogs are answered, so none can block it. */
export async function withDialogs<T>(
	cdp: CdpConnection,
	page: string,
	answer: DialogAnswer,
	action: () => Promise<T>,
	signal?: AbortSignal,
	/** Dialogs already answered on the way here. */
	earlier: readonly string[] = [],
): Promise<T> {
	const watch = watchOf(cdp, page);
	try {
		await watch.begin(answer, earlier, signal);
		return await action();
	} catch (error) {
		signal?.throwIfAborted();
		if (!watch.dialogs.length) throw error;
		throw new Error(
			errorMessage(error) + ". The page showed: " + watch.dialogs.join("; "),
			{ cause: error },
		);
	} finally {
		watch.acting = false;
	}
}

/** Dialogs answered since the action began. */
export function answeredDialogs(cdp: CdpConnection, page: string): Effects {
	const { dialogs } = watchOf(cdp, page);
	return dialogs.length ? { dialogs } : {};
}

async function settle(
	cdp: CdpConnection,
	page: string,
	watch: PageWatch,
	signal?: AbortSignal,
) {
	// Timers in a background tab run late, so the limit is ours.
	const enough = new AbortController();
	const quiet = evaluate(
		cdp,
		page,
		`new Promise(done => {
			let timer = setTimeout(done, ${QUIET_MS});
			new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, ${QUIET_MS}); })
				.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
		})`,
		signal ? AbortSignal.any([signal, enough.signal]) : enough.signal,
	).catch(() => undefined);
	try {
		await Promise.race([quiet, sleep(SETTLE_MS, signal)]);
	} finally {
		enough.abort();
	}
	const deadline = Date.now() + LOAD_MS;
	while (watch.navigating && Date.now() < deadline) await sleep(50, signal);
}

/** Lines that weren't on the page before, in order. */
function newLines(before: readonly string[], after: readonly string[]) {
	const known = new Map<string, number>();
	for (const line of before) known.set(line, (known.get(line) ?? 0) + 1);
	return after.filter((line) => {
		const left = known.get(line) ?? 0;
		if (left) known.set(line, left - 1);
		return !left;
	});
}

/** Waits for the page to react and says how, so the agent needn't read it again. */
export async function effectsOf(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	from: string | undefined,
	signal?: AbortSignal,
): Promise<Effects> {
	const watch = watchOf(cdp, page);
	await settle(cdp, page, watch, signal);
	const before = refs.lines;
	const effects: Effects = {
		...answeredDialogs(cdp, page),
		...(watch.tabs.length && { new_tabs: watch.tabs }),
	};
	const here = asRecord(
		await evaluate(
			cdp,
			page,
			"({ url: location.href, title: document.title, document: performance.timeOrigin })",
			signal,
		),
	);
	if (String(here["document"]) !== from) {
		refs.clear();
		return {
			...effects,
			url: String(here["url"]),
			title: String(here["title"]),
			changes: watch.navigating
				? "A new page is still loading. Run open to read it"
				: "New page. Run open to read it",
		};
	}
	if (!before) return effects;
	const { lines, url } = await readPage(cdp, page, refs, signal);
	const fresh = newLines(before, lines);
	const gone = newLines(lines, before).length;
	let shown = "";
	let count = 0;
	for (const line of fresh.slice(0, MAX_CHANGES)) {
		if (shown.length + line.length > MAX_CHANGE_CHARS) break;
		shown += (shown ? "\n" : "") + line;
		count++;
	}
	const more = fresh.length - count;
	const notes = [
		more > 0 && more + " more new or changed lines; run open",
		gone > fresh.length && gone - fresh.length + " lines gone",
	].filter(Boolean);
	return {
		...effects,
		...(url !== watchUrl(refs, url) && { url }),
		changes:
			[shown, ...notes.map((note) => "(" + note + ")")]
				.filter(Boolean)
				.join("\n") ||
			(watch.navigating ? "A new page is still loading" : "None visible"),
	};
}

const urls = new WeakMap<ElementRefs, string>();
/** The address last reported for this tab. Reports only what's new. */
function watchUrl(refs: ElementRefs, url: string) {
	const last = urls.get(refs);
	urls.set(refs, url);
	return last ?? url;
}

/** Identifies the document an action starts in. */
export async function documentOf(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	signal?: AbortSignal,
): Promise<string> {
	const here = asRecord(
		await evaluate(
			cdp,
			page,
			"({ url: location.href, document: performance.timeOrigin })",
			signal,
		),
	);
	urls.set(refs, String(here["url"]));
	return String(here["document"]);
}
