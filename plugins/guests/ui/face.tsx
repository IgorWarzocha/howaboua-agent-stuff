import { GroupIcon } from "@earendil-works/pi-roam/v1/web";
import styles from "./guests.module.css";

export const Face = ({
	face,
	large,
	size,
}: {
	face: string;
	large?: boolean;
	size?: number | undefined;
}) =>
	face ? (
		<img
			alt=""
			className={styles[large ? "large" : "face"]}
			src={face}
			style={size ? { inlineSize: size, blockSize: size } : undefined}
		/>
	) : size ? (
		<GroupIcon style={{ fontSize: size }} />
	) : (
		<GroupIcon />
	);
