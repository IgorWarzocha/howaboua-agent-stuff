type Schema = {
	type?: string;
	const?: unknown;
	enum?: unknown[];
	anyOf?: Schema[];
	items?: Schema;
	properties?: Record<string, Schema>;
	required?: string[];
};
export function signature(schema: Schema): string {
	if (
		!schema ||
		typeof schema !== "object" ||
		"$ref" in schema ||
		"allOf" in schema ||
		"oneOf" in schema ||
		"patternProperties" in schema
	)
		return "unknown";
	if (schema.const !== undefined) return JSON.stringify(schema.const);
	if (schema.enum) return schema.enum.map((x) => JSON.stringify(x)).join("|");
	if (schema.anyOf) return schema.anyOf.map(signature).join("|");
	if (schema.type === "array")
		return "Array<" + signature(schema.items ?? {}) + ">";
	if (schema.properties && typeof schema.properties === "object")
		return (
			"{" +
			Object.entries(schema.properties)
				.map(
					([key, value]) =>
						(/^[a-zA-Z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)) +
						(schema.required?.includes(key) ? "" : "?") +
						":" +
						signature(value),
				)
				.join(", ") +
			"}"
		);
	return schema.type === "integer"
		? "number"
		: typeof schema.type === "string"
			? schema.type
			: "unknown";
}
