//! Locate the controller among the computer's serial ports.
//!
//! It is located by its USB identifier (`USB_VID` and `USB_PID` or `USB_PID_RESCUE` of `protocol`, PROTOCOL.md §1),
//! without opening any port blindly: the controller has two identities, that of its firmware and that of the rescue
//! mode of the loader A, and each port found says which one it has.

use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::Duration;

use protocol::{USB_PID, USB_PID_RESCUE, USB_VID};
use serialport::{SerialPortInfo, SerialPortType};

/// Which of the controller's two USB identities a port has (same [`USB_VID`], PROTOCOL.md §1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Identity {
    /// [`USB_PID`]: the controller's firmware (the firmware B, a v1 from before the loader A, or the bench one).
    Controller,
    /// [`USB_PID_RESCUE`]: the rescue mode of the loader A, which answers its own `hello` («Modo rescate», §3).
    Rescue,
}

impl Identity {
    /// Its USB product id.
    pub fn pid(self) -> u16 {
        match self {
            Self::Controller => USB_PID,
            Self::Rescue => USB_PID_RESCUE,
        }
    }

    /// The identity with that product id (of [`USB_VID`]), or `None` if it is none of the controller's.
    pub fn from_pid(pid: u16) -> Option<Self> {
        match pid {
            USB_PID => Some(Self::Controller),
            USB_PID_RESCUE => Some(Self::Rescue),
            _ => None,
        }
    }
}

/// A serial port that is a controller.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundPort {
    /// What is passed to [`crate::SerialTransport::open`]: `COM3`, `/dev/ttyACM0`...
    pub name: String,
    /// USB serial number of the controller, if it reports one. Used to tell two plugged-in controllers apart.
    pub serial_number: Option<String>,
    /// Whether it is the controller's firmware or the rescue mode of the loader A.
    pub identity: Identity,
}

/// What matters about a system port to decide whether it is a controller. Keeping it separate from
/// `SerialPortInfo` makes the decision independent of the optional fields of `serialport`.
struct Candidate {
    name: String,
    /// `(vid, pid, serial number)` if it is a USB port.
    usb: Option<(u16, u16, Option<String>)>,
}

impl From<SerialPortInfo> for Candidate {
    fn from(p: SerialPortInfo) -> Self {
        Self {
            name: p.port_name,
            usb: match p.port_type {
                SerialPortType::UsbPort(u) => Some((u.vid, u.pid, u.serial_number)),
                _ => None,
            },
        }
    }
}

/// Keeps the USB ports of a controller, in either identity, sorted by name (so the list does not change
/// just because the system enumerates them in a different order).
fn filter(candidates: Vec<Candidate>) -> Vec<FoundPort> {
    let mut controllers: Vec<FoundPort> = candidates
        .into_iter()
        .filter_map(|c| {
            let (vid, pid, serial_number) = c.usb?;
            let identity = Identity::from_pid(pid).filter(|_| vid == USB_VID)?;
            Some(FoundPort {
                name: c.name,
                serial_number,
                identity,
            })
        })
        .collect();
    controllers.sort_by(|a, b| a.name.cmp(&b.name));
    controllers
}

/// The controllers plugged in right now, with the identity of each one's port ([`FoundPort::identity`]): a controller
/// in the rescue mode of the loader A is found too. If the system does not allow enumerating the ports, the list comes
/// out empty: it never fails.
pub fn find_controllers() -> Vec<FoundPort> {
    match serialport::available_ports() {
        Ok(ports) => filter(ports.into_iter().map(Candidate::from).collect()),
        Err(e) => {
            log::warn!("could not list the serial ports: {e}");
            Vec::new()
        }
    }
}

/// The USB identities (`vid`, `pid`) that are the original QuadStick's own (the table of all of them is in
/// `CLAUDE.md`). Under the vendor `16D0`: modes 0 (`092B`), 2 (`092C`) and 6 (`092E`) of `enable_DS3_emulation`,
/// and `092D`, the one of modes 4 and 7 when the device sees it is plugged into a PC. And `1FC9:205B` (NXP's
/// vendor), the one of older devices. In the modes that borrow the IDs of Sony, Microsoft, Nintendo or HORI it cannot
/// be told apart from those controllers, and it is not looked for: HORI's `0F0D:0066` neither, a real HORI controller
/// uses it too.
const QUADSTICK_IDS: [(u16, u16); 5] = [
    (0x16D0, 0x092B),
    (0x16D0, 0x092C),
    (0x16D0, 0x092D),
    (0x16D0, 0x092E),
    (0x1FC9, 0x205B),
];

/// An original QuadStick plugged in by USB. The app recognises it to say so, but does not configure it: it has no
/// serial port and does not speak this protocol.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OriginalQuadStick {
    /// Its USB vendor id: `16D0`, or `1FC9` on older devices.
    pub vid: u16,
    /// Its USB product id.
    pub pid: u16,
}

