import { SearchableDropdown } from "@earendil-works/elanor-react";
import { SearchIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import data from "./emoji-data.ts";
import { settingsMessages } from "./messages.ts";
import styles from "./reactions.module.css";

const emoji = new Map(Object.entries(data));
const names = [...emoji.keys()];

export function expandShortcode(value: string) {
	const code = /^:([^:]+):$/u.exec(value.trim());
	return code ? (emoji.get(code[1]!.toLowerCase()) ?? value) : value;
}

export function EmojiSearch({ choose }: { choose: (icon: string) => void }) {
	const { t } = useMessages(settingsMessages);
	const label = t("searchEmoji");
	return (
		<SearchableDropdown.Root<string>
			items={names}
			limit={40}
			autoHighlight
			value={null}
			filter={(name, query) =>
				name.includes(
					query.trim().toLowerCase().replaceAll(":", "").replaceAll(" ", "_"),
				)
			}
			onValueChange={(name) => {
				const icon = name && emoji.get(name);
				if (icon) choose(icon);
			}}
		>
			<SearchableDropdown.Trigger
				aria-label={label}
				title={label}
				variant="ghost"
				density="compact"
			>
				<SearchIcon />
			</SearchableDropdown.Trigger>
			<SearchableDropdown.Portal>
				<SearchableDropdown.Positioner align="end">
					<SearchableDropdown.Popup className={styles["emojiSearch"]}>
						<SearchableDropdown.InputGroup>
							<SearchableDropdown.Input
								aria-label={label}
								placeholder={label}
							/>
						</SearchableDropdown.InputGroup>
						<SearchableDropdown.Empty>{t("noEmoji")}</SearchableDropdown.Empty>
						<SearchableDropdown.List aria-label={label}>
							{(name: string) => (
								<SearchableDropdown.Item key={name} value={name}>
									{emoji.get(name)} :{name}:
								</SearchableDropdown.Item>
							)}
						</SearchableDropdown.List>
					</SearchableDropdown.Popup>
				</SearchableDropdown.Positioner>
			</SearchableDropdown.Portal>
		</SearchableDropdown.Root>
	);
}
