//! A profile's own cover: a copy of the image the user chose, in `covers/` next to `index.json` so that it travels with
//! the folder. It is named after the profile's file (`covers/Mario_Kart.png` for `Mario_Kart.csv`), with the extension of
//! its kind, which comes from its first bytes and not from the name the image had. Like a Steam cover, it is a JPEG or a
//! PNG of at most [`MAX_COVER`] bytes ([`games::cover_kind`]).
//!
//! [`ProfileStore`](crate::ProfileStore) writes, records and removes it; this module reads an image, checks it and says
//! where the copy goes.

use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

use games::{CoverKind, MAX_COVER, cover_kind};

use crate::index::{COVERS_DIR, is_cover_path};
use crate::text::without_csv;
use crate::{ProfileDataReason, ProfileError};

/// Reads the image at `path`, chosen as a cover, and its kind.
///
/// `CoverTooLarge` if it has more than [`MAX_COVER`] bytes (no more than `MAX_COVER + 1` are read, even if the file grows
/// meanwhile), `CoverNotImage` if it is neither a JPEG nor a PNG, and `Io` if it cannot be read or is not a file.
pub fn read_cover_source(path: &Path) -> Result<(Vec<u8>, CoverKind), ProfileError> {
    let bytes = read_capped(path)?;
    let kind = kind_of(&bytes)?;
    Ok((bytes, kind))
}

/// The kind of `bytes` if they can be a cover: at most [`MAX_COVER`] bytes and a JPEG or a PNG.
pub(crate) fn kind_of(bytes: &[u8]) -> Result<CoverKind, ProfileError> {
    if bytes.len() as u64 > MAX_COVER {
        return Err(ProfileError::ProfileData(
            ProfileDataReason::CoverTooLarge { max: MAX_COVER },
        ));
    }
    cover_kind(bytes).ok_or(ProfileError::ProfileData(ProfileDataReason::CoverNotImage))
}

/// Where the own cover of the profile `file` goes, relative to the root, if it is of `kind`:
/// `covers/<file without .csv>.<jpg|png>`. With a name valid for the controller ([`crate::store::validate_file`]) it is
/// always a path the index may hold ([`is_cover_path`]).
pub(crate) fn cover_path(file: &str, kind: CoverKind) -> String {
    format!("{COVERS_DIR}/{}.{}", without_csv(file), kind.extension())
}

/// The bytes of the own cover recorded as `cover` in the index of the folder `root`, or `None` if it is not a path inside
/// `covers/`, the file is gone or cannot be read, or it is no longer a cover (over [`MAX_COVER`], or neither a JPEG nor
/// a PNG): a cover deleted or broken by hand is as if there were none.
pub(crate) fn read_own_cover(root: &Path, cover: &str) -> Option<Vec<u8>> {
    if !is_cover_path(cover) {
        return None;
    }
    let bytes = read_capped(&root.join(cover)).ok()?;
    kind_of(&bytes).ok().map(|_| bytes)
}

/// The bytes of the file `path`, reading no more than `MAX_COVER + 1`. `InvalidInput` if it is not a file (a folder, a
/// device).
fn read_capped(path: &Path) -> io::Result<Vec<u8>> {
    let file = File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{} is not a file", path.display()),
        ));
    }
    let mut bytes = Vec::new();
    file.take(MAX_COVER + 1).read_to_end(&mut bytes)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_cover_is_named_after_the_profile_file() {
        assert_eq!(
            cover_path("Mario_Kart.csv", CoverKind::Png),
            "covers/Mario_Kart.png"
        );
        assert_eq!(cover_path("a.b.CSV", CoverKind::Jpeg), "covers/a.b.jpg");
        for file in ["Mario_Kart.csv", "a.b.CSV", "x.csv"] {
            for kind in [CoverKind::Jpeg, CoverKind::Png] {
                assert!(is_cover_path(&cover_path(file, kind)), "{file}");
            }
        }
    }
}
