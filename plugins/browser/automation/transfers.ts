import { withAbortSignal, type Context } from "@earendil-works/pi-roam/v1";
import { callOn } from "../shared/cdp/actions/element.ts";
import { documentOf, effectsOf, withDialogs } from "../shared/cdp/effects.ts";

import type { ElementRefs } from "../shared/cdp/refs.ts";
import { asRecord, asString, type CdpConnection } from "../shared/cdp/types.ts";
import {
	readUpload,
	saveDownload,
	MAX_TRANSFER_BYTES,
} from "./native-media.ts";
import type { Transfer } from "./transfer-request.ts";

export type MediaDestination = {
	here: Parameters<typeof saveDownload>[0];
	context: Context;
	images: Parameters<typeof saveDownload>[3]["images"];
};

// Neither selectors nor byte conversion run through page-defined functions.
// Hold the same isolated DOM object across native reads; never reselect on navigation.
const CHECK_FIELD = `function(count, origin) {
 if (window !== top || location.origin !== origin)
  throw new Error("Tab origin changed; run open again");
 if (!(this instanceof HTMLInputElement) || this.type !== "file" ||
  !this.isConnected || this.ownerDocument !== document || this.matches(":disabled"))
  throw new Error("Expected a connected, enabled file input");
 if (count > 1 && !this.multiple) throw new Error("This field takes one file");
}`;
const CHOOSE = `function(files, origin) {
 (${CHECK_FIELD}).call(this, files.length, origin);
 const transfer = new DataTransfer();
 for (const {name, mime, data} of files) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  transfer.items.add(new File([bytes], name, {type: mime}));
 }
 this.files = transfer.files;
 this.dispatchEvent(new Event("input", {bubbles: true, composed: true}));
 this.dispatchEvent(new Event("change", {bubbles: true}));
}`;

const DOWNLOAD = `async function(source, limit) {
 const url = new URL(source);
 if (window !== top || url.origin !== location.origin)
  return {error: "Expected a same-origin HTTP(S) or blob URL"};
 const controller = new AbortController();
 const timer = setTimeout(() => controller.abort(), 12000);
 try {
  const response = await fetch(url, {mode: "same-origin", redirect: "error", signal: controller.signal});
  if (!response.ok || !response.body) return {error: "Download failed: HTTP " + response.status};
  const reader = response.body.getReader(), chunks = [];
  let length = 0;
  while (true) {
   const {done, value} = await reader.read();
   if (done) break;
   length += value.length;
   if (length > limit) return {error: "Download exceeds 16 MiB"};
   chunks.push(value);
  }
  const data = await new Promise((resolve, reject) => {
   const file = new FileReader();
   file.onload = () => resolve(file.result.split(",")[1]);
   file.onerror = reject;
   file.readAsDataURL(new Blob(chunks));
  });
  return {data, mime: response.headers.get("content-type") || ""};
 } catch {
  return {error: "Download failed, redirected or timed out"};
 } finally {
  clearTimeout(timer);
  controller.abort();
 }
}`;

async function world(
	cdp: CdpConnection,
	page: string,
	refs: ElementRefs,
	op: Transfer,
	signal: AbortSignal,
) {
	const node =
		op.action === "upload" && op.id !== undefined
			? refs.require(op.id)
			: undefined;
	const sessionId = page;
	const tree = asRecord(
		await cdp.send("Page.getFrameTree", {}, sessionId, signal),
	);
	const frame = asRecord(asRecord(tree["frameTree"])["frame"]);
	const frameId = asString(frame["id"], "frame id");
	if (node && node.loaderId !== frame["loaderId"])
		throw new Error("Use a current top-frame file input; run open again");
	const url = URL.parse(asString(frame["url"], "frame URL"));
	if (
		!url ||
		!["http:", "https:"].includes(url.protocol) ||
		url.origin !== op.origin
	)
		throw new Error("Transfer origin must match the current HTTP(S) tab");
	const send = async (method: string, params: Record<string, unknown>) =>
		asRecord(await cdp.send(method, params, sessionId, signal));
	const { executionContextId } = await send("Page.createIsolatedWorld", {
		frameId,
		worldName: "browser-media",
	});
	if (typeof executionContextId !== "number")
		throw new Error("Cannot isolate tab");
	return { sessionId, send, executionContextId, node };
}

