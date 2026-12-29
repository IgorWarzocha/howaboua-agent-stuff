const BASE64_VALUES = new Int8Array(128).fill(-1);
for (let i = 0; i < 26; i++) {
	BASE64_VALUES[65 + i] = i;
	BASE64_VALUES[97 + i] = 26 + i;
}
for (let i = 0; i < 10; i++) BASE64_VALUES[48 + i] = 52 + i;
BASE64_VALUES[43] = 62;
BASE64_VALUES[47] = 63;

export function isBase64(
	value: string,
	policy: "standard" | "canonical",
): boolean {
	const len = value.length;
	if (len === 0) return true;
	if ((len & 3) !== 0) return false;
	let dataEnd = len;
	if (value.charCodeAt(len - 1) === 61) {
		dataEnd = len - 1;
		if (value.charCodeAt(len - 2) === 61) dataEnd = len - 2;
	}
	for (let i = 0; i < dataEnd; i++) {
		const code = value.charCodeAt(i);
		if (code >= 128 || BASE64_VALUES[code]! < 0) return false;
	}
	if (policy === "standard") return true;
	if (dataEnd === len - 2) {
		if ((BASE64_VALUES[value.charCodeAt(len - 3)]! & 0x0f) !== 0) return false;
	} else if (dataEnd === len - 1) {
		if ((BASE64_VALUES[value.charCodeAt(len - 2)]! & 0x03) !== 0) return false;
	}
	return true;
}
