//! The firmware update without buttons (`app/crates/core/src/firmware.rs`) against the simulated controller, whose
//! bootrom model has the BOOTSEL drive and the two layouts of the flash (`crates/simulator/src/boot.rs` and `loader.rs`):
//! the one of the 0.2.x images, which the app only moves to the new one, and the loader A's (`A | log | B | Bdata`),
//! where an update copies the firmware B and lands either in B or in A's rescue mode.
//!
//! What the simulator cannot say is what the RP2350's bootrom does on a real board: these tests check the app's flow,
//! not the chip.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use app_core::{
    BoardFiles, Bootrom, Connector, ControllerState, Core, CoreError, FirmwareReason,
    FirmwareStatus, Paths, ProfilesAfterUpdate, RescueReason, RestoreOffer, SilentConnector,
    SimConnector, Transport, UpdateFailure, UpdateOutcome, UpdateStep, UpdateTimings,
};
use protocol::LogEntry;
use protocol::uf2::{self, FAMILY_ABSOLUTE, FwVersion};
use simulator::{SimConfig, Simulator, new_layout_table};

type Sim = Arc<Mutex<Simulator>>;

fn lock(s: &Sim) -> MutexGuard<'_, Simulator> {
    s.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Short waits: the simulator answers at once.
fn fast() -> UpdateTimings {
    UpdateTimings {
        drive: Duration::from_secs(2),
        manual: Duration::from_secs(5),
        gone: Duration::from_millis(300),
        table_back: Duration::from_secs(2),
        verify: Duration::from_secs(5),
        settle: Duration::from_millis(30),
        poll: Duration::from_millis(5),
    }
}

fn v(text: &str) -> FwVersion {
    FwVersion::parse(text).unwrap()
}

/// A firmware B image for `board` (`quad_b_<board>.uf2`).
fn b_image(board: &str, version: &str) -> Vec<u8> {
    uf2::synthetic_image(uf2::board_family(board).unwrap(), &v(version))
}

/// A loader A image for `board` (`quad_a_<board>.uf2`).
fn a_image(board: &str, version: &str) -> Vec<u8> {
    uf2::synthetic_image(uf2::board_loader_family(board).unwrap(), &v(version))
}

/// A v1 image of the 0.2.x layout (`quad_v1_<board>.uf2`): the app no longer installs any.
fn old_image(board: &str, version: &str) -> Vec<u8> {
    uf2::synthetic_image(uf2::legacy_family(board).unwrap(), &v(version))
}

/// What the app carries for `board`: the new layout's table, A and B.
fn carried(board: &str, b: &str, a: &str) -> BoardFiles {
    BoardFiles {
        board: board.to_owned(),
        table: new_layout_table(board).unwrap(),
        loader: a_image(board, a),
        image: b_image(board, b),
    }
}

struct Bench {
    core: Core,
    sim: Sim,
    tmp: tempfile::TempDir,
}

/// The simulated controller whose bootrom does not take the UF2s of one family: the copy goes through and the drive stays,
/// as the chip does with an image its partition table does not admit.
struct Refusing {
    inner: SimConnector,
    family: u32,
}

impl Connector for Refusing {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        self.inner.connect()
    }

    fn bootrom(&mut self) -> Option<&mut dyn Bootrom> {
        Some(self)
    }
}

impl Bootrom for Refusing {
    fn drives(&mut self) -> Vec<PathBuf> {
        Bootrom::drives(&mut self.inner)
    }

    fn copy(&mut self, drive: &Path, name: &str, data: &[u8]) -> io::Result<()> {
        if uf2::parse(data).is_ok_and(|u| u.family == self.family) {
            return Ok(());
        }
        Bootrom::copy(&mut self.inner, drive, name, data)
    }

    fn touch_1200(&mut self) -> io::Result<bool> {
        Bootrom::touch_1200(&mut self.inner)
    }
}

impl Bench {
    /// A core over a simulated controller with `cfg`, carrying for each board its B and A versions.
    fn new(cfg: SimConfig, images: &[(&str, &str, &str)]) -> Self {
        Self::with_connector(cfg, images, |c| Box::new(c))
    }

