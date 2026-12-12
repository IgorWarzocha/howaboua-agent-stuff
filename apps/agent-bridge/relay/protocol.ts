import { timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type Data = Record<string, unknown>;
export type Result = [number, Data];
export const now = () => Math.floor(Date.now() / 1000);
export const snowflake = (value: unknown): value is string =>
	typeof value === "string" && /^[0-9]{1,20}$/.test(value);

export function equal(left: string, right: string) {
	const a = Buffer.from(left),
		b = Buffer.from(right);
	return a.length === b.length && timingSafeEqual(a, b);
}

export function record(input: unknown): input is Data {
	return input !== null && typeof input === "object" && !Array.isArray(input);
}
export function object(input: unknown) {
	if (!record(input)) throw new TypeError("Expected an object");
	return input;
}
export function parse(raw: Buffer) {
	return object(
		JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)),
	);
}

export function field(data: Data, name: string) {
	const value = data[name];
	if (typeof value !== "string" || !value) throw new TypeError("Missing field");
	return value;
}

export function transaction(db: DatabaseSync, write: () => void) {
	db.exec("BEGIN IMMEDIATE");
	try {
		write();
		db.exec("COMMIT");
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	}
}

// Hold a connection's place across network awaits, without blocking other inboxes.
export class Queue {
	private tail = Promise.resolve();
	run<T>(task: () => T | Promise<T>): Promise<T> {
		const result = this.tail.then(task);
		this.tail = result.then(
			() => {},
			() => {},
		);
		return result;
	}
}
