//! The layout of the loader A (`A | log | B | Bdata`, firmware B 0.3.0 on; `firmware/partitions/LEEME.md`): the loader
//! A that boots first on every reset, the firmware B it launches, the event log both write, and the rescue mode where A
//! stays when B cannot run.
//!
//! What A decides is the firmware's own rule, ported line by line: `bc_decide`, `bc_b_healthy`, `bc_b_stable` and
//! `bc_b_request` of `firmware/core/bootctl.c`, over the two watchdog scratch words that survive every reset but
//! power-on. What A writes in the log, and in which order, is `firmware/hal/rp2354b/loader_main.c` with the layouts of
//! `firmware/core/loader.h`; what B writes, `firmware/core/bboot.h` and `hal/rp2354b/main_v1.c`. The simplifications,
//! so that the simulator stays deterministic (it has no clock of its own besides the telemetry one):
//!
//! - B passes its self-test (USB configured, the ADC, the store) on the first `hello` it answers, if that comes within
//!   its first 12 s: then it writes `B_HEALTHY`. It is stable (A's count of failed boots back to 0) once it has run 30 s
//!   by the clock of [`crate::Simulator::tick`];
//! - a failed boot of B is a watchdog reset before those 30 s: [`crate::Simulator::crash`], or a bench image that hangs
//!   (`-test-hang`), which hangs after the first `hello` it answers (the real one, 5 s after it boots) and then on every
//!   run A launches before answering anything, until A stays in rescue. There are no processor faults (no POWMAN record,
//!   no `FAULT` entry);
//! - A's entries carry the milliseconds of A's run, 0 at the moment it boots (nothing takes time inside it); B's, those
//!   of its own run;
//! - a B with a bad hash ([`crate::Simulator::corrupt_b`]) is not launched: A checks B's hash before launching it, as
//!   the loader A 0.1.3 does (`pb_check_hash`), and stays in rescue as `b_invalid`, with `bad_hash` in `RESCUE`,
//!   `chain_result` 0 and neither `LAUNCH_B` nor `B_UPDATED`. It does so whatever version of A the simulator is given:
//!   before 0.1.3 A did not check the hash, and on the rev05b the chip launched such a B, which the simulator does not
//!   model. A launches only a B whose hash it found right, and the bootrom launches every one of those, so the
//!   simulator never gives `refused`.

use protocol::uf2::{self, FwVersion};
use protocol::{LogEntry, LogPage, USB_PID, USB_PID_RESCUE};

use crate::boot::{BootromWrite, Image};
use crate::evlog::EvLog;

// ------------------------------------------------------------- the boot decision (firmware/core/bootctl.c)

const MAGIC_MASK: u32 = 0xFFFF_0000;
/// The upper half of SCRATCH0: B's word for A.
const S0_MAGIC: u32 = 0x51A4_0000;
/// The upper half of SCRATCH1: A's guard on itself.
const S1_MAGIC: u32 = 0x51A5_0000;
const S0_COUNT: u32 = 0x0003;
const S0_LAUNCHED: u32 = 0x0100;
const S0_HEALTHY: u32 = 0x0200;
const S0_STABLE: u32 = 0x0400;
const S0_REBOOT_REQ: u32 = 0x0800;
const S0_RESCUE_REQ: u32 = 0x1000;
/// Failed boots of B in a row before A stays in rescue (`BC_MAX_FAILURES`).
const MAX_FAILURES: u32 = 3;
/// Resets of A in a row without launching B nor settling in rescue before it goes into BOOTSEL (`BC_A_MAX_RESETS`).
const A_MAX_RESETS: u32 = 3;
/// From its boot, B's self-test has this long to pass (`BC_HEALTHY_MS`).
const HEALTHY_MS: u32 = 12_000;
/// B running this long with no failure: the count back to 0 (`BC_STABLE_MS`).
const STABLE_MS: u32 = 30_000;
/// The partition table's version, as A writes it in `LAYOUT`: `(major << 16) | minor` of the `version` of
/// `firmware/partitions/pt_2mb.json.in`, 1.0.
const TABLE_VERSION: u32 = 0x0001_0000;

