//! Controller protocol v1: messages, codec, capabilities table and tube-to-sensor mapping, and the UF2 images of the
//! firmware update.
//!
//! Contract: `app/PROTOCOL.md`. This crate does no I/O and does not use the network: it only
//! converts between text lines and types.

mod capabilities;
mod functions;
mod messages;
mod names;
mod tubes;
/// The firmware images copied to the controller's BOOTSEL drive (UF2): family, blocks and version.
pub mod uf2;

pub use capabilities::{Capabilities, MODE_CHANGE_OUTPUTS};
pub use functions::Function;
pub use messages::*;
pub use names::{
    MAX_NAME, PREFS_NAME, SLOTS_NAME, is_profile, reserved, reserved_name, same_name, valid_name,
};
pub use tubes::*;

/// Protocol version (`proto` in the reply to `hello`). The app writes nothing if the
/// controller reports another.
pub const PROTO_VERSION: u32 = 1;
/// Maximum length of a line, counting the `\n`.
pub const MAX_LINE: usize = 1024;
/// Maximum unencoded bytes of each `stage_data` and each `read`.
pub const MAX_CHUNK: usize = 512;
/// The controller's USB id: the bench identity. It will be replaced by the product's when there
/// is one. It is the only place in the app where these constants live (with [`USB_PID_RESCUE`]).
pub const USB_VID: u16 = 0x1209;
/// See [`USB_VID`].
pub const USB_PID: u16 = 0x0001;
/// The PID of the loader A's rescue mode (same [`USB_VID`]): another identity, so that Windows never takes it for the
/// firmware B. Also a bench one (pid.codes' test range), with the same value as `USB_PID_RESCUE` in the firmware
/// (`firmware/hal/rp2354b/loader_usb.c`).
pub const USB_PID_RESCUE: u16 = 0x0002;

#[cfg(test)]
mod tests {
    #[test]
    fn the_rescue_has_its_own_usb_identity() {
        // The same as `USB_PID_RESCUE` of the firmware (hal/rp2354b/loader_usb.c): the bench range of pid.codes.
        assert_eq!((super::USB_VID, super::USB_PID_RESCUE), (0x1209, 0x0002));
        assert_ne!(super::USB_PID_RESCUE, super::USB_PID);
    }
}
