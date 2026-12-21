use std::sync::{Arc, Mutex};
use std::time::Instant;

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Serialize, Serializer};
use serde_json::Value;

use crate::codex_audio::processing::MAX_PROCESSING_DELAY;
use crate::v3_media::{BRIDGE_RATE, OPUS_FRAME_SAMPLES};

const FRAME_BYTES: usize = BRIDGE_RATE as usize / 50 * 2;
const FRAMES_PER_SECOND: usize = 50;
const MAX_FRAMES: usize = 5 * 60 * FRAMES_PER_SECOND;
type Pcm = [u8; FRAME_BYTES];
type Chunk = Arc<Vec<Pcm>>;

#[derive(Clone)]
pub(crate) struct DelegationAudio(Option<Arc<Mutex<History>>>);

#[derive(Default)]
struct History {
    epoch: u64,
    skip_partial: bool,
    chunks: Vec<Chunk>,
    next: usize,
    len: usize,
    last_sent: Option<Instant>,
}

pub(crate) struct Pending {
    epoch: u64,
    pcm: Box<Pcm>,
}

#[derive(Clone, Debug)]
pub(crate) struct Snapshot(Vec<(Chunk, std::ops::Range<usize>)>);

impl Serialize for Snapshot {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut encoded = String::with_capacity(
            self.0.iter().map(|(_, range)| range.len()).sum::<usize>() * FRAME_BYTES / 3 * 4,
        );
        // Each frame is a multiple of three bytes; no intermediate padding.
        for (chunk, range) in &self.0 {
            STANDARD.encode_string(chunk[range.clone()].as_flattened(), &mut encoded);
        }
        serializer.serialize_str(&encoded)
    }
}

impl History {
    fn push(&mut self, pcm: Pcm) {
        let index = self.next / FRAMES_PER_SECOND;
        let offset = self.next % FRAMES_PER_SECOND;
        if index == self.chunks.len() {
            self.chunks
                .push(Arc::new(Vec::with_capacity(FRAMES_PER_SECOND)));
        }
        // Copy at most one second if the writer still owns this chunk.
        let chunk = Arc::make_mut(&mut self.chunks[index]);
        if offset == chunk.len() {
            chunk.push(pcm);
        } else {
            chunk[offset] = pcm;
        }
        self.next = (self.next + 1) % MAX_FRAMES;
        self.len = (self.len + 1).min(MAX_FRAMES);
    }

    fn recent(&self, frames: usize) -> Option<Snapshot> {
        let mut left = frames.min(self.len);
        if left == 0 || self.last_sent?.elapsed() > MAX_PROCESSING_DELAY {
            return None;
        }
        let mut chunks = Vec::with_capacity(left.div_ceil(FRAMES_PER_SECOND) + 1);
        while left > 0 {
            let start = (self.next + MAX_FRAMES - left) % MAX_FRAMES;
            let offset = start % FRAMES_PER_SECOND;
            let count = left.min(FRAMES_PER_SECOND - offset);
            chunks.push((
                Arc::clone(&self.chunks[start / FRAMES_PER_SECOND]),
                offset..offset + count,
            ));
            left -= count;
        }
        Some(Snapshot(chunks))
    }
}

impl DelegationAudio {
    pub(crate) fn new(enabled: bool) -> Self {
        Self(enabled.then(Default::default))
    }

    pub(crate) fn clear(&self) {
        self.reset(false);
    }

    // Bridge resampling may still hold part of a packet from before the gap.
    pub(crate) fn bridge_gap(&self) {
        self.reset(true);
    }

    fn reset(&self, skip_partial: bool) {
        if let Some(history) = &self.0
            && let Ok(mut history) = history.lock()
        {
            let old = std::mem::take(&mut *history);
            history.skip_partial = skip_partial;
            history.epoch = old.epoch.wrapping_add(1);
            drop(history);
            drop(old);
        }
    }

