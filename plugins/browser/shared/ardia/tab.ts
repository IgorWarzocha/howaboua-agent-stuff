import { asRecord } from "../cdp/types.ts";
import type { StartArdia } from "./line.ts";

/** As long as Ardia lets a question wait. */
const HOLD_MS = 120_000;
const CALL_MS = 5_000;

/** Runs one of Ardia's own methods, such as `tabs.list`. */
async function call(
	start: StartArdia,
	method: string,
	params: Record<string, unknown>,
): Promise<unknown> {
	const ended = Promise.withResolvers<void>();
	let output = "";
	const process = await start(
		["call", method, "--json", "--params", JSON.stringify(params)],
		{ line: (text) => (output += text + "\n"), exit: ended.resolve },
	);
	const timer = setTimeout(
		() => ended.reject(new Error("Ardia didn't answer " + method)),
		CALL_MS,
	);
	try {
		await ended.promise;
	} finally {
		clearTimeout(timer);
		process.close();
	}
	if (!output) throw new Error("Ardia refused " + method);
	return JSON.parse(output);
}

/** What Ardia itself can do with a tab, beyond DevTools. */
export class ArdiaTab {
	readonly #start: StartArdia;
	readonly #id: string;
	#before: Record<string, unknown> | undefined;
	#held = false;

	private constructor(start: StartArdia, id: string) {
		this.#start = start;
		this.#id = id;
	}

	static async find(start: StartArdia, target: string) {
		const answer = await call(start, "windows", {});
		const windows = Array.isArray(answer)
			? answer
			: asRecord(answer)["windows"];
		if (!Array.isArray(windows)) return undefined;
		for (const window of windows) {
			const tabs = asRecord(window)["tabs"];
			if (!Array.isArray(tabs)) continue;
			for (const tab of tabs) {
				const { id, targetId } = asRecord(tab);
				if (targetId === target) return new ArdiaTab(start, String(id));
			}
		}
		return undefined;
	}

	#call(method: string, params: Record<string, unknown> = {}) {
		return call(this.#start, method, { tab: this.#id, ...params });
	}

	/**
	 * Ardia answers "no" for a page in a tab an agent works in, before anyone
	 * can say yes. Makes it wait instead.
	 */
	async holdDialogs() {
		const policy = asRecord(
			asRecord(await this.#call("tabs.getInterceptors"))["policy"],
		);
		this.#before ??= policy;
		const dialogs = asRecord(policy["dialogs"]);
		// Anything else is somebody's choice, or a tab of the person's own.
		if (dialogs["mode"] !== "auto" || dialogs["accept"]) return;
		await this.#call("tabs.setInterceptors", {
			dialogs: { mode: "queue", timeoutMs: HOLD_MS },
		});
		this.#held = true;
	}

	/**
	 * Answers the question Ardia is holding, if it is holding one. An answer
	 * through DevTools would reach the page but leave Ardia waiting, and the
	 * page's timers stopped.
	 */
	async answerDialog(accept: boolean, promptText?: string) {
		const { dialogs } = asRecord(await this.#call("tabs.getInterceptors"));
		if (!Array.isArray(dialogs)) return false;
		const held = dialogs.map((dialog) => asRecord(dialog));
		const open = held.findLast(({ answered }) => answered === false);
		if (!open) return false;
		await this.#call("tabs.answerDialog", {
			id: open["id"],
			accept,
			...(promptText !== undefined && { promptText }),
		});
		return true;
	}

	/** Leaves the tab the way it was found. */
	async release() {
		if (!this.#held || !this.#before) return;
		this.#held = false;
		const mode = (of: string) => ({
			[of]: { mode: asRecord(this.#before?.[of])["mode"] },
		});
		const person = asRecord(this.#before["dialogs"])["mode"] === "off";
		await this.#call("tabs.setInterceptors", {
			...mode("dialogs"),
			// Working in a person's tab made Ardia restrict it like an agent's.
			...(person && {
				...mode("fileChooser"),
				...mode("downloads"),
				...mode("permissions"),
			}),
		});
	}
}