/// Keeps the original QuadSticks among `(vid, pid)` pairs, sorted by vendor and product.
fn filter_original_quadsticks(devices: Vec<(u16, u16)>) -> Vec<OriginalQuadStick> {
    let mut found: Vec<OriginalQuadStick> = devices
        .into_iter()
        .filter(|id| QUADSTICK_IDS.contains(id))
        .map(|(vid, pid)| OriginalQuadStick { vid, pid })
        .collect();
    found.sort_by_key(|q| (q.vid, q.pid));
    found
}

/// The original QuadSticks plugged in right now, from the system's USB device list (no device is opened).
/// If the system does not allow listing them, the list comes out empty: it never fails.
pub fn find_original_quadsticks() -> Vec<OriginalQuadStick> {
    use nusb::MaybeFuture;
    match nusb::list_devices().wait() {
        Ok(devices) => {
            filter_original_quadsticks(devices.map(|d| (d.vendor_id(), d.product_id())).collect())
        }
        Err(e) => {
            log::warn!("could not list the USB devices: {e}");
            Vec::new()
        }
    }
}

/// Looks every `each` for which controllers are present and sends the list **only when it changes**. The first list
/// (even if empty) is always sent, so that the listener knows how things stand from the
/// start.
///
/// The thread ends when the receiver is dropped. Since the only way to know is to try to
/// send, it notices when sending the next change of the list, not before.
pub fn watch(each: Duration) -> Receiver<Vec<FoundPort>> {
    watch_with(each, find_controllers)
}