/// Why the chip reset (`bc_cause_t`; its number is byte 0 of `BOOT`). The simulator never gives `BC_CAUSE_OTHER` (the
/// RUN pin, a debugger).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Cause {
    PowerOn,
    Watchdog,
    FlashUpdate,
}

impl Cause {
    fn code(self) -> u8 {
        match self {
            Self::PowerOn => 0,
            Self::Watchdog => 1,
            Self::FlashUpdate => 2,
        }
    }

    /// What the chip says about this reset, as A reads it and writes it in `BOOT`: the bootrom's boot type
    /// (`BOOT_TYPE_FLASH_UPDATE` after a UF2 was copied, otherwise a normal boot), the watchdog's `REASON` (the timer,
    /// which is also how the bootrom reboots) and POWMAN's `CHIP_RESET` (`HAD_POR` at power-on).
    fn registers(self) -> (u8, u8, u32) {
        match self {
            Self::PowerOn => (0, 0, 0x0001_0000),
            Self::Watchdog => (0, 0x01, 0),
            Self::FlashUpdate => (0x04, 0x01, 0),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    LaunchB,
    Rescue,
    Bootsel,
}

/// Why A stays in rescue (`bc_reason_t`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Reason {
    None,
    BInvalid,
    BFailed,
    Requested,
}

impl Reason {
    fn code(self) -> u8 {
        match self {
            Self::None => 0,
            Self::BInvalid => 1,
            Self::BFailed => 2,
            Self::Requested => 3,
        }
    }

    /// `reason` of the rescue `hello` (`core/rescue.c`).
    fn text(self) -> &'static str {
        match self {
            Self::BInvalid => "b_invalid",
            Self::BFailed => "b_failed",
            Self::Requested => "requested",
            Self::None => "unknown",
        }
    }
}

/// What A found in partition B (`ldr_bcheck_t`, then `ldr_hash_bcheck`): byte 1 of `RESCUE`. The simulator only gives
/// these three: every B it holds is a launchable image that carries a hash, and none is `refused` (module doc).
const CHECK_OK: u8 = 0;
const CHECK_EMPTY: u8 = 1;
const CHECK_BAD_HASH: u8 = 5;

#[derive(Debug, Clone, Copy)]
struct Decision {
    action: Action,
    reason: Reason,
    s0: u32,
    s1: u32,
    /// The previous run of B failed: failed boots in a row, counting it; 0 if it did not fail.
    failures: u8,
    /// B is valid and its version is not the last one A launched.
    b_changed: bool,
}

fn ours(w: u32, magic: u32) -> bool {
    w & MAGIC_MASK == magic
}

/// SCRATCH0 as B finds it: ours as it is, or a clean one.
fn word0(s0: u32) -> u32 {
    if ours(s0, S0_MAGIC) { s0 } else { S0_MAGIC }
}

/// `bc_decide`, without the fault record (the simulator has no processor faults).
fn decide(
    cause: Cause,
    scratch0: u32,
    scratch1: u32,
    b_valid: bool,
    b_version: u32,
    last_b_version: u32,
) -> Decision {
    let fresh = matches!(cause, Cause::PowerOn | Cause::FlashUpdate);
    let f = if !fresh && ours(scratch0, S0_MAGIC) {
        scratch0
    } else {
        0
    };
    let a = if !fresh && ours(scratch1, S1_MAGIC) {
        scratch1 & !MAGIC_MASK
    } else {
        0
    };
    let mut count = f & S0_COUNT;
    let failed =
        f & S0_LAUNCHED != 0 && cause == Cause::Watchdog && f & (S0_STABLE | S0_REBOOT_REQ) == 0;
    let mut failures = 0;
    if failed {
        if count < MAX_FAILURES {
            count += 1;
        }
        failures = u8::try_from(count).unwrap_or(u8::MAX);
    } else if f & S0_REBOOT_REQ != 0 {
        count = 0;
    }
    let rescue_req = f & S0_RESCUE_REQ;
    let mut d = Decision {
        action: Action::LaunchB,
        reason: Reason::None,
        s0: S0_MAGIC | rescue_req | count,
        s1: S1_MAGIC,
        failures,
        b_changed: b_valid && b_version != last_b_version,
    };
    if a >= A_MAX_RESETS {
        d.action = Action::Bootsel;
        return d;
    }
    d.s1 = S1_MAGIC | (a + 1);
    d.reason = if !b_valid {
        Reason::BInvalid
    } else if count >= MAX_FAILURES {
        Reason::BFailed
    } else if rescue_req != 0 {
        Reason::Requested
    } else {
        Reason::None
    };
    if d.reason != Reason::None {
        d.action = Action::Rescue;
    }
    d
}

