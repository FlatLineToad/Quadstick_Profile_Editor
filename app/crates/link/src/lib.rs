//! The app's connection to the controller: find its USB serial port, open it and speak
//! protocol v1 (`app/PROTOCOL.md`).
//!
//! - [`find_controllers`] and [`watch`] locate the controller by its USB identifier, in either of its two identities
//!   ([`Identity`]: its firmware, or the rescue mode of the loader A).
//! - [`find_original_quadsticks`] recognises an original QuadStick (by its VID:PID, never opened), only to
//!   say so.
//! - [`SerialTransport`] is the real transport and [`SimTransport`] that of the simulated controller; both
//!   are a [`Transport`], which is the only thing the session knows about.
//! - [`Session`] performs the `hello`, matches responses to requests by `id`, splits the
//!   files into chunks and delivers telemetry, the log and disconnection as [`LinkEvent`]s.
//! - [`find_bootsel_drives`], [`copy_to_drive`] and [`touch_1200`] are the controller in BOOTSEL, for the firmware
//!   update: the bootrom's drive, copying a UF2 to it and the 1200-baud way in.
//!
//! All with threads and standard-library channels: no async runtime.

mod bootrom;
mod detection;
mod session;
mod transport;

pub use bootrom::{INFO_FILE, copy_to_drive, find_bootsel_drives, is_bootsel_drive, touch_1200};
pub use detection::{
    FoundPort, Identity, OriginalQuadStick, find_controllers, find_original_quadsticks, watch,
};
pub use session::{LinkError, LinkEvent, REQUEST_TIMEOUT, Session};
pub use transport::{SerialTransport, SilentTransport, SimTransport, Transport};
