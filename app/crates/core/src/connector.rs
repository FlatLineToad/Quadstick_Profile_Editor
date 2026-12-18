//! How the core finds a controller: the real serial port or the simulated controller. And, for the firmware update,
//! the controller in BOOTSEL ([`Bootrom`]).

use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use link::{
    SerialTransport, SilentTransport, SimTransport, Transport, copy_to_drive, find_bootsel_drives,
    find_controllers, find_original_quadsticks, touch_1200,
};
use simulator::{BootromWrite, Simulator};

/// What a [`Connector`] found when looking for the controller.
pub enum SearchOutcome {
    /// The controller, with its transport open.
    Opened(Box<dyn Transport>),
    /// No controller is plugged in.
    NoController,
    /// A controller is plugged in (its port is in the system list) but could not be opened: almost
    /// always because another program has it open (the bench web page, a serial monitor). Carries the
    /// port name (`COM5`) to report it.
    Busy { port: String },
    /// None of ours, but an original QuadStick is plugged in (its USB vendor and product ids): it is said, it is
    /// not configured.
    OriginalQuadStick { vid: u16, pid: u16 },
}

/// Gives an open transport to the controller, if there is one. [`crate::Core::poll`] calls it when no
/// controller is connected.
pub trait Connector: Send {
    /// Opens whichever controller there is, or `None` if there is none (or it could not be opened).
    fn connect(&mut self) -> Option<Box<dyn Transport>>;

    /// Like [`Connector::connect`], but tells a controller that cannot be opened apart from having no controller.
    /// This is what the core calls. By default, whatever `connect` says (never a busy controller).
    fn find(&mut self) -> SearchOutcome {
        self.connect()
            .map_or(SearchOutcome::NoController, SearchOutcome::Opened)
    }

    /// The controller in BOOTSEL as this connector reaches it, for the firmware update. `None` (the default): this
    /// connector cannot update the firmware.
    fn bootrom(&mut self) -> Option<&mut dyn Bootrom> {
        None
    }
}

/// The controller in BOOTSEL: its bootrom's drive and the ways into it (`firmware/partitions/LEEME.md`).
pub trait Bootrom {
    /// The BOOTSEL drives there are now (their roots), in order.
    fn drives(&mut self) -> Vec<PathBuf>;

    /// Copies a UF2 to the drive at `drive` as `name`. That it is written does not mean the bootrom took it: the drive
    /// going says so.
    fn copy(&mut self, drive: &Path, name: &str, data: &[u8]) -> io::Result<()>;

    /// Opens the controller's port at 1200 baud and closes it: a firmware from 0.2.0 on reboots into BOOTSEL.
    /// `Ok(false)` if there is no port.
    fn touch_1200(&mut self) -> io::Result<bool>;
}

/// The real controller: the first serial port with one of the controller's USB identities ([`find_controllers`]: its
/// firmware's, or the rescue mode of the loader A's), opened with [`SerialTransport`]. Which one it is, its `hello` says.
/// With none of ours, an original QuadStick ([`find_original_quadsticks`]) if there is one.
#[derive(Debug, Default)]
pub struct SerialConnector;

impl Connector for SerialConnector {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        match self.find() {
            SearchOutcome::Opened(t) => Some(t),
            SearchOutcome::NoController
            | SearchOutcome::Busy { .. }
            | SearchOutcome::OriginalQuadStick { .. } => None,
        }
    }

    fn find(&mut self) -> SearchOutcome {
        let Some(port) = find_controllers().into_iter().next() else {
            return find_original_quadsticks()
                .first()
                .map_or(SearchOutcome::NoController, |q| {
                    SearchOutcome::OriginalQuadStick {
                        vid: q.vid,
                        pid: q.pid,
                    }
                });
        };
        match SerialTransport::open(&port.name) {
            Ok(p) => SearchOutcome::Opened(Box::new(p.with_usb_serial(port.serial_number))),
            Err(e) => classify_open_error(port.name, &e),
        }
    }

    fn bootrom(&mut self) -> Option<&mut dyn Bootrom> {
        Some(self)
    }
}

impl Bootrom for SerialConnector {
    fn drives(&mut self) -> Vec<PathBuf> {
        find_bootsel_drives()
    }

    fn copy(&mut self, drive: &Path, name: &str, data: &[u8]) -> io::Result<()> {
        copy_to_drive(drive, name, data)
    }

    fn touch_1200(&mut self) -> io::Result<bool> {
        // The firmware B's port or A's rescue's: both reboot into BOOTSEL.
        match find_controllers().into_iter().next() {
            Some(port) => touch_1200(&port.name).map(|()| true),
            None => Ok(false),
        }
    }
}

