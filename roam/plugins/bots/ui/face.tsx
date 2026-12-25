import { SmartToyIcon } from "@earendil-works/pi-roam/v1/web";
import styles from "./bots.module.css";

export const Face = ({ face, large }: { face: string; large?: boolean }) =>
	face ? (
		<img alt="" className={styles[large ? "large" : "face"]} src={face} />
	) : (
		<SmartToyIcon />
	);
