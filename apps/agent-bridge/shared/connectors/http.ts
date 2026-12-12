export class InvalidConfig extends Error {}

export function httpsRoute(value: string, error: string): string {
	const url = value.trim().replace(/\/+$/, "");
	const parsed = URL.parse(url);
	if (
		!parsed ||
		parsed.username ||
		parsed.password ||
		!/^https:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/.test(url)
	) {
		throw new InvalidConfig(error);
	}
	return url;
}

// Keep credentials at the original endpoint. Never forward or log response text.
export async function postStatus(
	platform: string,
	url: string,
	headers: Record<string, string>,
	body: string,
): Promise<number> {
	try {
		const response = await fetch(url, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"User-Agent": `${platform.toLowerCase()}-agent-bridge`,
				...headers,
			},
			body,
			redirect: "manual",
			signal: AbortSignal.timeout(20_000),
		});
		await response.body?.cancel();
		return response.status;
	} catch {
		return 0;
	}
}

export function accepted(status: number): boolean {
	return status >= 200 && status < 300;
}
