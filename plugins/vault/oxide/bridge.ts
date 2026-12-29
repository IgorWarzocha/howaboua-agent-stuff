// TypeScript WASM bridge for Roam Vault's Blood-compiled Markdown Oxide engine (`oxide.wasm`).
//
// Features:
// - Reusable scratch request/response buffers in WASM linear memory (zero per-call alloc/free)
// - Direct UTF-8 encoding into WASM memory via `TextEncoder.encodeInto`
// - Numeric op IDs (`oxide_op_call`, `oxide_index_call`) to avoid double JSON parsing
// - Persistent stateful `OxideVaultIndex` backed by Blood `std.hot` heap handles
import { readFileSync } from "node:fs";
import { pluginFile } from "@earendil-works/chord/plugins";

interface OxideWasmExports {
	readonly memory: WebAssembly.Memory;
	readonly __wasm_call_ctors?: () => void;
	readonly blood_alloc: (size: number, align: number) => number;
	readonly blood_free: (ptr: number, size: number) => void;
	readonly oxide_call: (
		reqPtr: number,
		reqLen: number,
		outPtr: number,
		outLen: number,
	) => number;
	readonly oxide_op_call: (
		op: number,
		reqPtr: number,
		reqLen: number,
		outPtr: number,
		outLen: number,
	) => number;
	readonly oxide_index_new: () => bigint;
	readonly oxide_index_drop: (handle: bigint) => void;
	readonly oxide_index_call: (
		handle: bigint,
		op: number,
		reqPtr: number,
		reqLen: number,
		outPtr: number,
		outLen: number,
	) => number;
}

const OP_PARSE_NOTE = 1;
const OP_RESOLVE_DAILY = 3;
const OP_LINK_MENTION = 10;

const IDX_SYNC_VAULT = 101;
const IDX_UPSERT_NOTE = 102;
const IDX_REMOVE_NOTE = 103;
const IDX_SET_LINKS = 104;
const IDX_SET_NOTE_LINKS = 105;
const IDX_SET_SPACE_NAMES = 106;
const IDX_RESOLVE_TARGET = 107;
const IDX_COMPLETE = 108;
const IDX_DIAGNOSE = 109;
const IDX_UNLINKED_MENTIONS = 110;
const IDX_BUILD_LINKS_BATCH = 111;
const IDX_BUILD_GRAPH = 112;
const IDX_EXTRACT_EMBED = 113;
const IDX_SEARCH = 115;

export interface OxidePropPair {
	readonly key: string;
	readonly value: string;
}

interface OxideParsedHeading {
	readonly level: number;
	readonly text: string;
	readonly slug: string;
	readonly line: number;
	readonly end_line: number;
}

interface OxideParsedBlock {
	readonly id: string;
	readonly text: string;
	readonly line: number;
}

interface OxideParsedRef {
	readonly raw: string;
	readonly target: string;
	readonly subpath: string;
	readonly subpath_kind: "none" | "heading" | "block";
	readonly alias: string;
	readonly embed: boolean;
	readonly kind: "wikilink" | "markdown";
	readonly line: number;
	readonly context: string;
}

export interface OxideParsedNote {
	readonly has_frontmatter: boolean;
	readonly title: string;
	readonly description: string;
	readonly note_type: string;
	readonly tags: string[];
	readonly aliases: string[];
	readonly properties: OxidePropPair[];
	readonly headings: OxideParsedHeading[];
	readonly blocks: OxideParsedBlock[];
	readonly refs: OxideParsedRef[];
	readonly word_count: number;
}

export interface OxideVaultNoteInput {
	readonly id: string;
	readonly space: string;
	readonly space_name: string;
	readonly path: string;
	readonly title: string;
	readonly note_type: string;
	readonly tags: string[];
	readonly aliases: string[];
	readonly pinned: boolean;
	readonly content: string;
}

export interface OxideResolvedLinkRow {
	readonly source_id: string;
	readonly target_raw: string;
	readonly target_id: string;
	readonly target_label: string;
	readonly subpath: string;
	readonly subpath_kind: string;
	readonly subpath_valid: boolean;
	readonly embed: boolean;
	readonly context: string;
}

