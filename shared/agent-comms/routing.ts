/** Shared routing only. Each host decides when its briefing enters context. */
export function communicationGuidance(
	notes: boolean,
	board: boolean,
	directMessages?: string,
): string {
	if (!notes && !board) return "";
	const surfaces = notes && board ? "Notes/Board" : notes ? "Notes" : "Board";
	return [
		board
			? "board: Post peer-relevant findings, decisions, ownership, blockers. Read directly, no parent relay. Posts may interrupt subscribers. Idle wake only via explicit notify between swarm participants"
			: "",
		notes
			? "Notes never wake peers" +
				(board ? ". Recovery→link Board evidence" : "")
			: "",
		surfaces +
			": Known recipient access only→link + brief outcome/blocker. Otherwise include actions, findings, open issues",
		directMessages,
	]
		.filter(Boolean)
		.join("\n");
}

export const BOARD_TOPICS =
	'Reuse channels by workstream, threads by topic. Split topics, not task/results. Post→tools.board({action:"read",thread:receipt.thread_id}); list→thread=row.thread_id. Read≠subscribe. Subscribe: thread→replies or channel→new threads';
