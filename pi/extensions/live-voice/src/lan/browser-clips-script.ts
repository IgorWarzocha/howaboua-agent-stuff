import { NATIVE_AUDIO_TOKEN_PATTERN } from "../voice-core/clips/token.ts";

export const LAN_VOICE_BROWSER_CLIPS_SCRIPT = String.raw`
function createDraftClips({ draft, clips, clipTemplate, client, setStatus, updateControls }) {
  const draftClips = () => Array.from(draft.value.matchAll(${NATIVE_AUDIO_TOKEN_PATTERN}));
  let pending;
  let supported;

  const transcribe = async (button, i, id) => {
    if (pending) {
      if (pending.button === button) pending.controller.abort();
      return;
    }
    if (!confirm('Send audio clip ' + (i + 1) + ' to OpenAI for transcription?')) return;
    const controller = new AbortController();
    pending = { button, controller };
    updateControls();
    setStatus('Transcribing with OpenAI…');
    try {
      await client.flushDraft();
      if (controller.signal.aborted) return;
      const token = draftClips()[i];
      if (!button.isConnected || token?.[1] !== id) throw new Error('The draft changed. Try again.');
      await client._post('/api/native-audio/transcribe', {
        id, index:token.index, revision:client.draft.revision,
      }, controller.signal);
      setStatus('Transcript ready');
    } catch (error) {
      setStatus(controller.signal.aborted ? 'Transcription cancelled' : error.message);
    } finally {
      pending = undefined;
      updateControls();
    }
  };

  const createRow = (match, i) => {
    const row = clipTemplate.content.firstElementChild.cloneNode(true);
    row.dataset.id = match[1];
    const player = row.querySelector('audio');
    const remove = row.querySelector('.remove');
    const convert = row.querySelector('.transcribe');
    const label = 'Audio clip ' + (i + 1);
    player.setAttribute('aria-label', label);
    player.src = '/api/native-audio?id=' + match[1];
    player.addEventListener('error', () => setStatus(label + ' is unavailable.'));
    convert.addEventListener('click', () => void transcribe(convert, i, match[1]));
    remove.title = 'Remove audio clip ' + (i + 1);
    remove.setAttribute('aria-label', remove.title);
    remove.addEventListener('click', () => {
      const token = draftClips()[i];
      if (token?.[1] !== match[1]) return;
      draft.setRangeText('', token.index, token.index + token[0].length, 'end');
      setStatus();
      client.setDraft(draft.value, { id:token[1], token:token[0] });
      draft.focus();
    });
    return row;
  };

  const render = (sendBusy) => {
    const matches = draftClips();
    clips.hidden = !matches.length;
    if (matches.length !== clips.childElementCount || matches.some((match, i) => clips.children[i].dataset.id !== match[1])) {
      for (const player of clips.querySelectorAll('audio')) player.pause();
      clips.replaceChildren(...matches.map(createRow));
    }
    Array.from(clips.children).forEach((row, i) => {
      row.querySelector('.remove').disabled = sendBusy || Boolean(pending);
      const button = row.querySelector('.transcribe');
      const cancelling = pending?.button === button;
      button.hidden = supported !== false && !cancelling;
      button.disabled = sendBusy || Boolean(pending && !cancelling);
      button.setAttribute('aria-pressed', String(cancelling));
      button.title = cancelling ? 'Cancel transcription' : 'Transcribe audio clip ' + (i + 1) + ' with OpenAI';
      button.setAttribute('aria-label', button.title);
    });
  };
  return {
    render,
    get busy() { return Boolean(pending); },
    setNativeAudioSupported(value) { supported = value; updateControls(); },
  };
}
`;
