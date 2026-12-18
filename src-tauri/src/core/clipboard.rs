use super::ipc::{ErrorCode, IpcError, valid_request_id};
use serde::Deserialize;
use std::time::{Duration, Instant};
use ts_rs::TS;

// Count UTF-16 code units so the sender, the accumulator and Windows agree on
// offsets. Even a fully JSON-escaped chunk fits in the dedicated 1 MiB envelope.
pub const CHUNK_UNITS: usize = 128 * 1024;
pub const MAX_UNITS: usize = 16 * 1024 * 1024;
pub const COPY_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Deserialize, TS)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum ToolCopy {
    Chunk {
        id: String,
        offset: u32,
        total: u32,
        text: String,
    },
    Cancel {
        id: String,
    },
}

// One bounded transfer across all windows. Never derive Debug for tool content.
#[derive(Default)]
pub struct CopyBuffer(Option<Transfer>);

struct Transfer {
    owner: String,
    id: String,
    started: Instant,
    total: usize,
    units: Vec<u16>,
}

pub enum CopyStep {
    Started,
    Pending,
    Cancelled,
    Ready(Vec<u16>),
}

fn invalid() -> IpcError {
    IpcError::new(
        ErrorCode::InvalidArgument,
        "复制内容无效或不完整，请重新复制。",
        false,
    )
}

impl CopyBuffer {
    pub fn discard(&mut self, owner: &str) {
        if self.0.as_ref().is_some_and(|t| t.owner == owner) {
            self.0 = None;
        }
    }

    pub fn expire(&mut self, now: Instant) {
        if self
            .0
            .as_ref()
            .is_some_and(|t| now.duration_since(t.started) >= COPY_TIMEOUT)
        {
            self.0 = None;
        }
    }

