import type { Schema } from "@earendil-works/pi-schema";

type NamedActions = Pick<
	typeof import("@earendil-works/pi-schema"),
	"bool" | "obj" | "opt" | "union"
> & {
	lit<T extends string>(value: T): Schema<T>;
	cellNumber: Schema<number>;
	nonempty: Schema<string>;
};

export function namedNotebookActions({
	bool,
	obj,
	opt,
	union,
	lit,
	cellNumber,
	nonempty,
}: NamedActions) {
	const discard = opt(bool());
	return union([
		obj({ action: lit("books") }),
		obj({
			action: lit("open"),
			name: nonempty,
			revision: opt(nonempty),
			discard,
		}),
		obj({ action: lit("close"), discard }),
		obj({ action: lit("history") }),
		obj({ action: lit("refresh"), discard }),
		obj({ action: lit("fork"), name: nonempty }),
		obj({ action: lit("cells"), start: opt(cellNumber) }),
		obj({ action: lit("cell"), number: cellNumber }),
		obj({
			action: lit("edit"),
			number: cellNumber,
			source: nonempty,
		}),
	]);
}

export function parseNotebookInput(input: string | null | undefined): unknown {
	if (input == null) return;
	try {
		return JSON.parse(input);
	} catch (error) {
		throw new Error(
			"notebook input must be a JSON action object; call notebook({}) to list controls",
			{ cause: error },
		);
	}
}

export function retryAfterExec<T extends { action: string }>(request: T) {
	if (
		request.action === "list" ||
		request.action === "diagnostics" ||
		(request.action === "status" &&
			(!("query" in request) || request.query === undefined))
	)
		return;
	return {
		message:
			"Notebook " +
			request.action +
			" not run. After exec finishes, call notebook with " +
			JSON.stringify({ input: JSON.stringify(request) }) +
			".",
		details: { notRun: true, action: request.action, retry: request },
	};
}

type NotebookToolParameters = {
	action: string;
	query?: string | undefined;
	name?: string | undefined;
	names?: string[] | undefined;
	hook?: "startup" | "tool_result" | false | undefined;
	checkpoint?: { snapshot: string; restore: string } | undefined;
};

// Both hosts validate the action schema first. Apply cross-field rules and
// normalize only the fields the selected action accepts.
export function normalizeNotebookRequest(params: NotebookToolParameters) {
	const { action, names, query, name, hook, checkpoint } = params;
	switch (action) {
		case "status":
		case "list":
			return query === undefined ? { action } : { action, query };
		case "load":
		case "save":
			if (!name) throw new Error("notebook " + action + " requires name");
			return { action, name };
		case "prune":
			if (!query) throw new Error("notebook prune requires query");
			return { action, query };
		case "pin":
		case "unpin":
		case "release": {
			if (!names?.length)
				throw new Error("notebook " + action + " requires at least one name");
			const unique = [...new Set(names)];
			if (action !== "pin") return { action, names: unique };
			if (checkpoint && (names.length !== 1 || hook !== undefined))
				throw new Error(
					"Checkpoint requires pin, one binding, named snapshot and restore helpers, and no hook",
				);
			return {
				action,
				names: unique,
				...(hook === undefined ? {} : { hook }),
				...(checkpoint && { checkpoint }),
			};
		}
		case "checkpoint":
		case "diagnostics":
		case "reset":
		case "restart":
			return { action };
		default:
			throw new Error("Unsupported notebook action: " + action);
	}
}
