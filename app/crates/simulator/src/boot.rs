//! The bootrom side of the simulated controller: the BOOTSEL drive and the two layouts of the flash, enough to run the
//! app's update flows without a board.
//!
//! - **The layout of the v1 0.2.x images** ([`OldFlash`], the default): an A/B pair with try before you buy, the
//!   partition table of `ed32523a`, or no table at all (a v1 older than 0.2.0, the bench firmware).
//! - **The layout of the loader A** (`A | log | B | Bdata`, firmware B 0.3.0 on; [`crate::loader`]), with its event log
//!   and the rescue mode. A partition table UF2 says which one it is by the families it names
//!   ([`table_families`]): one that names a board's A and B families (`0x51a5…`, `0x51a6…`, as `quad_pt_<board>.uf2`
//!   of 0.3.0 does) is the new layout; any other (the 0.2.x one, which names `0x51a4…`, or a table that names none) is
//!   the old one. Copying the new table over the old layout is the migration of `firmware/partitions/LEEME.md`.
//!   Copying the old table back over the new layout leaves no image that boots (the drive comes back): a
//!   simplification, since the real loader A would still boot from the old partition A, and nobody goes that way.
//!
//! The old layout follows what the RP2350 bootrom does with the v1 0.2.x firmware, with two simplifications so the
//! simulator stays deterministic (it has no clock of its own besides the telemetry one):
//!
//! - a new image runs **on trial** and buys itself on the first `hello` it answers (the real one buys itself once USB,
//!   the ADC and the store pass, within 12 s). Until then `hello.trial` is true;
//! - the bootrom's 16.7 s trial watchdog is counted in `hello`s: an image that never buys (a bench test image built
//!   with `-test-never_buy`) answers [`NEVER_BUY_HELLOS`] of them on trial and then the previous image comes back;
//! - an image that hangs (`-test-hang`) buys itself and then crashes three times in a row, so the controller ends up in
//!   BOOTSEL by itself: here, right after its first `hello`.
//!
//! The data partition (the store, `crate::files`) is never touched: no UF2 can write it, in either layout. (Except on
//! purpose: `SimConfig::store_lost_in_move` empties it when the new table moves the old layout, in `Simulator`.)

use protocol::uf2::{self, BLOCK, FAMILY_ABSOLUTE, FwVersion};
use protocol::{LogEntry, LogPage, USB_PID};

use crate::loader::{NewFlash, RescueInfo};

/// `hello`s an image that never buys answers on trial before the previous image comes back.
pub const NEVER_BUY_HELLOS: u32 = 2;

/// What an image does once it boots on trial.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Behaviour {
    /// The self-test passes: it buys itself.
    Buys,
    /// It never buys (`-test-never_buy`): the bootrom brings the previous image back.
    NeverBuys,
    /// It buys and then hangs, three times (`-test-hang`): the controller reboots into BOOTSEL by itself.
    Hangs,
}

/// A v1 image of the old layout (0.2.x or earlier).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Image {
    /// What `hello.fw` says.
    pub(crate) fw: String,
    /// It knows the `bootsel` command and the 1200-baud touch (0.2.0 on).
    pub(crate) bootsel: bool,
    behaviour: Behaviour,
    /// It bought itself (or never needed to: an image programmed before the partition table).
    bought: bool,
    /// The image the controller came with (not one copied to the drive).
    pub(crate) first: bool,
}

/// What [`Boot::write`] did with a UF2 copied to the drive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BootromWrite {
    /// There is no drive: the controller is not in BOOTSEL (or has no power).
    NoDrive,
    /// The bootrom ignored it (not a UF2, another board's family, or an image with no partition table to take it):
    /// the drive stays and nothing changes.
    Refused,
    /// The bootrom wrote it and rebooted: the drive goes. With a table and no image yet it comes back as the drive.
    Accepted,
}

/// The flash with the layout of the v1 0.2.x images (or no table), and what the bootrom does with it.
#[derive(Debug, Clone)]
pub(crate) struct OldFlash {
    /// The UF2 family of this board's v1 image, if the firmware builds for it: the 0.2.x one (`uf2::legacy_family`),
    /// the only one this layout's table admits.
    family: Option<u32>,
    /// The flash has the partition table: A and B. Without it only `images[0]` exists, the image at the start of the
    /// flash, and no partition is named.
    table: bool,
    images: [Option<Image>; 2],
    /// The partition that boots normally: the last image that bought itself (or the only one).
    current: Option<usize>,
    /// What runs now: an image, or `None` for the bootrom (the drive is there and the serial port is not).
    running: Option<usize>,
    /// `hello`s answered on trial by the running image.
    trial_hellos: u32,
    /// A reboot into BOOTSEL asked for with a reply still going out (`bootsel`, an image that hangs): it happens on
    /// [`Boot::settle`], so the reply reaches the port first, as on the controller.
    pending_bootrom: bool,
}

