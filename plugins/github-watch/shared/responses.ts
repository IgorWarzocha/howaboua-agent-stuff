import type { Schema } from "@earendil-works/pi-schema";

// Roam provides the same schema language through v1, with its own validation API.
export function githubResponses({
	obj,
	arr,
	str,
	bool,
	nullable,
	count,
	check,
}: {
	obj: typeof import("@earendil-works/pi-schema").obj;
	arr<T>(item: Schema<T>): Schema<T[]>;
	str(): Schema<string>;
	bool(): Schema<boolean>;
	nullable<T>(item: Schema<T>): Schema<T | null>;
	count: Schema<number>;
	check<T>(schema: Schema<T>): (value: unknown) => value is T;
}) {
	function reader<T>(schema: Schema<T>) {
		const valid = check(schema);
		return (raw: string) => {
			const data: unknown = JSON.parse(raw);
			if (!valid(data)) throw new Error("Invalid GitHub response");
			return data;
		};
	}
	const pageInfo = obj({ hasNextPage: bool(), endCursor: nullable(str()) });
	function page<T>(item: Schema<T>) {
		return obj({ nodes: arr(item), pageInfo });
	}
	const base = { id: str(), updatedAt: str(), viewerDidAuthor: bool() };
	const comments = page(
		obj({
			...base,
			body: str(),
			author: nullable(obj({ __typename: str(), login: str() })),
		}),
	);
	const reviews = page(
		obj({
			...base,
			body: str(),
			state: str(),
			comments: obj({ totalCount: count }),
		}),
	);
	const inline = page(obj({ ...base, url: str(), state: str() }));
	const reviewThreads = page(
		obj({ id: str(), isResolved: bool(), comments: inline }),
	);
	return {
		comments: reader(comments),
		reviews: reader(reviews),
		reviewThreads: reader(reviewThreads),
		inline: reader(inline),
		pull: reader(
			obj({
				state: str(),
				headRefOid: str(),
				comments,
				reviews,
				reviewThreads,
			}),
		),
		issue: reader(obj({ comments })),
		run: reader(
			obj({ status: str(), conclusion: nullable(str()), run_attempt: count }),
		),
	};
}

export type Responses = ReturnType<typeof githubResponses>;
