/** `setTimeout` takes at most a signed 32-bit number of milliseconds. */
const LONGEST = 2 ** 31 - 1;

/** One timer for the earliest of many times. */
export class Alarm {
	#handle: ReturnType<typeof setTimeout> | undefined;
	readonly #ring: () => void;

	constructor(ring: () => void) {
		this.#ring = ring;
	}

	set(at: number | undefined) {
		clearTimeout(this.#handle);
		this.#handle =
			at === undefined
				? undefined
				: setTimeout(
						this.#ring,
						Math.min(Math.max(at - Date.now(), 0), LONGEST),
					);
	}
}