impl OldFlash {
    /// A controller whose flash holds the firmware `fw` (which knows `bootsel` or not) in A, with the partition table
    /// or, without it, at the start of the flash.
    pub(crate) fn new(board: &str, fw: &str, bootsel: bool, table: bool) -> Self {
        Self {
            family: uf2::legacy_family(board),
            table,
            images: [
                Some(Image {
                    fw: fw.to_owned(),
                    bootsel,
                    behaviour: Behaviour::Buys,
                    bought: true,
                    first: true,
                }),
                None,
            ],
            current: Some(0),
            running: Some(0),
            trial_hellos: 0,
            pending_bootrom: false,
        }
    }

    /// The old table copied back over the new layout: no image of this layout is left that boots, so the drive comes
    /// back (see the module's documentation).
    fn after_new_layout(board: &str) -> Self {
        Self {
            family: uf2::legacy_family(board),
            table: true,
            images: [None, None],
            current: None,
            running: None,
            trial_hellos: 0,
            pending_bootrom: false,
        }
    }

    /// The image in partition A, which the new table keeps where it is (it starts at 8 KiB in both layouts). Without a
    /// table the image starts at the beginning of the flash, which the new table overwrites: none.
    fn image_in_a(&self) -> Option<Image> {
        if self.table {
            self.images[0].clone()
        } else {
            None
        }
    }

    fn image(&self) -> Option<&Image> {
        self.images.get(self.running?)?.as_ref()
    }

    /// An image runs: the serial port is there (with power).
    pub(crate) fn port_up(&self) -> bool {
        self.image().is_some()
    }

    /// The bootrom runs, or is about to (the drive is there with power).
    pub(crate) fn in_bootrom(&self) -> bool {
        !self.port_up() || self.pending_bootrom
    }

    /// The running image's version, for `hello.fw` (empty in the bootrom: there is no `hello` then).
    pub(crate) fn fw(&self) -> &str {
        self.image().map_or("", |i| i.fw.as_str())
    }

    /// The image that runs is the one the controller came with (the bench firmware of [`crate::SimConfig::legacy`]
    /// speaks its own protocol until a v1 image replaces it).
    pub(crate) fn runs_first_image(&self) -> bool {
        self.image().is_some_and(|i| i.first)
    }

    /// The running image knows `bootsel` (`hello.bootsel`).
    pub(crate) fn knows_bootsel(&self) -> bool {
        self.image().is_some_and(|i| i.bootsel)
    }

    /// The partition the running image booted from (`hello.part`): `None` without a partition table.
    pub(crate) fn part(&self) -> Option<String> {
        let running = self.running?;
        self.table
            .then(|| if running == 0 { "A" } else { "B" }.to_owned())
    }

    /// The running image has not bought itself yet (`hello.trial`).
    pub(crate) fn on_trial(&self) -> bool {
        self.image().is_some_and(|i| !i.bought)
    }

    /// After answering a `hello`: the image on trial buys itself, or the watchdog brings the previous one back, or it
    /// hangs. `true` if the controller rebooted (its RAM state is lost).
    pub(crate) fn after_hello(&mut self) -> bool {
        let Some(i) = self.running else {
            return false;
        };
        let Some(image) = self.images[i].as_ref() else {
            return false;
        };
        let (bought, behaviour) = (image.bought, image.behaviour);
        if behaviour == Behaviour::Hangs {
            // It passes its self-test and buys itself, then crashes three times in a row, and the crash counter reboots
            // into BOOTSEL. It does so on every boot.
            if !bought {
                self.buy(i);
            }
            self.pending_bootrom = true;
            return false;
        }
        if bought {
            return false;
        }
        self.trial_hellos += 1;
        if behaviour == Behaviour::Buys {
            self.buy(i);
            return false;
        }
        if self.trial_hellos < NEVER_BUY_HELLOS {
            return false;
        }
        // The trial watchdog fires: the bootrom boots the image that was bought before (the trial one stays in its
        // partition, but an image without TBYB is preferred, and the next update writes over it).
        self.images[i] = None;
        self.running = self.current;
        true
    }