export interface OxideDiagnosticItem {
	readonly note_id: string;
	readonly note_path: string;
	readonly note_title: string;
	readonly line: number;
	readonly kind: "unresolved_note" | "unresolved_heading" | "unresolved_block";
	readonly target_raw: string;
	readonly target_note_id: string;
	readonly message: string;
	readonly usage_count: number;
}

export interface OxideUnlinkedMention {
	readonly source_id: string;
	readonly source_space: string;
	readonly source_space_name: string;
	readonly source_path: string;
	readonly source_title: string;
	readonly line: number;
	readonly matched_text: string;
	readonly context: string;
}

export interface OxideCompletionItem {
	readonly kind: "note" | "heading" | "block" | "tag" | "daily";
	readonly label: string;
	readonly insert_text: string;
	readonly detail: string;
	readonly note_id: string;
	readonly space_name: string;
	readonly score: number;
}

export interface OxideGraphOut {
	readonly nodes: {
		readonly id: string;
		readonly label: string;
		readonly path: string;
		readonly space: string;
		readonly space_name: string;
		readonly note_type: string;
		readonly tags: string[];
		readonly degree: number;
		readonly pinned: boolean;
		readonly ghost: boolean;
		readonly in_focus: boolean;
	}[];
	readonly edges: {
		readonly source: string;
		readonly target: string;
		readonly cross_space: boolean;
	}[];
	readonly stats: {
		readonly notes: number;
		readonly ghosts: number;
		readonly links: number;
		readonly spaces: number;
	};
}

export interface OxideStoredLinkInput {
	readonly source_id: string;
	readonly target_raw: string;
	readonly target_id: string;
	readonly target_label: string;
}

export interface OxideSpaceScope {
	readonly restrictSpaces: boolean;
	readonly allowedSpaces: readonly string[];
}

export interface OxideIndexEmbedOut {
	readonly found: boolean;
	readonly note_id: string;
	readonly title: string;
	readonly path: string;
	readonly space_name: string;
	readonly markdown: string;
}

export interface OxideSearchHit {
	readonly note_id: string;
	readonly score: number;
	readonly excerpt: string;
}

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();
const INITIAL_SCRATCH_BYTES = 64 * 1024;

interface WasmRuntime {
	readonly ex: OxideWasmExports;
	reqPtr: number;
	reqCap: number;
	outPtr: number;
	outCap: number;
}

let cachedRuntime: WasmRuntime | undefined;

function getRuntime(): WasmRuntime {
	if (cachedRuntime) return cachedRuntime;
	const bytes = readFileSync(pluginFile("oxide/oxide.wasm"));
	const mod = new WebAssembly.Module(bytes);
	const instance = new WebAssembly.Instance(mod, {});
	const ex = instance.exports as unknown as OxideWasmExports;
	ex.__wasm_call_ctors?.();
	const reqPtr = ex.blood_alloc(INITIAL_SCRATCH_BYTES, 16) >>> 0;
	const outPtr = ex.blood_alloc(INITIAL_SCRATCH_BYTES, 16) >>> 0;
	if (!reqPtr || !outPtr) {
		throw new Error("Oxide WASM failed to allocate initial scratch buffers");
	}
	cachedRuntime = {
		ex,
		reqPtr,
		reqCap: INITIAL_SCRATCH_BYTES,
		outPtr,
		outCap: INITIAL_SCRATCH_BYTES,
	};
	return cachedRuntime;
}

function nextPowerCap(needed: number, current: number): number {
	let cap = Math.max(current, INITIAL_SCRATCH_BYTES);
	while (cap < needed) cap *= 2;
	return cap;
}

