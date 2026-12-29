// What a server asks the person for (elicitation): the form's fields read from the request, and the
// answer checked against them. Safe to import in a browser.
import { isObject, type JsonObject } from "./protocol.ts";

interface FieldBase {
	readonly name: string;
	readonly title: string;
	readonly description?: string;
	readonly required: boolean;
}

interface Choice {
	readonly value: string;
	readonly title: string;
}

export type InputField = FieldBase &
	(
		| {
				readonly type: "text";
				readonly format?: "email" | "uri" | "date" | "date-time";
				readonly minLength?: number;
				readonly maxLength?: number;
				readonly initial?: string;
		  }
		| {
				readonly type: "number";
				readonly integer: boolean;
				readonly minimum?: number;
				readonly maximum?: number;
				readonly initial?: number;
		  }
		| { readonly type: "boolean"; readonly initial?: boolean }
		| {
				readonly type: "choice";
				readonly choices: readonly Choice[];
				readonly initial?: string;
		  }
		| {
				readonly type: "choices";
				readonly choices: readonly Choice[];
				readonly minItems?: number;
				readonly maxItems?: number;
				readonly initial?: readonly string[];
		  }
	);

export type InputValue = string | number | boolean | readonly string[];
export type InputValues = Readonly<Record<string, InputValue>>;

export type InputRequest =
	| {
			readonly kind: "form";
			readonly server: string;
			readonly message: string;
			readonly fields: readonly InputField[];
	  }
	| {
			readonly kind: "url";
			readonly server: string;
			readonly message: string;
			readonly url: string;
	  };

export type InputAnswer =
	| { readonly action: "accept"; readonly content?: InputValues }
	| { readonly action: "decline" }
	| { readonly action: "cancel" };

const optional = <K extends string, V>(key: K, value: V | undefined) =>
	(value === undefined ? {} : { [key]: value }) as { [P in K]?: V };

const text = (value: unknown) =>
	typeof value === "string" ? value : undefined;
const number = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) ? value : undefined;

function readChoices(schema: JsonObject): Choice[] | undefined {
	const { enum: values, enumNames } = schema;
	if (Array.isArray(values) && values.every((v) => typeof v === "string")) {
		const names: unknown[] = Array.isArray(enumNames) ? enumNames : [];
		return values.map((value, at) => ({
			value,
			title: text(names[at]) ?? value,
		}));
	}
	const titled = schema["oneOf"] ?? schema["anyOf"];
	if (!Array.isArray(titled)) return undefined;
	const choices = titled.flatMap((item: unknown) =>
		isObject(item) && typeof item["const"] === "string"
			? [{ value: item["const"], title: text(item["title"]) ?? item["const"] }]
			: [],
	);
	return choices.length === titled.length ? choices : undefined;
}

const FORMATS = ["email", "uri", "date", "date-time"] as const;

function readField(
	name: string,
	schema: unknown,
	required: boolean,
): InputField {
	const unsupported = () =>
		new Error(`The server asked for "${name}" in a form that can't be shown`);
	if (!isObject(schema)) throw unsupported();
	const base = {
		name,
		title: text(schema["title"]) ?? name,
		required,
		...optional("description", text(schema["description"])),
	};
	const initial = schema["default"];
	switch (schema["type"]) {
		case "string": {
			const choices = readChoices(schema);
			if (choices) {
				return {
					...base,
					type: "choice",
					choices,
					...optional(
						"initial",
						choices.find(({ value }) => value === initial)?.value,
					),
				};
			}
			return {
				...base,
				type: "text",
				...optional(
					"format",
					FORMATS.find((format) => format === schema["format"]),
				),
				...optional("minLength", number(schema["minLength"])),
				...optional("maxLength", number(schema["maxLength"])),
				...optional("initial", text(initial)),
			};
		}
		case "number":
		case "integer":
			return {
				...base,
				type: "number",
				integer: schema["type"] === "integer",
				...optional("minimum", number(schema["minimum"])),
				...optional("maximum", number(schema["maximum"])),
				...optional("initial", number(initial)),
			};
		case "boolean":
			return {
				...base,
				type: "boolean",
				...optional(
					"initial",
					typeof initial === "boolean" ? initial : undefined,
				),
			};
		case "array": {
			const { items } = schema;
			const choices = isObject(items) ? readChoices(items) : undefined;
			if (!choices) throw unsupported();
			return {
				...base,
				type: "choices",
				choices,
				...optional("minItems", number(schema["minItems"])),
				...optional("maxItems", number(schema["maxItems"])),
				...optional(
					"initial",
					Array.isArray(initial)
						? choices
								.map(({ value }) => value)
								.filter((value) => initial.includes(value))
						: undefined,
				),
			};
		}
		default:
			throw unsupported();
	}
}