    /// The image in `i` buys itself: it is the one that boots from now on, and buying erases the other partition's
    /// first sector (RP2350 datasheet §5.1.17).
    fn buy(&mut self, i: usize) {
        if let Some(image) = self.images[i].as_mut() {
            image.bought = true;
        }
        self.current = Some(i);
        self.images[1 - i] = None;
    }

    /// `bootsel`: the reply goes out and then the controller reboots into BOOTSEL ([`Boot::settle`]).
    pub(crate) fn request_bootsel(&mut self) {
        self.pending_bootrom = true;
    }

    /// The 1200-baud touch: a firmware that knows it reboots into BOOTSEL. `true` if it did.
    pub(crate) fn touch_1200(&mut self) -> bool {
        if self.knows_bootsel() {
            self.running = None;
            self.pending_bootrom = false;
            true
        } else {
            false
        }
    }

    /// The pending reboot into BOOTSEL happens. `true` if there was one.
    pub(crate) fn settle(&mut self) -> bool {
        if std::mem::take(&mut self.pending_bootrom) && self.running.is_some() {
            self.running = None;
            true
        } else {
            false
        }
    }

    /// Power goes. What runs next is decided by [`Boot::power_on`].
    pub(crate) fn power_off(&mut self) {
        self.pending_bootrom = false;
        self.trial_hellos = 0;
    }

    /// Power comes back: the image that boots normally runs or, holding BOOTSEL (or with no image), the bootrom. An
    /// image on trial does not boot after a plain reset: the bought one does.
    pub(crate) fn power_on(&mut self, holding_bootsel: bool) {
        if let Some(i) = self.running
            && self.images[i].as_ref().is_some_and(|im| !im.bought)
        {
            self.images[i] = None;
        }
        self.running = if holding_bootsel {
            None
        } else {
            self.current.filter(|&i| self.images[i].is_some())
        };
    }

    /// A UF2 copied to the drive. The partition table goes in always (it overwrites the start of an image programmed
    /// before it); an image only with the table, with this board's family, to the partition that is not the current
    /// one, and it boots on trial. Anything else is ignored.
    pub(crate) fn write(&mut self, bytes: &[u8]) -> BootromWrite {
        self.settle();
        if self.running.is_some() {
            return BootromWrite::NoDrive;
        }
        let Ok(file) = uf2::parse(bytes) else {
            return BootromWrite::Refused;
        };
        if file.family == FAMILY_ABSOLUTE {
            if !self.table {
                // The table takes the first sectors, where the old image started: no image is left.
                self.table = true;
                self.images = [None, None];
                self.current = None;
            }
            // It reboots: an image if there is one, the drive again if not.
            self.running = self.current.filter(|&i| self.images[i].is_some());
            return BootromWrite::Accepted;
        }
        if !self.table || Some(file.family) != self.family {
            return BootromWrite::Refused;
        }
        let version = file.version.unwrap_or(FwVersion {
            major: 0,
            minor: 0,
            patch: 0,
            suffix: None,
        });
        let behaviour = match version.suffix.as_deref() {
            Some(s) if s.contains("never_buy") => Behaviour::NeverBuys,
            Some(s) if s.contains("hang") => Behaviour::Hangs,
            _ => Behaviour::Buys,
        };
        let target = self.current.map_or(0, |i| 1 - i);
        self.images[target] = Some(Image {
            fw: version.to_string(),
            bootsel: true,
            behaviour,
            bought: false,
            first: false,
        });
        self.running = Some(target);
        self.trial_hellos = 0;
        BootromWrite::Accepted
    }
}

// ------------------------------------------------------------------------------------------- the two layouts

/// The UF2 families of the new layout that a partition table UF2 names: the loader A's and the firmware B's of the
/// board whose family it carries. The picobin block of the table lists the families of each partition as words
/// (`quad_pt_<board>.uf2` of 0.3.0 names `0x51a5…` and `0x51a6…`; that of 0.2.x, `0x51a4…`); `None` if it names
/// none of the new layout.
fn table_families(bytes: &[u8]) -> Option<(u32, u32)> {
    for block in bytes.as_chunks::<BLOCK>().0 {
        let size = u32::from_le_bytes([block[16], block[17], block[18], block[19]]) as usize;
        let payload = &block[32..32 + size.min(BLOCK - 36)];
        for w in payload.as_chunks::<4>().0 {
            let w = u32::from_le_bytes(*w);
            if let Some(board) = uf2::family_board(w) {
                return Some((uf2::board_loader_family(board)?, uf2::board_family(board)?));
            }
        }
    }
    None
}