fn b_healthy(s0: u32) -> u32 {
    word0(s0) | S0_HEALTHY
}

fn b_stable(s0: u32) -> u32 {
    (word0(s0) & !S0_COUNT) | S0_STABLE
}

fn b_request(s0: u32, rescue: bool) -> u32 {
    let w = (word0(s0) & !S0_RESCUE_REQ) | S0_REBOOT_REQ;
    if rescue { w | S0_RESCUE_REQ } else { w }
}

// ---------------------------------------------------------------------------------- the flash

/// Partition A.
#[derive(Debug, Clone)]
enum PartA {
    /// Nothing that boots: erased, or where the start of the flash held an image before the table.
    Empty,
    /// The loader A, of this version (`hello.loader`).
    Loader(String),
    /// The v1 0.2.x image that was in the old partition A: it starts at 8 KiB in both layouts, so after the new table
    /// it boots from the new A, until `quad_a` is copied over it.
    Old(Image),
}

/// The firmware B in partition B.
#[derive(Debug, Clone)]
struct ImageB {
    /// What `hello.fw` says.
    fw: String,
    /// Its `VERSION` item, `(major << 16) | (MINOR * 100 + PATCH)`; `None` without one (A then logs version 0, and its
    /// rescue `hello` says `fw` null).
    version: Option<u32>,
    /// It knows `bootsel` and the 1200-baud touch.
    bootsel: bool,
    /// A bench image that hangs (`-test-hang`).
    hangs: bool,
    /// Its hash checks, so A launches it (and the bootrom boots it itself when A is not valid). `false` after
    /// [`crate::Simulator::corrupt_b`].
    hash_ok: bool,
}

impl ImageB {
    fn from_version(fw: &str, bootsel: bool) -> Self {
        let parsed = FwVersion::parse(fw);
        Self {
            fw: fw.to_owned(),
            version: parsed.as_ref().map(word_of),
            bootsel,
            hangs: parsed
                .and_then(|v| v.suffix)
                .is_some_and(|s| s.contains("hang")),
            hash_ok: true,
        }
    }
}

/// The word of an image's `VERSION` item.
fn word_of(v: &FwVersion) -> u32 {
    (v.major << 16) | (v.minor.saturating_mul(100).saturating_add(v.patch) & 0xffff)
}

/// What runs.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Running {
    /// The bootrom: the BOOTSEL drive is there and no serial port.
    Bootrom,
    /// The 0.2.x image in partition A ([`PartA::Old`]).
    Old,
    /// The firmware B; `by_a` if A launched it (otherwise A is not valid and the bootrom booted B itself: `hello`
    /// without `mode` nor `loader`, and no `rescue`).
    B { by_a: bool },
    /// A's rescue mode, with its reason and the version of a valid B (`fw`, null without one).
    Rescue { reason: Reason, fw: Option<String> },
}

/// A reset asked for whose reply is still going out: it happens on [`NewFlash::settle`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Pending {
    Bootsel,
    Rescue,
    Reboot,
    Hang,
}

/// What A's rescue `hello` says.
pub(crate) struct RescueInfo<'a> {
    pub(crate) loader: &'a str,
    pub(crate) fw: Option<&'a str>,
    pub(crate) reason: &'static str,
}