    /// The same, with the simulated controller reached through `connector`.
    fn with_connector(
        cfg: SimConfig,
        images: &[(&str, &str, &str)],
        connector: impl FnOnce(SimConnector) -> Box<dyn Connector>,
    ) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let sim = Arc::new(Mutex::new(Simulator::new(cfg)));
        let files = images
            .iter()
            .map(|(board, b, a)| carried(board, b, a))
            .collect();
        let core = Core::new(
            Paths::new(
                tmp.path().join("Profiles"),
                tmp.path().join("backups"),
                None,
            ),
            connector(SimConnector::new(sim.clone())),
        )
        .with_request_timeout(Duration::from_millis(500))
        .with_update_timings(fast())
        .with_firmware(files);
        let mut b = Self { core, sim, tmp };
        b.core.poll();
        b
    }

    fn firmware(&self) -> FirmwareStatus {
        match self.core.controller_state() {
            ControllerState::Connected { firmware, .. } => firmware,
            other => panic!("not connected: {other:?}"),
        }
    }

    /// Runs an update that was started here (the test holds the core: nothing else uses it) and finishes it. Gives how
    /// it ended and the steps it went through. `each` sees every step as it starts, with the simulator.
    fn run(
        &mut self,
        job: app_core::FirmwareUpdate,
        each: &mut dyn FnMut(UpdateStep, &Sim),
    ) -> (UpdateOutcome, Vec<UpdateStep>) {
        let sim = self.sim.clone();
        let mut steps = vec![job.first_step()];
        let result = job.run(&mut |p| {
            let s = p.step();
            each(s, &sim);
            if steps.last() != Some(&s) {
                steps.push(s);
            }
        });
        let outcome = self.core.finish_firmware_update(result);
        (outcome, steps)
    }

    fn update(
        &mut self,
        board: Option<&str>,
        file: Option<&Path>,
    ) -> (UpdateOutcome, Vec<UpdateStep>) {
        let job = self
            .core
            .start_firmware_update(board, file)
            .expect("the update starts");
        self.run(job, &mut |_, _| {})
    }

    fn reason(&mut self, board: Option<&str>, file: Option<&Path>) -> FirmwareReason {
        match self.core.start_firmware_update(board, file) {
            Err(CoreError::Firmware(r)) => r,
            Err(e) => panic!("another error: {e}"),
            Ok(_) => panic!("the update started"),
        }
    }

    fn loader_reason(&mut self) -> FirmwareReason {
        match self.core.start_loader_update() {
            Err(CoreError::Firmware(r)) => r,
            Err(e) => panic!("another error: {e}"),
            Ok(_) => panic!("the update of A started"),
        }
    }

    /// Polls until the controller's state passes `pred` (the link notices a port that goes on its own thread).
    fn wait_state(&mut self, what: &str, pred: impl Fn(&ControllerState) -> bool) {
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            self.core.poll();
            let now = self.core.controller_state();
            if pred(&now) {
                return;
            }
            assert!(Instant::now() < end, "{what}: still {now:?}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    /// What the controller says now (it polls once): its firmware, partition and loader A.
    fn connected(&mut self) -> (String, Option<String>, Option<String>) {
        self.core.poll();
        match self.core.controller_state() {
            ControllerState::Connected {
                fw, part, loader, ..
            } => (fw, part, loader),
            other => panic!("not connected: {other:?}"),
        }
    }

    fn write_file(&self, name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let p = self.tmp.path().join(name);
        std::fs::write(&p, bytes).unwrap();
        p
    }

    /// Saves `files` on the simulated controller (`stage_*` and `commit`, as a profile save would).
    fn save_on_controller(&self, files: &[(&str, &[u8])]) {
        let mut s = lock(&self.sim);
        let mut id = 900;
        for (name, data) in files {
            let crc = protocol::crc_to_hex(protocol::crc32(data));
            let mut lines = vec![format!(
                "{{\"id\":{id},\"cmd\":\"stage_begin\",\"name\":\"{name}\",\"size\":{},\"crc\":\"{crc}\"}}\n",
                data.len()
            )];
            if !data.is_empty() {
                lines.push(format!(
                    "{{\"id\":{},\"cmd\":\"stage_data\",\"name\":\"{name}\",\"off\":0,\"data\":\"{}\"}}\n",
                    id + 1,
                    base64_of(data)
                ));
            }
            lines.push(format!(
                "{{\"id\":{},\"cmd\":\"stage_end\",\"name\":\"{name}\"}}\n",
                id + 2
            ));
            for l in lines {
                let reply = s.handle(&l);
                assert!(
                    reply.iter().any(|r| r.contains("\"ok\":true")),
                    "{l}: {reply:?}"
                );
            }
            id += 3;
        }
        let reply = s.handle(&format!("{{\"id\":{id},\"cmd\":\"commit\"}}\n"));
        assert!(reply.iter().any(|r| r.contains("\"ok\":true")), "{reply:?}");
    }

    /// The backups made before an update, oldest first.
    fn backups(&self) -> Vec<std::path::PathBuf> {
        let mut v: Vec<_> = std::fs::read_dir(self.tmp.path().join("backups"))
            .map(|d| {
                d.filter_map(Result::ok)
                    .map(|e| e.path())
                    .filter(|p| {
                        p.file_name().is_some_and(|n| {
                            n.to_string_lossy().starts_with("before-firmware-update.")
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        v.sort();
        v
    }
}

fn base64_of(data: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(data)
}

/// The firmware B launched by the loader A (the layout of 0.3.0 on).
fn new_layout(fw: &str, loader: &str) -> SimConfig {
    SimConfig {
        fw: fw.into(),
        loader: Some(loader.into()),
        ..SimConfig::default()
    }
}

/// A v1 0.2.0 in the layout of the 0.2.x images (an A/B pair, partition A).
fn v020() -> SimConfig {
    SimConfig {
        fw: "0.2.0".into(),
        ..SimConfig::default()
    }
}

/// An older v1 (0.1.0): no `bootsel` and no partition table.
fn v010() -> SimConfig {
    SimConfig {
        fw: "0.1.0".into(),
        bootsel: false,
        partition_table: false,
        ..SimConfig::default()
    }
}

const PREFS: &[u8] = b"QuadStick Configuration,Version 1.1\n";

#[test]
fn the_controller_state_says_what_the_app_can_do_with_its_firmware() {
    let b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    assert_eq!(
        b.firmware(),
        FirmwareStatus {
            can_update: true,
            automatic: true,
            image: Some("0.3.1".into()),
            newer: true,
            migrates: false,
            loader_image: Some("0.1.0".into()),
            loader_newer: false,
        }
    );
    match b.core.controller_state() {
        ControllerState::Connected {
            part,
            loader,
            trial,
            ..
        } => assert_eq!(
            (part.as_deref(), loader.as_deref(), trial),
            (Some("B"), Some("0.1.0"), false)
        ),
        other => panic!("{other:?}"),
    }
    // The same version of B: up to date. A newer A is offered apart, never with B.
    let b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.0", "0.1.1")],
    );
    let f = b.firmware();
    assert_eq!((f.newer, f.migrates, f.loader_newer), (false, false, true));
    // The layout of the 0.2.x images: updating moves it to the new one.
    let b = Bench::new(v020(), &[("rev04b", "0.3.0", "0.1.0")]);
    let f = b.firmware();
    assert_eq!((f.newer, f.migrates, f.loader_newer), (true, true, false));
    // A version the app cannot read (the simulator's "sim") counts as older.
    assert!(
        Bench::new(SimConfig::default(), &[("rev04b", "0.3.0", "0.1.0")])
            .firmware()
            .newer
    );
    // No image for this board.
    let b = Bench::new(v020(), &[("rev05b", "0.3.0", "0.1.0")]);
    let f = b.firmware();
    assert_eq!((f.image, f.newer, f.loader_image), (None, false, None));
    // An older v1: the user has to hold BOOTSEL.
    assert!(
        !Bench::new(v010(), &[("rev04b", "0.3.0", "0.1.0")])
            .firmware()
            .automatic
    );
}

/// A controller with the loader A gets only its firmware B: the bootrom puts it in partition B, A launches it, and the
/// profiles stay where they were (with a copy on the PC first).
#[test]
fn b_update_stays() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    b.save_on_controller(&[("prefs.csv", PREFS)]);
    b.core.poll();
    let (outcome, steps) = b.update(None, None);
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.1".into(),
            part: Some("B".into()),
            loader: Some("0.1.0".into()),
        }
    );
    assert_eq!(
        steps,
        [
            UpdateStep::BackingUp,
            UpdateStep::Restarting,
            UpdateStep::WritingImage,
            UpdateStep::Verifying
        ]
    );
    // The profiles are where they were, and a copy of them on the PC.
    assert!(lock(&b.sim).flash().contains_key("prefs.csv"));
    let copies = b.backups();
    assert_eq!(copies.len(), 1);
    assert!(copies[0].join("prefs.csv").is_file());
    // A wrote it in its log: B changed from 0.3.0 to 0.3.1.
    let updated: Vec<_> = lock(&b.sim)
        .event_log()
        .into_iter()
        .filter(|e| e.kind == LogEntry::B_UPDATED)
        .map(|e| e.event())
        .collect();
    // Versions as the image's word: `(major << 16) | (MINOR * 100 + PATCH)`.
    assert!(
        matches!(
            updated.last(),
            Some(protocol::LogEvent::BUpdated { from: 300, to: 301 })
        ),
        "{updated:?}"
    );
    // The next poll connects it as usual, with its new firmware and no longer newer; nothing to restore.
    assert_eq!(
        b.connected(),
        ("0.3.1".into(), Some("B".into()), Some("0.1.0".into()))
    );
    assert!(!b.firmware().newer);
    assert_eq!(b.core.last_firmware_update(), Some(outcome));
    assert_eq!(b.core.restore_offer(), None);
}

/// The new B does not start (its hash fails): A stays in rescue, the outcome says why, and the controller is shown in
/// rescue, with nothing of the old B to go back to.
#[test]
fn b_update_lands_in_rescue() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    lock(&b.sim).corrupt_next_b();
    let (outcome, _) = b.update(None, None);
    assert_eq!(
        outcome,
        UpdateOutcome::Rescue {
            reason: RescueReason::BInvalid
        }
    );
    b.wait_state("rescue", |s| matches!(s, ControllerState::Rescue { .. }));
    match b.core.controller_state() {
        ControllerState::Rescue {
            board,
            chip_id,
            loader,
            fw,
            reason,
            firmware,
        } => {
            assert_eq!(
                (board.as_str(), loader.as_str(), fw, reason),
                ("rev04b", "0.1.0", None, RescueReason::BInvalid)
            );
            // The rescue mode gives the same USB serial number, the chip's id, as the firmware B.
            assert_eq!(chip_id.as_deref(), Some(simulator::SIM_SERIAL));
            assert!(firmware.can_update && firmware.newer, "{firmware:?}");
            assert_eq!(firmware.image.as_deref(), Some("0.3.1"));
        }
        other => panic!("{other:?}"),
    }
    let log: Vec<String> = b.core.recent_log(50).into_iter().map(|e| e.text).collect();
    assert!(
        log.iter().any(|t| t.contains("rescue")),
        "the log says the controller is in rescue: {log:?}"
    );
}

/// A B that hangs after starting: A counts three failed boots and stays in rescue.
#[test]
fn a_b_that_hangs_ends_in_rescue_after_three_tries() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    let file = b.write_file("hang.uf2", &b_image("rev04b", "0.3.1-test-hang"));
    let (outcome, _) = b.update(None, Some(&file));
    assert_eq!(
        outcome,
        UpdateOutcome::Rescue {
            reason: RescueReason::BFailed
        }
    );
}

/// A controller of the 0.2.x layout is not updated to another 0.2.x: it is moved to the new layout, with the table, A
/// and B in that order (its old image boots from the new A after the table, and A from its rescue after A).
#[test]
fn old_layout_is_migrated_not_updated() {
    let mut b = Bench::new(v020(), &[("rev04b", "0.3.0", "0.1.0")]);
    b.save_on_controller(&[("prefs.csv", PREFS)]);
    b.core.poll();
    assert!(b.firmware().migrates);
    // A 0.2.x file is refused with its own reason, before touching anything.
    let old = b.write_file("old.uf2", &old_image("rev04b", "0.2.3"));
    assert_eq!(b.reason(None, Some(&old)), FirmwareReason::OldLayoutImage);
    assert!(lock(&b.sim).event_log().is_empty(), "still the old layout");

    let (outcome, steps) = b.update(None, None);
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.0".into(),
            part: Some("B".into()),
            loader: Some("0.1.0".into()),
        }
    );
    let order: Vec<UpdateStep> = steps
        .iter()
        .copied()
        .filter(|s| {
            matches!(
                s,
                UpdateStep::WritingTable | UpdateStep::WritingLoader | UpdateStep::WritingImage
            )
        })
        .collect();
    assert_eq!(
        order,
        [
            UpdateStep::WritingTable,
            UpdateStep::WritingLoader,
            UpdateStep::WritingImage
        ],
        "{steps:?}"
    );
    assert_eq!(steps[0], UpdateStep::BackingUp);
    assert_eq!(steps.last(), Some(&UpdateStep::Verifying));
    // The flash has the new layout now: A boots, writes its log and launches B.
    let kinds: Vec<u8> = lock(&b.sim).event_log().iter().map(|e| e.kind).collect();
    assert!(kinds.contains(&LogEntry::LAUNCH_B), "{kinds:?}");
    assert_eq!(
        b.connected(),
        ("0.3.0".into(), Some("B".into()), Some("0.1.0".into()))
    );
    assert!(!b.firmware().migrates);
    // The store came through: nothing to restore.
    assert!(lock(&b.sim).flash().contains_key("prefs.csv"));
    assert_eq!(b.core.restore_offer(), None);
}