async function download(
	{ send, executionContextId }: Awaited<ReturnType<typeof world>>,
	url: string,
) {
	const response = await send("Runtime.callFunctionOn", {
		executionContextId,
		functionDeclaration: DOWNLOAD,
		arguments: [{ value: url }, { value: MAX_TRANSFER_BYTES }],
		awaitPromise: true,
		returnByValue: true,
	});
	if (response["exceptionDetails"])
		throw new Error("Cannot read download in this tab");
	const result = asRecord(asRecord(response["result"])["value"]);
	if (typeof result["error"] === "string") throw new Error(result["error"]);
	const data = asString(result["data"], "download");
	if (Buffer.byteLength(data, "base64") > MAX_TRANSFER_BYTES)
		throw new Error("Download exceeds 16 MiB");
	return {
		bytes: Buffer.from(data, "base64"),
		mime: asString(result["mime"], "content type"),
	};
}

async function upload(
	cdp: CdpConnection,
	{
		send,
		node,
		executionContextId,
		sessionId,
	}: Awaited<ReturnType<typeof world>>,
	op: Extract<Transfer, { action: "upload" }>,
	context: Context,
	signal: AbortSignal,
) {
	const object = node
		? (
				await send("DOM.resolveNode", {
					backendNodeId: node.backendNodeId,
					executionContextId,
				})
			)["object"]
		: (
				await send("Runtime.callFunctionOn", {
					executionContextId,
					functionDeclaration:
						"function(selector){const matches=document.querySelectorAll(selector);return matches.length===1?matches[0]:null}",
					arguments: [{ value: op.selector }],
				})
			)["result"];
	const objectId = asRecord(object)["objectId"];
	if (typeof objectId !== "string")
		throw new Error("Expected exactly one file field");
	const element = { sessionId, objectId };
	try {
		await callOn(
			cdp,
			element,
			CHECK_FIELD,
			[op.things.length, op.origin],
			signal,
		);
		const files = [];
		let total = 0;
		for (const id of op.things) {
			signal.throwIfAborted();
			const file = await readUpload(id, context);
			total += Buffer.byteLength(file.data, "base64");
			if (total > MAX_TRANSFER_BYTES)
				throw new Error("Upload exceeds 16 MiB total");
			files.push({
				...file,
				name:
					op.things.length > 1 ? files.length + 1 + "-" + file.name : file.name,
			});
		}
		signal.throwIfAborted();
		await callOn(cdp, element, CHOOSE, [files, op.origin], signal);
		return "Chose " + files.length + (files.length === 1 ? " file" : " files");
	} finally {
		await cdp
			.send("Runtime.releaseObject", { objectId }, sessionId)
			.catch(() => undefined);
	}
}

export async function transferMedia(
	op: Transfer,
	cdp: CdpConnection,
	refs: ElementRefs,
	dialogs: string[] | undefined,
	destination: MediaDestination,
	signal: AbortSignal,
) {
	const { ref_id } = op;
	const context = withAbortSignal(signal, destination.context);
	const isolated = await world(cdp, ref_id, refs, op, signal);
	if (op.action === "download") {
		const { bytes, mime } = await download(isolated, op.url);
		signal.throwIfAborted();
		return {
			ref_id,
			...(op.as && { untrusted: true }),
			...(await saveDownload(destination.here, bytes, context, {
				mime,
				images: destination.images,
				...(op.as && { as: op.as }),
			})),
			bytes: bytes.length,
			...(dialogs && { dialogs }),
		};
	}
	return withDialogs(
		cdp,
		ref_id,
		op.accept_dialog ?? false,
		async () => {
			const from = await documentOf(cdp, ref_id, refs, signal);
			const result = await upload(cdp, isolated, op, context, signal);
			return {
				ref_id,
				result,
				...(await effectsOf(cdp, ref_id, refs, from, signal)),
			};
		},
		signal,
		dialogs,
	);
}