function ensureReqBuffer(rt: WasmRuntime, minBytes: number): void {
	if (minBytes <= rt.reqCap) return;
	const nextCap = nextPowerCap(minBytes, rt.reqCap);
	const nextPtr = rt.ex.blood_alloc(nextCap, 16) >>> 0;
	if (!nextPtr) throw new Error("Oxide WASM failed to grow request buffer");
	rt.ex.blood_free(rt.reqPtr, rt.reqCap);
	rt.reqPtr = nextPtr;
	rt.reqCap = nextCap;
}

function ensureOutBuffer(rt: WasmRuntime, minBytes: number): void {
	if (minBytes <= rt.outCap) return;
	const nextCap = nextPowerCap(minBytes, rt.outCap);
	const nextPtr = rt.ex.blood_alloc(nextCap, 16) >>> 0;
	if (!nextPtr) throw new Error("Oxide WASM failed to grow response buffer");
	rt.ex.blood_free(rt.outPtr, rt.outCap);
	rt.outPtr = nextPtr;
	rt.outCap = nextCap;
}

function encodeRequestIntoScratch(rt: WasmRuntime, json: string): number {
	// Worst-case UTF-8 expansion is 3 bytes per UTF-16 code unit.
	const worstBytes = json.length * 3;
	if (worstBytes <= rt.reqCap) {
		const dst = new Uint8Array(rt.ex.memory.buffer, rt.reqPtr, rt.reqCap);
		const res = ENCODER.encodeInto(json, dst);
		if (res.read === json.length) return res.written;
	}
	const encoded = ENCODER.encode(json);
	ensureReqBuffer(rt, encoded.length);
	new Uint8Array(rt.ex.memory.buffer, rt.reqPtr, encoded.length).set(encoded);
	return encoded.length;
}

function invokeScratch<T>(
	rt: WasmRuntime,
	payload: Record<string, unknown>,
	invoke: (
		reqPtr: number,
		reqLen: number,
		outPtr: number,
		outCap: number,
	) => number,
): T {
	const json = JSON.stringify(payload);
	const reqLen = encodeRequestIntoScratch(rt, json);

	for (let attempt = 0; attempt < 2; attempt++) {
		const needed = invoke(rt.reqPtr, reqLen, rt.outPtr, rt.outCap) >>> 0;
		if (needed === 0) {
			throw new Error("Oxide WASM returned an empty response");
		}
		if (needed <= rt.outCap) {
			const jsonText = DECODER.decode(
				new Uint8Array(rt.ex.memory.buffer, rt.outPtr, needed),
			);
			const parsed = JSON.parse(jsonText) as T & { error?: string };
			if (
				parsed &&
				typeof parsed === "object" &&
				"error" in parsed &&
				typeof parsed.error === "string"
			) {
				throw new Error(`Oxide error: ${parsed.error}`);
			}
			return parsed;
		}
		ensureOutBuffer(rt, needed);
	}
	throw new Error("Oxide WASM response exceeded retry buffer");
}

function callOxideOp<T>(op: number, payload: Record<string, unknown>): T {
	const rt = getRuntime();
	return invokeScratch<T>(rt, payload, (reqPtr, reqLen, outPtr, outCap) =>
		rt.ex.oxide_op_call(op, reqPtr, reqLen, outPtr, outCap),
	);
}

// --- Stateless single-note helpers ---

export function oxideParseNote(path: string, content: string): OxideParsedNote {
	return callOxideOp<OxideParsedNote>(OP_PARSE_NOTE, { path, content });
}

export function oxideResolveDaily(
	today: string,
	phrase: string,
	folder: string,
): { readonly ok: boolean; readonly date: string; readonly path: string } {
	return callOxideOp(OP_RESOLVE_DAILY, { today, phrase, folder });
}

export function oxideLinkMention(
	content: string,
	line: number,
	matchedText: string,
	targetTitle: string,
): { readonly linked: boolean; readonly text: string } {
	return callOxideOp(OP_LINK_MENTION, {
		content,
		line,
		matched_text: matchedText,
		target_title: targetTitle,
	});
}

// --- Stateful incremental Blood VaultIndex handle ---

const UNRESTRICTED_SCOPE: OxideSpaceScope = {
	restrictSpaces: false,
	allowedSpaces: [],
};

