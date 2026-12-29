export class TemporaryGitHubFailure extends Error {
	constructor() {
		super("GitHub unavailable or rate limited. Try again later.");
	}
}

export function temporaryFailure(diagnostic: string) {
	return /\(HTTP (?:429|5\d\d)\)|\b(?:secondary|API) rate limit exceeded\b/i.test(
		diagnostic,
	);
}

export function retryDelay(retries: number) {
	return retries < 4 ? 60_000 * 2 ** retries : undefined;
}
