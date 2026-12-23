export const LAN_VOICE_BROWSER_AUDIO_SCRIPT = String.raw`
function createAudioController({ container, button, muteButton, speakerButton, resumeButton, cancelDictationButton, dictationPreview, audioState, audioDetail, modeButtons, composer, client }) {
  let selectedMode = 'conversation';
  let recordClip = false;
  let sendOnFinish = false;
  let sendRecording = false;
  let checkingMode = false;

  const setStatus = (title, message = '') => { audioState.textContent = title; audioDetail.textContent = message; };
  const render = (audio) => {
    const active = audio.active;
    const busy = audio.busy;
    const mode = active || busy ? audio.mode : selectedMode;
    const native = mode === 'dictation' && (active || busy) ? audio.nativeAudio : recordClip;
    button.disabled = checkingMode;
    button.dataset.mode = mode;
    button.setAttribute('aria-busy', String(busy || checkingMode));
    button.setAttribute('aria-pressed', String(active));
    let buttonLabel = active ? (mode === 'dictation' ? 'Finish dictation' : 'Stop voice') : (mode === 'dictation' ? 'Start dictation' : 'Start voice');
    if (native && mode === 'dictation') buttonLabel = active ? (sendRecording ? 'Send recording' : 'Attach recording') : 'Record audio clip';
    if (busy && mode === 'dictation') buttonLabel = native ? 'Cancel recording' : 'Cancel dictation';
    if (audio.state === 'takeover') buttonLabel = 'Stop voice';
    else if (busy && mode === 'conversation') buttonLabel = 'Cancel voice connection';
    button.setAttribute('aria-label', buttonLabel);
    button.title = buttonLabel;

    if (container) {
      let visualState = 'idle';
      if (audio.state === 'error') visualState = 'error';
      else if (active && mode === 'dictation') visualState = 'dictate';
      else if (active && mode === 'conversation') visualState = 'live';
      container.dataset.voiceState = visualState;
    }

    const muteLabel = audio.muted ? 'Unmute microphone' : 'Mute microphone';
    muteButton.hidden = mode !== 'conversation' || !active;
    muteButton.disabled = busy || !active || mode !== 'conversation';
    muteButton.setAttribute('aria-pressed', String(audio.muted));
    muteButton.setAttribute('aria-label', muteLabel);
    muteButton.title = muteLabel;

    if (speakerButton) {
      const speakerLabel = audio.speakerSilenced ? 'Restore browser speaker' : 'Silence browser speaker';
      speakerButton.hidden = mode !== 'conversation' || !active;
      speakerButton.disabled = busy || !active || mode !== 'conversation';
      speakerButton.setAttribute('aria-pressed', String(audio.speakerSilenced));
      speakerButton.setAttribute('aria-label', speakerLabel);
      speakerButton.title = speakerLabel;
    }

    if (resumeButton) {
      resumeButton.hidden = !audio.audioBlocked;
      resumeButton.disabled = !audio.audioBlocked;
    }

    const dictating = mode === 'dictation' && (active || busy);
    if (cancelDictationButton) {
      cancelDictationButton.title = native ? 'Cancel recording' : 'Cancel dictation';
      cancelDictationButton.setAttribute('aria-label', cancelDictationButton.title);
      cancelDictationButton.hidden = !dictating;
      cancelDictationButton.disabled = !dictating;
    }
    if (dictationPreview) {
      const partial = dictating && typeof audio.dictationPartial === 'string' ? audio.dictationPartial.trim() : '';
      dictationPreview.hidden = !partial;
      dictationPreview.textContent = partial;
    }

    modeButtons.forEach((item) => {
      item.disabled = busy || active || checkingMode;
      if (item.dataset.mode === 'dictation') {
        item.title = native ? (sendOnFinish ? 'Send recording on finish' : 'Attach a recording without transcription') : 'Dictate into message box';
        item.querySelector('span').textContent = native ? 'Record' : 'Dictate';
        item.querySelector('svg:first-child').toggleAttribute('hidden', native);
        item.querySelector('svg:last-of-type').toggleAttribute('hidden', !native);
      }
      item.setAttribute('aria-pressed', String(item.dataset.mode === selectedMode));
    });
    const labels = {
      idle: mode === 'dictation' ? (native ? (sendOnFinish ? 'Record and send on finish' : 'Ready to record audio') : 'Ready to dictate') : 'Ready',
      sending:'Sending audio…',
      attaching:'Attaching audio…',
      opening:'Opening microphone…', connecting:'Connecting…', summarizing:'Summarizing…',
      listening:'Listening', recording:sendRecording ? 'Recording · Tap to send' : 'Recording', muted:'Muted', transcribing:'Transcribing…',
      replaced:'Moved to another device', error:'Could not start',
      takeover:'Switching session…',
      reconnecting:'Reconnecting…',
      'transfer-ended':'Transferred session ended',
    };
    setStatus(labels[audio.state] || audio.state, audio.detail || '');
  };

  client.on('audio', render);
  const updateMode = (settings) => {
    recordClip = settings.enabled && settings.supported;
    sendOnFinish = recordClip && settings.sendOnFinish === true;
    if (!sendOnFinish) sendRecording = false;
    composer.setNativeAudioSupported(settings.supported);
    render(client.audio.state);
  };
  client.on('nativeAudio', (event) => updateMode(event.nativeAudio));
  button.addEventListener('click', async () => {
    const audio = client.audio.state;
    if (audio.active || audio.busy) client.audio.stop({ ...composer.snapshot(), sendOnFinish:sendRecording });
    else if (selectedMode === 'conversation') void client.audio.start(selectedMode);
    else {
      const expected = recordClip;
      const expectedSend = sendOnFinish;
      checkingMode = true;
      render(audio);
      let notice;
      try {
        updateMode((await requestVoiceSettings()).nativeAudio);
        if (expected !== recordClip || expectedSend !== sendOnFinish) {
          notice = [sendOnFinish ? 'Send on finish is now on' : recordClip ? 'Native Audio Dictation · Attach to draft' : 'Dictation is now on', 'Tap the microphone to start.'];
          return;
        }
        sendRecording = sendOnFinish;
        void client.audio.start('dictation', { nativeAudio:recordClip });
      } catch (error) {
        notice = ['Could not check recording mode', error.message];
      } finally {
        checkingMode = false;
        render(client.audio.state);
        if (notice) setStatus(...notice);
      }
    }
  });
  muteButton.addEventListener('click', () => client.audio.setMuted(!client.audio.state.muted));
  speakerButton?.addEventListener('click', () => client.audio.setSpeakerSilenced(!client.audio.state.speakerSilenced));
  resumeButton?.addEventListener('click', () => { void client.audio.resumeAudio(); });
  cancelDictationButton?.addEventListener('click', () => client.audio.cancel());
  modeButtons.forEach((item) => item.addEventListener('click', () => {
    if (client.audio.state.active || client.audio.state.busy) return;
    selectedMode = item.dataset.mode;
    render({ ...client.audio.state, mode:selectedMode });
  }));
  render(client.audio.state);

  return { updateMode };
}
`;
