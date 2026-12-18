//! Dates and times for the log, the diagnostics report, the controller's event log and the names of backups.
//!
//! On `time` since 2026-12-13: `chrono` is unmaintained (RUSTSEC-2026-0543). The texts are written here by hand,
//! with the same layout `chrono`'s `format` gave them, so nothing that reads them changes.

use time::{OffsetDateTime, UtcOffset};

/// Now, in UTC.
pub(crate) fn utc_now() -> OffsetDateTime {
    OffsetDateTime::now_utc()
}

/// Now, in the computer's local time; in UTC if the system does not give its offset.
pub(crate) fn local_now() -> OffsetDateTime {
    OffsetDateTime::now_local().unwrap_or_else(|_| OffsetDateTime::now_utc())
}

/// Milliseconds since 1970 as a moment in UTC; `None` outside the years -9999 to 9999.
pub(crate) fn from_unix_ms(ms: i64) -> Option<OffsetDateTime> {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000).ok()
}

/// `2026-12-13T18:00:00Z`: the moment in UTC, to the second.
pub(crate) fn iso_utc(t: OffsetDateTime) -> String {
    let t = t.to_offset(UtcOffset::UTC);
    format!("{}T{}Z", date(t, "-"), time_of_day(t, ":"))
}

/// `20261213T180000Z`: the moment in UTC, to the second, without separators (for file and folder names).
pub(crate) fn compact_utc(t: OffsetDateTime) -> String {
    let t = t.to_offset(UtcOffset::UTC);
    format!("{}T{}Z", date(t, ""), time_of_day(t, ""))
}

/// `2026-12-13 19:00:00`: the date and time as they are, in their own offset.
pub(crate) fn date_time(t: OffsetDateTime) -> String {
    format!("{} {}", date(t, "-"), time_of_day(t, ":"))
}

/// `19:00:00`: the time of day as it is, in its own offset.
pub(crate) fn hms(t: OffsetDateTime) -> String {
    time_of_day(t, ":")
}

fn date(t: OffsetDateTime, sep: &str) -> String {
    format!(
        "{:04}{sep}{:02}{sep}{:02}",
        t.year(),
        u8::from(t.month()),
        t.day()
    )
}

fn time_of_day(t: OffsetDateTime, sep: &str) -> String {
    format!(
        "{:02}{sep}{:02}{sep}{:02}",
        t.hour(),
        t.minute(),
        t.second()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_texts_keep_the_layout_chrono_gave_them() {
        let t = from_unix_ms(1_764_324_000_000).unwrap(); // 2025-11-28 10:00:00 UTC
        assert_eq!(iso_utc(t), "2025-11-28T10:00:00Z");
        assert_eq!(compact_utc(t), "20251128T100000Z");
        assert_eq!(date_time(t), "2025-11-28 10:00:00");
        assert_eq!(hms(t), "10:00:00");
    }

    #[test]
    fn a_moment_in_another_offset_is_written_in_utc_by_the_utc_texts() {
        let t = from_unix_ms(1_764_324_000_000)
            .unwrap()
            .to_offset(UtcOffset::from_hms(1, 0, 0).unwrap());
        assert_eq!(hms(t), "11:00:00");
        assert_eq!(iso_utc(t), "2025-11-28T10:00:00Z");
        assert_eq!(compact_utc(t), "20251128T100000Z");
    }

    #[test]
    fn milliseconds_round_down_to_the_second_also_before_1970() {
        assert_eq!(
            iso_utc(from_unix_ms(1_999).unwrap()),
            "1970-01-01T00:00:01Z"
        );
        assert_eq!(iso_utc(from_unix_ms(-1).unwrap()), "1969-12-31T23:59:59Z");
    }

    #[test]
    fn a_moment_out_of_range_is_none() {
        assert!(from_unix_ms(i64::MAX).is_none());
        assert!(from_unix_ms(i64::MIN).is_none());
    }
}
