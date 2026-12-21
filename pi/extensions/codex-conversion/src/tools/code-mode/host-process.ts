import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";

const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const MAX_QUEUED_WRITE_BYTES = 128 * 1024 * 1024;

type HostProcessOptions = {
	binary: string;
	onMessage: (message: unknown) => void;
	onFailure: (error: Error) => void;
};

export class CodeModeHostProcess {
	private readonly binary: string;
	private readonly onMessage: (message: unknown) => void;
	private readonly onFailure: (error: Error) => void;
	private child: ChildProcessWithoutNullStreams | undefined;
	private chunks: Buffer[] = [];
	private chunkHead = 0;
	private chunkOffset = 0;
	private bufferedBytes = 0;
	private stderr = "";
	private queuedWriteBytes = 0;

	constructor(options: HostProcessOptions) {
		this.binary = options.binary;
		this.onMessage = options.onMessage;
		this.onFailure = options.onFailure;
	}

	get running(): boolean {
		return this.child !== undefined;
	}

	start(): void {
		const child = spawn(this.binary, [], {
			stdio: ["pipe", "pipe", "pipe"],
			shell: false,
		});
		this.child = child;
		this.resetReadBuffer();
		this.stderr = "";
		child.stdout.on("data", (chunk: Buffer) => {
			if (this.child === child) this.onData(chunk);
		});
		child.stderr.on("data", (chunk: Buffer) => {
			if (this.child === child)
				this.stderr = (this.stderr + chunk.toString()).slice(-16_384);
		});
		child.on("error", (error) => {
			if (this.child === child) this.onFailure(error);
		});
		child.on("close", (code) => {
			if (this.child === child)
				this.onFailure(
					new Error(
						`Code-mode host exited with code ${code ?? "unknown"}${this.stderr.trim() ? `: ${this.stderr.trim()}` : ""}`,
					),
				);
		});
	}

	send(message: unknown): void {
		const child = this.child;
		if (!child?.stdin.writable)
			throw new Error("Code-mode host is not running");
		const json = JSON.stringify(message);
		const byteLength = Buffer.byteLength(json, "utf8");
		if (byteLength > MAX_FRAME_BYTES)
			throw new Error(`Code-mode frame exceeds ${MAX_FRAME_BYTES} bytes`);
		const frameLength = 4 + byteLength;
		if (this.queuedWriteBytes + frameLength > MAX_QUEUED_WRITE_BYTES)
			throw new Error(
				`Code-mode write queue exceeds ${MAX_QUEUED_WRITE_BYTES} bytes`,
			);
		const frame = Buffer.allocUnsafe(frameLength);
		frame.writeUInt32LE(byteLength, 0);
		frame.write(json, 4, byteLength, "utf8");
		this.queuedWriteBytes += frameLength;
		child.stdin.write(frame, (error) => {
			if (this.child !== child) return;
			this.queuedWriteBytes = Math.max(0, this.queuedWriteBytes - frameLength);
			if (error) this.onFailure(error);
		});
	}

	kill(): void {
		this.queuedWriteBytes = 0;
		this.resetReadBuffer();
		const child = this.child;
		this.child = undefined;
		if (child && !child.killed) child.kill();
	}

	private resetReadBuffer(): void {
		this.chunks = [];
		this.chunkHead = 0;
		this.chunkOffset = 0;
		this.bufferedBytes = 0;
	}

	private peekUInt32LE(): number {
		const first = this.chunks[this.chunkHead]!;
		const available = first.length - this.chunkOffset;
		if (available >= 4) return first.readUInt32LE(this.chunkOffset);
		let value = 0;
		let shift = 0;
		let idx = this.chunkHead;
		let off = this.chunkOffset;
		for (let i = 0; i < 4; i++) {
			const buf = this.chunks[idx]!;
			value |= (buf[off]! << shift) >>> 0;
			shift += 8;
			off++;
			if (off === buf.length) {
				idx++;
				off = 0;
			}
		}
		return value >>> 0;
	}

	private consumeBytes(count: number): Buffer {
		if (count === 0) return Buffer.alloc(0);
		const first = this.chunks[this.chunkHead]!;
		const available = first.length - this.chunkOffset;
		this.bufferedBytes -= count;
		if (available >= count) {
			const slice = first.subarray(this.chunkOffset, this.chunkOffset + count);
			this.chunkOffset += count;
			if (this.chunkOffset === first.length) {
				this.chunkHead++;
				this.chunkOffset = 0;
				this.compactChunks();
			}
			return slice;
		}
		const out = Buffer.allocUnsafe(count);
		let written = 0;
		while (written < count) {
			const buf = this.chunks[this.chunkHead]!;
			const take = Math.min(buf.length - this.chunkOffset, count - written);
			buf.copy(out, written, this.chunkOffset, this.chunkOffset + take);
			written += take;
			this.chunkOffset += take;
			if (this.chunkOffset === buf.length) {
				this.chunkHead++;
				this.chunkOffset = 0;
			}
		}
		this.compactChunks();
		return out;
	}

	private compactChunks(): void {
		if (this.chunkHead === this.chunks.length) {
			this.chunks = [];
			this.chunkHead = 0;
			this.chunkOffset = 0;
		} else if (
			this.chunkHead >= 32 &&
			this.chunkHead * 2 >= this.chunks.length
		) {
			this.chunks = this.chunks.slice(this.chunkHead);
			this.chunkHead = 0;
		}
	}

	private onData(chunk: Buffer): void {
		const child = this.child;
		if (!child || chunk.length === 0) return;
		this.chunks.push(chunk);
		this.bufferedBytes += chunk.length;
		while (this.child === child && this.bufferedBytes >= 4) {
			const length = this.peekUInt32LE();
			if (length > MAX_FRAME_BYTES) {
				this.onFailure(
					new Error(`Code-mode frame exceeds ${MAX_FRAME_BYTES} bytes`),
				);
				return;
			}
			if (this.bufferedBytes < length + 4) return;
			this.consumeBytes(4);
			const payload = this.consumeBytes(length);
			try {
				this.onMessage(JSON.parse(payload.toString("utf8")));
			} catch (error) {
				this.onFailure(
					error instanceof Error ? error : new Error(String(error)),
				);
				return;
			}
		}
	}
}
