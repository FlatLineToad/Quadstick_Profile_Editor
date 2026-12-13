//! The event log of the simulated controller (`firmware/core/evlog.h`): the ring in the `log` partition that the loader A
//! and the firmware B write, and that survives power-off and every update of B.
//!
//! It keeps what the flash would: the entries in order of `seq`, and when an entry fills its 4 KiB sector the next one is
//! erased, so the oldest sector's 128 entries go (the ring is 32 sectors, 4096 slots). It does not model a power cut in the
//! middle of an entry (the firmware skips an entry with a bad CRC: `firmware/tests/test_evlog.c`), nor a flash that cannot
//! be read (`busy`).

use std::collections::VecDeque;

use protocol::{LogEntry, LogPage};

/// Entries in a sector (`EVLOG_SECTOR / EVLOG_ENTRY`).
const PER_SECTOR: u32 = 4096 / 32;
/// Slots of the ring (`EVLOG_SLOTS`: 32 sectors).
const SLOTS: u32 = PER_SECTOR * 32;

#[derive(Debug, Clone)]
pub(crate) struct EvLog {
    /// The entries in the flash, oldest first.
    entries: VecDeque<LogEntry>,
    /// The `seq` of the next entry (1 on an empty log).
    next_seq: u32,
}

impl EvLog {
    /// An empty log (erased, or with nothing valid in it: the firmware starts it again at `seq` 1).
    pub(crate) fn new() -> Self {
        Self {
            entries: VecDeque::new(),
            next_seq: 1,
        }
    }

    /// Writes an entry with the next `seq`. On the flash entry `seq` goes to slot `(seq - 1) % 4096`; when it fills its
    /// sector, the next sector is erased and the entries in it (those `4096 - 128` behind) are lost (`evlog_append`).
    pub(crate) fn append(&mut self, boot: u16, writer: u8, ms: u32, kind: u8, data: [u8; 16]) {
        let seq = self.next_seq;
        self.next_seq = seq.saturating_add(1);
        self.entries.push_back(LogEntry {
            seq,
            boot,
            ms,
            kind,
            writer,
            data,
        });
        if seq.is_multiple_of(PER_SECTOR) {
            let erased_up_to = seq.saturating_add(PER_SECTOR).saturating_sub(SLOTS);
            while self.entries.front().is_some_and(|e| e.seq <= erased_up_to) {
                self.entries.pop_front();
            }
        }
    }

    /// A page of `log` (`evlog_read` and `logcmd_reply`): up to `n` entries with `seq` ≥ `from` (0 = from the oldest), in
    /// order, and the `seq` of the next one, or `None` when there are no more. A page always fits in a line: 10 entries
    /// with every number at its maximum are about 790 bytes.
    pub(crate) fn page(&self, from: u32, n: usize) -> LogPage {
        let mut after = self.entries.iter().filter(|e| e.seq >= from);
        let entries: Vec<LogEntry> = after.by_ref().take(n).copied().collect();
        LogPage {
            entries,
            next: after.next().map(|e| e.seq),
        }
    }

    /// Every entry, oldest first.
    pub(crate) fn entries(&self) -> Vec<LogEntry> {
        self.entries.iter().copied().collect()
    }

    /// The newest entry.
    pub(crate) fn newest(&self) -> Option<&LogEntry> {
        self.entries.back()
    }

    /// The version of B in the newest `LAUNCH_B` (`ldr_scan`): the last B that A saw, or `None` if A never launched one.
    pub(crate) fn last_launch(&self) -> Option<u32> {
        self.entries
            .iter()
            .rev()
            .find(|e| e.kind == LogEntry::LAUNCH_B)
            .map(|e| u32::from_le_bytes([e.data[0], e.data[1], e.data[2], e.data[3]]))
    }

    /// The version of A in the newest `A_UPDATED` (`ldr_scan`): the last A that said it was there.
    pub(crate) fn last_a_update(&self) -> Option<u32> {
        self.entries
            .iter()
            .rev()
            .find(|e| e.kind == LogEntry::A_UPDATED)
            .map(|e| u32::from_le_bytes([e.data[0], e.data[1], e.data[2], e.data[3]]))
    }

    /// The log has no entry at all.
    pub(crate) fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// The number of a new boot (`ldr_scan`): the newest entry's + 1, 1 on an empty log.
    pub(crate) fn next_boot(&self) -> u16 {
        self.newest().map_or(1, |e| e.boot.wrapping_add(1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn filled(n: u32) -> EvLog {
        let mut l = EvLog::new();
        for i in 0..n {
            l.append(1, 1, i, LogEntry::BOOT, [0; 16]);
        }
        l
    }

    #[test]
    fn pages_follow_seq_and_say_where_the_next_starts() {
        let l = filled(25);
        let p = l.page(0, 10);
        assert_eq!(
            (p.entries.first().unwrap().seq, p.entries.len(), p.next),
            (1, 10, Some(11))
        );
        let p = l.page(21, 10);
        assert_eq!((p.entries.len(), p.next), (5, None));
        let p = l.page(u32::MAX, 10);
        assert!(p.entries.is_empty() && p.next.is_none());
    }

    /// The ring as the firmware has it: 4096 slots, and the sector after the one that fills is erased. Up to 3968 + 127
    /// entries stay; filling the last sector erases the first, and the next ones keep going round in order.
    #[test]
    fn the_ring_loses_the_oldest_sector_when_it_wraps() {
        let l = filled(SLOTS - PER_SECTOR);
        assert_eq!(l.entries.len(), (SLOTS - PER_SECTOR) as usize);
        let l = filled(SLOTS - 1);
        assert_eq!(l.entries.len(), (SLOTS - 1) as usize, "the last slot free");
        let l = filled(SLOTS);
        assert_eq!(
            (l.entries.len(), l.entries.front().unwrap().seq),
            ((SLOTS - PER_SECTOR) as usize, PER_SECTOR + 1)
        );
        let l = filled(SLOTS + 3 * PER_SECTOR + 5);
        let seqs: Vec<u32> = l.entries.iter().map(|e| e.seq).collect();
        assert!(seqs.windows(2).all(|w| w[1] == w[0] + 1), "in order");
        assert_eq!(seqs.len(), (SLOTS - PER_SECTOR + 5) as usize);
        assert_eq!(l.page(0, 1).entries[0].seq, 4 * PER_SECTOR + 1);
    }
}
