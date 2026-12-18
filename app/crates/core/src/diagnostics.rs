//! The one-click diagnostics report (spec §8.6): versions, the controller's flash with its CRCs, the
//! profile and the preferences, the last entries of the controller's event log and the latest entries of the app's
//! log.
//!
//! It is written to a file that the user attaches if they want: **it is not sent anywhere**, and the only thing **it
//! asks the controller** for is its event log (`log`, only what is new since the last read of this connection);
//! everything else is what is already known about it. It carries no PC paths, which tend to carry the user name.

use std::fmt::Write as _;
use std::fs;
use std::io;
use std::path::Path;

use protocol::{PROTO_VERSION, crc_to_hex};

use crate::controller::Connection;
use crate::controller_log::{DIAGNOSTICS_ENTRIES, lines};
use crate::log::MAX_ENTRIES;
use crate::{ControllerLogReason, ControllerState, Core, CoreError};

fn yes_no(b: bool) -> &'static str {
    if b { "yes" } else { "no" }
}

impl Core {
    /// Writes the diagnostics report to `path`. The only thing it asks the controller for is its event log (`log`).
    pub fn diagnostics(&self, path: &Path) -> io::Result<()> {
        // The paths of the app's folders carry the Windows user name: they do not appear in the report.
        fs::write(path, self.without_pc_paths(&self.diagnostics_text()))
    }