/// The flash with the layout of the loader A, and what runs on it.
#[derive(Debug, Clone)]
pub(crate) struct NewFlash {
    /// The UF2 families the table admits in A and in B (`None`: a table that names none of a board the firmware builds
    /// for, which admits no image).
    families: Option<(u32, u32)>,
    a: PartA,
    b: Option<ImageB>,
    log: EvLog,
    /// The watchdog SCRATCH0 and SCRATCH1: they survive every reset and the bootrom's USB boot, and are lost at
    /// power-on.
    s0: u32,
    s1: u32,
    running: Running,
    pending: Option<Pending>,
    /// Milliseconds since the running image booted.
    run_ms: u32,
    /// The boot number of the entries the running image writes.
    boot: u16,
    /// This run of B passed its self-test, and ran [`STABLE_MS`].
    healthy: bool,
    stable: bool,
    /// The next B copied to the drive fails its hash ([`crate::Simulator::corrupt_next_b`]).
    corrupt_next: bool,
    /// The next A copied to the drive does not check ([`crate::Simulator::corrupt_next_a`]).
    corrupt_next_a: bool,
}

/// The families of `board`'s images of the new layout: A's and B's.
fn families(board: &str) -> Option<(u32, u32)> {
    Some((uf2::board_loader_family(board)?, uf2::board_family(board)?))
}

impl NewFlash {
    /// A controller just plugged in whose flash has the new layout: A of version `loader` and, unless `b_empty`, the
    /// firmware `fw` in B (which knows `bootsel` or not). The log starts empty, and this power-on is its first boot.
    pub(crate) fn new(board: &str, loader: &str, fw: &str, bootsel: bool, b_empty: bool) -> Self {
        let mut f = Self::blank(
            families(board),
            PartA::Loader(loader.to_owned()),
            (!b_empty).then(|| ImageB::from_version(fw, bootsel)),
        );
        f.boot_chip(Cause::PowerOn);
        f
    }

    /// The new table has just been copied over the old layout: the image that was in the old partition A (if any) is
    /// now in the new one, B holds the middle of the old image (not an image) and the log, what was there (nothing
    /// valid). The bootrom reboots.
    pub(crate) fn after_table(old_a: Option<Image>, families: Option<(u32, u32)>) -> Self {
        let mut f = Self::blank(families, old_a.map_or(PartA::Empty, PartA::Old), None);
        f.boot_chip(Cause::FlashUpdate);
        f
    }

    fn blank(families: Option<(u32, u32)>, a: PartA, b: Option<ImageB>) -> Self {
        Self {
            families,
            a,
            b,
            log: EvLog::new(),
            s0: 0,
            s1: 0,
            running: Running::Bootrom,
            pending: None,
            run_ms: 0,
            boot: 1,
            healthy: false,
            stable: false,
            corrupt_next: false,
            corrupt_next_a: false,
        }
    }

    // ------------------------------------------------------------------------ booting

    /// The chip resets: the bootrom boots the first partition with a valid image (§5.1.13), A; without it, B itself;
    /// without either, it stays as the drive. What was pending is gone with the reset.
    fn boot_chip(&mut self, cause: Cause) {
        self.pending = None;
        self.run_ms = 0;
        self.healthy = false;
        self.stable = false;
        match &self.a {
            PartA::Loader(_) => self.boot_a(cause),
            PartA::Old(_) => self.running = Running::Old,
            PartA::Empty if self.b.as_ref().is_some_and(|b| b.hash_ok) => {
                self.boot = self.b_boot();
                self.running = Running::B { by_a: false };
            }
            PartA::Empty => self.running = Running::Bootrom,
        }
    }

