import type { ElementRefs } from "../refs.ts";
import { asRecord, type CdpConnection } from "../types.ts";
import { clickElement } from "./click.ts";
import {
	callOn,
	elementPoint,
	type ElementTarget,
	withElement,
} from "./element.ts";
import { pressKey } from "./key.ts";

// Runs in the element's realm. Native setters bypass framework value trackers;
// input/change events notify controlled form components of the replacement.
function prepareFill(this: HTMLElement, value: string | boolean) {
	if (!this.isConnected) throw new Error("Element detached; run open again");
	if (
		this.matches(":disabled") ||
		this.getAttribute("aria-disabled") === "true" ||
		this.closest("[inert]")
	) {
		throw new Error("Element is disabled or inert");
	}
	const input = this instanceof HTMLInputElement;
	const textarea = this instanceof HTMLTextAreaElement;
	const select = this instanceof HTMLSelectElement;
	if ((input || textarea) && this.readOnly)
		throw new Error("Element is read-only");
	const toggle = input && (this.type === "checkbox" || this.type === "radio");
	if (toggle) {
		if (typeof value !== "boolean")
			throw new Error("Checkbox/radio requires a boolean value");
		if (this.type === "radio" && !value && this.checked) {
			throw new Error(
				"Select another radio option with value true instead of unchecking this one",
			);
		}
		const indeterminate = this.type === "checkbox" && this.indeterminate;
		if (indeterminate && this.checked === value) {
			const setter = Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"checked",
			)?.set;
			if (!setter) throw new Error("Checkbox has no native checked setter");
			// A click clears indeterminate and toggles checked. Start from the
			// opposite state so that single click lands on the requested value.
			setter.call(this, !value);
		}
		return {
			kind: "checked",
			expected: value,
			needsClick: this.checked !== value || indeterminate,
		};
	}
	if (typeof value !== "string")
		throw new Error("Text fields and selects require a string value");
	if (
		input &&
		![
			"text",
			"search",
			"email",
			"url",
			"tel",
			"password",
			"number",
			"date",
			"time",
			"datetime-local",
			"month",
			"week",
		].includes(this.type)
	) {
		throw new Error(`Input type ${this.type} does not support fill`);
	}
	if (!input && !textarea && !select && !this.isContentEditable) {
		throw new Error("Element is not an editable form control");
	}
	let replacement = value;
	if (select) {
		if (this.multiple) throw new Error("fill requires a single-select control");
		const options = Array.from(this.options);
		const byValue = options.filter((option) => option.value === value);
		const matches = byValue.length
			? byValue
			: options.filter((option) => option.label.trim() === value);
		const option = matches[0];
		if (matches.length !== 1 || !option) {
			const labels = options.map((one) => one.label.trim()).slice(0, 60);
			throw new Error(
				(matches.length ? "Several options match" : "No option matches") +
					". Options: " +
					labels.join(", ") +
					(options.length > labels.length ? ", …" : ""),
			);
		}
		if (option.matches(":disabled")) throw new Error("Option is disabled");
		replacement = option.value;
	}
	this.focus({ preventScroll: true });
	const root = this.getRootNode() as Document | ShadowRoot;
	if (!this.isConnected || root.activeElement !== this) {
		throw new Error("Could not focus element; fill was not sent");
	}
	if (!input && !textarea && !select) {
		const selection = this.ownerDocument.getSelection();
		if (!selection) throw new Error("Could not select editable text");
		const range = this.ownerDocument.createRange();
		range.selectNodeContents(this);
		selection.removeAllRanges();
		selection.addRange(range);
		return { kind: "contenteditable", expected: value };
	}
	const prototype = input
		? HTMLInputElement.prototype
		: textarea
			? HTMLTextAreaElement.prototype
			: HTMLSelectElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
	if (!setter) throw new Error("Form control has no native value setter");
	if (input || textarea) {
		const probe = this.cloneNode(false) as
			| HTMLInputElement
			| HTMLTextAreaElement;
		setter.call(probe, replacement);
		if (probe.value !== replacement)
			throw new Error(
				"Value is not accepted by this control; fill was not sent",
			);
	}
	setter.call(this, replacement);
	this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	this.dispatchEvent(new Event("change", { bubbles: true }));
	return { kind: "value", expected: replacement };
}

/** Replaces what a field holds, picks an option or sets a checkbox. */
export function fill(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	target: ElementTarget,
	value: string | boolean,
	signal?: AbortSignal,
): Promise<string> {
	return withElement(
		cdp,
		page,
		refs,
		target,
		async (element) => {
			const call = async (declaration: string, arg?: unknown) =>
				asRecord(
					await callOn(cdp, element, declaration, [arg], signal),
					"fill result",
				);
			await elementPoint(cdp, element, signal);
			const prepared = await call(prepareFill.toString(), value);
			if (prepared["kind"] === "checked" && prepared["needsClick"] === true) {
				await clickElement(cdp, page, element, signal);
			} else if (prepared["kind"] === "contenteditable") {
				const focused = await call(`function() {
					const selection = this.ownerDocument.getSelection();
					return { ok: this.isConnected && this.getRootNode().activeElement === this &&
						selection && this.contains(selection.anchorNode) && this.contains(selection.focusNode) };
				}`);
				if (focused["ok"] !== true)
					throw new Error("Focus or selection changed; fill was not sent");
				if (value === "") await pressKey(cdp, page, "Backspace", signal);
				else await cdp.send("Input.insertText", { text: value }, page, signal);
			}
			let kept: Record<string, unknown>;
			try {
				kept = await call(
					`function(expected) {
						if (!this.isConnected) return { gone: true };
						// Editable DOM has no value property. Native editing introduces NBSPs
						// and block/BR nodes, so compare equivalent rendered text, not markup.
						if (this.isContentEditable) {
							const normalize = text => text.replace(/\\s+/g, ' ').trim();
							return { ok: normalize(this.innerText) === normalize(expected) };
						}
						const toggle = this.type === 'checkbox' || this.type === 'radio';
						return { ok: (toggle ? this.checked : this.value) === expected && (!toggle || !this.indeterminate) };
					}`,
					prepared["expected"],
				);
			} catch {
				// The new value can load another page.
				signal?.throwIfAborted();
				kept = { gone: true };
			}
			if (kept["gone"] === true)
				return `Filled ${element.label}, which the page then replaced. Check its value`;
			if (kept["ok"] !== true)
				throw new Error(
					"The field didn't keep the value; run open to inspect it before retrying",
				);
			return "Filled " + element.label;
		},
		signal,
	);
}