/// An older v1 (no partition table, no `bootsel`): the user holds BOOTSEL while plugging it in, and it is moved to the
/// new layout like any other.
#[test]
fn an_older_v1_waits_for_bootsel_and_is_migrated() {
    let mut b = Bench::new(v010(), &[("rev04b", "0.3.0", "0.1.0")]);
    assert!(b.firmware().migrates);
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, steps) = b.run(job, &mut |s, sim| {
        // When the app asks for it, the user unplugs it and plugs it back in holding BOOTSEL.
        if s == UpdateStep::WaitingForBootsel {
            lock(sim).plug_in_holding_bootsel();
        }
    });
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.0".into(),
            part: Some("B".into()),
            loader: Some("0.1.0".into()),
        }
    );
    for s in [
        UpdateStep::WaitingForBootsel,
        UpdateStep::WritingTable,
        UpdateStep::WritingLoader,
        UpdateStep::WritingImage,
    ] {
        assert!(steps.contains(&s), "{s:?} in {steps:?}");
    }
}

/// In rescue the app writes the firmware B again through A's own `bootsel`. Rescue holds no profiles, so there is no
/// backup, and nothing is sent to the store afterwards: no offer to restore, not even with the store empty.
#[test]
fn rescue_update_and_no_silent_restore() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.0", "0.1.0")],
    );
    b.save_on_controller(&[("prefs.csv", PREFS)]);
    {
        let mut s = lock(&b.sim);
        s.corrupt_b();
        s.unplug();
        s.plug_in();
    }
    b.wait_state("rescue", |s| {
        matches!(
            s,
            ControllerState::Rescue {
                reason: RescueReason::BInvalid,
                ..
            }
        )
    });
    // Nothing of the profiles is offered from rescue.
    assert!(matches!(
        b.core.start_loader_update(),
        Err(CoreError::Firmware(FirmwareReason::LoaderNeedsHealthyB))
    ));
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, steps) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::WritingImage {
            // The store is lost meanwhile (it is not, on a board: this is to see that nothing fills it back).
            lock(sim).erase_store();
        }
    });
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.0".into(),
            part: Some("B".into()),
            loader: Some("0.1.0".into()),
        }
    );
    assert_eq!(
        steps,
        [
            UpdateStep::Restarting,
            UpdateStep::WritingImage,
            UpdateStep::Verifying
        ]
    );
    assert!(
        b.backups().is_empty(),
        "rescue holds no profiles to back up"
    );
    for _ in 0..3 {
        b.core.poll();
    }
    assert!(matches!(
        b.core.controller_state(),
        ControllerState::Connected { .. }
    ));
    assert!(
        lock(&b.sim).flash().is_empty(),
        "nothing was sent to the store"
    );
    assert_eq!(b.core.restore_offer(), None);
    assert_eq!(b.core.restore_profiles("anything").unwrap(), 0);
    assert!(lock(&b.sim).flash().is_empty());
}

/// After a migration that leaves the store empty, the app offers the backup it made, and only sends it when asked. A
/// `commit` the controller cannot do (`busy`) is reported, and the offer stays.
#[test]
fn restore_after_migration_sends_the_backup() {
    let mut b = Bench::new(v020(), &[("rev04b", "0.3.0", "0.1.0")]);
    let profile = b"QuadStick Configuration,Version 1.1\nProfile\nmode,1\n";
    let slots = b"slot,1,Game.csv,FFD000\n";
    b.save_on_controller(&[
        ("prefs.csv", PREFS),
        ("Game.csv", profile),
        ("slots.csv", slots),
    ]);
    b.core.poll();
    let before: Vec<(String, Vec<u8>)> = lock(&b.sim)
        .flash()
        .iter()
        .map(|(n, d)| (n.clone(), d.clone()))
        .collect();
    assert_eq!(before.len(), 3);
    assert_eq!(b.core.restore_offer(), None, "no migration yet");

    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::WritingTable {
            lock(sim).erase_store();
        }
    });
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert!(lock(&b.sim).flash().is_empty());
    let offer = b.core.restore_offer().expect("the backup is offered");
    let RestoreOffer { backup_dir, files } = offer.clone();
    assert!(
        backup_dir.starts_with("before-firmware-update."),
        "{backup_dir}"
    );
    assert_eq!(files, ["Game.csv", "prefs.csv", "slots.csv"]);
    let log: Vec<String> = b.core.recent_log(80).into_iter().map(|e| e.text).collect();
    assert!(
        log.iter().any(|t| t.contains("can be restored")),
        "the offer is in the app's log: {log:?}"
    );
    // Never on its own: polling sends nothing.
    for _ in 0..3 {
        b.core.poll();
    }
    assert!(lock(&b.sim).flash().is_empty());

    // Another folder, or none: nothing.
    assert_eq!(
        b.core
            .restore_profiles("before-firmware-update.other")
            .unwrap(),
        0
    );
    assert!(lock(&b.sim).flash().is_empty());

    // The controller cannot save (the bench board with floating inputs): `busy` is reported and nothing is left behind.
    lock(&b.sim).fail_next_commit();
    let e = b.core.restore_profiles(&backup_dir).unwrap_err();
    assert!(
        matches!(&e, CoreError::Link(link::LinkError::Controller(m)) if m.code == "busy"),
        "{e:?}"
    );
    assert!(lock(&b.sim).flash().is_empty());
    assert!(
        lock(&b.sim).staged().written.is_empty(),
        "nothing left staged"
    );
    assert_eq!(b.core.restore_offer(), Some(offer));

    assert_eq!(b.core.restore_profiles(&backup_dir).unwrap(), 3);
    let after: Vec<(String, Vec<u8>)> = lock(&b.sim)
        .flash()
        .iter()
        .map(|(n, d)| (n.clone(), d.clone()))
        .collect();
    assert_eq!(after, before);
    b.wait_state("connected again", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.core.restore_offer(), None);
}

