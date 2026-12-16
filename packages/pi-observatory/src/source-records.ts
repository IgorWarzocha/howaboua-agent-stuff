import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import type Database from "better-sqlite3";
import { displayValue, object, textContent } from "./normalise.ts";

type Path = (string | number | { parse: true })[];
type Recipe =
	| { path: Path }
	| { literal: unknown }
	| { array: Recipe[] }
	| { fields: [string, Recipe][] };
interface Context {
	record: unknown;
	file: number;
	line: number;
	paths: Map<unknown, Path> | null;
}
interface RecordRange {
	path: string;
	identity: string;
	start: number;
	length: number;
	digest: string;
}
interface CachedRecord {
	record: unknown;
	path: string;
	identity: string;
	start: number;
	length: number;
	bytes: number;
}
interface DatabaseReaderState {
	cache: Map<string, CachedRecord>;
	bytes: number;
	selectRange?: Database.Statement<[number, number], RecordRange>;
}

const MAX_CACHE_ENTRIES = 256;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const MAX_CACHE_RECORD_BYTES = 4 * 1024 * 1024;

const contexts = new WeakMap<Database.Database, Context>();
const readerStates = new WeakMap<Database.Database, DatabaseReaderState>();

function getReaderState(db: Database.Database): DatabaseReaderState {
	let state = readerStates.get(db);
	if (!state) {
		state = { cache: new Map(), bytes: 0 };
		readerStates.set(db, state);
	}
	return state;
}

function ensurePaths(context: Context): Map<unknown, Path> {
	if (context.paths) return context.paths;
	const paths = new Map<unknown, Path>();
	function visit(value: unknown, path: Path): void {
		if (!paths.has(value)) paths.set(value, path);
		if (Array.isArray(value))
			value.forEach((item, i) => visit(item, [...path, i]));
		else if (value && typeof value === "object")
			for (const [key, item] of Object.entries(value))
				visit(item, [...path, key]);
	}
	visit(context.record, []);
	const data = object(object(context.record)["data"]);
	for (const key of ["result"]) {
		const raw = data[key];
		if (typeof raw === "string") {
			try {
				visit(JSON.parse(raw), ["data", key, { parse: true }]);
			} catch {
				/* Truncated live result remains raw evidence. */
			}
		}
	}
	context.paths = paths;
	return paths;
}

export function withSource<T>(
	db: Database.Database,
	file: number,
	line: number,
	record: unknown,
	run: () => T,
): T {
	const previous = contexts.get(db);
	contexts.set(db, { file, line, paths: null, record });
	try {
		return run();
	} finally {
		if (previous) contexts.set(db, previous);
		else contexts.delete(db);
	}
}

export function sourceRecipe(
	db: Database.Database,
	value: unknown,
	mode = "display",
): string {
	const context = contexts.get(db);
	if (!context)
		throw new Error("Source reference requires an indexed record context");
	if (mode === "context") {
		return JSON.stringify({
			file: context.file,
			line: context.line,
			mode,
			recipe: { path: [] },
		});
	}
	if (value !== null && typeof value === "object") {
		if (value === context.record) {
			return JSON.stringify({
				file: context.file,
				line: context.line,
				mode,
				recipe: { path: [] },
			});
		}
		if (
			context.record !== null &&
			typeof context.record === "object" &&
			!Array.isArray(context.record)
		) {
			const top = context.record as Record<string, unknown>;
			if (top["message"] === value) {
				return JSON.stringify({
					file: context.file,
					line: context.line,
					mode,
					recipe: { path: ["message"] },
				});
			}
			if (top["data"] === value) {
				return JSON.stringify({
					file: context.file,
					line: context.line,
					mode,
					recipe: { path: ["data"] },
				});
			}
		}
	}
	const paths = ensurePaths(context);
	function encode(item: unknown): Recipe {
		const path = paths.get(item);
		if (path) return { path };
		if (Array.isArray(item)) return { array: item.map(encode) };
		if (item && typeof item === "object")
			return {
				fields: Object.entries(item)
					.filter(([, child]) => child !== undefined)
					.map(([key, child]) => [key, encode(child)]),
			};
		return { literal: item ?? null };
	}
	return JSON.stringify({
		file: context.file,
		line: context.line,
		mode,
		recipe: encode(value),
	});
}

export function readRecord(
	db: Database.Database,
	file: number,
	line: number,
): unknown {
	const state = getReaderState(db);
	state.selectRange ??= db.prepare<[number, number], RecordRange>(
		`SELECT f.path,f.identity,r.start,r.length,r.digest FROM source_records r JOIN files f ON f.id=r.file_id WHERE r.file_id=? AND r.line=?`,
	);
	const row = state.selectRange.get(file, line);
	if (!row) throw new Error("Source record reference is missing");
	return readRange(db, file, line, row);
}