export class OxideVaultIndex {
	private readonly rt: WasmRuntime;
	private handle: bigint;
	private disposed = false;

	constructor() {
		this.rt = getRuntime();
		this.handle = this.rt.ex.oxide_index_new();
	}

	private call<T>(op: number, payload: Record<string, unknown>): T {
		if (this.disposed) {
			throw new Error("OxideVaultIndex has been disposed");
		}
		const handle = this.handle;
		return invokeScratch<T>(
			this.rt,
			payload,
			(reqPtr, reqLen, outPtr, outCap) =>
				this.rt.ex.oxide_index_call(handle, op, reqPtr, reqLen, outPtr, outCap),
		);
	}

	syncVault(
		notes: readonly OxideVaultNoteInput[],
		links: readonly OxideStoredLinkInput[],
	): number {
		return this.call<{ count: number }>(IDX_SYNC_VAULT, { notes, links }).count;
	}

	upsertNote(note: OxideVaultNoteInput): number {
		return this.call<{ count: number }>(
			IDX_UPSERT_NOTE,
			note as unknown as Record<string, unknown>,
		).count;
	}

	removeNote(noteId: string): boolean {
		return this.call<{ ok: boolean }>(IDX_REMOVE_NOTE, { note_id: noteId }).ok;
	}

	setLinks(links: readonly OxideStoredLinkInput[]): number {
		return this.call<{ count: number }>(IDX_SET_LINKS, { links }).count;
	}

	setNoteLinks(
		replaceSourceIds: readonly string[],
		newLinks: readonly OxideStoredLinkInput[],
	): number {
		return this.call<{ count: number }>(IDX_SET_NOTE_LINKS, {
			replace_source_ids: replaceSourceIds,
			new_links: newLinks,
		}).count;
	}

	setSpaceNames(pairs: readonly OxidePropPair[]): void {
		this.call<{ ok: boolean }>(IDX_SET_SPACE_NAMES, { pairs });
	}

	resolveTarget(opts: {
		readonly sourceSpace: string;
		readonly sourcePath: string;
		readonly targetRaw: string;
		readonly kind?: "wikilink" | "markdown";
		readonly scope?: OxideSpaceScope;
	}): {
		readonly found: boolean;
		readonly note_id: string;
		readonly suggested_path: string;
	} {
		const scope = opts.scope ?? UNRESTRICTED_SCOPE;
		return this.call(IDX_RESOLVE_TARGET, {
			restrict_spaces: scope.restrictSpaces,
			allowed_spaces: scope.allowedSpaces,
			source_space: opts.sourceSpace,
			source_path: opts.sourcePath,
			target_raw: opts.targetRaw,
			kind: opts.kind ?? "wikilink",
		});
	}

	complete(opts: {
		readonly query: string;
		readonly mode: "link" | "tag";
		readonly fromNoteId: string;
		readonly sourceSpace: string;
		readonly today: string;
		readonly dailyFolder: string;
		readonly scope?: OxideSpaceScope;
	}): OxideCompletionItem[] {
		const scope = opts.scope ?? UNRESTRICTED_SCOPE;
		return this.call<{ items: OxideCompletionItem[] }>(IDX_COMPLETE, {
			restrict_spaces: scope.restrictSpaces,
			allowed_spaces: scope.allowedSpaces,
			query: opts.query,
			mode: opts.mode,
			from_note_id: opts.fromNoteId,
			source_space: opts.sourceSpace,
			today: opts.today,
			daily_folder: opts.dailyFolder,
		}).items;
	}

	diagnose(opts?: {
		readonly noteId?: string;
		readonly spaceFilter?: string;
		readonly scope?: OxideSpaceScope;
	}): OxideDiagnosticItem[] {
		const scope = opts?.scope ?? UNRESTRICTED_SCOPE;
		return this.call<{ diagnostics: OxideDiagnosticItem[] }>(IDX_DIAGNOSE, {
			restrict_spaces: scope.restrictSpaces,
			allowed_spaces: scope.allowedSpaces,
			note_id: opts?.noteId ?? "",
			space_filter: opts?.spaceFilter ?? "",
			has_space_filter: opts?.spaceFilter !== undefined,
		}).diagnostics;
	}