    /// The loader A boots (`loader_main.c`, `main`): it decides, writes its entries and launches B or stays in rescue.
    fn boot_a(&mut self, cause: Cause) {
        let (found0, found1) = (self.s0, self.s1);
        // What A finds in partition B (`ldr_bcheck`), then B's hash (`pb_check_hash`): a B whose hash fails is not
        // valid, so it is not launched and is no change of B. Its version is still read, as A does.
        let (b_valid, check, version) = match &self.b {
            Some(b) if b.hash_ok => (true, CHECK_OK, b.version.unwrap_or(0)),
            Some(b) => (false, CHECK_BAD_HASH, b.version.unwrap_or(0)),
            None => (false, CHECK_EMPTY, 0),
        };
        let last = self.log.last_launch();
        let d = decide(cause, found0, found1, b_valid, version, last.unwrap_or(0));
        self.s0 = d.s0;
        self.s1 = d.s1;
        if d.action == Action::Bootsel {
            // A logs nothing: the resets of A in a row may be a hang in the log itself.
            self.running = Running::Bootrom;
            return;
        }
        self.boot = self.log.next_boot();
        let empty = self.log.is_empty();
        let (boot_type, wd_reason, chip_reset) = cause.registers();
        let mut x = [0u8; 16];
        x[0] = cause.code();
        x[1] = boot_type;
        x[2] = wd_reason;
        x[4..8].copy_from_slice(&chip_reset.to_le_bytes());
        x[8..12].copy_from_slice(&found0.to_le_bytes());
        x[12..16].copy_from_slice(&found1.to_le_bytes());
        self.log_a(LogEntry::BOOT, x);
        // What A says of the table and of itself (`ldr_log_boot`, 0.1.2 on): LAYOUT with the first entries of an empty
        // log, A_UPDATED when the last one in the log is another A (or there is none).
        if empty {
            self.log_a(LogEntry::LAYOUT, words(TABLE_VERSION, 0));
        }
        let a_version = match &self.a {
            PartA::Loader(v) => FwVersion::parse(v).as_ref().map(word_of),
            _ => None,
        };
        if let Some(a) = a_version
            && self.log.last_a_update() != Some(a)
        {
            self.log_a(LogEntry::A_UPDATED, words(a, 0));
        }
        if d.b_changed {
            self.log_a(LogEntry::B_UPDATED, words(last.unwrap_or(0), version));
        }
        if d.failures > 0 {
            let mut x = [0u8; 16];
            x[0] = d.failures;
            self.log_a(LogEntry::B_FAILED, x);
        }
        if d.action == Action::LaunchB {
            // Only a B whose hash A found right gets here, and the bootrom launches it.
            self.log_a(LogEntry::LAUNCH_B, words(version, 0));
            self.s0 = d.s0 | S0_LAUNCHED;
            self.s1 = S1_MAGIC;
            self.boot = self.b_boot();
            self.running = Running::B { by_a: true };
            return;
        }
        // Bytes 4..8, the result of `rom_chain_image`, stay 0: A did not chain into B.
        let mut x = [0u8; 16];
        x[0] = d.reason.code();
        x[1] = check;
        self.log_a(LogEntry::RESCUE, x);
        let fw = self
            .b
            .as_ref()
            .filter(|_| b_valid)
            .and_then(|b| b.version)
            .map(|w| FwVersion::from_word(w).to_string());
        self.running = Running::Rescue {
            reason: d.reason,
            fw,
        };
        // The rescue loop runs: A got somewhere, its resets in a row back to 0.
        self.s1 = S1_MAGIC;
    }

    /// The boot number of B's entries (`bb_scan`): A's when the newest entry is A's `LAUNCH_B`, the next one otherwise.
    fn b_boot(&self) -> u16 {
        match self.log.newest() {
            Some(e) if e.kind == LogEntry::LAUNCH_B && e.writer == LogEntry::WRITER_A => e.boot,
            _ => self.log.next_boot(),
        }
    }

    fn log_a(&mut self, kind: u8, data: [u8; 16]) {
        self.log
            .append(self.boot, LogEntry::WRITER_A, self.run_ms, kind, data);
    }

    fn log_b(&mut self, kind: u8, data: [u8; 16]) {
        self.log
            .append(self.boot, LogEntry::WRITER_B, self.run_ms, kind, data);
    }

    // ------------------------------------------------------------------------ what runs

    fn in_b(&self) -> bool {
        matches!(self.running, Running::B { .. })
    }

    fn old(&self) -> Option<&Image> {
        match (&self.running, &self.a) {
            (Running::Old, PartA::Old(i)) => Some(i),
            _ => None,
        }
    }

    /// An image runs (B, A's rescue or the old one): there is a serial port.
    pub(crate) fn port_up(&self) -> bool {
        self.running != Running::Bootrom
    }

    /// The bootrom runs, or is about to (a `bootsel` whose reply is going out).
    pub(crate) fn in_bootrom(&self) -> bool {
        !self.port_up() || self.pending == Some(Pending::Bootsel)
    }

    pub(crate) fn in_rescue(&self) -> bool {
        matches!(self.running, Running::Rescue { .. })
    }