/// What it means that `port` could not be opened, a port that is in the list with the
/// controller's identifier.
///
/// Only `NotFound` is [`SearchOutcome::Busy`]. That is what `serialport` 4.10.1 gives (`NoDevice` converted to
/// `io`) when another program has the port: `ERROR_ACCESS_DENIED` on Windows (it opens the COM port
/// exclusively) and `EBUSY` on Linux. ⚠️ It cannot be refined further: on Windows `serialport` lumps together in
/// `NoDevice`, without the system code, `ERROR_ACCESS_DENIED` with `ERROR_FILE_NOT_FOUND` and
/// `ERROR_PATH_NOT_FOUND` (and on Linux, `ENOENT` also ends up as `NotFound`), so a port that
/// has just disappeared from the list between the search and the open (a RESET, the BOOTSEL) also
/// shows as "busy"; it is a short race and on the next attempt it is no longer in the list. Any
/// other failure (configuring the freshly enumerated port, raising DTR: [`SerialTransport::open`] gives them as
/// `Other`) is [`SearchOutcome::NoController`], and is retried on the next polling pass.
fn classify_open_error(port: String, e: &std::io::Error) -> SearchOutcome {
    match e.kind() {
        std::io::ErrorKind::NotFound => SearchOutcome::Busy { port },
        _ => SearchOutcome::NoController,
    }
}

/// The simulated controller (`--simulated`): while it is plugged in, each connection is a new
/// [`SimTransport`] over the same simulator. In BOOTSEL its drive is [`SIM_DRIVE`].
#[derive(Debug, Clone)]
pub struct SimConnector {
    sim: Arc<Mutex<Simulator>>,
    /// The bootrom just took a file and stays the drive (a partition table with no image yet): the real drive goes and
    /// comes back, so the next look does not see it.
    rebooting: bool,
}

/// Where the simulated controller's BOOTSEL drive is: not a folder of the PC, nothing is written there.
pub const SIM_DRIVE: &str = "simulated-bootsel-drive";

impl SimConnector {
    pub fn new(sim: Arc<Mutex<Simulator>>) -> Self {
        Self {
            sim,
            rebooting: false,
        }
    }

    fn sim(&self) -> std::sync::MutexGuard<'_, Simulator> {
        self.sim.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The simulator, to unplug it or set the pressure from outside.
    pub fn simulator(&self) -> Arc<Mutex<Simulator>> {
        self.sim.clone()
    }
}

impl Connector for SimConnector {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        // Its firmware's port or A's rescue's, as `SerialConnector`.
        let plugged_in = self.sim().usb_pid().is_some();
        plugged_in.then(|| Box::new(SimTransport::new(self.sim.clone())) as Box<dyn Transport>)
    }

    fn bootrom(&mut self) -> Option<&mut dyn Bootrom> {
        Some(self)
    }
}

impl Bootrom for SimConnector {
    fn drives(&mut self) -> Vec<PathBuf> {
        if std::mem::take(&mut self.rebooting) || !self.sim().in_bootsel() {
            return Vec::new();
        }
        vec![PathBuf::from(SIM_DRIVE)]
    }

    fn copy(&mut self, _drive: &Path, _name: &str, data: &[u8]) -> io::Result<()> {
        let r = self.sim().bootrom_write(data);
        match r {
            BootromWrite::NoDrive => Err(io::ErrorKind::NotFound.into()),
            BootromWrite::Accepted => {
                self.rebooting = true;
                Ok(())
            }
            // The copy goes through; the bootrom ignores it and the drive stays, as on the controller.
            BootromWrite::Refused => Ok(()),
        }
    }

    fn touch_1200(&mut self) -> io::Result<bool> {
        Ok(self.sim().touch_1200())
    }
}

/// A device that is always plugged in and **never answers** ([`SilentTransport`]): to
/// test that the app does not hang waiting for something with the controller's USB identifier that does not speak
/// the protocol. It never opens a real port.
#[derive(Debug, Default, Clone, Copy)]
pub struct SilentConnector;

impl Connector for SilentConnector {
    fn connect(&mut self) -> Option<Box<dyn Transport>> {
        Some(Box::new(SilentTransport))
    }
}

#[cfg(test)]
mod tests {
    use std::io;

    use super::{SearchOutcome, classify_open_error};

    fn classifies(kind: io::ErrorKind) -> SearchOutcome {
        classify_open_error("COM5".to_owned(), &io::Error::new(kind, "x"))
    }

    #[test]
    fn a_port_that_cannot_be_opened_is_busy() {
        // `serialport` 4.10.1 gives `NoDevice` (→ `NotFound`) with ERROR_ACCESS_DENIED on Windows and with
        // EBUSY on Linux: another program has the port.
        assert!(matches!(
            classifies(io::ErrorKind::NotFound),
            SearchOutcome::Busy { port } if port == "COM5"
        ));
    }

    #[test]
    fn any_other_failure_is_retried_on_the_next_poll() {
        for kind in [
            io::ErrorKind::Other,
            io::ErrorKind::InvalidInput,
            io::ErrorKind::PermissionDenied,
            io::ErrorKind::TimedOut,
            io::ErrorKind::BrokenPipe,
        ] {
            assert!(
                matches!(classifies(kind), SearchOutcome::NoController),
                "{kind:?} is not a busy port"
            );
        }
    }
}
