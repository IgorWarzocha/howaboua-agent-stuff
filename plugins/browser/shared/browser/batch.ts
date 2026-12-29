import { errorMessage } from "../cdp/types.ts";

export async function executeBrowserBatch<
	Operation extends { action: string },
	Result,
>(
	operations: readonly Operation[],
	execute: (operation: Operation, index: number) => Promise<Result>,
	fields: (result: Result) => object,
	combine: (results: object[]) => Result,
	signal?: AbortSignal,
): Promise<Result> {
	const results: object[] = [];
	for (const [index, operation] of operations.entries()) {
		try {
			signal?.throwIfAborted();
			const result = await execute(operation, index);
			if (operations.length === 1) return result;
			results.push({ operation: operation.action, index, ...fields(result) });
		} catch (error) {
			throw new Error(
				"batch failed at " +
					operation.action +
					"[" +
					index +
					"] after " +
					results.length +
					" completed operation(s): " +
					errorMessage(error),
				{ cause: error },
			);
		}
	}
	return combine(results);
}