/// The loader A is only updated when asked, with the app's A newer than the controller's and the firmware B healthy:
/// never with B, never from rescue, never with the old layout.
#[test]
fn loader_update_only_when_b_is_healthy() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.1")],
    );
    assert!(b.firmware().loader_newer);
    // Updating B does not touch A.
    let (outcome, steps) = b.update(None, None);
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.1".into(),
            part: Some("B".into()),
            loader: Some("0.1.0".into()),
        }
    );
    assert!(!steps.contains(&UpdateStep::WritingLoader), "{steps:?}");
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert!(b.firmware().loader_newer);

    // In rescue: no.
    lock(&b.sim).handle("{\"id\":950,\"cmd\":\"rescue\"}\n");
    b.wait_state("rescue", |s| matches!(s, ControllerState::Rescue { .. }));
    assert_eq!(b.loader_reason(), FirmwareReason::LoaderNeedsHealthyB);
    // Back to B (the rescue's `reboot`): yes, when asked.
    lock(&b.sim).handle("{\"id\":951,\"cmd\":\"reboot\"}\n");
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    let job = b
        .core
        .start_loader_update()
        .expect("the update of A starts");
    let (outcome, steps) = b.run(job, &mut |_, _| {});
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.1".into(),
            part: Some("B".into()),
            loader: Some("0.1.1".into()),
        }
    );
    assert_eq!(
        steps,
        [
            UpdateStep::BackingUp,
            UpdateStep::Restarting,
            UpdateStep::WritingLoader,
            UpdateStep::Verifying
        ]
    );
    assert_eq!(
        b.connected(),
        ("0.3.1".into(), Some("B".into()), Some("0.1.1".into()))
    );
    assert!(!b.firmware().loader_newer);
    assert_eq!(b.loader_reason(), FirmwareReason::LoaderNotNewer);

    // The old layout has no A to update: it is moved to the new layout instead.
    let mut b = Bench::new(v020(), &[("rev04b", "0.3.0", "0.1.1")]);
    assert_eq!(b.loader_reason(), FirmwareReason::LoaderNeedsHealthyB);
    // No controller.
    lock(&b.sim).unplug();
    b.wait_state("searching", |s| *s == ControllerState::Searching);
    assert_eq!(b.loader_reason(), FirmwareReason::NoController);
}

/// The controller's port switches between the firmware B and A's rescue (`rescue`, `reboot`, a B that stops checking
/// and the controller plugged in again): the core notices each time and connects to whichever is there.
#[test]
fn the_core_follows_the_controller_between_b_and_rescue() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.0", "0.1.0")],
    );
    assert!(matches!(
        b.core.controller_state(),
        ControllerState::Connected { .. }
    ));
    lock(&b.sim).handle("{\"id\":950,\"cmd\":\"rescue\"}\n");
    b.wait_state("rescue", |s| {
        matches!(
            s,
            ControllerState::Rescue {
                reason: RescueReason::Requested,
                fw: Some(_),
                ..
            }
        )
    });
    // In rescue there is nothing to configure.
    assert!(matches!(b.core.zero(), Err(CoreError::NoController)));
    lock(&b.sim).handle("{\"id\":951,\"cmd\":\"reboot\"}\n");
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    // Unplugged in B and plugged back in, with B no longer valid: rescue, though no reboot happened while connected.
    {
        let mut s = lock(&b.sim);
        s.corrupt_b();
        s.unplug();
        s.plug_in();
    }
    b.wait_state("rescue again", |s| {
        matches!(
            s,
            ControllerState::Rescue {
                reason: RescueReason::BInvalid,
                fw: None,
                ..
            }
        )
    });
}

/// The bench firmware does not say its board: it has to be chosen. Waiting for BOOTSEL can be cancelled, and then
/// nothing was copied; otherwise it is moved to the new layout.
#[test]
fn the_bench_firmware_needs_the_board_and_the_wait_can_be_cancelled() {
    let cfg = SimConfig {
        legacy: true,
        ..SimConfig::default()
    };
    let mut b = Bench::new(cfg, &[("rev04b", "0.3.0", "0.1.0")]);
    assert_eq!(b.core.controller_state(), ControllerState::BenchFirmware);
    assert_eq!(b.reason(None, None), FirmwareReason::BoardUnknown);
    assert_eq!(
        b.reason(Some("rev05b"), None),
        FirmwareReason::NoImage {
            board: "rev05b".into()
        }
    );
    let job = b.core.start_firmware_update(Some("rev04b"), None).unwrap();
    assert_eq!(job.first_step(), UpdateStep::WaitingForBootsel);
    assert_eq!(
        b.core.controller_state(),
        ControllerState::Updating {
            step: UpdateStep::WaitingForBootsel
        }
    );
    let worker = thread::spawn(move || job.run(&mut |_| {}));
    thread::sleep(Duration::from_millis(50));
    assert!(b.core.cancel_firmware_update());
    let outcome = b.core.finish_firmware_update(worker.join().unwrap());
    assert_eq!(outcome, UpdateOutcome::Cancelled);
    b.core.poll();
    assert_eq!(b.core.controller_state(), ControllerState::BenchFirmware);

    // Not cancelled: holding BOOTSEL, the table, A and B go in, and it speaks v1.
    let job = b.core.start_firmware_update(Some("rev04b"), None).unwrap();
    let sim = b.sim.clone();
    let worker = thread::spawn(move || job.run(&mut |_| {}));
    thread::sleep(Duration::from_millis(50));
    lock(&sim).plug_in_holding_bootsel();
    let outcome = b.core.finish_firmware_update(worker.join().unwrap());
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.0".into(),
            part: Some("B".into()),
            loader: Some("0.1.0".into()),
        }
    );
    assert_eq!(
        b.connected(),
        ("0.3.0".into(), Some("B".into()), Some("0.1.0".into()))
    );
}

/// A controller found in BOOTSEL: its flash is not known, so the table, A and B go in, with the board it was seen as.
#[test]
fn a_controller_found_in_bootsel_gets_the_whole_layout() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    lock(&b.sim).plug_in_holding_bootsel();
    b.wait_state("bootloader", |s| {
        matches!(s, ControllerState::Bootloader { .. })
    });
    assert_eq!(
        b.core.controller_state(),
        ControllerState::Bootloader {
            board: Some("rev04b".into())
        }
    );
    // The board has to be said, and it has to be the one seen.
    assert_eq!(b.reason(None, None), FirmwareReason::BoardUnknown);
    assert_eq!(
        b.reason(Some("rev05b"), None),
        FirmwareReason::WrongBoard {
            board: "rev04b".into(),
            image_board: Some("rev05b".into())
        }
    );
    let (outcome, steps) = b.update(Some("rev04b"), None);
    assert_eq!(steps[0], UpdateStep::WritingTable);
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.1".into(),
            part: Some("B".into()),
            loader: Some("0.1.0".into()),
        }
    );
}

/// While the update runs the controller is not looked for, and a second update does not start.
#[test]
fn while_updating_polling_does_not_look_for_the_controller() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    let job = b.core.start_firmware_update(None, None).unwrap();
    assert_eq!(
        b.core.controller_state(),
        ControllerState::Updating {
            step: UpdateStep::BackingUp
        }
    );
    for _ in 0..3 {
        b.core.poll();
        assert!(matches!(
            b.core.controller_state(),
            ControllerState::Updating { .. }
        ));
    }
    assert_eq!(b.reason(None, None), FirmwareReason::UpdateInProgress);
    assert!(matches!(
        b.core.start_loader_update(),
        Err(CoreError::Firmware(FirmwareReason::UpdateInProgress))
    ));
    b.core.firmware_update_step(UpdateStep::Verifying);
    assert_eq!(
        b.core.controller_state(),
        ControllerState::Updating {
            step: UpdateStep::Verifying
        }
    );
    // Cancelling only applies while waiting for BOOTSEL.
    assert!(!b.core.cancel_firmware_update());
    let result = job.run(&mut |_| {});
    assert!(matches!(
        b.core.finish_firmware_update(result),
        UpdateOutcome::Stayed { .. }
    ));
}

