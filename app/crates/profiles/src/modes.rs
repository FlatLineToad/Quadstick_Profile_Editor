//! What the controller does with **every** mode of a profile and with each of its rows.
//!
//! [`walk`] goes through the modes the app shows (`qcm-config`) and pairs each one, by the row of its keyword, with the
//! profile sheet the firmware reads there ([`format::read`], a copy of `qs_parse`). From the firmware it takes the number
//! of the mode, its channel and the row where it ends it; each row of the mode then goes through [`evaluate`], like mode 1
//! always did. What it imitates is `on_sheet` and `on_binding` of `firmware/core/qs_run.c` (and `handle_row` of
//! `qs_csv.c`):
//!
//! - the firmware loads [`MAX_MODES`] profile sheets: the rest are ignored ([`ModeState::Ignored`]);
//! - a mode whose channel is neither `usb` nor `both` stays in the cycle of modes, but none of its rows runs
//!   ([`ModeState::NotUsb`]);
//! - it loads at most [`MAX_ROWS_PER_MODE`] rows per mode: the next one that would run is skipped. The preferences the
//!   mode sets (`mouse_speed,normal,200`) do not count, and neither does a row skipped for another reason;
//! - it does not read a row over [`format::LINE_MAX`] bytes;
//! - if it numbers the modes differently from the app ([`format::mode_divergence`]), from there on what it runs as a
//!   mode is not what the app shows ([`ModeState::Misread`]).

use protocol::{Capabilities, Fitted};
use qcm_config::{ProfileFile, SheetType};
use serde::Serialize;

use crate::RowReason;
use crate::format::{self, SheetKind};
use crate::importer::{Verdict, evaluate, is_assignment};

/// The profile sheets the firmware loads as modes (`QS_MAX_MODES` in `firmware/core/qs_run.h`).
pub const MAX_MODES: usize = 16;
/// The rows the firmware loads per mode (`QS_MAX_ROWS` in `firmware/core/qs_run.h`).
pub const MAX_ROWS_PER_MODE: usize = 128;

/// What the controller does with a mode of the file. In JSON the code goes in `code` and its parameters beside it
/// (`{"code":"not_usb","channel":"bluetooth"}`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum ModeState {
    /// The controller loads it and runs its rows (those it can).
    Runs,
    /// Its channel (cell C of its third row, as the firmware reads it) is neither `usb` nor `both`: the controller keeps
    /// it in the cycle of modes but runs none of its rows.
    NotUsb { channel: String },
    /// Beyond the `max` modes the controller loads.
    Ignored { max: u32 },
    /// The controller numbers the modes differently from this one on (see [`format::mode_divergence`]).
    Misread,
}

/// What the controller does with a row of a mode.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RowVerdict {
    /// Row number (from 1) in the text.
    pub row: usize,
    pub verdict: Verdict,
}

/// What the controller does with a mode of the file and with each of its rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ModeVerdict {
    /// The mode's number as the app shows it (from 1).
    pub n: u32,
    /// Its name, if it has one.
    pub name: Option<String>,
    pub state: ModeState,
    /// Its index in `profile.document.sheets`.
    pub sheet: usize,
    /// The rows that are an assignment ([`is_assignment`]), in file order.
    pub rows: Vec<RowVerdict>,
}

/// The modes of a profile, in order, and whether the controller would run the factory profile instead.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Walk {
    pub modes: Vec<ModeVerdict>,
    /// With this text the controller would discard the profile and run the factory one ([`format::uses_factory`]). The
    /// verdicts of the rows are still what `qs_load` does with each one.
    pub uses_factory_profile: bool,
}

