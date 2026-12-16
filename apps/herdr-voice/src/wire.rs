use crate::connection::{Connection, HttpStream, Socket};
use anyhow::{Context, Result, bail};
use futures_util::SinkExt;
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::Message;

pub struct Transport {
    pub socket: Socket,
    pub events: Events,
}

pub struct Events {
    stream: HttpStream,
    buffered: Vec<u8>,
    cursor: usize,
}

impl Transport {
    pub async fn open(connection: &Connection, client: &str, token: Option<&str>) -> Result<Self> {
        // Registration must precede audio: the server checks the client identity.
        let mut events = Events {
            stream: connection
                .request(&format!("/api/events?client={client}&piEvents=0"), None)
                .await?,
            buffered: Vec::new(),
            cursor: 0,
        };
        if let Some(token) = token {
            loop {
                let event = events.next().await?;
                if event["type"] == "ready" && event["takeoverToken"] == token {
                    break;
                }
            }
        }
        let mut transport = Self {
            socket: connection
                .websocket(&format!("/api/audio?client={client}"))
                .await?,
            events,
        };
        let mut start = json!({"type":"start","mode":"conversation","playbackDrain":true});
        if let Some(token) = token {
            start["takeoverToken"] = token.into();
        }
        transport.send(start).await?;
        Ok(transport)
    }

    pub async fn send(&mut self, value: Value) -> Result<()> {
        self.socket
            .send(Message::Text(value.to_string().into()))
            .await?;
        Ok(())
    }

    pub async fn replacement(connection: &Connection, client: &str, token: &str) -> Result<Self> {
        let replace = async {
            loop {
                match Self::open(connection, client, Some(token)).await {
                    Ok(transport) => return Ok(transport),
                    Err(_) => tokio::time::sleep(std::time::Duration::from_millis(200)).await,
                }
            }
        };
        tokio::time::timeout(std::time::Duration::from_secs(20), replace)
            .await
            .context("Transferred Pi session did not become ready; select its pane and reconnect")?
    }

    pub async fn close(&mut self) {
        // Socket close alone is device-only; explicit Disconnect sends Stop first.
        let _ =
            tokio::time::timeout(std::time::Duration::from_secs(1), self.socket.close(None)).await;
    }
}

impl Events {
    pub async fn next(&mut self) -> Result<Value> {
        loop {
            if let Some(rel_end) = self.buffered[self.cursor..]
                .iter()
                .position(|b| *b == b'\n')
            {
                let line_start = self.cursor;
                let line_end = self.cursor + rel_end;
                self.cursor = line_end + 1;
                let line = std::str::from_utf8(&self.buffered[line_start..line_end])?
                    .trim_end_matches('\r');
                let parsed = line.strip_prefix("data:").map(|data| {
                    serde_json::from_str(data.trim()).context("Invalid voice server event")
                });
                if self.cursor == self.buffered.len() {
                    self.buffered.clear();
                    self.cursor = 0;
                } else if self.cursor >= 4096 && self.cursor * 2 >= self.buffered.len() {
                    self.buffered.copy_within(self.cursor.., 0);
                    self.buffered.truncate(self.buffered.len() - self.cursor);
                    self.cursor = 0;
                }
                if let Some(result) = parsed {
                    return result;
                }
                continue;
            }
            if self.cursor > 0 {
                self.buffered.copy_within(self.cursor.., 0);
                self.buffered.truncate(self.buffered.len() - self.cursor);
                self.cursor = 0;
            }
            let bytes = self
                .stream
                .next()
                .await?
                .context("Voice server updates ended; reconnect from the panel")?;
            if self.buffered.len() + bytes.len() > 1024 * 1024 {
                bail!("Voice server event is too large");
            }
            self.buffered.extend_from_slice(&bytes);
        }
    }
}