	unlinkedMentions(
		noteId: string,
		scope: OxideSpaceScope = UNRESTRICTED_SCOPE,
	): OxideUnlinkedMention[] {
		return this.call<{ mentions: OxideUnlinkedMention[] }>(
			IDX_UNLINKED_MENTIONS,
			{
				restrict_spaces: scope.restrictSpaces,
				allowed_spaces: scope.allowedSpaces,
				note_id: noteId,
			},
		).mentions;
	}

	buildLinksBatch(noteIds: readonly string[]): OxideResolvedLinkRow[] {
		return this.call<{ links: OxideResolvedLinkRow[] }>(IDX_BUILD_LINKS_BATCH, {
			note_ids: noteIds,
		}).links;
	}

	buildGraph(opts: {
		readonly hasSpaceFilter: boolean;
		readonly spaceFilter: string;
		readonly includeConnected: boolean;
		readonly centerNoteId: string;
		readonly depth: number;
		readonly includeGhosts: boolean;
		readonly includeOrphans: boolean;
		readonly tagFilter: string;
		readonly typeFilter: string;
		readonly scope?: OxideSpaceScope;
	}): OxideGraphOut {
		const scope = opts.scope ?? UNRESTRICTED_SCOPE;
		return this.call<OxideGraphOut>(IDX_BUILD_GRAPH, {
			restrict_spaces: scope.restrictSpaces,
			allowed_spaces: scope.allowedSpaces,
			has_space_filter: opts.hasSpaceFilter,
			space_filter: opts.spaceFilter,
			include_connected: opts.includeConnected,
			center_note_id: opts.centerNoteId,
			depth: opts.depth,
			include_ghosts: opts.includeGhosts,
			include_orphans: opts.includeOrphans,
			tag_filter: opts.tagFilter,
			type_filter: opts.typeFilter,
		});
	}

	extractEmbed(opts: {
		readonly fromNoteId: string;
		readonly sourceSpace: string;
		readonly sourcePath: string;
		readonly targetRaw: string;
		readonly subpath: string;
		readonly subpathKind: "none" | "heading" | "block";
		readonly scope?: OxideSpaceScope;
	}): OxideIndexEmbedOut {
		const scope = opts.scope ?? UNRESTRICTED_SCOPE;
		return this.call<OxideIndexEmbedOut>(IDX_EXTRACT_EMBED, {
			restrict_spaces: scope.restrictSpaces,
			allowed_spaces: scope.allowedSpaces,
			from_note_id: opts.fromNoteId,
			source_space: opts.sourceSpace,
			source_path: opts.sourcePath,
			target_raw: opts.targetRaw,
			subpath: opts.subpath,
			subpath_kind: opts.subpathKind,
		});
	}

	search(opts: {
		readonly query: string;
		readonly hasSpaceFilter?: boolean;
		readonly spaceFilter?: string;
		readonly includeConnected?: boolean;
		readonly tagFilter?: string;
		readonly typeFilter?: string;
		readonly limit?: number;
		readonly scope?: OxideSpaceScope;
	}): OxideSearchHit[] {
		const scope = opts.scope ?? UNRESTRICTED_SCOPE;
		return this.call<{ hits: OxideSearchHit[] }>(IDX_SEARCH, {
			restrict_spaces: scope.restrictSpaces,
			allowed_spaces: scope.allowedSpaces,
			query: opts.query,
			has_space_filter: opts.hasSpaceFilter ?? false,
			space_filter: opts.spaceFilter ?? "",
			include_connected: opts.includeConnected ?? true,
			tag_filter: opts.tagFilter ?? "",
			type_filter: opts.typeFilter ?? "",
			limit: opts.limit ?? 30,
		}).hits;
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.rt.ex.oxide_index_drop(this.handle);
		this.handle = 0n;
	}
}
