// What the page does to a skill it only has a row of: hold it for one call, as the person.
import {
	type Context,
	type ThingId,
	withTicks,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { useHost, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { messages } from "../messages.ts";
import { type Details, type SkillId, SkillKind } from "../skills/kind.ts";

export type SkillRow = {
	id: SkillId;
	name: string;
	parent: WorkspaceId;
	description: string;
	category: string;
};

export function useSkillCalls() {
	const host = useHost();
	const { t } = useMessages(messages);
	return useMemo(() => {
		async function held<T>(
			{ id, name, parent }: SkillRow,
			context: Context,
			use: (
				ref: Awaited<ReturnType<typeof open>>,
				refuse: () => Error,
			) => Promise<T>,
		) {
			const ref = await open(id, parent, context);
			try {
				return await use(ref, () => new Error(t("readOnly", name)));
			} finally {
				ref.release();
			}
		}
		const open = (thing: ThingId, workspace: WorkspaceId, context: Context) =>
			host.get(
				SkillKind.contract,
				{ workspace, thing: thing as SkillId },
				context,
			);
		return {
			change: (row: SkillRow, fields: Partial<Details>, context: Context) =>
				held(row, context, async (ref, refuse) => {
					const write = withTicks(ref, "write");
					if (!write) throw refuse();
					await write.change(fields, context);
				}),
			read: (row: SkillRow, context: Context) =>
				held(row, context, async (ref, refuse) => {
					const read = withTicks(ref, "read");
					if (!read) throw refuse();
					return read.content({}, context);
				}),
			async rename(row: SkillRow, name: string, context: Context) {
				const ref = await host.get(
					Workspace,
					{ workspace: row.parent },
					context,
				);
				try {
					const rename = withTicks(ref, "rename");
					if (!rename) throw new Error(t("readOnly", row.name));
					await rename.renameThing({ thing: row.id, name }, context);
				} finally {
					ref.release();
				}
			},
			async remove(row: SkillRow, context: Context) {
				const ref = await host.get(
					Workspace,
					{ workspace: row.parent },
					context,
				);
				try {
					const move = withTicks(ref, "move");
					if (!move) throw new Error(t("readOnly", row.name));
					await move.removeThing({ thing: row.id }, context);
				} finally {
					ref.release();
				}
			},
		};
	}, [host, t]);
}