/// [`watch`] with the source of the list of your choice (for tests).
fn watch_with(
    each: Duration,
    mut source: impl FnMut() -> Vec<FoundPort> + Send + 'static,
) -> Receiver<Vec<FoundPort>> {
    let (tx, rx) = mpsc::channel();
    thread::Builder::new()
        .name("link-watcher".into())
        .spawn(move || {
            let mut last: Option<Vec<FoundPort>> = None;
            loop {
                let now = source();
                if last.as_ref() != Some(&now) {
                    if tx.send(now.clone()).is_err() {
                        return;
                    }
                    last = Some(now);
                }
                thread::sleep(each);
            }
        })
        .expect("could not create the watcher thread");
    rx
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};
    use std::time::Instant;

    use super::*;

    fn usb(name: &str, vid: u16, pid: u16, serial_number: Option<&str>) -> Candidate {
        Candidate {
            name: name.into(),
            usb: Some((vid, pid, serial_number.map(str::to_owned))),
        }
    }

    fn without_usb(name: &str) -> Candidate {
        Candidate {
            name: name.into(),
            usb: None,
        }
    }

    fn controller(name: &str) -> FoundPort {
        FoundPort {
            name: name.into(),
            serial_number: None,
            identity: Identity::Controller,
        }
    }

    #[test]
    fn filters_by_the_controllers_vid_and_pid() {
        let r = filter(vec![
            usb("COM1", 0x0403, 0x6001, Some("FTDI")),
            usb("COM3", USB_VID, USB_PID, Some("ABC123")),
            // Another PID of the vendor that is not one of ours (`USB_PID + 1` is the rescue's).
            usb("COM4", USB_VID, 0x0003, None),
            usb("COM5", USB_VID + 1, USB_PID, None),
            without_usb("COM6"),
        ]);
        assert_eq!(
            r,
            [FoundPort {
                name: "COM3".into(),
                serial_number: Some("ABC123".into()),
                identity: Identity::Controller,
            }]
        );
    }

    #[test]
    fn several_controllers_are_listed_sorted_by_name() {
        let r = filter(vec![
            usb("COM9", USB_VID, USB_PID, None),
            usb("COM12", USB_VID, USB_PID, Some("B")),
            usb("COM3", USB_VID, USB_PID, Some("A")),
        ]);
        let names: Vec<&str> = r.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["COM12", "COM3", "COM9"]);
    }

    /// The rescue mode of the loader A has its own PID (`1209:0002`): it is found too, and the port says which of the
    /// two identities it has.
    #[test]
    fn detection_finds_rescue_pid() {
        let r = filter(vec![
            usb("COM7", USB_VID, USB_PID_RESCUE, Some("R1")),
            usb("COM3", USB_VID, USB_PID, Some("B1")),
            usb("COM8", USB_VID, 0x0003, None),
            usb("COM9", 0x2E8A, USB_PID_RESCUE, None),
        ]);
        assert_eq!(
            r,
            [
                FoundPort {
                    name: "COM3".into(),
                    serial_number: Some("B1".into()),
                    identity: Identity::Controller,
                },
                FoundPort {
                    name: "COM7".into(),
                    serial_number: Some("R1".into()),
                    identity: Identity::Rescue,
                },
            ]
        );
        assert_eq!(Identity::Controller.pid(), USB_PID);
        assert_eq!(Identity::Rescue.pid(), USB_PID_RESCUE);
        assert_eq!(Identity::from_pid(USB_PID_RESCUE), Some(Identity::Rescue));
        assert_eq!(Identity::from_pid(0x0003), None);
    }

    #[test]
    fn without_ports_the_list_is_empty() {
        assert!(filter(Vec::new()).is_empty());
    }

    #[test]
    fn recognises_an_original_quadstick_by_its_vid_and_pid() {
        let r = filter_original_quadsticks(vec![
            (0x1FC9, 0x205B), // an older device, under NXP's vendor
            (0x16D0, 0x092E),
            (0x16D0, 0x092D), // modes 4 and 7 on a PC
            (0x16D0, 0x092F), // the same VID, another PID: not one of its identities
            (USB_VID, USB_PID),
            (0x054C, 0x05C4), // a real DS4 (also mode 7 of the QuadStick): cannot be told apart
            (0x0F0D, 0x0066), // HORI (also mode 4): a real HORI controller uses it too
            (0x1FC9, 0x205C), // NXP's vendor, another PID
            (0x16D0, 0x092B),
            (0x16D0, 0x092C),
        ]);
        assert_eq!(
            r,
            [
                OriginalQuadStick {
                    vid: 0x16D0,
                    pid: 0x092B
                },
                OriginalQuadStick {
                    vid: 0x16D0,
                    pid: 0x092C
                },
                OriginalQuadStick {
                    vid: 0x16D0,
                    pid: 0x092D
                },
                OriginalQuadStick {
                    vid: 0x16D0,
                    pid: 0x092E
                },
                OriginalQuadStick {
                    vid: 0x1FC9,
                    pid: 0x205B
                },
            ]
        );
    }

    #[test]
    fn without_an_original_quadstick_the_list_is_empty() {
        assert!(filter_original_quadsticks(vec![(USB_VID, USB_PID)]).is_empty());
    }

    #[test]
    fn finding_original_quadsticks_does_not_panic() {
        // The result depends on the machine; it only needs to return.
        let _ = find_original_quadsticks();
    }

    #[test]
    fn finding_controllers_does_not_panic() {
        // The result depends on the machine; it only needs to return.
        let _ = find_controllers();
    }

    /// A source that yields the lists of the script, and repeats the last one.
    fn script(ready: Vec<Vec<FoundPort>>) -> impl FnMut() -> Vec<FoundPort> + Send {
        let mut i = 0;
        move || {
            let l = ready[i.min(ready.len() - 1)].clone();
            i += 1;
            l
        }
    }

    #[test]
    fn watching_sends_the_first_list_and_then_only_the_changes() {
        let rx = watch_with(
            Duration::from_millis(5),
            script(vec![
                vec![],
                vec![],
                vec![controller("COM3")],
                vec![controller("COM3")],
                vec![controller("COM3")],
                vec![],
            ]),
        );
        let timeout = Duration::from_secs(2);
        assert_eq!(rx.recv_timeout(timeout).unwrap(), Vec::new());
        assert_eq!(rx.recv_timeout(timeout).unwrap(), [controller("COM3")]);
        assert_eq!(rx.recv_timeout(timeout).unwrap(), Vec::new());
        // The list no longer changes (the last one repeats): nothing more.
        assert!(rx.recv_timeout(Duration::from_millis(100)).is_err());
    }

    #[test]
    fn watching_without_changes_does_not_send_again() {
        let rx = watch_with(Duration::from_millis(2), || vec![controller("COM3")]);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(2)).unwrap(),
            [controller("COM3")]
        );
        let t0 = Instant::now();
        assert!(rx.recv_timeout(Duration::from_millis(150)).is_err());
        assert!(t0.elapsed() >= Duration::from_millis(140));
    }

    #[test]
    fn watching_ends_when_the_receiver_is_dropped() {
        let live = Arc::new(());
        let changes = Arc::new(Mutex::new(false));
        // As long as the thread is alive, the source (which holds a clone of `live`) is alive.
        let (v, c) = (live.clone(), changes.clone());
        let rx = watch_with(Duration::from_millis(2), move || {
            let _ = &v;
            if *c.lock().unwrap() {
                vec![controller("COM3")]
            } else {
                Vec::new()
            }
        });
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), Vec::new());
        assert_eq!(Arc::strong_count(&live), 2, "the thread is still running");

        drop(rx);
        *changes.lock().unwrap() = true; // a change: the send fails and the thread ends
        let t0 = Instant::now();
        while Arc::strong_count(&live) > 1 {
            assert!(
                t0.elapsed() < Duration::from_secs(2),
                "the thread did not finish"
            );
            thread::sleep(Duration::from_millis(5));
        }
    }
}