    // Only the processed 48 kHz mono frame supplied to Opus reaches this point.
    pub(crate) fn prepare(&self, frame: &[f32]) -> Option<Pending> {
        let epoch = self.0.as_ref()?.lock().ok()?.epoch;
        debug_assert_eq!(frame.len(), OPUS_FRAME_SAMPLES);
        let mut pcm = [0; FRAME_BYTES];
        for (pair, bytes) in frame
            .as_chunks::<2>()
            .0
            .iter()
            .zip(pcm.as_chunks_mut::<2>().0)
        {
            let sample = ((pair[0] + pair[1]) * 16384.0).round() as i16;
            bytes.copy_from_slice(&sample.to_le_bytes());
        }
        Some(Pending {
            epoch,
            pcm: Box::new(pcm),
        })
    }

    pub(crate) fn sent(&self, pending: Option<Pending>) {
        let (Some(history), Some(pending)) = (&self.0, pending) else {
            return;
        };
        let Ok(mut history) = history.lock() else {
            return;
        };
        // A reset can overtake queued packets or an in-flight send.
        if pending.epoch != history.epoch {
            return;
        }
        let stale = if history
            .last_sent
            .is_some_and(|at| at.elapsed() > MAX_PROCESSING_DELAY)
        {
            history.next = 0;
            history.len = 0;
            std::mem::take(&mut history.chunks)
        } else {
            Vec::new()
        };
        if std::mem::take(&mut history.skip_partial) {
            return;
        }
        history.push(*pending.pcm);
        history.last_sent = Some(Instant::now());
        drop(history);
        drop(stale);
    }

    pub(crate) fn snapshot(
        &self,
        message: &Value,
        timing: &mut DelegationTiming,
    ) -> Option<Snapshot> {
        let history = self.0.as_ref()?;
        let duration = timing.observe(message)?;
        let frames = duration.div_ceil(20).min(MAX_FRAMES as u64) as usize;
        history.lock().ok()?.recent(frames)
    }
}

// Owned by the ordered data-channel reader, not the microphone worker.
#[derive(Default)]
pub(crate) struct DelegationTiming {
    latest_user: Option<(String, u64)>,
    last_yield: u64,
    earliest_input: Option<u64>,
}

fn timestamp(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .filter(|ms| *ms <= crate::protocol::MAX_SAFE_INTEGER)
}

fn client(item: &Value) -> bool {
    item["type"] == "delegation" && item["target"] == "client"
}

impl DelegationTiming {
    fn observe(&mut self, message: &Value) -> Option<u64> {
        match message.get("type")?.as_str()? {
            "turn.created" if message["turn"]["role"] == "user" => {
                let turn = &message["turn"];
                self.latest_user = None;
                let id = turn["id"]
                    .as_str()
                    .filter(|id| !id.is_empty() && id.len() <= 256)?;
                let start = timestamp(turn.get("start_ms").unwrap_or(&message["start_ms"]))?;
                self.latest_user = Some((id.to_owned(), start));
                None
            }
            "delegation.created" if client(&message["item"]) => {
                let (id, start) = self.latest_user.as_ref()?;
                if message["item"]["user_bidi_turn_id"].as_str()? != id {
                    return None;
                }
                timestamp(&message["offset_ms"])?.checked_sub(*start)
            }
            "session.input_transcript.delta" => {
                let start = timestamp(&message["start_ms"])?;
                if start >= self.last_yield {
                    self.earliest_input = Some(self.earliest_input.unwrap_or(start).min(start));
                }
                None
            }
            "session.delegation.created" if client(&message["delegation"]) => {
                let offset = timestamp(&message["offset_ms"])?;
                if offset <= self.last_yield {
                    return None;
                }
                let previous = std::mem::replace(&mut self.last_yield, offset);
                // TS waits 800 ms for late fragments. If all captions are late,
                // only the preceding client yield bounds this speech interval.
                let start = self
                    .earliest_input
                    .take()
                    .map_or(previous, |start| start.saturating_sub(800).max(previous));
                offset.checked_sub(start)
            }
            _ => None,
        }
    }
}
