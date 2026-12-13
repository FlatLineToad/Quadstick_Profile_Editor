//! The visible log of what was done (connected, saved, errors), with the local time.

use std::collections::VecDeque;

use serde::Serialize;
use ts_rs::TS;

/// How many entries are kept: the last 200 (they are also those of the diagnostics report).
pub(crate) const MAX_ENTRIES: usize = 200;

/// A log line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct LogEntry {
    /// Local time, `HH:MM:SS`.
    pub time: String,
    /// `info`, `warn` or `error` (the same levels as the controller's `log` events).
    pub level: String,
    /// What happened, in English (the log is not translated).
    pub text: String,
}

/// The level of an entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Level {
    Info,
    Warn,
    Error,
}

impl Level {
    fn as_text(self) -> &'static str {
        match self {
            Self::Info => "info",
            Self::Warn => "warn",
            Self::Error => "error",
        }
    }

    /// The level of a controller `log` event; anything unknown, as `info`.
    pub(crate) fn from_controller(level: &str) -> Self {
        match level {
            "warn" => Self::Warn,
            "error" => Self::Error,
            _ => Self::Info,
        }
    }
}

/// The last [`MAX_ENTRIES`] entries, from oldest to newest.
#[derive(Debug, Default)]
pub(crate) struct Log {
    entries: VecDeque<LogEntry>,
}

impl Log {
    /// Records an entry with the current time and returns it.
    pub(crate) fn record(&mut self, level: Level, text: String) -> LogEntry {
        let e = LogEntry {
            time: chrono::Local::now().format("%H:%M:%S").to_string(),
            level: level.as_text().to_owned(),
            text,
        };
        if self.entries.len() == MAX_ENTRIES {
            self.entries.pop_front();
        }
        self.entries.push_back(e.clone());
        e
    }

    pub(crate) fn entries(&self) -> impl Iterator<Item = &LogEntry> {
        self.entries.iter()
    }

    /// The last `max` entries (or all of them, if there are fewer), from oldest to newest.
    pub(crate) fn latest(&self, max: usize) -> Vec<LogEntry> {
        let skip = self.entries.len().saturating_sub(max);
        self.entries.iter().skip(skip).cloned().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_last_200_with_the_time() {
        let mut r = Log::default();
        for i in 0..250 {
            r.record(Level::Info, format!("entry {i}"));
        }
        let v: Vec<&LogEntry> = r.entries().collect();
        assert_eq!(v.len(), MAX_ENTRIES);
        assert_eq!(v[0].text, "entry 50");
        assert_eq!(v[199].text, "entry 249");
        let h = &v[0].time;
        assert_eq!(h.len(), 8, "{h}");
        assert_eq!(&h[2..3], ":");
        assert_eq!(&h[5..6], ":");
        assert!(h.chars().filter(char::is_ascii_digit).count() == 6, "{h}");
    }

    #[test]
    fn latest_are_the_newest_in_order() {
        let mut r = Log::default();
        assert!(r.latest(5).is_empty());
        for i in 0..10 {
            r.record(Level::Info, format!("entry {i}"));
        }
        let texts = |v: Vec<LogEntry>| v.into_iter().map(|e| e.text).collect::<Vec<_>>();
        assert_eq!(
            texts(r.latest(3)),
            ["entry 7", "entry 8", "entry 9"],
            "the latest, from oldest to newest"
        );
        assert!(r.latest(0).is_empty());
        assert_eq!(r.latest(10).len(), 10);
        assert_eq!(
            r.latest(1000).len(),
            10,
            "asking for more than there are does not fail"
        );
        // With the log full there are only MAX_ENTRIES.
        for i in 10..300 {
            r.record(Level::Info, format!("entry {i}"));
        }
        assert_eq!(r.latest(500).len(), MAX_ENTRIES);
        assert_eq!(r.latest(1)[0].text, "entry 299");
    }

    #[test]
    fn levels() {
        let mut r = Log::default();
        assert_eq!(r.record(Level::Warn, String::new()).level, "warn");
        assert_eq!(r.record(Level::Error, String::new()).level, "error");
        assert_eq!(Level::from_controller("warn"), Level::Warn);
        assert_eq!(Level::from_controller("error"), Level::Error);
        assert_eq!(Level::from_controller("something else"), Level::Info);
    }
}
