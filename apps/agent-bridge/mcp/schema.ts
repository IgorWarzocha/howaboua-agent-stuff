// What a tool takes, and whether a call fits it.
export type Rule =
	| {
			type: "array";
			items: Rule;
			minItems: number;
			maxItems: number;
			description?: string;
	  }
	| { type: "boolean"; description?: string }
	| { type: "integer"; minimum: number; maximum: number; description?: string }
	| {
			type: "string";
			description?: string;
			pattern?: string;
			minLength?: number;
			maxLength?: number;
			enum?: string[];
	  };

export function schema(
	properties: Record<string, Rule>,
	optional: string[] = [],
) {
	return {
		type: "object",
		properties,
		required: Object.keys(properties).filter((key) => !optional.includes(key)),
		additionalProperties: false,
	};
}

function valid(rule: Rule, value: unknown): boolean {
	if (rule.type === "array")
		return (
			Array.isArray(value) &&
			value.length >= rule.minItems &&
			value.length <= rule.maxItems &&
			value.every((item) => valid(rule.items, item))
		);
	if (rule.type === "boolean") return typeof value === "boolean";
	if (rule.type === "integer")
		return (
			typeof value === "number" &&
			Number.isInteger(value) &&
			value >= rule.minimum &&
			value <= rule.maximum
		);
	return (
		typeof value === "string" &&
		!!value.trim() &&
		(!rule.pattern || new RegExp(rule.pattern).test(value)) &&
		(!rule.maxLength || value.length <= rule.maxLength) &&
		(!rule.enum || rule.enum.includes(value))
	);
}

export function invalidArguments(
	{ properties, required }: ReturnType<typeof schema>,
	args: Record<string, unknown>,
) {
	return (
		required.some((key) => !Object.hasOwn(args, key)) ||
		Object.entries(args).some(([key, v]) => {
			const rule = Object.hasOwn(properties, key) ? properties[key] : undefined;
			return !rule || !valid(rule, v);
		})
	);
}
