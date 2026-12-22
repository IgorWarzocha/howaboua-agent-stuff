import { AnswerFields, type AskPrompt, type AskResponse } from "./contracts.js";
import { arr, compile, obj } from "@earendil-works/pi-schema";
import {
	type Answer,
	responsesForAgent,
	answerBatchProblem,
} from "../src/shared/answers.js";

export interface AskRequest {
	id: string;
	prompts: AskPrompt[];
	handoff: boolean;
	steering: boolean;
}

export type RequestChange =
	| { state: "pending"; request: AskRequest }
	| { state: "closed"; id: string };

type Completion = { error: string } | { message: string };

interface OpenRequest {
	request: AskRequest;
	controller: AbortController;
	selected: boolean;
	resolve: (response: AskResponse[] | null) => void;
	finish: (result: Completion) => void;
	completion: Promise<Completion>;
}

function validatedAnswers(
	prompts: AskPrompt[],
	answers: Answer[],
	source: "User" | "Main agent",
): AskResponse[] {
	const problem = answerBatchProblem(prompts, answers, true);
	if (problem) throw new Error(problem);
	return responsesForAgent(answers, source);
}

const remoteAnswers = compile(arr(obj(AnswerFields)));

function parseAnswers(prompts: AskPrompt[], text: string): AskResponse[] {
	let input: unknown;
	try {
		input = JSON.parse(text);
	} catch {
		throw new Error("Reply must be a JSON array of answers in prompt order");
	}
	if (!remoteAnswers.check(input))
		throw new Error(
			"Use answers with selections (choice labels), other or comment.",
		);
	return validatedAnswers(
		prompts,
		input.map(({ selections = [], ...rest }) => ({ selections, ...rest })),
		"Main agent",
	);
}

/** Owns the race between the human panel, remote replies and session cancellation. */
export class AskRequests {
	private readonly requests = new Map<string, OpenRequest>();
	private readonly onChange: ((change: RequestChange) => void) | undefined;
	constructor(onChange?: (change: RequestChange) => void) {
		this.onChange = onChange;
	}

	open(
		request: AskRequest,
		signal?: AbortSignal,
	): {
		response: Promise<AskResponse[] | null>;
		signal: AbortSignal;
		select(value: Answer[] | null): void;
		fail(error: unknown): void;
	} {
		if (this.requests.has(request.id))
			throw new Error("Ask is already pending");
		let resolve!: (response: AskResponse[] | null) => void;
		let reject!: (error: unknown) => void;
		let finish!: (result: Completion) => void;
		const response = new Promise<AskResponse[] | null>((done, fail) => {
			resolve = done;
			reject = fail;
		});
		const completion = new Promise<Completion>((done) => {
			finish = done;
		});
		const entry: OpenRequest = {
			request,
			controller: new AbortController(),
			selected: false,
			resolve,
			finish,
			completion,
		};
		const select = (value: Answer[] | null) => {
			if (entry.selected) return;
			const answers = value && validatedAnswers(request.prompts, value, "User");
			entry.selected = true;
			resolve(answers);
			entry.controller.abort();
		};
		const abort = () => select(null);
		this.onChange?.({ state: "pending", request });
		this.requests.set(request.id, entry);
		signal?.addEventListener("abort", abort, { once: true });
		if (signal?.aborted) abort();
		return {
			response: response.finally(() =>
				signal?.removeEventListener("abort", abort),
			),
			signal: entry.controller.signal,
			select,
			fail(error: unknown) {
				if (entry.selected) return;
				entry.selected = true;
				reject(error);
				entry.controller.abort();
			},
		};
	}

	async reply(id: string, text: string): Promise<string> {
		const entry = this.requests.get(id);
		if (!entry)
			throw new Error(
				"This question is no longer pending; read the agent's latest state",
			);
		if (entry.request.handoff)
			throw new Error(
				"This handoff requires the user's action and confirmation",
			);
		if (entry.selected)
			throw new Error(
				"This question already has a response; read the agent's latest state",
			);
		const answers = parseAnswers(entry.request.prompts, text);
		entry.selected = true;
		entry.resolve(answers);
		entry.controller.abort();
		const result = await entry.completion;
		if ("error" in result) throw new Error(result.error);
		return result.message;
	}

	complete(id: string, error?: string): void {
		const entry = this.requests.get(id);
		if (!entry) return;
		this.requests.delete(id);
		try {
			if (!error || !entry.request.steering)
				this.onChange?.({ state: "closed", id });
			entry.finish(error ? { error } : { message: "Answer accepted" });
		} catch (failure) {
			entry.finish({
				error: `Response received, but question state could not be saved: ${String(failure)}`,
			});
			throw failure;
		}
	}

	reset(): void {
		for (const entry of this.requests.values()) {
			entry.selected = true;
			entry.resolve(null);
			entry.controller.abort();
			this.complete(
				entry.request.id,
				"Session changed before the answer was delivered; read the agent's latest state",
			);
		}
		this.requests.clear();
	}
}
