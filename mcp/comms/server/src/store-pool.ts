import { existsSync } from "node:fs";
import {
	type BoardArchiveReader,
	BoardStore,
	NotesStore,
	openBoardArchive,
} from "@howaboua/agent-comms-core";

export interface CommsStoreHandles {
	getBoardReader(): BoardStore;
	getBoardWriter(archivedBoard?: string): BoardStore;
	getNotesReader(): NotesStore;
	getNotesWriter(): NotesStore;
}

/**
 * Owns long-lived SQLite connections for a running Comms HTTP server.
 * Separate read-only and read-write handles preserve PRAGMA data_version
 * invalidation for viewer ETags while eliminating per-request open/close churn.
 */
export class CommsStorePool implements CommsStoreHandles {
	private readonly archivePath: string;
	private readonly notesPath: string;
	private archiveReader: BoardArchiveReader | undefined;
	private boardReader: BoardStore | undefined;
	private boardWriter: BoardStore | undefined;
	private notesReader: NotesStore | undefined;
	private notesWriter: NotesStore | undefined;

	constructor(archivePath: string, notesPath: string) {
		this.archivePath = archivePath;
		this.notesPath = notesPath;
	}

	getArchiveReader(): BoardArchiveReader {
		if (!this.archiveReader) {
			this.archiveReader = openBoardArchive(this.archivePath);
		}
		return this.archiveReader;
	}

	tryGetArchiveReader(): BoardArchiveReader | undefined {
		if (this.archiveReader) return this.archiveReader;
		if (!existsSync(this.archivePath)) return undefined;
		try {
			this.archiveReader = openBoardArchive(this.archivePath);
			return this.archiveReader;
		} catch {
			return undefined;
		}
	}

	getBoardReader(): BoardStore {
		if (!this.boardReader) {
			this.boardReader = new BoardStore(this.archivePath, false);
		}
		return this.boardReader;
	}

	getBoardWriter(archivedBoard?: string): BoardStore {
		if (!this.boardWriter) {
			this.boardWriter = new BoardStore(
				this.archivePath,
				true,
				[],
				archivedBoard,
			);
		}
		return this.boardWriter;
	}

	getNotesReader(): NotesStore {
		if (!this.notesReader) {
			this.notesReader = new NotesStore(this.notesPath, false);
		}
		return this.notesReader;
	}

	getNotesWriter(): NotesStore {
		if (!this.notesWriter) {
			this.notesWriter = new NotesStore(this.notesPath, true);
		}
		return this.notesWriter;
	}

	close(): void {
		const handles = [
			this.archiveReader,
			this.boardReader,
			this.boardWriter,
			this.notesReader,
			this.notesWriter,
		];
		this.archiveReader = undefined;
		this.boardReader = undefined;
		this.boardWriter = undefined;
		this.notesReader = undefined;
		this.notesWriter = undefined;
		for (const handle of handles) {
			try {
				handle?.close();
			} catch {
				// Best-effort close on shutdown.
			}
		}
	}
}