function readRange(
	db: Database.Database,
	file: number,
	line: number,
	row: RecordRange,
): unknown {
	if (row.length === 0)
		throw new Error("Content was pruned from session history");
	const state = getReaderState(db);
	const key = `${file}:${line}:${row.digest}`;
	const fd = openSync(row.path, "r");
	let record: unknown;
	try {
		const info = fstatSync(fd);
		if (
			`${info.dev}:${info.ino}` !== row.identity ||
			info.size < row.start + row.length
		)
			throw new Error("Source file was replaced or shortened");
		if (row.length > 32 * 1024 * 1024)
			throw new Error("Source record exceeds read limit");
		const buffer = Buffer.allocUnsafe(row.length);
		let offset = 0;
		while (offset < buffer.length) {
			const count = readSync(
				fd,
				buffer,
				offset,
				buffer.length - offset,
				row.start + offset,
			);
			if (!count) throw new Error("Source record was shortened while reading");
			offset += count;
		}
		if (createHash("sha256").update(buffer).digest("hex") !== row.digest)
			throw new Error("Source record was rewritten");
		// Cache parsing only: even an unchanged range can disappear or be rewritten.
		const cached = state.cache.get(key);
		if (
			cached &&
			cached.path === row.path &&
			cached.identity === row.identity &&
			cached.start === row.start &&
			cached.length === row.length
		) {
			state.cache.delete(key);
			state.cache.set(key, cached);
			return cached.record;
		}
		record = JSON.parse(buffer.toString("utf8"));
	} finally {
		closeSync(fd);
	}
	if (row.length <= MAX_CACHE_RECORD_BYTES) {
		const previous = state.cache.get(key);
		if (previous) {
			state.bytes -= previous.bytes;
			state.cache.delete(key);
		}
		while (
			state.cache.size >= MAX_CACHE_ENTRIES ||
			(state.cache.size > 0 && state.bytes + row.length > MAX_CACHE_BYTES)
		) {
			const oldestKey = state.cache.keys().next().value;
			if (oldestKey === undefined) break;
			const oldest = state.cache.get(oldestKey);
			if (oldest) state.bytes -= oldest.bytes;
			state.cache.delete(oldestKey);
		}
		state.cache.set(key, {
			record,
			path: row.path,
			identity: row.identity,
			start: row.start,
			length: row.length,
			bytes: row.length,
		});
		state.bytes += row.length;
	}
	return record;
}

export function installSourceReader(db: Database.Database): void {
	db.function(
		"source_value",
		(
			encoded: unknown,
			path: unknown,
			identity: unknown,
			start: unknown,
			length: unknown,
			digest: unknown,
		) => {
			if (typeof encoded !== "string" || !encoded) return "";
			try {
				const ref = JSON.parse(encoded) as {
					file: number;
					line: number;
					mode: string;
					recipe: Recipe;
				};
				const active = contexts.get(db);
				const record =
					active?.file === ref.file &&
					active.line === ref.line &&
					Number(length) !== 0
						? active.record
						: readRange(db, ref.file, ref.line, {
								path: String(path),
								identity: String(identity),
								start: Number(start),
								length: Number(length),
								digest: String(digest),
							});
				if (ref.mode === "context")
					return textContent(
						object(object(record)["message"])["content"],
					).slice(0, 32768);
				const parsed = new Map<string, unknown>();
				function parse(value: unknown): unknown {
					const raw = String(value);
					if (!parsed.has(raw)) parsed.set(raw, JSON.parse(raw));
					return parsed.get(raw);
				}
				function decode(recipe: Recipe): unknown {
					if ("path" in recipe) {
						let value: unknown = record;
						for (const key of recipe.path)
							value =
								typeof key === "object"
									? parse(value)
									: (value as Record<string | number, unknown>)[key];
						return value;
					}
					if ("literal" in recipe) return recipe.literal;
					if ("array" in recipe) return recipe.array.map(decode);
					return Object.fromEntries(
						recipe.fields.map(([key, child]) => [key, decode(child)]),
					);
				}
				const value = decode(ref.recipe);
				if (ref.mode === "raw")
					return typeof value === "string" ? value : JSON.stringify(value);
				return displayValue(value);
			} catch (error) {
				return `[Source unavailable: ${error instanceof Error ? error.message : String(error)}]`;
			}
		},
	);
}