/// `n` as the `u32` of a reason; the limits here are small.
fn as_u32(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// What the controller does with every mode of `profile` and with each of its rows. `text` is the CSV of `profile` as it
/// is sent to the controller, which is what the firmware reads.
///
/// The reason of a row, in priority order: a row the firmware does not read for being too long; the state of its mode
/// ([`ModeState`]); a row after the one where the firmware ends the mode, earlier than the app; what [`evaluate`] says;
/// and, last, a row that would run when the mode already has [`MAX_ROWS_PER_MODE`]. The reasons from here put
/// `supported` to `false` and keep `available` (and `mode_setting`) from [`evaluate`].
pub(crate) fn walk(
    profile: &ProfileFile,
    text: &str,
    caps: &Capabilities,
    fitted: &Fitted,
) -> Walk {
    let reading = format::read(text.as_bytes());
    let seen = format::seen_sheets(profile);
    // From this mode (from 0) on the firmware numbers the modes differently: none if they all match.
    let misread_from = format::mode_divergence(&reading, &seen).map_or(usize::MAX, |d| d.index);
    let controller_modes: Vec<&format::ReadSheet> = reading
        .sheets
        .iter()
        .filter(|h| h.kind == SheetKind::Profile)
        .collect();
    let modes = profile
        .document
        .sheets
        .iter()
        .enumerate()
        .filter(|(_, s)| s.sheet_type == SheetType::ProfileName)
        .enumerate()
        .map(|(i, (sheet, mode))| {
            // Before the divergence, mode `i` of the app is the firmware's `i`-th profile sheet.
            let controller = controller_modes.get(i).filter(|_| i < misread_from);
            let state = match controller {
                // Past the modes it loads, the firmware reaches none, whatever it reads on that row (`mode_divergence`
                // does not compare there); a divergence before it still makes it `Misread`.
                _ if i >= MAX_MODES && i < misread_from => ModeState::Ignored {
                    max: as_u32(MAX_MODES),
                },
                None => ModeState::Misread,
                Some(h) if !format::channel_that_runs(&h.channel) => ModeState::NotUsb {
                    channel: String::from_utf8_lossy(&h.channel).into_owned(),
                },
                Some(_) => ModeState::Runs,
            };
            // The row where the firmware ends the mode, if it ends it before the app does.
            let app_end = seen.get(sheet).and_then(|s| s.end);
            let ends_early = controller
                .and_then(|h| h.end)
                .filter(|&end| format::ends_before(Some(end), app_end));
            let mode_reason = match &state {
                ModeState::Runs => None,
                ModeState::NotUsb { .. } => Some(RowReason::ModeNotUsb),
                ModeState::Ignored { max } => Some(RowReason::ModeIgnored { max: *max }),
                ModeState::Misread => Some(RowReason::ModeMisread),
            };
            // The rows the firmware has loaded in this mode so far.
            let mut loaded = 0;
            let rows = mode
                .bindings
                .iter()
                .filter(|b| is_assignment(b))
                .map(|b| {
                    let mut verdict = evaluate(b, caps, fitted);
                    let runs = verdict.supported && !verdict.mode_setting;
                    let reason = if reading.is_long(b.row) {
                        Some(RowReason::RowTooLong {
                            max: as_u32(format::LINE_MAX),
                        })
                    } else if let Some(reason) = &mode_reason {
                        Some(reason.clone())
                    } else if let Some(end) = ends_early.filter(|&end| b.row >= end) {
                        Some(RowReason::ModeEndsEarly { row: end })
                    } else if runs && loaded >= MAX_ROWS_PER_MODE {
                        Some(RowReason::TooManyRows {
                            max: as_u32(MAX_ROWS_PER_MODE),
                        })
                    } else {
                        None
                    };
                    match reason {
                        Some(reason) => {
                            verdict.supported = false;
                            verdict.reason = Some(reason);
                        }
                        None if runs => loaded += 1,
                        None => {}
                    }
                    RowVerdict {
                        row: b.row,
                        verdict,
                    }
                })
                .collect();
            ModeVerdict {
                n: as_u32(i + 1),
                name: (!mode.mode_name.is_empty()).then(|| mode.mode_name.clone()),
                state,
                sheet,
                rows,
            }
        })
        .collect();
    Walk {
        modes,
        uses_factory_profile: format::uses_factory(&reading),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::RowReason;
    use crate::format::{self, Divergence, SheetKind, mode_divergence};
    use protocol::{Capabilities, Fitted};
    use qcm_config::ProfileFile;

    const ALL: Fitted = Fitted {
        ps: [true; 4],
        lip: true,
        joy: true,
        in_jack: true,
    };
    /// A row the controller runs.
    const RUNS: &str = "A,normal,mp_center_puff";
    const ONE_ROW: &[&str] = &[RUNS];

    /// A profile with one mode per `(name, channel, rows)`, each closed by a blank line.
    fn modes(spec: &[(&str, &str, &[&str])]) -> String {
        let mut text = String::from("QuadStick Configuration,Version 1.5,,Test\n");
        for (name, channel, rows) in spec {
            text.push_str(&format!("Profile Name,,{name}\n"));
            text.push_str("test.csv\n");
            text.push_str(&format!("XBox Outputs,Function,{channel}\n"));
            for row in *rows {
                text.push_str(row);
                text.push('\n');
            }
            text.push('\n');
        }
        text
    }

    fn run(text: &str) -> Walk {
        let p = ProfileFile::load(text);
        walk(&p, text, &Capabilities::v1(), &ALL)
    }

    /// The reasons of the rows of a mode, in file order.
    fn reasons(m: &ModeVerdict) -> Vec<Option<RowReason>> {
        m.rows.iter().map(|r| r.verdict.reason.clone()).collect()
    }

    fn states(w: &Walk) -> Vec<ModeState> {
        w.modes.iter().map(|m| m.state.clone()).collect()
    }

    /// The row (from 1) of the first line of `text` that starts with `prefix`.
    fn row_of(text: &str, prefix: &str) -> usize {
        text.lines()
            .position(|l| l.starts_with(prefix))
            .expect("the line is in the text")
            + 1
    }

    fn three_usb_modes() -> String {
        modes(&[
            ("One", "usb", ONE_ROW),
            ("Two", "usb", ONE_ROW),
            ("Three", "usb", ONE_ROW),
        ])
    }

    #[test]
    fn three_usb_modes_are_numbered_and_run() {
        let w = run(&three_usb_modes());
        assert_eq!(w.modes.iter().map(|m| m.n).collect::<Vec<_>>(), [1, 2, 3]);
        assert_eq!(
            states(&w),
            [ModeState::Runs, ModeState::Runs, ModeState::Runs]
        );
        assert_eq!(
            w.modes
                .iter()
                .map(|m| m.name.as_deref())
                .collect::<Vec<_>>(),
            [Some("One"), Some("Two"), Some("Three")]
        );
        assert_eq!(
            w.modes.iter().map(|m| m.sheet).collect::<Vec<_>>(),
            [0, 1, 2]
        );
        for m in &w.modes {
            assert_eq!(reasons(m), [None], "mode {}", m.n);
            assert!(m.rows[0].verdict.supported, "mode {}", m.n);
        }
    }

    #[test]
    fn a_bluetooth_mode_runs_none_of_its_rows() {
        let w = run(&modes(&[
            ("One", "usb", ONE_ROW),
            (
                "Two",
                "bluetooth",
                &[RUNS, "increment_mode,normal,right_sip"],
            ),
        ]));
        assert_eq!(
            states(&w),
            [
                ModeState::Runs,
                ModeState::NotUsb {
                    channel: "bluetooth".to_owned()
                }
            ]
        );
        assert_eq!(reasons(&w.modes[0]), [None]);
        assert_eq!(
            reasons(&w.modes[1]),
            [Some(RowReason::ModeNotUsb), Some(RowReason::ModeNotUsb)]
        );
        for r in &w.modes[1].rows {
            assert!(!r.verdict.supported, "row {}", r.row);
            assert!(r.verdict.available, "row {}", r.row);
        }
    }

    #[test]
    fn channel_case_and_both() {
        let w = run(&modes(&[
            ("One", "USB", ONE_ROW),
            ("Two", "Both", ONE_ROW),
            ("Three", "", ONE_ROW),
            ("Four", "none", ONE_ROW),
        ]));
        assert_eq!(
            states(&w),
            [
                ModeState::Runs,
                ModeState::Runs,
                ModeState::NotUsb {
                    channel: String::new()
                },
                ModeState::NotUsb {
                    channel: "none".to_owned()
                },
            ]
        );
    }

    #[test]
    fn modes_beyond_16_are_ignored() {
        let names: Vec<String> = (1..=18).map(|i| format!("M{i}")).collect();
        let spec: Vec<(&str, &str, &[&str])> =
            names.iter().map(|n| (n.as_str(), "usb", ONE_ROW)).collect();
        let w = run(&modes(&spec));
        assert_eq!(w.modes.len(), 18);
        for m in &w.modes[..16] {
            assert_eq!(m.state, ModeState::Runs, "mode {}", m.n);
            assert_eq!(reasons(m), [None], "mode {}", m.n);
        }
        for m in &w.modes[16..] {
            assert_eq!(m.state, ModeState::Ignored { max: 16 }, "mode {}", m.n);
            assert_eq!(
                reasons(m),
                [Some(RowReason::ModeIgnored { max: 16 })],
                "mode {}",
                m.n
            );
            assert!(!m.rows[0].verdict.supported, "mode {}", m.n);
        }
    }

    #[test]
    fn the_129th_runnable_row_is_over_the_limit() {
        let rows = vec![RUNS; 130];
        let w = run(&modes(&[("One", "usb", &rows)]));
        let r = reasons(&w.modes[0]);
        assert_eq!(r.len(), 130);
        assert!(r[..128].iter().all(Option::is_none), "{r:?}");
        assert!(w.modes[0].rows[..128].iter().all(|r| r.verdict.supported));
        assert_eq!(
            r[128..],
            [
                Some(RowReason::TooManyRows { max: 128 }),
                Some(RowReason::TooManyRows { max: 128 })
            ]
        );
        assert!(w.modes[0].rows[128..].iter().all(|r| !r.verdict.supported));
    }

    /// The preferences a mode sets (`mouse_speed,normal,200`) are not rows of the mode for the firmware: they do not count
    /// towards its 128 rows and still run past them.
    #[test]
    fn a_mode_setting_after_the_limit_still_runs() {
        let mut rows = vec![RUNS; 128];
        rows.push("mouse_speed,normal,200");
        rows.push("B,normal,mp_left_puff");
        let w = run(&modes(&[("One", "usb", &rows)]));
        let m = &w.modes[0];
        assert_eq!(m.rows.len(), 130);
        assert!(m.rows[..128].iter().all(|r| r.verdict.reason.is_none()));
        let setting = &m.rows[128].verdict;
        assert_eq!(setting.reason, None);
        assert!(setting.supported && setting.mode_setting);
        assert_eq!(
            m.rows[129].verdict.reason,
            Some(RowReason::TooManyRows { max: 128 })
        );
        assert!(!m.rows[129].verdict.supported);
    }

    /// A row the controller skips for another reason does not take one of the 128 places: with 127 that run, the skipped
    /// one and two more, the first of those is the 128th that runs and only the second is over the limit.
    #[test]
    fn a_skipped_row_does_not_use_up_the_limit() {
        let mut rows = vec![RUNS; 127];
        rows.push("A,macro,mp_center_puff");
        rows.push(RUNS);
        rows.push(RUNS);
        let w = run(&modes(&[("One", "usb", &rows)]));
        let r = reasons(&w.modes[0]);
        assert!(r[..127].iter().all(Option::is_none), "{r:?}");
        assert_eq!(r[127], Some(RowReason::UnsupportedFunction));
        assert_eq!(r[128], None, "the macro row used up a place");
        assert!(w.modes[0].rows[128].verdict.supported);
        assert_eq!(r[129], Some(RowReason::TooManyRows { max: 128 }));
    }

    #[test]
    fn a_mode_the_controller_ends_early() {
        let text = modes(&[
            ("One", "usb", ONE_ROW),
            (
                "Two",
                "usb",
                &[RUNS, "Preferences2,,lip", "B,normal,mp_left_puff"],
            ),
        ]);
        let end = row_of(&text, "Preferences2");
        let w = run(&text);
        assert_eq!(states(&w), [ModeState::Runs, ModeState::Runs]);
        assert_eq!(
            reasons(&w.modes[1]),
            [
                None,
                Some(RowReason::ModeEndsEarly { row: end }),
                Some(RowReason::ModeEndsEarly { row: end })
            ]
        );
        assert!(w.modes[1].rows[1..].iter().all(|r| !r.verdict.supported));
    }

    #[test]
    fn a_mode_the_controller_does_not_read_shifts_the_numbering() {
        let text = three_usb_modes().replacen("Profile Name,,Two", "profile Name,,Two", 1);
        let p = ProfileFile::load(&text);
        // `qcm-config` opens `profile …` whatever its case; the firmware only `Profile…`.
        let l = format::read(text.as_bytes());
        assert_eq!(
            l.sheets
                .iter()
                .filter(|h| h.kind == SheetKind::Profile)
                .count(),
            2
        );
        let w = walk(&p, &text, &Capabilities::v1(), &ALL);
        assert_eq!(w.modes.len(), 3, "the app sees the three modes");
        assert_eq!(
            states(&w),
            [ModeState::Runs, ModeState::Misread, ModeState::Misread]
        );
        assert_eq!(reasons(&w.modes[0]), [None]);
        for m in &w.modes[1..] {
            assert_eq!(reasons(m), [Some(RowReason::ModeMisread)], "mode {}", m.n);
            assert!(!m.rows[0].verdict.supported, "mode {}", m.n);
        }
        // The firmware opens no sheet on the row of mode 2 (its 2nd profile sheet is that of mode 3, further down): the
        // divergence is on the app's side only.
        assert_eq!(
            mode_divergence(&l, &format::seen_sheets(&p)),
            Some(Divergence {
                index: 1,
                row: row_of(&text, "profile Name"),
                app_mode: Some(2),
                controller_mode: None,
            })
        );
    }

    /// The firmware loads [`MAX_MODES`] profile sheets: from there on the two sequences are not compared, and a mode
    /// past the 16th is ignored whatever the firmware reads on its row (here `profile name`, which it does not open).
    #[test]
    fn a_difference_past_the_16th_mode_is_not_a_numbering_difference() {
        let names: Vec<String> = (1..=17).map(|i| format!("M{i}")).collect();
        let spec: Vec<(&str, &str, &[&str])> =
            names.iter().map(|n| (n.as_str(), "usb", ONE_ROW)).collect();
        let text = modes(&spec).replacen("Profile Name,,M17", "profile name,,M17", 1);
        let p = ProfileFile::load(&text);
        assert_eq!(
            mode_divergence(&format::read(text.as_bytes()), &format::seen_sheets(&p)),
            None
        );
        let w = walk(&p, &text, &Capabilities::v1(), &ALL);
        assert_eq!(w.modes.len(), 17);
        assert!(w.modes[..16].iter().all(|m| m.state == ModeState::Runs));
        assert_eq!(w.modes[16].state, ModeState::Ignored { max: 16 });
        assert_eq!(
            reasons(&w.modes[16]),
            [Some(RowReason::ModeIgnored { max: 16 })]
        );

        // 16 modes and a sheet only the firmware sees after them: its 17th, which it ignores.
        let mut text = modes(&spec[..16]);
        text.push_str(" Profile X,foo\n");
        let p = ProfileFile::load(&text);
        assert_eq!(
            mode_divergence(&format::read(text.as_bytes()), &format::seen_sheets(&p)),
            None
        );
    }

    /// ` Profile X,foo`: the firmware strips the space and opens a sheet; `qcm-config` does not open it (space in front and
    /// B filled). The text is used as it is, without the writer, which might strip the space.
    #[test]
    fn a_trailing_sheet_only_the_controller_sees() {
        let mut text = modes(&[("One", "usb", ONE_ROW), ("Two", "usb", ONE_ROW)]);
        text.push_str(" Profile X,foo\n");
        let p = ProfileFile::load(&text);
        let w = walk(&p, &text, &Capabilities::v1(), &ALL);
        assert_eq!(w.modes.len(), 2);
        assert_eq!(states(&w), [ModeState::Runs, ModeState::Runs]);
        assert_eq!(
            mode_divergence(&format::read(text.as_bytes()), &format::seen_sheets(&p)),
            Some(Divergence {
                index: 2,
                row: row_of(&text, " Profile X"),
                app_mode: None,
                controller_mode: Some(3),
            })
        );
    }

    #[test]
    fn modes_that_match_do_not_diverge() {
        let text = three_usb_modes();
        let p = ProfileFile::load(&text);
        assert_eq!(
            mode_divergence(&format::read(text.as_bytes()), &format::seen_sheets(&p)),
            None
        );
    }

    #[test]
    fn uses_factory_when_mode_1_is_not_usb() {
        let w = run(&modes(&[
            ("One", "bluetooth", ONE_ROW),
            ("Two", "usb", ONE_ROW),
        ]));
        assert!(w.uses_factory_profile);
        assert_eq!(reasons(&w.modes[0]), [Some(RowReason::ModeNotUsb)]);
        assert_eq!(reasons(&w.modes[1]), [None]);
        assert!(w.modes[1].rows[0].verdict.supported);
        assert!(!run(&three_usb_modes()).uses_factory_profile);
    }

    #[test]
    fn uses_factory_without_a_sheet_or_a_profile_sheet() {
        assert!(format::uses_factory(&format::read(b"nothing,here\n")));
        assert!(format::uses_factory(&format::read(
            b"Preferences\nprefs.csv\nName,Value\nmouse_speed,200\n"
        )));
    }

    #[test]
    fn a_long_row_is_not_read() {
        let prefix = "A,normal,mp_center_puff,,,,,,,,";
        let long = format!("{prefix}{}", "n".repeat(1100 - prefix.len()));
        assert_eq!(long.len(), 1100);
        let w = run(&modes(&[
            ("One", "usb", ONE_ROW),
            ("Two", "usb", &[RUNS, long.as_str()]),
        ]));
        assert_eq!(
            reasons(&w.modes[1]),
            [None, Some(RowReason::RowTooLong { max: 1023 })]
        );
        assert!(!w.modes[1].rows[1].verdict.supported);
        assert!(w.uses_factory_profile);
    }
}