    fn diagnostics_text(&self) -> String {
        let mut s = String::new();
        let _ = writeln!(s, "Diagnostics report of the controller configuration app");
        let _ = writeln!(
            s,
            "Date: {} (local time)",
            crate::clock::date_time(crate::clock::local_now())
        );
        let _ = writeln!(
            s,
            "App core: {} · protocol v{PROTO_VERSION}",
            env!("CARGO_PKG_VERSION")
        );
        let _ = writeln!(s);

        let _ = writeln!(s, "== Controller ==");
        let state = match self.controller_state() {
            ControllerState::Searching => "no controller connected".to_owned(),
            ControllerState::Connected { .. } => "connected".to_owned(),
            ControllerState::Rescue {
                loader, reason, fw, ..
            } => format!(
                "in the rescue mode of the loader A {loader} (reason {}, firmware B {})",
                serde_json::to_string(&reason).unwrap_or_default(),
                fw.as_deref().unwrap_or("none")
            ),
            ControllerState::BenchFirmware => {
                "has the old bench firmware: it must be updated".to_owned()
            }
            ControllerState::Incompatible { proto } => {
                format!("speaks another protocol version ({proto})")
            }
            ControllerState::OriginalQuadStick { vid, pid } => {
                format!(
                    "an original QuadStick (USB {vid:04X}:{pid:04X}): this app does not configure it"
                )
            }
            ControllerState::Bootloader { board } => format!(
                "waiting in BOOTSEL (last board seen: {})",
                board.as_deref().unwrap_or("none")
            ),
            ControllerState::Updating { step } => format!(
                "updating its firmware ({})",
                serde_json::to_string(&step).unwrap_or_default()
            ),
            // The cause as its JSON: codes in English, the same ones the screen receives (D-10).
            ControllerState::Error { cause } => format!(
                "connection error: {}",
                serde_json::to_string(&cause).unwrap_or_default()
            ),
        };
        let _ = writeln!(s, "State: {state}");
        if let Some(outcome) = &self.last_update {
            let _ = writeln!(
                s,
                "Last firmware update: {}",
                serde_json::to_string(outcome).unwrap_or_default()
            );
        }
        if let Connection::Connected(m) = &self.connection {
            let info = &m.hello;
            let _ = writeln!(s, "Firmware: {}", info.fw);
            // When it was built (`hello.built`): the screen shows when it was installed (from the controller's log), so the
            // build date is only said here.
            let _ = writeln!(
                s,
                "Built: {}",
                info.built
                    .as_deref()
                    .unwrap_or("unknown (the firmware does not say)")
            );
            let _ = writeln!(s, "Loader A: {}", info.loader.as_deref().unwrap_or("none"));
            let _ = writeln!(
                s,
                "Partition: {}{} · knows bootsel: {}",
                info.part.as_deref().unwrap_or("none (no partition table)"),
                if info.trial { " (on trial)" } else { "" },
                yes_no(info.bootsel)
            );
            let _ = writeln!(s, "Board: {}", info.board);
            let _ = writeln!(s, "Protocol: {}", info.proto);
            let f = &info.fitted;
            let _ = writeln!(
                s,
                "Fitted: PS1 {} · PS2 {} · PS3 {} · PS4 {} · lip {} · joystick {}",
                yes_no(f.ps[0]),
                yes_no(f.ps[1]),
                yes_no(f.ps[2]),
                yes_no(f.ps[3]),
                yes_no(f.lip),
                yes_no(f.joy)
            );
            let fs_kpa: Vec<String> = info.fs_kpa.iter().map(ToString::to_string).collect();
            let _ = writeln!(s, "Full scale (kPa): {}", fs_kpa.join(" · "));
            let _ = writeln!(s, "Stored files (ls):");
            if m.flash.is_empty() {
                let _ = writeln!(s, "  (none)");
            }
            for f in &m.flash {
                let _ = writeln!(
                    s,
                    "  {} · {} bytes · crc {}",
                    f.name,
                    f.size,
                    crc_to_hex(f.crc)
                );
            }
            let p = &m.staged;
            let _ = writeln!(
                s,
                "Provisional (last status): staged [{}] · removed [{}] · active profile {} · factory profile {}",
                p.staged.join(", "),
                p.removed.join(", "),
                p.profile.as_deref().unwrap_or("(none)"),
                yes_no(p.factory)
            );
            match &m.live {
                Some(v) => match &v.profile {
                    Some(p) => {
                        let _ = writeln!(
                            s,
                            "Live-tested by the app: {} (profile crc {}, prefs crc {})",
                            p.file,
                            crc_to_hex(p.profile_crc),
                            crc_to_hex(p.prefs_crc)
                        );
                    }
                    None => {
                        let _ = writeln!(s, "Live-tested by the app: no profile");
                    }
                },
                None => {
                    let _ = writeln!(s, "Live-tested by the app: nothing");
                }
            }
        }
        if let Some(p) = &self.pending {
            let _ = writeln!(
                s,
                "Interrupted save, to be checked on reconnecting: {}",
                p.description()
            );
        }
        if let Some(p) = &self.pending_pc_copy {
            let _ = writeln!(
                s,
                "PC copy out of date (the controller stores it and the PC does not): {}",
                p.description()
            );
        }
        let _ = writeln!(s);

        let _ = writeln!(s, "== Open profile ==");
        match &self.open_profile {
            None => {
                let _ = writeln!(s, "(none)");
            }
            Some(a) => {
                let game = a
                    .disk
                    .appid
                    .map_or_else(|| "no game".to_owned(), |id| format!("game {id}"));
                let _ = writeln!(s, "File: {} · {game}", a.disk.file);
                let _ = writeln!(s, "Unsaved changes: {}", yes_no(self.has_changes()));
                let _ = writeln!(s, "--- profile (working copy) ---");
                let _ = writeln!(s, "{}", a.editing.profile_csv().trim_end());
                let _ = writeln!(s, "--- preferences (working copy) ---");
                let _ = writeln!(s, "{}", a.editing.prefs_csv().trim_end());
            }
        }
        let _ = writeln!(s);

        let _ = writeln!(s, "== Stored on the controller ==");
        match self.controller().map(|m| m.saved_profiles.as_slice()) {
            Some(profiles) if !profiles.is_empty() => {
                for (name, text) in profiles {
                    let _ = writeln!(s, "--- {name} ---");
                    let _ = writeln!(s, "{}", text.trim_end());
                }
            }
            _ => {
                let _ = writeln!(s, "(no profile, or no controller)");
            }
        }
        if let Some(r) = self.controller().and_then(|m| m.slots.as_ref()) {
            let _ = writeln!(s, "--- slots.csv (controller slots) ---");
            let _ = writeln!(s, "{}", r.to_text().trim_end());
        }
        match &self.controller_prefs {
            Some(text) => {
                let _ = writeln!(s, "--- prefs.csv ---");
                let _ = writeln!(s, "{}", text.trim_end());
            }
            None => {
                let _ = writeln!(s, "(no prefs.csv: default values)");
            }
        }
        let _ = writeln!(s);

        let _ = writeln!(s, "== Controller log ==");
        self.controller_log_section(&mut s);
        let _ = writeln!(s);

        let _ = writeln!(s, "== Log (last {MAX_ENTRIES} entries) ==");
        for e in self.log.entries() {
            let _ = writeln!(s, "{} {:5} {}", e.time, e.level, e.text);
        }
        s
    }

    /// The last [`DIAGNOSTICS_ENTRIES`] entries of the controller's event log, or why there are none.
    fn controller_log_section(&self, s: &mut String) {
        match self.controller_log() {
            Ok(entries) => {
                let from = entries.len().saturating_sub(DIAGNOSTICS_ENTRIES);
                let _ = writeln!(
                    s,
                    "{} · last {} of {} entries",
                    self.controller_identity(),
                    entries.len() - from,
                    entries.len()
                );
                // Dated with the whole log: a `CLOCK` may be older than the entries shown.
                for l in lines(&entries).into_iter().skip(from) {
                    let _ = writeln!(s, "{l}");
                }
            }
            Err(CoreError::NoController) => {
                let _ = writeln!(s, "(no controller)");
            }
            Err(CoreError::ControllerLog(ControllerLogReason::NotSupported)) => {
                let _ = writeln!(s, "(its firmware has no event log: older than 0.3.0)");
            }
            Err(e) => {
                let _ = writeln!(s, "(it could not be read: {e})");
            }
        }
    }
}