/// What cannot be installed is refused before touching anything. A 0.2.x file is refused with its own reason on any
/// controller: the app installs only the new layout's firmware.
#[test]
fn what_cannot_be_updated_is_refused_before_touching_anything() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    // Another board's image.
    let other = b.write_file("other.uf2", &b_image("rev05b", "0.3.1"));
    assert_eq!(
        b.reason(None, Some(&other)),
        FirmwareReason::WrongBoard {
            board: "rev04b".into(),
            image_board: Some("rev05b".into())
        }
    );
    // Not a UF2, a table instead of an image, a file that is not there.
    let junk = b.write_file("junk.uf2", b"not a uf2");
    assert!(matches!(
        b.reason(None, Some(&junk)),
        FirmwareReason::NotAnImage { .. }
    ));
    let pt = b.write_file(
        "pt.uf2",
        &uf2::encode(FAMILY_ABSOLUTE, 0x1000_0000, &[0u8; 256]),
    );
    assert!(matches!(
        b.reason(None, Some(&pt)),
        FirmwareReason::WrongBoard {
            image_board: None,
            ..
        }
    ));
    assert!(matches!(
        b.reason(None, Some(&b.tmp.path().join("missing.uf2"))),
        FirmwareReason::FileUnreadable { .. }
    ));
    // The loader A is not installed as a file: it is the app's, and only when it offers it.
    let a = b.write_file("a.uf2", &a_image("rev04b", "0.1.1"));
    assert_eq!(b.reason(None, Some(&a)), FirmwareReason::LoaderImage);
    // A 0.2.x image, of this board or another: the old layout's.
    for board in ["rev04b", "rev05b"] {
        let old = b.write_file("old.uf2", &old_image(board, "0.2.3"));
        assert_eq!(
            b.reason(None, Some(&old)),
            FirmwareReason::OldLayoutImage,
            "{board}"
        );
    }
    // Nothing was touched: still connected, in B, with the same log.
    let log = lock(&b.sim).event_log().len();
    assert_eq!(
        b.connected(),
        ("0.3.0".into(), Some("B".into()), Some("0.1.0".into()))
    );
    assert_eq!(lock(&b.sim).event_log().len(), log);

    // No image for the board.
    let mut b = Bench::new(new_layout("0.3.0", "0.1.0"), &[]);
    assert_eq!(
        b.reason(None, None),
        FirmwareReason::NoImage {
            board: "rev04b".into()
        }
    );
    assert_eq!(b.loader_reason(), FirmwareReason::LoaderNotNewer);
    // A controller to move to the new layout with an image from a file, but no table nor A to go with it.
    let mut b = Bench::new(v020(), &[]);
    let file = b.write_file("b.uf2", &b_image("rev04b", "0.3.0"));
    assert_eq!(
        b.reason(None, Some(&file)),
        FirmwareReason::NoTable {
            board: "rev04b".into()
        }
    );
    // Nothing connected.
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    lock(&b.sim).unplug();
    b.wait_state("searching", |s| *s == ControllerState::Searching);
    assert_eq!(b.reason(None, None), FirmwareReason::NoController);
    // A connection that cannot update.
    let tmp = tempfile::tempdir().unwrap();
    let mut core = Core::new(
        Paths::new(tmp.path().join("P"), tmp.path().join("b"), None),
        Box::new(SilentConnector),
    );
    assert!(matches!(
        core.start_firmware_update(None, None),
        Err(CoreError::Firmware(FirmwareReason::NotAvailable))
    ));
    assert!(!core.firmware_images().can_update);
}

/// The images the app carries are checked: only the new layout's table, A and B of the same board, from 0.3.0 on and
/// not bench test images. What does not pass is left out and the log says why.
#[test]
fn the_carried_images_are_checked() {
    let mut test_b = carried("rev05b", "0.3.0", "0.1.0");
    test_b.image = b_image("rev05b", "0.3.0-test-hang");
    let mut other_b = carried("rev05c", "0.3.0", "0.1.0");
    other_b.image = b_image("rev05b", "0.3.0");
    let mut junk_table = carried("rev04d", "0.3.0", "0.1.0");
    junk_table.table = b"junk".to_vec();
    let mut old_table = carried("rev04d", "0.3.0", "0.1.0");
    old_table.table = uf2::encode(FAMILY_ABSOLUTE, 0x1000_0000, &[0u8; 256]);
    let mut old_b = carried("rev05b", "0.3.0", "0.1.0");
    old_b.image = old_image("rev05b", "0.2.3");
    let mut early_b = carried("rev05b", "0.3.0", "0.1.0");
    early_b.image = b_image("rev05b", "0.2.9");
    let mut a_of_b = carried("rev05b", "0.3.0", "0.1.0");
    a_of_b.loader = b_image("rev05b", "0.1.0");
    let mut other_a = carried("rev05c", "0.3.0", "0.1.0");
    other_a.loader = a_image("rev05b", "0.1.0");
    let mut old_a = carried("rev04d", "0.3.0", "0.1.0");
    old_a.loader = old_image("rev04d", "0.2.3");
    // A board missing one of its three (what build.rs skips): checked anyway, and left out.
    let mut no_a = carried("rev05b", "0.3.0", "0.1.0");
    no_a.loader = Vec::new();
    let (images, notices) = app_core::FirmwareImages::check(vec![
        carried("rev04b", "0.3.0", "0.1.0"),
        test_b,
        other_b,
        junk_table,
        old_table,
        old_b,
        early_b,
        a_of_b,
        other_a,
        old_a,
        no_a,
    ]);
    let ok = images.for_board("rev04b").expect("rev04b is carried");
    assert_eq!(
        (ok.version.to_string(), ok.loader_version.to_string()),
        ("0.3.0".to_owned(), "0.1.0".to_owned())
    );
    for board in ["rev05b", "rev04d", "rev05c"] {
        assert!(images.for_board(board).is_none(), "{board}");
    }
    assert_eq!(notices.len(), 10, "{notices:?}");
    let says = |board: &str, why: &str| {
        notices
            .iter()
            .any(|n| n.contains(&format!("for the {board} ")) && n.contains(why))
    };
    assert!(says("rev05b", "test image"), "{notices:?}");
    assert!(
        says("rev05b", "older than 0.3.0"),
        "a B 0.2.x says why: {notices:?}"
    );
    assert!(
        says(
            "rev05c",
            "its firmware B cannot be used (the image is for the rev05b and the controller is a rev05c)"
        ),
        "another board's B: {notices:?}"
    );
    assert!(
        says(
            "rev05c",
            "its loader A cannot be used (the image is for the rev05b and the controller is a rev05c)"
        ),
        "another board's A: {notices:?}"
    );
    assert!(
        says(
            "rev04d",
            "its loader A cannot be used (the file is a 0.2.x image"
        ),
        "a 0.2.x image where A goes: {notices:?}"
    );
    assert!(
        says("rev05b", "its loader A is not that board's loader A"),
        "B where A goes: {notices:?}"
    );
    assert!(
        says(
            "rev05b",
            "its loader A cannot be used (the file is not a firmware image"
        ),
        "no A: {notices:?}"
    );
    let b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.0", "0.1.0"), ("rev05b", "0.3.1", "0.1.1")],
    );
    let view = b.core.firmware_images();
    assert!(view.can_update);
    assert_eq!(
        view.boards
            .iter()
            .map(|x| (x.board.as_str(), x.image.as_str(), x.loader.as_str()))
            .collect::<Vec<_>>(),
        [("rev04b", "0.3.0", "0.1.0"), ("rev05b", "0.3.1", "0.1.1")]
    );
    assert_eq!(view.last_board.as_deref(), Some("rev04b"));
}

