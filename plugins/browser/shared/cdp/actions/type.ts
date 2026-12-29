import type { ElementRefs } from "../refs.ts";
import { asRecord, type CdpConnection } from "../types.ts";
import { callOn, type Element, elementPoint, withElement } from "./element.ts";

// Runs in the page. Reports the value before typing, to tell whether it took.
const FOCUS = `function() {
	const fail = error => ({ ok: false, error });
	const tag = '<' + this.tagName.toLowerCase() + '>';
	const input = this.tagName === 'INPUT' &&
		['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(this.type);
	const field = input || this.tagName === 'TEXTAREA';
	if (this.tagName === 'IFRAME') return { ok: true, tag, hidden: true };
	if (!field && !this.isContentEditable)
		return fail(this === this.ownerDocument.body ? 'No field is focused; pass id' : tag + ' is not editable');
	if (field && (this.disabled || this.readOnly)) return fail(tag + ' is disabled or read-only');
	if (this.getRootNode().activeElement !== this) this.focus({ preventScroll: true });
	if (this.getRootNode().activeElement !== this) return fail('Could not focus ' + tag);
	return { ok: true, tag, before: field ? this.value : this.textContent };
}`;

async function typeInto(
	cdp: CdpConnection,
	page: string,
	element: Element,
	text: string,
	signal?: AbortSignal,
): Promise<string> {
	const focused = asRecord(
		await callOn(cdp, element, FOCUS, [], signal),
		"focused field",
	);
	if (focused["ok"] !== true) throw new Error(String(focused["error"]));
	await cdp.send("Input.insertText", { text }, page, signal);
	const typed = `Typed ${text.length} characters into ${element.label}`;
	if (focused["hidden"] === true)
		return typed + ", which is in a frame. Run open to check it";
	let after: Record<string, unknown>;
	try {
		after = asRecord(
			await callOn(
				cdp,
				element,
				`function(before) {
					const value = 'value' in this ? this.value : this.textContent;
					return { changed: value !== before, focused: this.getRootNode().activeElement === this };
				}`,
				[focused["before"]],
				signal,
			),
		);
	} catch {
		// Typing can submit or replace the field. The page's changes say so.
		signal?.throwIfAborted();
		return typed;
	}
	if (after["changed"] !== true && after["focused"] === true)
		throw new Error(`${String(focused["tag"])} did not take the text`);
	return typed;
}

/** Types at the cursor, in a numbered field or in whatever has the focus. */
export async function type(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	id: number | undefined,
	text: string,
	signal?: AbortSignal,
): Promise<string> {
	if (id !== undefined)
		return withElement(
			cdp,
			page,
			refs,
			{ id },
			async (element) => {
				await elementPoint(cdp, element, signal);
				return typeInto(cdp, page, element, text, signal);
			},
			signal,
		);
	const response = asRecord(
		await cdp.send(
			"Runtime.evaluate",
			{
				expression: `(() => {
					let el = document.activeElement || document.body;
					for (;;) {
						let inner;
						try { inner = (el.shadowRoot || el.contentDocument)?.activeElement; } catch {}
						if (!inner) return el;
						el = inner;
					}
				})()`,
			},
			page,
			signal,
		),
		"focused element",
	);
	const { objectId } = asRecord(response["result"], "focused element");
	if (typeof objectId !== "string")
		throw new Error("No field is focused; pass id");
	const element = { sessionId: page, objectId, label: "the focused field" };
	try {
		return await typeInto(cdp, page, element, text, signal);
	} finally {
		await cdp
			.send("Runtime.releaseObject", { objectId }, page)
			.catch(() => undefined);
	}
}
