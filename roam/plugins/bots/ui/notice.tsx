import type { ReactNode } from "react";
import styles from "./bots.module.css";

/** One quiet line for what a bot gets told, not for what somebody says. */
export const Notice = ({
	line,
	children,
}: {
	line: ReactNode;
	children?: ReactNode;
}) =>
	children ? (
		<details className={styles["notice"]}>
			<summary>{line}</summary>
			{children}
		</details>
	) : (
		<span className={styles["notice"]}>{line}</span>
	);