/// The images the app carries (`app/firmware/`, what `src-tauri/build.rs` embeds), read from the folder: for each of
/// the four boards, the table of the layout of the loader A (`absolute`, naming the board's A and B families), its loader
/// A and its firmware B in their families, with versions, not test images, B from 0.3.0. And they pass the check.
#[test]
fn the_images_in_app_firmware_are_the_three_of_each_board() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../firmware");
    if !dir.is_dir() {
        // A copy of `app/` without its firmware images (the GitLab one): the app carries none, and there is nothing to check.
        eprintln!(
            "without {}: the images the app carries are not checked",
            dir.display()
        );
        return;
    }
    let read = |name: String| {
        let p = dir.join(&name);
        std::fs::read(&p).unwrap_or_else(|e| panic!("{}: {e}", p.display()))
    };
    let mut files = Vec::new();
    for f in uf2::BOARD_FAMILIES {
        let board = f.board;
        let table = read(format!("quad_pt_{board}.uf2"));
        let loader = read(format!("quad_a_{board}.uf2"));
        let image = read(format!("quad_b_{board}.uf2"));
        assert_eq!(
            uf2::parse(&table).unwrap().family,
            FAMILY_ABSOLUTE,
            "{board}"
        );
        assert!(uf2::names_family(&table, f.loader), "{board}");
        assert!(uf2::names_family(&table, f.firmware), "{board}");
        for other in uf2::BOARD_FAMILIES.iter().filter(|o| o.board != board) {
            assert!(!uf2::names_family(&table, other.firmware), "{board}");
        }
        let a = uf2::parse(&loader).unwrap();
        let b = uf2::parse(&image).unwrap();
        assert_eq!((a.family, b.family), (f.loader, f.firmware), "{board}");
        assert!(!a.is_test() && !b.is_test(), "{board}");
        assert!(a.version.is_some(), "{board}");
        assert!(
            b.version.as_ref().is_some_and(|x| *x >= v("0.3.0")),
            "{board}"
        );
        files.push(BoardFiles {
            board: board.to_owned(),
            table,
            loader,
            image,
        });
    }
    let (images, notices) = app_core::FirmwareImages::check(files);
    assert!(notices.is_empty(), "{notices:?}");
    for f in uf2::BOARD_FAMILIES {
        assert!(images.for_board(f.board).is_some(), "{}", f.board);
    }
}

/// No drive appears after `bootsel` (a firmware that says it knows it, but whose USB stack does not answer): the
/// 1200-baud touch is tried, and then the update stops without having copied anything.
#[test]
fn without_a_drive_the_update_stops_and_the_controller_stays() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    let job = b.core.start_firmware_update(None, None).unwrap();
    // The controller is unplugged right after the backup: no drive will appear.
    let (outcome, _) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::Restarting {
            lock(sim).unplug();
        }
    });
    assert_eq!(
        outcome,
        UpdateOutcome::Failed {
            failure: UpdateFailure::NoDrive
        }
    );
    lock(&b.sim).plug_in();
    assert_eq!(
        b.connected(),
        ("0.3.0".into(), Some("B".into()), Some("0.1.0".into()))
    );
}

/// What the update notes reaches the log with each step, not all at the end: during a minute-long update the log follows
/// it.
#[test]
fn the_log_follows_the_update_step_by_step() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    let job = b.core.start_firmware_update(None, None).unwrap();
    let core = &mut b.core;
    let mut seen_at_verifying = Vec::new();
    let result = job.run(&mut |p| {
        let step = p.step();
        core.firmware_update_progress(p);
        if step == UpdateStep::Verifying {
            seen_at_verifying = core.recent_log(50).into_iter().map(|e| e.text).collect();
        }
    });
    assert!(
        seen_at_verifying
            .iter()
            .any(|t| t.contains("rebooting into BOOTSEL"))
            && seen_at_verifying
                .iter()
                .any(|t| t.contains("copied to the rev04b")),
        "{seen_at_verifying:?}"
    );
    b.core.finish_firmware_update(result);
    let log: Vec<String> = b.core.recent_log(50).into_iter().map(|e| e.text).collect();
    assert!(
        log.iter().any(|t| t.contains("the new firmware stayed")),
        "{log:?}"
    );
    // Nothing is said twice.
    assert_eq!(
        log.iter()
            .filter(|t| t.contains("rebooting into BOOTSEL"))
            .count(),
        1,
        "{log:?}"
    );
}

/// The three files of a profile save, to see them come back.
fn saved_profiles(b: &Bench) -> Vec<(String, Vec<u8>)> {
    lock(&b.sim)
        .flash()
        .iter()
        .map(|(n, d)| (n.clone(), d.clone()))
        .collect()
}

const PROFILE: &[u8] = b"QuadStick Configuration,Version 1.1\nProfile\nmode,1\n";
const SLOTS: &[u8] = b"slot,1,Game.csv,FFD000\n";

/// A controller of the 0.2.x layout with a profile, its preferences and its slots.
fn old_with_profiles() -> Bench {
    let mut b = Bench::new(v020(), &[("rev04b", "0.3.0", "0.1.0")]);
    b.save_on_controller(&[
        ("prefs.csv", PREFS),
        ("Game.csv", PROFILE),
        ("slots.csv", SLOTS),
    ]);
    b.core.poll();
    b
}

/// The move ends in rescue (the new B does not check): the controller is written from there, and the backup the move
/// made is still offered once it has the new layout with its store empty.
#[test]
fn a_migration_that_ends_in_rescue_still_offers_its_backup() {
    let mut b = old_with_profiles();
    let before = saved_profiles(&b);
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| match s {
        UpdateStep::WritingTable => lock(sim).erase_store(),
        // The flash has the new layout by now: the B about to be copied arrives broken.
        UpdateStep::WritingImage => lock(sim).corrupt_next_b(),
        _ => {}
    });
    assert_eq!(
        outcome,
        UpdateOutcome::Rescue {
            reason: RescueReason::BInvalid
        }
    );
    b.wait_state("rescue", |s| matches!(s, ControllerState::Rescue { .. }));
    assert_eq!(b.core.restore_offer(), None, "nothing to restore into");
    let (outcome, _) = b.update(None, None);
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    let offer = b
        .core
        .restore_offer()
        .expect("the move's backup is offered");
    assert_eq!(offer.files, ["Game.csv", "prefs.csv", "slots.csv"]);
    assert_eq!(b.core.restore_profiles(&offer.backup_dir).unwrap(), 3);
    assert_eq!(saved_profiles(&b), before);
}

/// The move is cut after the table (the controller unplugged while A is being copied): the update says so, the old
/// image comes back from the new A and the move is offered again; finished, the backup of the first try is offered.
#[test]
fn a_migration_cut_after_the_table_can_be_finished() {
    let mut b = old_with_profiles();
    let before = saved_profiles(&b);
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| match s {
        UpdateStep::WritingTable => lock(sim).erase_store(),
        UpdateStep::WritingLoader => lock(sim).unplug(),
        _ => {}
    });
    assert_eq!(
        outcome,
        UpdateOutcome::Failed {
            failure: UpdateFailure::DriveDidNotReturn
        }
    );
    lock(&b.sim).plug_in();
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.connected(), ("0.2.0".into(), Some("A".into()), None));
    let f = b.firmware();
    assert!(f.migrates && f.newer, "the move is offered again: {f:?}");
    assert_eq!(b.core.restore_offer(), None, "not the new layout yet");
    // The second try finds the store empty: no backup of its own, the first one's stays.
    let (outcome, _) = b.update(None, None);
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    b.wait_state("connected", |s| {
        matches!(
            s,
            ControllerState::Connected {
                loader: Some(_),
                ..
            }
        )
    });
    let offer = b.core.restore_offer().expect("the first backup is offered");
    assert_eq!(b.core.restore_profiles(&offer.backup_dir).unwrap(), 3);
    assert_eq!(saved_profiles(&b), before);
}