    /// The USB identity of the serial port: B's (and the old image's), or the rescue's.
    pub(crate) fn usb_pid(&self) -> Option<u16> {
        match self.running {
            Running::Bootrom => None,
            Running::Rescue { .. } => Some(USB_PID_RESCUE),
            Running::Old | Running::B { .. } => Some(USB_PID),
        }
    }

    pub(crate) fn fw(&self) -> &str {
        match &self.running {
            Running::B { .. } => self.b.as_ref().map_or("", |b| b.fw.as_str()),
            Running::Old => self.old().map_or("", |i| i.fw.as_str()),
            Running::Bootrom | Running::Rescue { .. } => "",
        }
    }

    pub(crate) fn runs_first_image(&self) -> bool {
        self.old().is_some_and(|i| i.first)
    }

    pub(crate) fn knows_bootsel(&self) -> bool {
        match &self.running {
            Running::B { .. } => self.b.as_ref().is_some_and(|b| b.bootsel),
            Running::Old => self.old().is_some_and(|i| i.bootsel),
            Running::Rescue { .. } => true,
            Running::Bootrom => false,
        }
    }

    /// `hello.part`: B from B, the old image from A.
    pub(crate) fn part(&self) -> Option<String> {
        match self.running {
            Running::B { .. } => Some("B".to_owned()),
            Running::Old => Some("A".to_owned()),
            Running::Bootrom | Running::Rescue { .. } => None,
        }
    }

    /// `hello.loader` (and with it `mode` `"normal"`): the version of A, when A launched this B.
    pub(crate) fn loader(&self) -> Option<&str> {
        match (&self.running, &self.a) {
            (Running::B { by_a: true }, PartA::Loader(v)) => Some(v),
            _ => None,
        }
    }

