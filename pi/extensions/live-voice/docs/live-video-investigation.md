# Can Codex Live see shared video?

**18 December 2026 · [Investigation #681](https://github.com/IgorWarzocha/howaboua-agent-stuff/issues/681)**

Codex OAuth accepted an H.264 video track and the remote peer confirmed packet reception. The voice model never identified what was on screen. We have evidence that the connection carries video, not that the model sees it. Pi Live Voice still sends audio only.

## What we tested

A temporary WebRTC client used Pi Live Voice’s [Codex call builder](https://github.com/IgorWarzocha/howaboua-agent-stuff/blob/main/shared/live-voice/openai/call-setup.ts) and normal OAuth [call route](../src/providers/openai/conversation/connection.ts). It requested `gpt-live-1.2-codex` with client delegation. It did not use a camera, capture a desktop or send a paid public API request.

1. Offer audio, a send-only H.264 video transceiver and the `oai-events` data channel. The server returned HTTP 201 and a receive-only H.264 answer.
2. After `session.started`, attach a synthetic 640 × 360 video with a large word or four digits and a moving marker. Ask a question using synthesized speech. Keep the answer out of the prompt, speech and tool context.
3. Inspect the output transcript, delegation events and remote RTP reception reports separately.

| Video | What happened |
| --- | --- |
| Four digits | The assistant said it would look. It did not read the digits. |
| KIWI on yellow | The assistant delegated the question about the word and colour to the client. The delegation contained text, not a frame or the answer. |
| FISH on yellow | Asked to pronounce the word, the assistant asked which word. The remote video report showed 505 packets received and none lost. |

A receiver report does not establish that the backend decoded frames or supplied them to the model. The result also does not distinguish a model limitation from routing or delegation behaviour. The session did not echo a resolved model ID.

## Next experiment

Use the [documented public API flow](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live#share-video) as a control, with approval for API charges. Repeat on OAuth with the same offer, instructions and spoken question. Change the card during the call and require correct answers for both cards without a client tool. Detach the video track, verify audio continues, then reattach it. Record whether the model answers directly or delegates.

If a route passes, extend the [host WebRTC peer](../src/providers/openai/rust/src/v3.rs) rather than opening a second voice session. Negotiate video before creating the offer, but keep capture off until the user selects a source. The [LAN bridge](../src/providers/openai/lan-peer.ts) currently carries audio, so browser capture also needs a path to that host peer. Stop capture on request, disconnect or handoff. Never transfer permission to share a screen with the voice session.