/// The move is cut after A (unplugged while B is being copied): the controller does not come back; plugged in again
/// it is in A's rescue, and from there B goes in.
#[test]
fn a_migration_cut_after_the_loader_ends_in_rescue_and_can_be_finished() {
    let mut b = old_with_profiles();
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::WritingImage {
            lock(sim).unplug();
        }
    });
    assert_eq!(
        outcome,
        UpdateOutcome::Failed {
            failure: UpdateFailure::ControllerDidNotReturn
        }
    );
    lock(&b.sim).plug_in();
    b.wait_state("rescue", |s| {
        matches!(
            s,
            ControllerState::Rescue {
                reason: RescueReason::BInvalid,
                ..
            }
        )
    });
    match b.core.controller_state() {
        ControllerState::Rescue { firmware, .. } => {
            assert!(
                firmware.can_update && firmware.image.is_some(),
                "{firmware:?}"
            );
        }
        other => panic!("{other:?}"),
    }
    let (outcome, _) = b.update(None, None);
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    // Its store came through: nothing to offer.
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.core.restore_offer(), None);
}

/// The A copied in a move does not start, so the bootrom boots B itself: that is not the end of the move.
#[test]
fn a_migration_whose_loader_does_not_start_is_not_finished() {
    let mut b = old_with_profiles();
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| match s {
        UpdateStep::WritingTable => lock(sim).erase_store(),
        UpdateStep::WritingLoader => lock(sim).corrupt_next_a(),
        _ => {}
    });
    assert_eq!(
        outcome,
        UpdateOutcome::Failed {
            failure: UpdateFailure::LoaderDidNotStart
        }
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.connected(), ("0.3.0".into(), Some("B".into()), None));
    assert!(b.firmware().migrates);
    assert_eq!(b.core.restore_offer(), None, "the move is not finished");
    let (outcome, _) = b.update(None, None);
    assert!(
        matches!(
            &outcome,
            UpdateOutcome::Stayed {
                loader: Some(_),
                ..
            }
        ),
        "{outcome:?}"
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert!(b.core.restore_offer().is_some());
}

/// An update of A whose new A does not start: a failure (B runs without A), and the move to the new layout is offered.
#[test]
fn a_loader_that_does_not_start_is_reported_and_the_move_is_offered() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.0", "0.1.1")],
    );
    lock(&b.sim).corrupt_next_a();
    let job = b.core.start_loader_update().unwrap();
    let (outcome, _) = b.run(job, &mut |_, _| {});
    assert_eq!(
        outcome,
        UpdateOutcome::Failed {
            failure: UpdateFailure::LoaderDidNotStart
        }
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.connected(), ("0.3.0".into(), Some("B".into()), None));
    let f = b.firmware();
    assert!(f.migrates && f.newer && !f.loader_newer, "{f:?}");
    assert_eq!(b.loader_reason(), FirmwareReason::LoaderNeedsHealthyB);
    let (outcome, steps) = b.update(None, None);
    assert!(steps.contains(&UpdateStep::WritingLoader), "{steps:?}");
    // B 0.3.x runs from the new table: only A (and B) are copied, the table is not written again.
    assert!(!steps.contains(&UpdateStep::WritingTable), "{steps:?}");
    assert_eq!(
        outcome,
        UpdateOutcome::Stayed {
            fw: "0.3.0".into(),
            part: Some("B".into()),
            loader: Some("0.1.1".into()),
        }
    );
}

/// The controller comes back as the drive after the update: no image boots.
#[test]
fn a_controller_that_comes_back_as_the_drive_has_no_image_that_boots() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::Verifying {
            lock(sim).plug_in_holding_bootsel();
        }
    });
    assert_eq!(outcome, UpdateOutcome::NoImageBoots);
    b.wait_state("bootloader", |s| {
        matches!(s, ControllerState::Bootloader { .. })
    });
}

/// The bootrom does not take the table, or the image (the drive stays): the update stops with why, and a table never
/// taken leaves no backup to offer.
#[test]
fn a_table_or_an_image_the_bootrom_does_not_take_stops_the_update() {
    let mut b = Bench::with_connector(v020(), &[("rev04b", "0.3.0", "0.1.0")], |c| {
        Box::new(Refusing {
            inner: c,
            family: FAMILY_ABSOLUTE,
        })
    });
    b.save_on_controller(&[("prefs.csv", PREFS)]);
    b.core.poll();
    let (outcome, _) = b.update(None, None);
    assert_eq!(
        outcome,
        UpdateOutcome::Failed {
            failure: UpdateFailure::TableNotTaken
        }
    );
    b.wait_state("bootloader", |s| {
        matches!(s, ControllerState::Bootloader { .. })
    });

    let mut b = Bench::with_connector(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
        |c| {
            Box::new(Refusing {
                inner: c,
                family: uf2::board_family("rev04b").unwrap(),
            })
        },
    );
    let (outcome, _) = b.update(None, None);
    assert_eq!(
        outcome,
        UpdateOutcome::Failed {
            failure: UpdateFailure::ImageRefused
        }
    );
}

/// A `commit` that answers `ok` without holding what was sent: the restore is not confirmed and the offer stays.
#[test]
fn a_restore_the_controller_does_not_hold_is_not_confirmed() {
    let mut b = old_with_profiles();
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::WritingTable {
            lock(sim).erase_store();
        }
    });
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    let offer = b.core.restore_offer().unwrap();
    lock(&b.sim).fake_next_commit();
    let e = b.core.restore_profiles(&offer.backup_dir).unwrap_err();
    assert!(matches!(e, CoreError::NotConfirmed), "{e:?}");
    assert!(lock(&b.sim).flash().is_empty());
    assert!(
        lock(&b.sim).staged().written.is_empty(),
        "nothing left staged"
    );
    // The commit may have saved part of it: the controller is read again, and the offer stays while its store is empty.
    assert!(
        matches!(b.core.controller_state(), ControllerState::Searching),
        "read again: {:?}",
        b.core.controller_state()
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.core.restore_offer(), Some(offer.clone()));
    assert_eq!(b.core.restore_profiles(&offer.backup_dir).unwrap(), 3);
}

// ------------------------------------------------------------- the offer of a backup, by controller and on disk

impl Bench {
    /// The app closes and opens again: a new core over the same folders and the same controller.
    fn restart(&mut self) {
        let core = Core::new(
            Paths::new(
                self.tmp.path().join("Profiles"),
                self.tmp.path().join("backups"),
                None,
            ),
            Box::new(SimConnector::new(self.sim.clone())),
        )
        .with_request_timeout(Duration::from_millis(500))
        .with_update_timings(fast())
        .with_firmware(vec![carried("rev04b", "0.3.1", "0.1.1")]);
        self.core = core;
        self.core.poll();
    }

    /// Unplugs the controller, lets `change` touch it unplugged (another serial number, its store) and plugs it in
    /// again, waiting until it is connected.
    fn replug(&mut self, change: impl FnOnce(&mut Simulator)) {
        lock(&self.sim).unplug();
        self.wait_state("unplugged", |s| {
            !matches!(s, ControllerState::Connected { .. })
        });
        {
            let mut s = lock(&self.sim);
            change(&mut s);
            s.plug_in();
        }
        self.wait_state("connected", |s| {
            matches!(s, ControllerState::Connected { .. })
        });
    }
}

/// The backup of a move that came back with the store empty is kept on disk, by the controller it was made from (its USB
/// serial number, the chip's unique id): a restart of the app still offers it, and another unit of the same board (the
/// owner has three rev05b) neither takes it nor clears it.
#[test]
fn the_offer_survives_a_restart_and_belongs_to_its_controller() {
    let mut b = old_with_profiles();
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::WritingTable {
            lock(sim).erase_store();
        }
    });
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    let offer = b.core.restore_offer().expect("the backup is offered");
    assert!(
        b.tmp
            .path()
            .join("backups")
            .join("restore-offers.json")
            .is_file(),
        "kept on disk"
    );

    // The app closes and opens again.
    b.restart();
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.core.restore_offer(), Some(offer.clone()));

    // Another unit of the same board, its store empty too: not its backup.
    b.replug(|s| s.set_usb_serial(Some("51A0000000000002")));
    assert_eq!(b.core.restore_offer(), None, "another controller");
    assert_eq!(b.core.profiles_after_update(), ProfilesAfterUpdate::Unknown);
    // With files: it does not clear the first one's.
    b.save_on_controller(&[("prefs.csv", PREFS)]);
    b.replug(|_| {});
    assert_eq!(b.core.restore_offer(), None);

    // The first one again, still empty: its backup is offered, and sent back.
    b.replug(|s| {
        s.set_usb_serial(Some(simulator::SIM_SERIAL));
        s.erase_store();
    });
    assert_eq!(b.core.restore_offer(), Some(offer.clone()));
    assert_eq!(b.core.restore_profiles(&offer.backup_dir).unwrap(), 3);
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    // Sent back, the controller holds the backup's files: they are kept, and nothing is offered.
    assert_eq!(b.core.restore_offer(), None, "sent back");
    assert_eq!(b.core.profiles_after_update(), ProfilesAfterUpdate::Kept);
    b.restart();
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.core.restore_offer(), None, "nor after a restart");
}