    pub(crate) fn rescue(&self) -> Option<RescueInfo<'_>> {
        match (&self.running, &self.a) {
            (Running::Rescue { reason, fw }, PartA::Loader(v)) => Some(RescueInfo {
                loader: v,
                fw: fw.as_deref(),
                reason: reason.text(),
            }),
            _ => None,
        }
    }

    /// The running image reads and writes the log: B (with A or alone) and A's rescue.
    pub(crate) fn has_log(&self) -> bool {
        matches!(self.running, Running::B { .. } | Running::Rescue { .. })
    }

    /// B knows `rescue`: only when A launched it.
    pub(crate) fn knows_rescue(&self) -> bool {
        self.running == Running::B { by_a: true }
    }

    // ------------------------------------------------------------------------ the commands

    /// After answering a normal `hello`: B passes its self-test, and a B that hangs hangs.
    pub(crate) fn after_hello(&mut self) {
        if !self.in_b() {
            return;
        }
        if !self.healthy && self.run_ms < HEALTHY_MS {
            self.healthy = true;
            self.s0 = b_healthy(self.s0);
            self.log_b(LogEntry::B_HEALTHY, [0; 16]);
        }
        if self.b.as_ref().is_some_and(|b| b.hangs) && self.pending.is_none() {
            self.pending = Some(Pending::Hang);
        }
    }

    pub(crate) fn clock(&mut self, unix_s: u32) {
        self.log_b(LogEntry::CLOCK, words(unix_s, 0));
    }

    pub(crate) fn log_page(&self, from: u32, n: usize) -> LogPage {
        self.log.page(from, n)
    }

    pub(crate) fn log_entries(&self) -> Vec<LogEntry> {
        self.log.entries()
    }

    pub(crate) fn request_bootsel(&mut self) {
        self.pending = Some(Pending::Bootsel);
    }

    pub(crate) fn request_rescue(&mut self) {
        self.pending = Some(Pending::Rescue);
    }

    pub(crate) fn request_reboot(&mut self) {
        self.pending = Some(Pending::Reboot);
    }

    /// The reset asked for happens, once its reply has gone out. `true` if there was one.
    pub(crate) fn settle(&mut self) -> bool {
        let Some(p) = self.pending.take() else {
            return false;
        };
        match p {
            Pending::Bootsel => self.enter_bootsel(),
            // B (`leave_to_rescue`): the entry, then the word that asks A to stay in rescue, then the reset.
            Pending::Rescue => {
                self.log_b(LogEntry::RESCUE_REQ, [0; 16]);
                self.s0 = b_request(self.s0, true);
                self.boot_chip(Cause::Watchdog);
            }
            // A in rescue (`to_reboot`): a reset asked for, so B gets three new tries.
            Pending::Reboot => {
                self.s0 = b_request(self.s0, false);
                self.boot_chip(Cause::Watchdog);
            }
            Pending::Hang => self.hang(),
        }
        true
    }

    /// Into the chip's BOOTSEL (`bootsel` or the 1200-baud touch): B or A's rescue writes `BOOTSEL` and marks the reset as
    /// asked for; the old image just goes.
    fn enter_bootsel(&mut self) {
        match self.running {
            Running::B { .. } => self.log_b(LogEntry::BOOTSEL, [0; 16]),
            Running::Rescue { .. } => self.log_a(LogEntry::BOOTSEL, [0; 16]),
            Running::Old | Running::Bootrom => {}
        }
        if self.has_log() {
            self.s0 = b_request(self.s0, false);
        }
        self.running = Running::Bootrom;
        self.pending = None;
    }

    /// The running image hangs and the watchdog resets the chip. A B that hangs (`-test-hang`) hangs again on every run
    /// A launches, before answering anything, until A stays in rescue.
    fn hang(&mut self) {
        for _ in 0..=MAX_FAILURES {
            self.boot_chip(Cause::Watchdog);
            let again = self.running == Running::B { by_a: true }
                && self.b.as_ref().is_some_and(|b| b.hangs);
            if !again {
                break;
            }
        }
    }

    /// [`crate::Simulator::crash`]: B, or A in its rescue, hangs now. `false` with the old image or the bootrom.
    pub(crate) fn crash(&mut self) -> bool {
        if !matches!(self.running, Running::B { .. } | Running::Rescue { .. }) {
            return false;
        }
        self.pending = None;
        self.hang();
        true
    }

    /// [`crate::Simulator::corrupt_b`].
    pub(crate) fn corrupt_b(&mut self) {
        if let Some(b) = self.b.as_mut() {
            b.hash_ok = false;
        }
    }

    /// [`crate::Simulator::corrupt_next_b`].
    pub(crate) fn corrupt_next_b(&mut self) {
        self.corrupt_next = true;
    }

    /// [`crate::Simulator::corrupt_next_a`].
    pub(crate) fn corrupt_next_a(&mut self) {
        self.corrupt_next_a = true;
    }

    pub(crate) fn touch_1200(&mut self) -> bool {
        if !self.knows_bootsel() {
            return false;
        }
        self.enter_bootsel();
        true
    }

    /// Time passes for the running image: its milliseconds, and B is stable once it has run 30 s.
    pub(crate) fn advance(&mut self, ms: u32) {
        if !self.port_up() {
            return;
        }
        self.run_ms = self.run_ms.saturating_add(ms);
        if self.in_b() && !self.stable && self.run_ms >= STABLE_MS {
            self.stable = true;
            self.s0 = b_stable(self.s0);
        }
    }

    pub(crate) fn power_off(&mut self) {
        self.pending = None;
    }

    /// Power comes back: the scratch words are lost (B gets three new tries) and the chip boots, or the bootrom runs
    /// holding BOOTSEL.
    pub(crate) fn power_on(&mut self, holding_bootsel: bool) {
        self.s0 = 0;
        self.s1 = 0;
        if holding_bootsel {
            self.pending = None;
            self.running = Running::Bootrom;
        } else {
            self.boot_chip(Cause::PowerOn);
        }
    }

    // ------------------------------------------------------------------------ the drive

    /// The table of the new layout copied again: it only rewrites the first 8 KiB, so A, the log, B and Bdata stay, with
    /// the families it names. The bootrom reboots.
    pub(crate) fn write_table(&mut self, families: Option<(u32, u32)>) -> BootromWrite {
        self.families = families;
        self.boot_chip(Cause::FlashUpdate);
        BootromWrite::Accepted
    }

    /// An image copied to the drive: to the partition whose family it has (A's or B's of the table), and the bootrom
    /// reboots; any other is ignored.
    pub(crate) fn write_image(&mut self, file: &uf2::Uf2) -> BootromWrite {
        let Some((a, b)) = self.families else {
            return BootromWrite::Refused;
        };
        let version = file.version.clone();
        if file.family == a {
            // An A that does not check is no image for the bootrom: it boots B itself (§5.1.13).
            self.a = if std::mem::take(&mut self.corrupt_next_a) {
                PartA::Empty
            } else {
                PartA::Loader(version.map_or_else(|| "0.0.0".to_owned(), |v| v.to_string()))
            };
        } else if file.family == b {
            let fw = version.map_or_else(String::new, |v| v.to_string());
            let mut image = ImageB::from_version(&fw, true);
            image.hash_ok = !std::mem::take(&mut self.corrupt_next);
            self.b = Some(image);
        } else {
            return BootromWrite::Refused;
        }
        self.boot_chip(Cause::FlashUpdate);
        BootromWrite::Accepted
    }

    /// The bootrom runs (the drive is there): what [`NewFlash::write_image`] needs.
    pub(crate) fn drive(&mut self) -> bool {
        self.settle();
        !self.port_up()
    }
}

