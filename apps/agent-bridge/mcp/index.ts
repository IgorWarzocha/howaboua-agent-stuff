import { createInterface } from "node:readline";
import { once } from "node:events";
import { handle } from "./rpc.ts";
import { object } from "./relay.ts";

async function respond(line: string) {
	let request: unknown;
	try {
		request = JSON.parse(line);
	} catch {
		return {
			jsonrpc: "2.0",
			id: null,
			error: { code: -32700, message: "Parse error" },
		};
	}
	try {
		return await handle(request, process.env);
	} catch {
		return {
			jsonrpc: "2.0",
			id: object(request) ? (request.id ?? null) : null,
			error: { code: -32603, message: "Internal error" },
		};
	}
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
	const response = await respond(line);
	if (response && !process.stdout.write(JSON.stringify(response) + "\n"))
		await once(process.stdout, "drain");
}