/// A partition table UF2 of the loader A's layout for `board`, as the simulated bootrom reads it: one block of the
/// `absolute` family that names the board's A and B families. It is not the real table (a picobin block with the four
/// partitions, `quad_pt_<board>.uf2`), which the simulator takes too. `None` for a board the firmware does not build
/// for.
pub fn new_layout_table(board: &str) -> Option<Vec<u8>> {
    let mut data = Vec::with_capacity(256);
    data.extend_from_slice(&uf2::board_loader_family(board)?.to_le_bytes());
    data.extend_from_slice(&uf2::board_family(board)?.to_le_bytes());
    data.resize(256, 0);
    Some(uf2::encode(FAMILY_ABSOLUTE, 0x1000_0000, &data))
}

#[derive(Debug, Clone)]
enum Flash {
    Old(OldFlash),
    New(NewFlash),
}

/// The flash, in either layout, and the bootrom.
#[derive(Debug, Clone)]
pub(crate) struct Boot {
    /// The board (`hello.board`): which family an image of the old layout has.
    board: String,
    flash: Flash,
}

impl Boot {
    /// A controller just plugged in. With `loader` (and not the bench firmware, which knows no table), the new layout:
    /// A of that version and, unless `b_empty`, the firmware `fw` in B. Otherwise the old layout, with the partition
    /// table or without it.
    pub(crate) fn new(
        board: &str,
        fw: &str,
        bootsel: bool,
        table: bool,
        loader: Option<&str>,
        b_empty: bool,
    ) -> Self {
        let flash = match loader {
            Some(v) => Flash::New(NewFlash::new(board, v, fw, bootsel, b_empty)),
            None => Flash::Old(OldFlash::new(board, fw, bootsel, table)),
        };
        Self {
            board: board.to_owned(),
            flash,
        }
    }

    /// The flash has the layout of the loader A.
    pub(crate) fn has_new_layout(&self) -> bool {
        self.new_flash().is_some()
    }

    fn new_flash(&self) -> Option<&NewFlash> {
        match &self.flash {
            Flash::New(n) => Some(n),
            Flash::Old(_) => None,
        }
    }

    fn new_flash_mut(&mut self) -> Option<&mut NewFlash> {
        match &mut self.flash {
            Flash::New(n) => Some(n),
            Flash::Old(_) => None,
        }
    }

    /// An image runs: the serial port is there (with power).
    pub(crate) fn port_up(&self) -> bool {
        match &self.flash {
            Flash::Old(o) => o.port_up(),
            Flash::New(n) => n.port_up(),
        }
    }

    /// The bootrom runs, or is about to (the drive is there with power).
    pub(crate) fn in_bootrom(&self) -> bool {
        match &self.flash {
            Flash::Old(o) => o.in_bootrom(),
            Flash::New(n) => n.in_bootrom(),
        }
    }

    /// The running image's version, for `hello.fw` (empty in the bootrom and in A's rescue).
    pub(crate) fn fw(&self) -> &str {
        match &self.flash {
            Flash::Old(o) => o.fw(),
            Flash::New(n) => n.fw(),
        }
    }

    /// The image that runs is the one the controller came with.
    pub(crate) fn runs_first_image(&self) -> bool {
        match &self.flash {
            Flash::Old(o) => o.runs_first_image(),
            Flash::New(n) => n.runs_first_image(),
        }
    }

    /// The running image knows `bootsel` (`hello.bootsel`; A's rescue knows it too).
    pub(crate) fn knows_bootsel(&self) -> bool {
        match &self.flash {
            Flash::Old(o) => o.knows_bootsel(),
            Flash::New(n) => n.knows_bootsel(),
        }
    }

    /// `hello.part`.
    pub(crate) fn part(&self) -> Option<String> {
        match &self.flash {
            Flash::Old(o) => o.part(),
            Flash::New(n) => n.part(),
        }
    }

    /// `hello.trial`: only an image of the old layout is ever on trial.
    pub(crate) fn on_trial(&self) -> bool {
        match &self.flash {
            Flash::Old(o) => o.on_trial(),
            Flash::New(_) => false,
        }
    }

    /// `hello.loader`: the version of the loader A that launched the running firmware B.
    pub(crate) fn loader(&self) -> Option<&str> {
        self.new_flash().and_then(NewFlash::loader)
    }