/** Reads the params of `elicitation/create` that `server` sent. */
export function readInputRequest(
	server: string,
	params: unknown,
): InputRequest {
	if (!isObject(params) || typeof params["message"] !== "string")
		throw new Error("The server sent an invalid input request");
	const { message, mode, url, requestedSchema } = params;
	if (mode === "url") {
		const parsed = typeof url === "string" ? URL.parse(url) : null;
		// Opened in a browser: nothing but web pages, and no address that hides its host behind a login.
		if (
			!parsed ||
			(parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
			parsed.username ||
			parsed.password
		)
			throw new Error("The server asked to open an invalid address");
		return { kind: "url", server, message, url: parsed.href };
	}
	if (mode !== undefined && mode !== "form")
		throw new Error("The server asked for input of an unknown kind");
	const properties = isObject(requestedSchema)
		? requestedSchema["properties"]
		: undefined;
	const required = isObject(requestedSchema)
		? requestedSchema["required"]
		: undefined;
	return {
		kind: "form",
		server,
		message,
		fields: Object.entries(isObject(properties) ? properties : {}).map(
			([name, schema]) =>
				readField(
					name,
					schema,
					Array.isArray(required) && required.includes(name),
				),
		),
	};
}

export function initialValues(fields: readonly InputField[]): InputValues {
	return Object.fromEntries(
		fields.flatMap((field) =>
			field.initial === undefined ? [] : [[field.name, field.initial]],
		),
	);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME =
	/^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

/** A calendar day: `Date.parse` alone rolls 30 February over to March. */
function isDay(value: string): boolean {
	const time = Date.parse(value + "T00:00:00Z");
	return (
		Number.isFinite(time) && new Date(time).toISOString().startsWith(value)
	);
}

/** What is wrong with `value` for `field`; undefined when it can be sent. */
export function inputProblem(
	field: InputField,
	value: InputValue | undefined,
): string | undefined {
	if (value === undefined) return field.required ? "Required" : undefined;
	switch (field.type) {
		case "text": {
			if (typeof value !== "string") return "Enter text";
			const length = [...value].length;
			if (field.minLength !== undefined && length < field.minLength)
				return `Enter at least ${field.minLength} characters`;
			if (field.maxLength !== undefined && length > field.maxLength)
				return `Enter at most ${field.maxLength} characters`;
			switch (field.format) {
				case "email":
					return EMAIL.test(value) ? undefined : "Enter an email address";
				case "uri":
					return URL.canParse(value) ? undefined : "Enter a full address";
				case "date":
					return DATE.test(value) && isDay(value)
						? undefined
						: "Enter a date as YYYY-MM-DD";
				case "date-time":
					return DATE_TIME.test(value) &&
						isDay(value.slice(0, 10)) &&
						Number.isFinite(Date.parse(value))
						? undefined
						: "Enter a date and time such as 2026-01-31T09:00:00Z";
				case undefined:
					return undefined;
			}
			break;
		}
		case "number":
			if (typeof value !== "number" || !Number.isFinite(value))
				return "Enter a number";
			if (field.integer && !Number.isInteger(value))
				return "Enter a whole number";
			if (field.minimum !== undefined && value < field.minimum)
				return `Enter ${field.minimum} or more`;
			if (field.maximum !== undefined && value > field.maximum)
				return `Enter ${field.maximum} or less`;
			return undefined;
		case "boolean":
			return typeof value === "boolean" ? undefined : "Choose yes or no";
		case "choice":
			return field.choices.some((choice) => choice.value === value)
				? undefined
				: "Choose one of the options";
		case "choices": {
			if (
				!Array.isArray(value) ||
				!value.every((item) =>
					field.choices.some((choice) => choice.value === item),
				)
			)
				return "Choose from the options";
			if (field.minItems !== undefined && value.length < field.minItems)
				return `Choose at least ${field.minItems}`;
			if (field.maxItems !== undefined && value.length > field.maxItems)
				return `Choose at most ${field.maxItems}`;
			return undefined;
		}
	}
}

/** Typed text as the field's value; undefined when it was left empty. */
export function inputFromText(
	field: InputField,
	typed: string,
): InputValue | undefined {
	if (typed === "" && !(field.type === "text" && field.required))
		return undefined;
	if (field.type !== "number") return typed;
	return typed.trim() === "" ? undefined : Number(typed);
}

/** The `ElicitResult` of an answer. */
export function inputResponse(
	request: InputRequest,
	answer: InputAnswer,
): JsonObject {
	if (answer.action !== "accept") return { action: answer.action };
	if (request.kind === "url") return { action: "accept" };
	const content: JsonObject = {};
	for (const field of request.fields) {
		const value = answer.content?.[field.name];
		const problem = inputProblem(field, value);
		if (problem) throw new Error(`${field.title}: ${problem}`);
		if (value !== undefined) content[field.name] = value;
	}
	return { action: "accept", content };
}
