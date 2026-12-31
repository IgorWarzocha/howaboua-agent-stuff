import { resolve } from "node:path";
import { BOARD_ID_PATTERN } from "./client-config.ts";
import {
	boardSessionRef,
	parseSessionDeliveryRequest,
} from "./session-inbox.ts";
import { BoardStore } from "./store.ts";

function resolveDeliveryTarget(
	board: string,
	req: ReturnType<typeof parseSessionDeliveryRequest>,
): string {
	return req.session_ref ?? boardSessionRef(board, req.host!, req.session_id!);
}

/** Execute session delivery against an already-open writable or read-only BoardStore. */
export function executeBoardSessionDelivery(
	store: BoardStore,
	board: string,
	input: unknown,
) {
	if (!BOARD_ID_PATTERN.test(board)) throw new Error("Invalid Board ID");
	const req = parseSessionDeliveryRequest(input);
	const ref = resolveDeliveryTarget(board, req);
	const {
		host,
		hub_id,
		proof,
		verify_proof,
		direct_only,
		claim,
		ack,
		announcement,
		deregister,
	} = req;
	if (verify_proof !== undefined)
		return store.verifySessionProof(board, ref, verify_proof, hub_id);
	if (direct_only === true) {
		return store.readSessionDelivery(board, ref, {
			directOnly: true,
			...(hub_id !== undefined ? { expectedHubId: hub_id } : {}),
		})!;
	}
	if (deregister) return store.deregisterSession(board, ref, hub_id);
	if (claim)
		return store.claimSessionDelivery(board, ref, host!, {
			...(proof !== undefined ? { proof } : {}),
			...(hub_id !== undefined ? { expectedHubId: hub_id } : {}),
		});
	if (ack === undefined) {
		if (proof === undefined) {
			const known = store.readSessionDelivery(
				board,
				ref,
				hub_id !== undefined ? { expectedHubId: hub_id } : undefined,
			);
			if (known) return known;
		}
		return store.enrollSession(board, ref, host!, {
			...(proof !== undefined ? { proof } : {}),
			...(hub_id !== undefined ? { expectedHubId: hub_id } : {}),
		});
	}
	return store.acknowledgeSession(
		board,
		ref,
		ack,
		announcement === true,
		hub_id,
	);
}

/** Host lifecycle boundary. Selected archive and board must already exist. */
export function boardSessionDelivery(
	archivePath: string,
	board: string,
	input: unknown,
) {
	if (!BOARD_ID_PATTERN.test(board)) throw new Error("Invalid Board ID");
	const archive = resolve(archivePath);
	const req = parseSessionDeliveryRequest(input);
	const ref = resolveDeliveryTarget(board, req);
	const { hub_id, proof, verify_proof, direct_only, claim, ack, deregister } =
		req;
	if (verify_proof !== undefined || direct_only === true) {
		const reader = new BoardStore(archive, false);
		try {
			return executeBoardSessionDelivery(reader, board, req);
		} finally {
			reader.close();
		}
	}
	if (
		hub_id !== undefined ||
		(!deregister &&
			((claim && proof === undefined) ||
				(ack === undefined && proof === undefined)))
	) {
		const reader = new BoardStore(archive, false);
		try {
			if (hub_id !== undefined) reader.assertHubId(hub_id);
			if (!deregister) {
				if (claim && proof === undefined) {
					const known = reader.readSessionDelivery(board, ref);
					if (
						known &&
						!known.announcement_pending &&
						known.results.length === 0
					)
						return known;
				} else if (ack === undefined && proof === undefined) {
					const known = reader.readSessionDelivery(board, ref);
					if (known) return known;
				}
			}
		} finally {
			reader.close();
		}
	}
	const writer = new BoardStore(archive, true, [], board);
	try {
		return executeBoardSessionDelivery(writer, board, req);
	} finally {
		writer.close();
	}
}
