// What servers ask the person, as Pi dialogs: one at a time, every answer shown again before it is sent.
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import {
	initialValues,
	type InputAnswer,
	type InputField,
	inputFromText,
	inputProblem,
	type InputRequest,
	type InputValue,
	type InputValues,
} from "./shared/input.ts";
import { openInBrowser } from "./open-in-browser.ts";

const YES = "Yes";
const NO = "No";
const DECLINE = "Decline";

/** One dialog after another, however many calls ask at once. */
export class DialogQueue {
	#last: Promise<unknown> = Promise.resolve();
	run<T>(show: () => Promise<T>): Promise<T> {
		const next = this.#last.then(show, show);
		this.#last = next.catch(() => undefined);
		return next;
	}
}

export async function askPerson(
	ui: ExtensionUIContext,
	request: InputRequest,
	signal: AbortSignal,
): Promise<InputAnswer> {
	return request.kind === "url"
		? askToOpen(ui, request, signal)
		: fillForm(ui, request, signal);
}

async function askToOpen(
	ui: ExtensionUIContext,
	request: Extract<InputRequest, { kind: "url" }>,
	signal: AbortSignal,
): Promise<InputAnswer> {
	const open = "Open in browser";
	const choice = await ui.select(
		`${request.server} asks you to open ${new URL(request.url).host}\n\n${request.message}\n\n${request.url}`,
		[open, DECLINE],
		{ signal },
	);
	if (choice === DECLINE) return { action: "decline" };
	if (choice !== open) return { action: "cancel" };
	if (!(await openInBrowser(request.url)))
		ui.notify(`Open this address in a browser: ${request.url}`, "warning");
	return { action: "accept" };
}

const shown = (field: InputField, value: InputValue | undefined): string => {
	if (value === undefined) return field.required ? "(required)" : "(empty)";
	switch (field.type) {
		case "boolean":
			return value === true ? YES : NO;
		case "choice":
			return (
				field.choices.find((choice) => choice.value === value)?.title ??
				String(value)
			);
		case "choices":
			return Array.isArray(value)
				? field.choices
						.filter((choice) => value.includes(choice.value))
						.map(({ title }) => title)
						.join(", ") || "(none)"
				: "";
		default:
			return String(value);
	}
};

async function fillForm(
	ui: ExtensionUIContext,
	request: Extract<InputRequest, { kind: "form" }>,
	signal: AbortSignal,
): Promise<InputAnswer> {
	const { fields, message, server } = request;
	const heading = `${server} asks:\n${message}`;
	let values: InputValues = initialValues(fields);
	const edit = async (field: InputField): Promise<boolean> => {
		const answer = await askField(ui, heading, field, values, signal);
		if (answer === undefined) return false;
		const { [field.name]: _previous, ...rest } = values;
		values =
			answer.value === undefined
				? rest
				: { ...rest, [field.name]: answer.value };
		return true;
	};
	for (const field of fields) if (!(await edit(field))) break;

	const send = "Send";
	for (;;) {
		if (signal.aborted) return { action: "cancel" };
		const lines = fields.map(
			(field, at) =>
				`${at + 1}. ${field.title}: ${shown(field, values[field.name])}`,
		);
		const choice = await ui.select(heading, [send, ...lines, DECLINE], {
			signal,
		});
		if (choice === undefined) return { action: "cancel" };
		if (choice === DECLINE) return { action: "decline" };
		const field = fields[lines.indexOf(choice)];
		if (field) {
			await edit(field);
			continue;
		}
		const wrong = fields.find((candidate) =>
			inputProblem(candidate, values[candidate.name]),
		);
		if (!wrong) return { action: "accept", content: values };
		ui.notify(
			`${wrong.title}: ${inputProblem(wrong, values[wrong.name])}`,
			"warning",
		);
		await edit(wrong);
	}
}

/** The new value; undefined when the person left the dialog without one. */
async function askField(
	ui: ExtensionUIContext,
	heading: string,
	field: InputField,
	values: InputValues,
	signal: AbortSignal,
): Promise<{ readonly value: InputValue | undefined } | undefined> {
	const current = values[field.name];
	const title = `${heading}\n\n${field.title}${field.description ? `: ${field.description}` : ""}`;
	const skip = "Leave empty";
	switch (field.type) {
		case "boolean": {
			const choice = await ui.select(
				title,
				[YES, NO, ...(field.required ? [] : [skip])],
				{ signal },
			);
			if (choice === undefined) return undefined;
			return { value: choice === skip ? undefined : choice === YES };
		}
		case "choice": {
			const labels = field.choices.map((choice) => choice.title);
			const choice = await ui.select(
				title,
				[...labels, ...(field.required ? [] : [skip])],
				{ signal },
			);
			if (choice === undefined) return undefined;
			return { value: field.choices[labels.indexOf(choice)]?.value };
		}
		case "choices": {
			const chosen = new Set(Array.isArray(current) ? current : []);
			const done = "Done";
			for (;;) {
				const labels = field.choices.map(
					({ title: label, value }) =>
						`${chosen.has(value) ? "[x]" : "[ ]"} ${label}`,
				);
				const choice = await ui.select(title, [...labels, done], { signal });
				if (choice === undefined) return undefined;
				const picked = field.choices[labels.indexOf(choice)];
				if (!picked) {
					const value = field.choices
						.map((option) => option.value)
						.filter((option) => chosen.has(option));
					return {
						value: value.length > 0 || field.required ? value : undefined,
					};
				}
				if (!chosen.delete(picked.value)) chosen.add(picked.value);
			}
		}
		default: {
			let hint = title;
			for (;;) {
				const typed = await ui.input(
					hint,
					current === undefined ? undefined : `${String(current)} (keep)`,
					{ signal },
				);
				if (typed === undefined) return undefined;
				const value =
					typed === "" && current !== undefined
						? current
						: inputFromText(field, typed);
				const problem =
					value === undefined ? undefined : inputProblem(field, value);
				if (!problem) return { value };
				hint = `${title}\n${problem}`;
			}
		}
	}
}