    /// A's rescue mode, with what its `hello` says; `None` when it is not what runs.
    pub(crate) fn rescue(&self) -> Option<RescueInfo<'_>> {
        self.new_flash().and_then(NewFlash::rescue)
    }

    pub(crate) fn in_rescue(&self) -> bool {
        self.new_flash().is_some_and(NewFlash::in_rescue)
    }

    /// The running image has the event log (`log`): the firmware B and A's rescue.
    pub(crate) fn has_log(&self) -> bool {
        self.new_flash().is_some_and(NewFlash::has_log)
    }

    /// The running firmware knows `rescue`: a B that A launched.
    pub(crate) fn knows_rescue(&self) -> bool {
        self.new_flash().is_some_and(NewFlash::knows_rescue)
    }

    /// The USB identity of the serial port, `None` without one.
    pub(crate) fn usb_pid(&self) -> Option<u16> {
        match &self.flash {
            Flash::Old(o) => o.port_up().then_some(USB_PID),
            Flash::New(n) => n.usb_pid(),
        }
    }

    /// After answering a normal `hello`. `true` if the controller rebooted (its RAM state is lost).
    pub(crate) fn after_hello(&mut self) -> bool {
        match &mut self.flash {
            Flash::Old(o) => o.after_hello(),
            Flash::New(n) => {
                n.after_hello();
                false
            }
        }
    }

    /// A page of the event log; `None` without one.
    pub(crate) fn log_page(&self, from: u32, n: usize) -> Option<LogPage> {
        self.new_flash()
            .filter(|f| f.has_log())
            .map(|f| f.log_page(from, n))
    }

    /// The whole event log, oldest first (empty in the old layout).
    pub(crate) fn log_entries(&self) -> Vec<LogEntry> {
        self.new_flash()
            .map_or_else(Vec::new, NewFlash::log_entries)
    }

    /// `clock`: B writes `CLOCK` in its log.
    pub(crate) fn clock(&mut self, unix_s: u32) {
        if let Some(n) = self.new_flash_mut() {
            n.clock(unix_s);
        }
    }

    /// `bootsel`: the reply goes out and then the controller reboots into BOOTSEL ([`Boot::settle`]).
    pub(crate) fn request_bootsel(&mut self) {
        match &mut self.flash {
            Flash::Old(o) => o.request_bootsel(),
            Flash::New(n) => n.request_bootsel(),
        }
    }

    /// `rescue` (B): the reply goes out and then B reboots into A's rescue.
    pub(crate) fn request_rescue(&mut self) {
        if let Some(n) = self.new_flash_mut() {
            n.request_rescue();
        }
    }

    /// `reboot` (A's rescue): the reply goes out and then A boots again and tries B.
    pub(crate) fn request_reboot(&mut self) {
        if let Some(n) = self.new_flash_mut() {
            n.request_reboot();
        }
    }

    /// The 1200-baud touch. `true` if the controller went into BOOTSEL.
    pub(crate) fn touch_1200(&mut self) -> bool {
        match &mut self.flash {
            Flash::Old(o) => o.touch_1200(),
            Flash::New(n) => n.touch_1200(),
        }
    }

    /// The pending reset happens. `true` if there was one.
    pub(crate) fn settle(&mut self) -> bool {
        match &mut self.flash {
            Flash::Old(o) => o.settle(),
            Flash::New(n) => n.settle(),
        }
    }

    /// Time passes for the running image (only the new layout counts it: B's 30 s of stability, the log's `ms`).
    pub(crate) fn advance(&mut self, ms: u32) {
        if let Some(n) = self.new_flash_mut() {
            n.advance(ms);
        }
    }

    /// The running firmware hangs and the watchdog resets the chip. Only in the new layout; `false` otherwise.
    pub(crate) fn crash(&mut self) -> bool {
        self.new_flash_mut().is_some_and(NewFlash::crash)
    }

    /// The firmware B's hash stops checking (the new layout only).
    pub(crate) fn corrupt_b(&mut self) {
        if let Some(n) = self.new_flash_mut() {
            n.corrupt_b();
        }
    }

    /// The next firmware B copied to the drive fails its hash (the new layout only).
    pub(crate) fn corrupt_next_b(&mut self) {
        if let Some(n) = self.new_flash_mut() {
            n.corrupt_next_b();
        }
    }

    /// The next loader A copied to the drive does not check (the new layout only).
    pub(crate) fn corrupt_next_a(&mut self) {
        if let Some(n) = self.new_flash_mut() {
            n.corrupt_next_a();
        }
    }

    /// Power goes. What runs next is decided by [`Boot::power_on`].
    pub(crate) fn power_off(&mut self) {
        match &mut self.flash {
            Flash::Old(o) => o.power_off(),
            Flash::New(n) => n.power_off(),
        }
    }

    /// Power comes back.
    pub(crate) fn power_on(&mut self, holding_bootsel: bool) {
        match &mut self.flash {
            Flash::Old(o) => o.power_on(holding_bootsel),
            Flash::New(n) => n.power_on(holding_bootsel),
        }
    }

    /// A UF2 copied to the drive. A partition table goes in always, and its families say which layout the flash has
    /// from then on ([`table_families`]); an image, only to the partition whose family the table admits.
    pub(crate) fn write(&mut self, bytes: &[u8]) -> BootromWrite {
        let parsed = uf2::parse(bytes);
        let table = parsed
            .as_ref()
            .is_ok_and(|f| f.family == FAMILY_ABSOLUTE)
            .then(|| table_families(bytes));
        match &mut self.flash {
            Flash::Old(o) => match table {
                Some(Some(families)) => {
                    o.settle();
                    if o.port_up() {
                        return BootromWrite::NoDrive;
                    }
                    let in_a = o.image_in_a();
                    self.flash = Flash::New(NewFlash::after_table(in_a, Some(families)));
                    BootromWrite::Accepted
                }
                _ => o.write(bytes),
            },
            Flash::New(n) => {
                if !n.drive() {
                    return BootromWrite::NoDrive;
                }
                match (table, &parsed) {
                    (Some(Some(families)), _) => n.write_table(Some(families)),
                    (Some(None), _) => {
                        self.flash = Flash::Old(OldFlash::after_new_layout(&self.board));
                        BootromWrite::Accepted
                    }
                    (None, Ok(file)) => n.write_image(file),
                    (None, Err(_)) => BootromWrite::Refused,
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_says_its_layout_by_the_families_it_names() {
        assert_eq!(
            table_families(&new_layout_table("rev05b").unwrap()),
            Some((0x51a5_050b, 0x51a6_050b))
        );
        let old = uf2::encode(
            FAMILY_ABSOLUTE,
            0x1000_0000,
            &[0x0b, 0x04, 0xa4, 0x51, 0, 0, 0, 0],
        );
        assert_eq!(table_families(&old), None, "a 0.2.x table names 0x51a4…");
        assert_eq!(
            table_families(&uf2::encode(FAMILY_ABSOLUTE, 0x1000_0000, &[0u8; 256])),
            None
        );
        assert_eq!(new_layout_table("rev03"), None);
    }

    /// The real table of the 0.2.x images (the rev05b's, as the app carried it until 2026-11-28:
    /// `tests/data/quad_pt_rev05b_0.2.x.uf2`) reads as the old layout.
    #[test]
    fn the_real_0_2_table_is_the_old_layout() {
        let path = format!(
            "{}/tests/data/quad_pt_rev05b_0.2.x.uf2",
            env!("CARGO_MANIFEST_DIR")
        );
        let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
        assert!(uf2::parse(&bytes).is_ok_and(|f| f.family == FAMILY_ABSOLUTE));
        assert_eq!(table_families(&bytes), None);
    }

    /// The real tables the app carries (`app/firmware/quad_pt_<board>.uf2`, from 0.3.0) read as the new layout of their
    /// board.
    #[test]
    fn the_carried_tables_are_the_new_layout() {
        let dir = format!("{}/../../firmware", env!("CARGO_MANIFEST_DIR"));
        if !std::path::Path::new(&dir).is_dir() {
            // A copy of `app/` without its firmware images (the public one): there are no tables to read.
            eprintln!("without {dir}: the tables the app carries are not checked");
            return;
        }
        for board in ["rev04b", "rev04d", "rev05b", "rev05c"] {
            let path = format!(
                "{}/../../firmware/quad_pt_{board}.uf2",
                env!("CARGO_MANIFEST_DIR")
            );
            let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
            assert!(uf2::parse(&bytes).is_ok_and(|f| f.family == FAMILY_ABSOLUTE));
            assert_eq!(
                table_families(&bytes),
                Some((
                    uf2::board_loader_family(board).unwrap(),
                    uf2::board_family(board).unwrap()
                )),
                "{board}"
            );
        }
    }
}
