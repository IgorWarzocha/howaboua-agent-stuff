import { readFile } from "node:fs/promises";
import { parseUsageLedger, type UsageLedger } from "./ledger-schema.ts";

export async function readUsageLedgerFile(path: string): Promise<UsageLedger> {
	try {
		return parseUsageLedger(JSON.parse(await readFile(path, "utf8")));
	} catch (error) {
		if (
			error &&
			typeof error === "object" &&
			"code" in error &&
			error.code === "ENOENT"
		)
			return { version: 1, accounts: {} };
		throw error;
	}
}
