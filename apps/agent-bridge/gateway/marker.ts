// The bridge derives both names from its own records, not from the caller's text.
const EXTERNAL_MARKER =
	/^\[(external Agent|[A-Za-z0-9][A-Za-z0-9 ._'-]{0,31}(?<! )'s [A-Za-z0-9][A-Za-z0-9_-]{0,31})\](?:[ \t\r\n]+|$)/u;
export function hasAgentMarker(content: string): boolean {
	return EXTERNAL_MARKER.test(content);
}