/// Two little-endian words at the start of an entry's data.
fn words(first: u32, second: u32) -> [u8; 16] {
    let mut x = [0u8; 16];
    x[0..4].copy_from_slice(&first.to_le_bytes());
    x[4..8].copy_from_slice(&second.to_le_bytes());
    x
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The rules of `firmware/tests/test_bootctl.c` that the simulator leans on.
    #[test]
    fn the_decision_is_the_firmwares() {
        // Power-on: nothing counts, B is launched.
        let d = decide(Cause::PowerOn, 0x51A4_0103, 0x51A5_0002, true, 1, 1);
        assert_eq!(
            (d.action, d.failures, d.s0, d.s1),
            (Action::LaunchB, 0, S0_MAGIC, S1_MAGIC | 1)
        );
        // A watchdog reset of a launched B that was not stable is a failure; the third one is rescue.
        let s0 = S0_MAGIC | S0_LAUNCHED | 2;
        let d = decide(Cause::Watchdog, s0, S1_MAGIC, true, 1, 1);
        assert_eq!(
            (d.action, d.reason, d.failures),
            (Action::Rescue, Reason::BFailed, 3)
        );
        // Stable, or asked for: no failure; asked for puts the count back to 0.
        let d = decide(Cause::Watchdog, s0 | S0_STABLE, S1_MAGIC, true, 1, 1);
        assert_eq!((d.failures, d.s0 & S0_COUNT), (0, 2));
        let d = decide(Cause::Watchdog, s0 | S0_REBOOT_REQ, S1_MAGIC, true, 1, 1);
        assert_eq!(
            (d.action, d.failures, d.s0 & S0_COUNT),
            (Action::LaunchB, 0, 0)
        );
        // `rescue`: asked for, and stays.
        let d = decide(Cause::Watchdog, b_request(s0, true), S1_MAGIC, true, 1, 1);
        assert_eq!((d.action, d.reason), (Action::Rescue, Reason::Requested));
        // No valid B comes before any other reason; A resetting three times in a row goes into BOOTSEL.
        let d = decide(Cause::Watchdog, S0_MAGIC | 3, S1_MAGIC, false, 0, 0);
        assert_eq!(d.reason, Reason::BInvalid);
        let d = decide(Cause::Watchdog, S0_MAGIC, S1_MAGIC | 3, true, 1, 1);
        assert_eq!((d.action, d.s1), (Action::Bootsel, S1_MAGIC));
        // A new version of B is a change.
        assert!(decide(Cause::FlashUpdate, 0, 0, true, 2, 1).b_changed);
        assert!(!decide(Cause::FlashUpdate, 0, 0, false, 0, 1).b_changed);
    }

    #[test]
    fn b_marks_its_word() {
        assert_eq!(b_healthy(0), S0_MAGIC | S0_HEALTHY);
        assert_eq!(b_stable(S0_MAGIC | 2), S0_MAGIC | S0_STABLE);
        assert_eq!(
            b_request(S0_MAGIC | S0_RESCUE_REQ, false),
            S0_MAGIC | S0_REBOOT_REQ
        );
    }
}