/// Any update that comes back with the store empty offers its backup, not only a move to the new layout (a new B that
/// cannot read the store). And the profiles are said to be kept only when the controller holds exactly the files of the
/// backup made before its last update.
#[test]
fn profiles_after_an_update_are_kept_only_when_the_files_match_the_backup() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    b.save_on_controller(&[("prefs.csv", PREFS), ("Game.csv", PROFILE)]);
    b.replug(|_| {});
    assert_eq!(
        b.core.profiles_after_update(),
        ProfilesAfterUpdate::Unknown,
        "no update yet: nothing to compare with"
    );

    // A plain update of B that keeps the store.
    let (outcome, _) = b.update(None, None);
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.core.profiles_after_update(), ProfilesAfterUpdate::Kept);
    assert_eq!(b.core.restore_offer(), None);

    // Saved since: they are no longer the backup's, and nothing is said.
    b.save_on_controller(&[("Other.csv", PROFILE)]);
    b.replug(|_| {});
    assert_eq!(b.core.profiles_after_update(), ProfilesAfterUpdate::Unknown);

    // Another update of B, from a file, whose firmware comes back with the store empty: its backup is offered.
    let file = b.write_file("b.uf2", &b_image("rev04b", "0.3.2"));
    let job = b.core.start_firmware_update(None, Some(&file)).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::WritingImage {
            lock(sim).erase_store();
        }
    });
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    let offer = b.core.restore_offer().expect("the backup of this update");
    assert_eq!(offer.files, ["Game.csv", "Other.csv", "prefs.csv"]);
    assert_eq!(
        b.core.profiles_after_update(),
        ProfilesAfterUpdate::Offer {
            offer: offer.clone()
        }
    );

    // In rescue the profiles cannot be read: the app has their copy.
    lock(&b.sim).unplug();
    b.wait_state("unplugged", |s| {
        !matches!(s, ControllerState::Connected { .. })
    });
    {
        let mut s = lock(&b.sim);
        s.corrupt_b();
        s.plug_in();
    }
    b.wait_state("rescue", |s| matches!(s, ControllerState::Rescue { .. }));
    assert_eq!(b.core.profiles_after_update(), ProfilesAfterUpdate::Copied);
}

/// After the table, a firmware without `bootsel` comes up again from the new A (an old 0.2.x that needs the button):
/// the table was taken, so the update says the controller did not get back to BOOTSEL, not that the table was refused.
#[test]
fn an_image_without_bootsel_after_the_table_is_not_a_refused_table() {
    let mut b = Bench::new(
        SimConfig {
            bootsel: false,
            ..v020()
        },
        &[("rev04b", "0.3.0", "0.1.0")],
    );
    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, steps) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::WaitingForBootsel {
            lock(sim).plug_in_holding_bootsel();
        }
    });
    assert!(steps.contains(&UpdateStep::WritingTable), "{steps:?}");
    assert_eq!(
        outcome,
        UpdateOutcome::Failed {
            failure: UpdateFailure::DriveDidNotReturn
        }
    );
}

/// A firmware B the loader A did not launch (`hello.loader` absent: the 0.2.x layout, or a B the bootrom booted itself)
/// reads its store like any other, so its files are compared with the copy of its last update: the same files are kept
/// and other files say nothing. An empty store is still not offered the copy: without A, the move to A's layout is not
/// finished (`a_migration_cut_after_the_table_can_be_finished`), and the copy is offered once it is.
#[test]
fn a_b_without_loader_compares_its_files() {
    let mut b = Bench::new(v020(), &[("rev04b", "0.3.0", "0.1.0")]);
    b.save_on_controller(&[("prefs.csv", PREFS), ("Game.csv", PROFILE)]);
    b.replug(|_| {});
    // The copy an earlier update of this controller made, with the same files.
    let dir = "before-firmware-update.20261130T100000Z";
    let backups = b.tmp.path().join("backups");
    std::fs::create_dir_all(backups.join(dir)).unwrap();
    std::fs::write(backups.join(dir).join("prefs.csv"), PREFS).unwrap();
    std::fs::write(backups.join(dir).join("Game.csv"), PROFILE).unwrap();
    std::fs::write(
        backups.join("restore-offers.json"),
        serde_json::json!([{"board": "rev04b", "serial": simulator::SIM_SERIAL, "dir": dir}])
            .to_string(),
    )
    .unwrap();
    assert_eq!(b.connected().2, None, "no loader A");
    assert_eq!(b.core.profiles_after_update(), ProfilesAfterUpdate::Kept);

    // Saved since: they are no longer the copy's.
    b.save_on_controller(&[("Other.csv", PROFILE)]);
    b.replug(|_| {});
    assert_eq!(b.core.profiles_after_update(), ProfilesAfterUpdate::Unknown);

    // Its store empty: the app has the copy, offered once the move is finished.
    b.replug(Simulator::erase_store);
    assert_eq!(b.core.profiles_after_update(), ProfilesAfterUpdate::Copied);
    assert_eq!(b.core.restore_offer(), None);
}

/// When the app cannot keep on disk which copy is the controller's (`restore-offers.json`), its log says it as it is:
/// the copy is not offered, and where the copy is. Nothing promises an offer that never comes.
#[test]
fn failed_offer_write_says_so() {
    let mut b = Bench::new(
        new_layout("0.3.0", "0.1.0"),
        &[("rev04b", "0.3.1", "0.1.0")],
    );
    b.save_on_controller(&[("prefs.csv", PREFS), ("Game.csv", PROFILE)]);
    b.replug(|_| {});
    // A folder in the file's place: it cannot be written.
    std::fs::create_dir_all(b.tmp.path().join("backups").join("restore-offers.json")).unwrap();

    let job = b.core.start_firmware_update(None, None).unwrap();
    let (outcome, _) = b.run(job, &mut |s, sim| {
        if s == UpdateStep::WritingImage {
            lock(sim).erase_store();
        }
    });
    assert!(
        matches!(outcome, UpdateOutcome::Stayed { .. }),
        "{outcome:?}"
    );
    let copy = b.backups().pop().expect("the update made its copy");
    let dir = copy.file_name().unwrap().to_string_lossy().into_owned();
    assert!(copy.join("Game.csv").is_file());

    let log = b.core.recent_log(200);
    let said: Vec<&str> = log
        .iter()
        .filter(|e| e.level == "warn" && e.text.contains("restore-offers.json"))
        .map(|e| e.text.as_str())
        .collect();
    assert_eq!(said.len(), 1, "{log:#?}");
    let text = said[0];
    assert!(!text.contains("until the app closes"), "{text}");
    assert!(text.contains("will not offer"), "{text}");
    assert!(
        text.contains(&format!("the backups folder, in {dir}")),
        "{text}"
    );
    assert!(
        !text.contains(&b.tmp.path().to_string_lossy().into_owned()),
        "no PC paths: {text}"
    );

    // And it is so: back with its store empty, nothing is offered.
    b.wait_state("connected", |s| {
        matches!(s, ControllerState::Connected { .. })
    });
    assert_eq!(b.core.restore_offer(), None);
}
