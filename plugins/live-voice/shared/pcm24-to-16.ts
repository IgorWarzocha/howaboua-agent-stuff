// Pi's local/LAN audio stays 24 kHz; provider inputs can require 16 kHz.
export class Pcm24To16 {
	private carryCount: 0 | 1 | 2 = 0;
	private carry0 = 0;
	private carry1 = 0;

	convert(pcm: Buffer): Buffer {
		if (pcm.length % 2) throw new Error("Incomplete PCM sample");
		const inputSamples = pcm.length >>> 1;
		const totalSamples = this.carryCount + inputSamples;
		if (totalSamples < 3) {
			if (inputSamples === 1) {
				if (this.carryCount === 0) {
					this.carry0 = pcm.readInt16LE(0);
					this.carryCount = 1;
				} else {
					this.carry1 = pcm.readInt16LE(0);
					this.carryCount = 2;
				}
			} else if (inputSamples === 2) {
				this.carry0 = pcm.readInt16LE(0);
				this.carry1 = pcm.readInt16LE(2);
				this.carryCount = 2;
			}
			return Buffer.alloc(0);
		}

		const groups = Math.floor(totalSamples / 3);
		const output = Buffer.allocUnsafe(groups * 4);
		let inOffset = 0;
		let outOffset = 0;

		if (this.carryCount === 1) {
			const a = this.carry0;
			const b = pcm.readInt16LE(0);
			const c = pcm.readInt16LE(2);
			// Area-average each 1.5-sample interval, carrying incomplete groups.
			output.writeInt16LE(Math.round((2 * a + b) / 3), 0);
			output.writeInt16LE(Math.round((b + 2 * c) / 3), 2);
			inOffset = 4;
			outOffset = 4;
		} else if (this.carryCount === 2) {
			const a = this.carry0;
			const b = this.carry1;
			const c = pcm.readInt16LE(0);
			output.writeInt16LE(Math.round((2 * a + b) / 3), 0);
			output.writeInt16LE(Math.round((b + 2 * c) / 3), 2);
			inOffset = 2;
			outOffset = 4;
		}

		const outEnd = groups * 4;
		while (outOffset < outEnd) {
			const a = pcm.readInt16LE(inOffset);
			const b = pcm.readInt16LE(inOffset + 2);
			const c = pcm.readInt16LE(inOffset + 4);
			output.writeInt16LE(Math.round((2 * a + b) / 3), outOffset);
			output.writeInt16LE(Math.round((b + 2 * c) / 3), outOffset + 2);
			inOffset += 6;
			outOffset += 4;
		}

		const remaining = (pcm.length - inOffset) >>> 1;
		if (remaining === 0) {
			this.carryCount = 0;
		} else if (remaining === 1) {
			this.carry0 = pcm.readInt16LE(inOffset);
			this.carryCount = 1;
		} else {
			this.carry0 = pcm.readInt16LE(inOffset);
			this.carry1 = pcm.readInt16LE(inOffset + 2);
			this.carryCount = 2;
		}
		return output;
	}

	flush(): Buffer {
		// Extend the final sample only to close the last resampling interval.
		if (this.carryCount === 0) return Buffer.alloc(0);
		if (this.carryCount === 1) {
			const sample = this.carry0;
			this.carryCount = 0;
			const output = Buffer.allocUnsafe(2);
			output.writeInt16LE(sample, 0);
			return output;
		}
		const a = this.carry0;
		const b = this.carry1;
		this.carryCount = 0;
		const output = Buffer.allocUnsafe(4);
		output.writeInt16LE(Math.round((2 * a + b) / 3), 0);
		output.writeInt16LE(b, 2);
		return output;
	}
}