    pub fn accept(
        &mut self,
        owner: &str,
        request: ToolCopy,
        now: Instant,
    ) -> Result<CopyStep, IpcError> {
        self.expire(now);
        let (id, offset, total, text) = match request {
            ToolCopy::Cancel { id } => {
                if !valid_request_id(&id) {
                    return Err(invalid());
                }
                if self.0.as_ref().is_some_and(|t| t.id == id) {
                    self.discard(owner);
                }
                return Ok(CopyStep::Cancelled);
            }
            ToolCopy::Chunk {
                id,
                offset,
                total,
                text,
            } => (id, offset as usize, total as usize, text),
        };
        if let Some(current) = &self.0
            && (current.owner != owner || current.id != id)
        {
            return Err(IpcError::new(
                ErrorCode::Conflict,
                "另一项复制尚未完成，请稍后重试。",
                true,
            ));
        }
        // Taking the matching transfer first ensures a broken sequence is never resumed.
        let previous = self.0.take();
        if !valid_request_id(&id)
            || text.is_empty()
            || text.contains('\0')
            || !(1..=MAX_UNITS).contains(&total)
        {
            return Err(invalid());
        }
        let count = text.encode_utf16().count();
        // Only the final chunk can be short. A boundary before a surrogate
        // pair may leave a single unused unit in a non-final chunk.
        if count > CHUNK_UNITS
            || offset > total
            || count > total - offset
            || (count < total - offset && count < CHUNK_UNITS - 1)
        {
            return Err(invalid());
        }
        let mut transfer = match previous {
            Some(t) if t.total == total && t.units.len() == offset => t,
            None if offset == 0 => Transfer {
                owner: owner.into(),
                id,
                started: now,
                total,
                units: Vec::with_capacity(total + 1),
            },
            _ => return Err(invalid()),
        };
        transfer.units.extend(text.encode_utf16());
        if transfer.units.len() == total {
            transfer.units.push(0);
            return Ok(CopyStep::Ready(transfer.units));
        }
        self.0 = Some(transfer);
        Ok(if offset == 0 {
            CopyStep::Started
        } else {
            CopyStep::Pending
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWNER: &str = "tool-json";
    const OTHER: &str = "tool-base64";
    const N: usize = CHUNK_UNITS;

    fn chunk(id: &str, offset: usize, total: usize, text: &str) -> ToolCopy {
        ToolCopy::Chunk {
            id: id.into(),
            offset: offset as u32,
            total: total as u32,
            text: text.into(),
        }
    }

    fn started(now: Instant) -> CopyBuffer {
        let mut buffer = CopyBuffer::default();
        let first = chunk("a", 0, N + 1, &"x".repeat(N));
        assert!(matches!(
            buffer.accept(OWNER, first, now),
            Ok(CopyStep::Started)
        ));
        buffer
    }

    #[test]
    fn publishes_only_complete_text_in_utf16_with_one_terminator() {
        let now = Instant::now();
        let mut buffer = CopyBuffer::default();
        let first = "中".repeat(N - 1);
        let second = "🦀".repeat(N / 2);
        let last = "\r\n\n\t ";
        let text = format!("{first}{second}{last}");
        let total = text.encode_utf16().count();
        let mut send =
            |offset, part: &str| buffer.accept(OWNER, chunk("a", offset, total, part), now);
        assert!(matches!(send(0, &first), Ok(CopyStep::Started)));
        assert!(matches!(send(N - 1, &second), Ok(CopyStep::Pending)));
        let Ok(CopyStep::Ready(units)) = send(2 * N - 1, last) else {
            panic!()
        };
        assert!(units.into_iter().eq(text.encode_utf16().chain([0])));
        assert!(buffer.0.is_none());
        assert!(matches!(buffer.accept(OTHER, chunk("b", 0, 1, " "), now),
            Ok(CopyStep::Ready(units)) if units == [32, 0]));
    }

    #[test]
    fn rejects_malformed_or_out_of_budget_chunks_before_buffering() {
        let mut buffer = CopyBuffer::default();
        for bad in [
            chunk("!", 0, 1, "a"),
            chunk("a", 0, 0, ""),
            chunk("a", 0, 3, "a\0b"),
            chunk("a", 0, 1, "🦀"),
            chunk("a", 0, N + 1, &"a".repeat(N + 1)),
            chunk("a", 0, MAX_UNITS + 1, &"a".repeat(N)),
            chunk("a", 0, MAX_UNITS, "a"),
            chunk("a", 1, 2, "b"),
            chunk("a", u32::MAX as usize, 1, "x"),
        ] {
            assert!(matches!(
                buffer.accept(OWNER, bad, Instant::now()),
                Err(IpcError {
                    code: ErrorCode::InvalidArgument,
                    ..
                })
            ));
            assert!(buffer.0.is_none());
        }
    }

    #[test]
    fn rejects_foreign_chunks_and_cancellation_without_destroying_the_original() {
        let now = Instant::now();
        let mut buffer = started(now);
        for (owner, id) in [(OTHER, "a"), (OWNER, "b")] {
            assert!(matches!(
                buffer.accept(owner, chunk(id, N, N + 1, "y"), now),
                Err(IpcError {
                    code: ErrorCode::Conflict,
                    ..
                })
            ));
            let cancel = ToolCopy::Cancel { id: id.into() };
            assert!(matches!(
                buffer.accept(owner, cancel, now),
                Ok(CopyStep::Cancelled)
            ));
        }
        buffer.discard(OTHER);
        assert!(matches!(
            buffer.accept(OWNER, chunk("a", N, N + 1, "y"), now),
            Ok(CopyStep::Ready(_))
        ));
    }

    #[test]
    fn broken_sequence_cannot_resume() {
        let now = Instant::now();
        for bad in [
            chunk("a", 0, N + 1, &"x".repeat(N)),
            chunk("a", N - 1, N + 1, "yz"),
            chunk("a", N, N + 2, "yz"),
            chunk("a", N, N + 1, "\0"),
        ] {
            let mut buffer = started(now);
            assert!(buffer.accept(OWNER, bad, now).is_err());
            assert!(
                buffer
                    .accept(OWNER, chunk("a", N, N + 1, "y"), now)
                    .is_err()
            );
        }
    }

    #[test]
    fn cancel_window_loss_and_timeout_release_incomplete_content() {
        let now = Instant::now();
        let mut buffer = started(now);
        let cancel = ToolCopy::Cancel { id: "a".into() };
        assert!(matches!(
            buffer.accept(OWNER, cancel, now),
            Ok(CopyStep::Cancelled)
        ));
        assert!(buffer.0.is_none());
        let mut buffer = started(now);
        buffer.discard(OWNER);
        assert!(buffer.0.is_none());
        let mut buffer = started(now);
        buffer.expire(now + COPY_TIMEOUT / 2);
        assert!(buffer.0.is_some());
        assert!(
            buffer
                .accept(OWNER, chunk("a", N, N + 1, "y"), now + COPY_TIMEOUT)
                .is_err()
        );
        assert!(buffer.0.is_none());
    }

    #[test]
    fn rejects_unrecognized_operations_and_extra_fields() {
        for json in [
            r#"{"action":"read","id":"a"}"#,
            r#"{"action":"cancel","id":"a","text":"ignored"}"#,
            r#"{"action":"chunk","id":"a","offset":0,"total":1,"text":"a","owner":"tool-json"}"#,
        ] {
            assert!(serde_json::from_str::<ToolCopy>(json).is_err());
        }
    }
}
