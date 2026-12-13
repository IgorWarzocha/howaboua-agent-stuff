import { BridgeError } from './errors.mjs';

export const PANES_URI = 'herdr://panes';

export function resolveTarget(panes, target) {
  const byId = panes.find(pane => pane.pane_id === target);
  if (byId) return byId;
  const labels = pane => [pane.name, pane.tab_label];
  let matches = panes.filter(pane => labels(pane).includes(target));
  if (!matches.length) matches = panes.filter(pane => labels(pane).some(label =>
    typeof label === 'string' && label.toLowerCase() === target.toLowerCase()));
  if (!matches.length) throw new BridgeError('pane_not_found');
  if (matches.length > 1) throw new BridgeError('ambiguous_target',
    `Choose a pane_id: ${matches.slice(0, 12).map(pane => pane.pane_id).join(', ')}${matches.length > 12 ? '. More matches are in list.' : '.'}`);
  return matches[0];
}

export function directoryText(result) {
  return JSON.stringify(result.code === 'ok'
    ? { code: 'ok', ...JSON.parse(result.stdout) }
    : { code: result.code, message: result.message, next: result.next });
}
