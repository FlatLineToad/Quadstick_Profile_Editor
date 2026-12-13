//! The controller in BOOTSEL: the RP2350 bootrom's USB drive, copying a UF2 to it, and the 1200-baud touch that sends a
//! v1 firmware from 0.2.0 on there (`firmware/partitions/LEEME.md`).
//!
//! The drive is plain USB mass storage: no driver. It is recognised by its `INFO_UF2.TXT`, which on an RP2350 says
//! `Board-ID: RP2350`. Nothing here talks to the controller's protocol.

use std::fs::File;
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

/// The file every UF2 bootloader drive has.
pub const INFO_FILE: &str = "INFO_UF2.TXT";
/// What the RP2350 bootrom writes in it.
const BOARD_ID: &str = "Board-ID: RP2350";
/// `INFO_UF2.TXT` is a few lines: reading more than this is not reading that file.
const MAX_INFO: u64 = 4096;
/// How long the port stays open at 1200 baud, so the controller sees the line coding before it closes.
const TOUCH_HOLD: Duration = Duration::from_millis(200);

/// The roots of the RP2350 BOOTSEL drives mounted now (`E:\` on Windows), in order. On Windows only the removable
/// drives are looked at: a network drive that is not there could take seconds to answer, and an empty card reader
/// does not show the system's "no disk" dialog.
pub fn find_bootsel_drives() -> Vec<PathBuf> {
    candidate_roots()
        .into_iter()
        .filter(|root| is_bootsel_drive(root))
        .collect()
}

/// `root` is the drive of an RP2350 bootrom: it has an `INFO_UF2.TXT` that says so.
pub fn is_bootsel_drive(root: &Path) -> bool {
    let Ok(f) = File::open(root.join(INFO_FILE)) else {
        return false;
    };
    let mut text = String::new();
    f.take(MAX_INFO).read_to_string(&mut text).is_ok() && text.contains(BOARD_ID)
}

/// Copies `data` to the drive at `root` as `name` (a plain file name) and makes it reach the device.
///
/// The bootrom reboots as soon as it has the last block, so the drive may go away while the system is still closing
/// the file: once every byte has been written, an error on flushing is not taken as a failed copy (whether the image
/// was taken is seen in what comes back: the drive going, the controller's port).
pub fn copy_to_drive(root: &Path, name: &str, data: &[u8]) -> io::Result<()> {
    if name.is_empty() || name.contains(['/', '\\', ':']) || name == "." || name == ".." {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the file name for the drive is not a plain name",
        ));
    }
    let mut f = File::create(root.join(name))?;
    f.write_all(data)?;
    if let Err(e) = f.sync_all() {
        log::debug!("flushing the copy to the drive failed after writing all of it: {e}");
    }
    Ok(())
}

/// Opens `port` at 1200 baud and closes it: a v1 firmware from 0.2.0 on reboots into BOOTSEL (the way in when its
/// protocol does not answer; the app opens the port at 115200). An earlier firmware ignores it.
pub fn touch_1200(port: &str) -> io::Result<()> {
    let p = serialport::new(port, 1200)
        .timeout(TOUCH_HOLD)
        .open()
        .map_err(io::Error::from)?;
    thread::sleep(TOUCH_HOLD);
    drop(p);
    Ok(())
}

#[cfg(windows)]
fn candidate_roots() -> Vec<PathBuf> {
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};
    use windows_sys::Win32::System::Diagnostics::Debug::{
        SEM_FAILCRITICALERRORS, SetThreadErrorMode,
    };

    /// `GetDriveTypeW`'s value for a removable drive (`DRIVE_REMOVABLE` in `WinBase.h`).
    const DRIVE_REMOVABLE: u32 = 2;

    // SAFETY: two plain Win32 calls without pointers to our memory besides `old`, a local; the error mode is the
    // calling thread's and is put back below.
    let (mask, old) = unsafe {
        let mut old = 0;
        SetThreadErrorMode(SEM_FAILCRITICALERRORS, &raw mut old);
        (GetLogicalDrives(), old)
    };
    let mut roots = Vec::new();
    // From C: (A: and B: are floppy letters).
    for (bit, letter) in (b'C'..=b'Z').enumerate() {
        if mask & (1 << (bit + 2)) == 0 {
            continue;
        }
        let root = format!("{}:\\", char::from(letter));
        let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: `wide` is a NUL-terminated UTF-16 string that lives through the call.
        if unsafe { GetDriveTypeW(wide.as_ptr()) } == DRIVE_REMOVABLE {
            roots.push(PathBuf::from(root));
        }
    }
    // SAFETY: puts back the error mode the thread had.
    unsafe {
        SetThreadErrorMode(old, std::ptr::null_mut());
    }
    roots
}

#[cfg(target_os = "macos")]
fn candidate_roots() -> Vec<PathBuf> {
    subfolders(Path::new("/Volumes"))
}

#[cfg(target_os = "linux")]
fn candidate_roots() -> Vec<PathBuf> {
    // Where udisks mounts a removable drive: /media/<user>/<label> or /run/media/<user>/<label>.
    [Path::new("/media"), Path::new("/run/media")]
        .iter()
        .flat_map(|base| subfolders(base))
        .flat_map(|user| subfolders(&user))
        .collect()
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn candidate_roots() -> Vec<PathBuf> {
    Vec::new()
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn subfolders(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|d| {
            d.filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn a_drive_is_recognised_by_its_info_file() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!is_bootsel_drive(dir.path()));
        fs::write(
            dir.path().join(INFO_FILE),
            "UF2 Bootloader v1.0\r\nModel: Raspberry Pi RP2350\r\nBoard-ID: RP2350\r\n",
        )
        .unwrap();
        assert!(is_bootsel_drive(dir.path()));
        // An RP2040's drive is not this controller's.
        fs::write(dir.path().join(INFO_FILE), "Board-ID: RPI-RP2\n").unwrap();
        assert!(!is_bootsel_drive(dir.path()));
    }

    #[test]
    fn copying_writes_the_whole_file_with_a_plain_name() {
        let dir = tempfile::tempdir().unwrap();
        copy_to_drive(dir.path(), "quad_v1_rev05b.uf2", &[7u8; 1024]).unwrap();
        assert_eq!(
            fs::read(dir.path().join("quad_v1_rev05b.uf2")).unwrap(),
            vec![7u8; 1024]
        );
        for bad in ["", "..", "a/b.uf2", "a\\b.uf2", "C:x.uf2"] {
            assert_eq!(
                copy_to_drive(dir.path(), bad, b"x").unwrap_err().kind(),
                io::ErrorKind::InvalidInput,
                "{bad:?}"
            );
        }
    }

    #[test]
    fn looking_for_drives_does_not_fail_without_any() {
        // Whatever this machine has mounted: only that it answers, and that what it gives is a BOOTSEL drive.
        for root in find_bootsel_drives() {
            assert!(is_bootsel_drive(&root), "{}", root.display());
        }
    }
}
