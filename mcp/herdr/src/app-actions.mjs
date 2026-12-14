import { posix, win32 } from 'node:path';
import { BridgeError } from './errors.mjs';

// One JSON object per command. Never pass unknown options to the App, even
// if a newer binary accepts them. No implicit focus, dialogs or active targets.
const schemas = {
  'space.new': 'name tab folder? argv? task? focus?',
  'space.select': 'id',
  'space.rename': 'id name',
  'space.move': 'id index',
  'tab.new': 'space name folder? argv? task? focus?',
  'tab.select': 'id',
  'tab.rename': 'id name',
  'tab.move': 'id index',
  'tab.settle': 'id',
  'tab.unsettle': 'id',
  'pane.focus': 'pane',
  'pane.zoom': 'pane',
  'pane.rename': 'pane name',
  'pane.resize': 'pane direction px',
  'pane.swap': 'pane target',
  'pane.split': 'pane direction focus argv?',
  'agent.focus': 'terminal',
  'terminal.peek': 'terminal',
  'terminal.pin': 'terminal pinned',
  'terminal.park': 'terminal',
  'layout.switch': 'name',
  'layout.show': 'id',
  'layout.hide': 'id',
  'layout.toggle': 'id',
  'layout.resize': 'id px',
  'layout.select': 'stack child',
};

export function check(valid, next) {
  if (!valid) throw new BridgeError('invalid_arguments', next);
}

export function string(value) {
  return typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
}

function valid(key, value) {
  switch (key) {
    case 'argv': return Array.isArray(value) && string(value[0]) && !value[0].startsWith('-') &&
      value.every(arg => typeof arg === 'string' && !arg.includes('\0'));
    case 'folder': return string(value) && (posix.isAbsolute(value) || win32.isAbsolute(value));
    case 'index': case 'px': return Number.isSafeInteger(value) && value > 0 && value <= 65535;
    case 'pinned': case 'focus': return typeof value === 'boolean';
    case 'direction': return ['right', 'down', 'left', 'up'].includes(value);
    default: return string(value);
  }
}

export function actionArgs(action, raw) {
  check(Object.hasOwn(schemas, action), 'Choose a supported app action from herdr_skill.');
  const fields = schemas[action].split(' ');
  const allowed = fields.map(field => field.replace(/\?$/, ''));
  let args;
  try { args = JSON.parse(raw); } catch { /* Reject below. */ }
  check(args && typeof args === 'object' && !Array.isArray(args) &&
    fields.every(field => field.endsWith('?') || Object.hasOwn(args, field)) &&
    Object.entries(args).every(([key, value]) => allowed.includes(key) && valid(key, value)),
  'Supply one JSON object for ' + action + ': ' + schemas[action]);
  if (action === 'space.new' || action === 'tab.new') {
    check(!args.task || args.argv, 'task is appended to argv; specify an agent program.');
    args.focus ??= false;
  }
  if (action === 'pane.split') {
    check(args.focus && ['right', 'down'].includes(args.direction),
      'A split takes focus. Specify focus:true and direction right or down, or use tab.new for background work.');
    delete args.focus;
  }
  return args;
}
