import { LAN_VOICE_BROWSER_CLIPS_SCRIPT } from "./browser-clips-script.ts";

export const LAN_VOICE_BROWSER_COMPOSER_SCRIPT = String.raw`
${LAN_VOICE_BROWSER_CLIPS_SCRIPT}
function createComposer({ form, draft, clips, clipTemplate, send, status, client }) {
  let sendBusy = false;

  const setStatus = (message = '') => { status.textContent = message; };
  const attachments = createDraftClips({ draft, clips, clipTemplate, client, setStatus, updateControls });
  function updateControls() {
    attachments.render(sendBusy);
    draft.disabled = sendBusy || attachments.busy || client.draft.revision < 0;
    send.disabled = draft.disabled || !draft.value.trim();
    send.setAttribute('aria-busy', String(sendBusy));
    const label = sendBusy ? 'Sending…' : 'Send message';
    send.setAttribute('aria-label', label);
    send.title = label;
  }
  const sendDraft = async () => {
    if (send.disabled) return;
    sendBusy = true;
    updateControls();
    setStatus('Sending…');
    try {
      await client.send(draft.value);
      draft.value = '';
      setStatus('Sent');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      sendBusy = false;
      updateControls();
    }
  };
  const applyDraft = (command) => {
    if (typeof command.text !== 'string' || typeof command.revision !== 'number') return;
    const start = draft.selectionStart;
    const end = draft.selectionEnd;
    draft.value = command.text;
    if (document.activeElement === draft) draft.setSelectionRange(Math.min(start, draft.value.length), Math.min(end, draft.value.length));
    updateControls();
  };

  client.on('draft', applyDraft);
  client.on('sent', () => setStatus('Sent'));
  client.on('dictation.complete', (event) => setStatus(event.sent ? 'Audio sent' : event.nativeAudio ? 'Audio attached to draft' : 'Transcript ready'));
  client.on('error', (error) => { if (error.source === 'draft') setStatus(error.message); });
  draft.addEventListener('input', () => { setStatus(); client.setDraft(draft.value); updateControls(); });
  draft.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      if (event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      void sendDraft();
    }
  });
  if (form) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void sendDraft();
    });
  } else {
    send.addEventListener('click', () => void sendDraft());
  }
  updateControls();

  return {
    setStatus,
    setNativeAudioSupported: attachments.setNativeAudioSupported,
    snapshot: () => ({ text:draft.value, revision:client.draft.revision, selectionStart:draft.selectionStart, selectionEnd:draft.selectionEnd }),
  };
}
`;
