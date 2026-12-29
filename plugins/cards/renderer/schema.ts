import { library } from "@openuidev/intelligent-ui-library";

const schema = library.toJSONSchema();
const parts = (schema as { $defs?: Record<string, { required?: string[] }> })
	.$defs;
if (!parts) throw new Error("The library describes no parts");

export default {
	root: library.root,
	schema,
	required: Object.fromEntries(
		Object.entries(parts).map(([name, { required }]) => [name, required ?? []]),
	),
};
