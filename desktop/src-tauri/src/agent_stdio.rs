//! Bounded, newline-delimited stdio for the desktop’s local agents.
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::ChildStdin,
    sync::mpsc::{channel, Sender, SyncSender},
};

pub(crate) enum Event {
    Line(String),
    Stderr(String),
    /// stdout closed, or could not be read
    Closed(Option<String>),
}

/// Bounded even when the agent never ends a line.
fn read_line(reader: &mut impl BufRead, limit: usize) -> Result<Option<String>, String> {
    let mut line = Vec::new();
    loop {
        let buffer = reader
            .fill_buf()
            .map_err(|e| format!("Could not read the agent's output: {e}"))?;
        if buffer.is_empty() {
            if line.is_empty() {
                return Ok(None);
            }
            break;
        }
        let newline = buffer.iter().position(|b| *b == b'\n');
        let count = newline.unwrap_or(buffer.len());
        if line.len() + count > limit {
            return Err("The agent's output exceeded the line limit. The run was stopped; retry with a smaller tool result.".into());
        }
        line.extend_from_slice(&buffer[..count]);
        reader.consume(count + usize::from(newline.is_some()));
        if newline.is_some() {
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            break;
        }
    }
    Ok(Some(String::from_utf8_lossy(&line).into_owned()))
}

pub(crate) fn pump(
    source: impl Read + Send + 'static,
    limit: usize,
    sender: SyncSender<Event>,
    stderr: bool,
) {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(source);
        loop {
            let event = match read_line(&mut reader, limit) {
                Ok(Some(line)) if stderr => Event::Stderr(line),
                Ok(Some(line)) => Event::Line(line),
                // stderr ending says nothing about the run
                Ok(None) | Err(_) if stderr => break,
                Ok(None) => Event::Closed(None),
                Err(error) => Event::Closed(Some(error)),
            };
            let closed = matches!(event, Event::Closed(_));
            if sender.send(event).is_err() || closed {
                break;
            }
        }
    });
}

/// The agent's input, written from a thread of its own. A write to an agent
/// that has stopped reading blocks once the pipe is full, and a prompt is
/// larger than a pipe; the loop that watches the stop flag and the clocks must
/// never wait on one. Ending the process breaks the pipe, which ends the thread.
pub(crate) fn writer(mut stdin: ChildStdin, events: SyncSender<Event>) -> Sender<String> {
    let (sender, lines) = channel::<String>();
    std::thread::spawn(move || {
        for line in lines {
            if let Err(error) = stdin
                .write_all(line.as_bytes())
                .and_then(|()| stdin.flush())
            {
                let _ = events.send(Event::Closed(Some(format!(
                    "Could not reach the agent: {error}"
                ))));
                break;
            }
        }
    });
    sender
}

/// Queues a message for the agent; never blocks.
pub(crate) fn send(stdin: &Sender<String>, message: &Value) -> Result<(), String> {
    let mut line = message.to_string();
    line.push('\n');
    stdin
        .send(line)
        .map_err(|_| "Could not reach the agent".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_past_the_limit_is_an_error_not_an_allocation() {
        let mut reader = std::io::Cursor::new(vec![b'x'; 100]);
        assert!(read_line(&mut reader, 50).is_err());
        let mut reader = std::io::Cursor::new(b"one\r\ntwo".to_vec());
        assert_eq!(read_line(&mut reader, 50).unwrap().as_deref(), Some("one"));
        assert_eq!(read_line(&mut reader, 50).unwrap().as_deref(), Some("two"));
        assert_eq!(read_line(&mut reader, 50).unwrap(), None);
    }
}
