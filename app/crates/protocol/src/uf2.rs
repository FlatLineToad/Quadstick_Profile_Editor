//! UF2 files for the RP2350 bootrom (`firmware/partitions/LEEME.md`): which family they are for, whether their blocks
//! are well formed, and the firmware version the image carries.
//!
//! Three kinds travel to the controller's BOOTSEL drive: the partition table (`quad_pt_<board>.uf2`, family
//! [`FAMILY_ABSOLUTE`]), the loader A (`quad_a_<board>.uf2`, [`board_loader_family`]) and the firmware B
//! (`quad_b_<board>.uf2`, [`board_family`]). The bootrom only writes an image whose family the board's partition table
//! admits in that partition, so an image for another board is refused by the chip itself; the app checks it before
//! copying anything, to say so instead of waiting for nothing to happen.
//!
//! The version is read from the image itself: the `VERSION` item of its `IMAGE_DEF` block (picobin, RP2350 datasheet
//! §5.9), which the firmware build sets to `MAJOR.(MINOR * 100 + PATCH)` (`pico_set_binary_version`, so 0.2.0 is
//! `0.200`). A bench test image (built with `QUAD_FWU_TEST`) carries `-test-` in its version text: never offered.

use std::cmp::Ordering;
use std::fmt;

/// Bytes of a UF2 block.
pub const BLOCK: usize = 512;
const MAGIC_START0: u32 = 0x0A32_4655;
const MAGIC_START1: u32 = 0x9E5D_5157;
const MAGIC_END: u32 = 0x0AB1_6F30;
/// The block carries a family id in the field that is otherwise the file size.
const FLAG_FAMILY_ID: u32 = 0x0000_2000;
/// The most data a block can carry (512 minus the 32 bytes of header and the 4 of the end marker).
const MAX_PAYLOAD: usize = 476;
/// The largest UF2 accepted: twice the 2 MiB flash (a block carries 256 bytes of it in 512). Anything larger is not
/// an image for this controller.
pub const MAX_UF2: usize = 2 * 2 * 1024 * 1024;

/// The `absolute` family: what is written at a fixed flash address, like the partition table.
pub const FAMILY_ABSOLUTE: u32 = 0xe48b_ff57;

/// The UF2 families of one board's two images (`QUAD_UF2_FAMILY_A_<board>` and `QUAD_UF2_FAMILY_B_<board>` in
/// `firmware/CMakeLists.txt`; `firmware/partitions/LEEME.md`): the loader A's (`0x51a5` and the board) and the
/// firmware B's (`0x51a6` and the board). The partition table of a board admits only its own A family in partition A
/// and its own B family in B, so the image of another board, or A's image where B goes, is refused by the chip itself.
/// The family of the v1 0.2.x images (`0x51a4` and the board) is retired: no table of the A, log, B and Bdata layout
/// admits it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BoardFamilies {
    pub board: &'static str,
    /// The family of the loader A (`quad_a_<board>.uf2`).
    pub loader: u32,
    /// The family of the firmware B (`quad_b_<board>.uf2`).
    pub firmware: u32,
}

/// The families of each board the firmware builds for.
pub const BOARD_FAMILIES: [BoardFamilies; 4] = [
    BoardFamilies {
        board: "rev04b",
        loader: 0x51a5_040b,
        firmware: 0x51a6_040b,
    },
    BoardFamilies {
        board: "rev04d",
        loader: 0x51a5_040d,
        firmware: 0x51a6_040d,
    },
    BoardFamilies {
        board: "rev05b",
        loader: 0x51a5_050b,
        firmware: 0x51a6_050b,
    },
    // Its own, not the rev05b's: the rev05b image leaves LIP_DET unconfigured (firmware/CMakeLists.txt).
    BoardFamilies {
        board: "rev05c",
        loader: 0x51a5_050c,
        firmware: 0x51a6_050c,
    },
];

fn families_of(board: &str) -> Option<&'static BoardFamilies> {
    BOARD_FAMILIES.iter().find(|f| f.board == board)
}

/// The family of `board`'s firmware B image (`hello.board`), or `None` for a board the firmware does not build for.
pub fn board_family(board: &str) -> Option<u32> {
    families_of(board).map(|f| f.firmware)
}

/// The family of `board`'s loader A image, or `None` for a board the firmware does not build for.
pub fn board_loader_family(board: &str) -> Option<u32> {
    families_of(board).map(|f| f.loader)
}

/// The board whose loader A or firmware B image has that family.
pub fn family_board(family: u32) -> Option<&'static str> {
    BOARD_FAMILIES
        .iter()
        .find(|f| f.loader == family || f.firmware == family)
        .map(|f| f.board)
}

/// The family is one of the new layout's (a loader A or a firmware B image, of any board).
pub fn is_new_layout(family: u32) -> bool {
    family_board(family).is_some()
}

/// The retired family of `board`'s v1 0.2.x images (`quad_v1_<board>.uf2`, `0x51a4` and the board), which only the
/// partition table of the old layout admits. The app carries none and installs none (it moves those controllers to the
/// new layout); this is kept only to **recognise** the old layout: the simulated controller's flash of the 0.2.x layout
/// (`simulator::boot`, what the migration is tested against) and the tests that build a 0.2.x file. To refuse a 0.2.x
/// file, [`legacy_family_board`].
pub fn legacy_family(board: &str) -> Option<u32> {
    families_of(board).map(|f| LEGACY_PREFIX | (f.firmware & 0xffff))
}

/// The board whose 0.2.x image has that family ([`legacy_family`]): how `app-core` recognises a 0.2.x file, to refuse
/// it with its own reason (`FirmwareReason::OldLayoutImage`) before anything is copied.
pub fn legacy_family_board(family: u32) -> Option<&'static str> {
    BOARD_FAMILIES
        .iter()
        .find(|f| legacy_family(f.board) == Some(family))
        .map(|f| f.board)
}

/// The high half of the retired family: `0x51a4` (the low half is the board's, as in A's and B's).
const LEGACY_PREFIX: u32 = 0x51a4_0000;

/// The UF2's data carries `family` as a little-endian word somewhere in its blocks: what a partition table does with the
/// families its partitions admit (`quad_pt_<board>.uf2` of 0.3.0 names the board's A and B families; that of the 0.2.x
/// images, the retired one). It does not check that the blocks are well formed: [`parse`] does.
pub fn names_family(bytes: &[u8], family: u32) -> bool {
    bytes.as_chunks::<BLOCK>().0.iter().any(|block| {
        let size = u32_at(block, 16).map_or(0, |s| s as usize).min(MAX_PAYLOAD);
        block[32..32 + size]
            .as_chunks::<4>()
            .0
            .iter()
            .any(|w| u32::from_le_bytes(*w) == family)
    })
}

// ------------------------------------------------------------------------------- versions

/// A firmware version as `hello.fw` writes it: `MAJOR.MINOR.PATCH` and maybe a suffix after a `-`
/// (`0.2.0-test-never_buy`, a bench test image). With a suffix it sorts **before** the same numbers without one, like a
/// pre-release: the real 0.2.0 replaces a 0.2.0 test image.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct FwVersion {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
    /// What follows the `-`, without it (`test-never_buy`), or `None` for a release.
    pub suffix: Option<String>,
}

impl FwVersion {
    /// Reads `0.2.0` or `0.2.0-suffix`. `None` for anything else (`sim`, `0.2`, a sign, spaces).
    pub fn parse(text: &str) -> Option<Self> {
        let (numbers, suffix) = match text.split_once('-') {
            Some((n, s)) if !s.is_empty() => (n, Some(s.to_owned())),
            Some(_) => return None,
            None => (text, None),
        };
        let mut parts = numbers.split('.');
        let mut next = || -> Option<u32> {
            let p = parts.next()?;
            if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            p.parse().ok()
        };
        let (major, minor, patch) = (next()?, next()?, next()?);
        if parts.next().is_some() {
            return None;
        }
        Some(Self {
            major,
            minor,
            patch,
            suffix,
        })
    }

    /// The version of an image's `VERSION` item, the word `(major << 16) | (MINOR * 100 + PATCH)` that the firmware
    /// build writes (`0x0000_012C` is 0.3.0). The event log carries versions as this word too (`LAUNCH_B`,
    /// `B_UPDATED`), with 0 for none.
    pub fn from_word(word: u32) -> Self {
        let minor = word & 0xffff;
        Self {
            major: word >> 16,
            minor: minor / 100,
            patch: minor % 100,
            suffix: None,
        }
    }

    /// A bench test image of the update path (`QUAD_FWU_TEST`, firmware/partitions/LEEME.md): `-test-` in its text.
    pub fn is_test(&self) -> bool {
        self.suffix
            .as_deref()
            .is_some_and(|s| s == "test" || s.starts_with("test-"))
    }
}

impl Ord for FwVersion {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (&self.suffix, &other.suffix) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(a), Some(b)) => a.cmp(b),
            })
    }
}

impl PartialOrd for FwVersion {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl fmt::Display for FwVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)?;
        if let Some(s) = &self.suffix {
            write!(f, "-{s}")?;
        }
        Ok(())
    }
}

// ----------------------------------------------------------------------------------- reading

/// What a UF2 file holds, once its blocks have been checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Uf2 {
    /// The family of its blocks (all of them carry the same one).
    pub family: u32,
    /// How many blocks it has.
    pub blocks: u32,
    /// The version of the firmware in the image, as `hello.fw` will give it: the image's `VERSION` item and, for a
    /// bench test image, its `-test-…` text. `None` if the image carries none (an image older than 0.2.0). The
    /// partition table carries a version of its own (1.0.0), which says nothing about the firmware.
    pub version: Option<FwVersion>,
}

impl Uf2 {
    /// It is a bench test image of the update path, which is never offered (firmware/partitions/LEEME.md).
    pub fn is_test(&self) -> bool {
        self.version.as_ref().is_some_and(FwVersion::is_test)
    }
}

/// Why a file is not a UF2 this app would copy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Uf2Error {
    /// Empty, or not a whole number of 512-byte blocks.
    NotBlocks,
    /// Larger than any image for a 2 MiB flash.
    TooLarge,
    /// Block `n` (from 0) is not a UF2 block: magic numbers, payload size or numbering.
    BadBlock(u32),
    /// A block carries no family id, or not the same as the others.
    Family,
}

impl fmt::Display for Uf2Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotBlocks => f.write_str("the file is not made of 512-byte UF2 blocks"),
            Self::TooLarge => f.write_str("the file is too large for a 2 MiB flash"),
            Self::BadBlock(n) => write!(f, "block {n} is not a valid UF2 block"),
            Self::Family => f.write_str("the blocks do not all carry the same family id"),
        }
    }
}

impl std::error::Error for Uf2Error {}

fn u32_at(b: &[u8], off: usize) -> Option<u32> {
    b.get(off..off + 4)
        .map(|w| u32::from_le_bytes([w[0], w[1], w[2], w[3]]))
}

/// Checks the blocks of a UF2 file and reads its family and version.
pub fn parse(bytes: &[u8]) -> Result<Uf2, Uf2Error> {
    if bytes.is_empty() || !bytes.len().is_multiple_of(BLOCK) {
        return Err(Uf2Error::NotBlocks);
    }
    if bytes.len() > MAX_UF2 {
        return Err(Uf2Error::TooLarge);
    }
    let count = u32::try_from(bytes.len() / BLOCK).map_err(|_| Uf2Error::TooLarge)?;
    let mut family = None;
    // (target address, payload) of each block, to rebuild the image.
    let mut pieces: Vec<(u32, &[u8])> = Vec::with_capacity(count as usize);
    let (blocks, _) = bytes.as_chunks::<BLOCK>();
    for (i, block) in blocks.iter().enumerate() {
        let n = u32::try_from(i).map_err(|_| Uf2Error::TooLarge)?;
        let word = |k: usize| u32_at(block, k * 4).ok_or(Uf2Error::BadBlock(n));
        let size = word(4)? as usize;
        if word(0)? != MAGIC_START0
            || word(1)? != MAGIC_START1
            || u32_at(block, BLOCK - 4) != Some(MAGIC_END)
            || size > MAX_PAYLOAD
            || word(5)? != n
            || word(6)? != count
        {
            return Err(Uf2Error::BadBlock(n));
        }
        if word(2)? & FLAG_FAMILY_ID == 0 {
            return Err(Uf2Error::Family);
        }
        let f = word(7)?;
        if *family.get_or_insert(f) != f {
            return Err(Uf2Error::Family);
        }
        pieces.push((word(3)?, &block[32..32 + size]));
    }
    pieces.sort_by_key(|(addr, _)| *addr);
    let mut image = Vec::new();
    let base = pieces.first().map_or(0, |(a, _)| *a);
    for (addr, data) in pieces {
        let off = (addr - base) as usize;
        if image.len() < off {
            image.resize(off, 0xff);
        }
        let end = off + data.len();
        if image.len() < end {
            image.resize(end, 0xff);
        }
        image[off..end].copy_from_slice(data);
    }
    Ok(Uf2 {
        family: family.ok_or(Uf2Error::Family)?,
        blocks: count,
        version: image_version(&image),
    })
}

/// picobin block markers and items (`boot/picobin.h` of the pico-sdk).
const BLOCK_MARKER_START: u32 = 0xffff_ded3;
const BLOCK_MARKER_END: u32 = 0xab12_3579;
const ITEM_VERSION: u8 = 0x48;
const ITEM_LAST: u8 = 0xff;

/// The firmware version of a rebuilt image: its `VERSION` item, and the `-test-…` text of a bench test image.
fn image_version(image: &[u8]) -> Option<FwVersion> {
    let item = version_item(image)?;
    Some(match test_text(image) {
        // A test image carries in its version item one version below the real one (so the real one replaces it),
        // and in its text the real one with the suffix: the text is what `hello.fw` will say.
        Some(text) => FwVersion::parse(&text).unwrap_or(FwVersion {
            suffix: Some("test".to_owned()),
            ..item
        }),
        None => item,
    })
}

/// The `VERSION` item of the first well-formed picobin block that carries one: `minor` in the low half-word and
/// `major` in the high one, with the minor as `MINOR * 100 + PATCH`.
fn version_item(image: &[u8]) -> Option<FwVersion> {
    let mut off = 0;
    while off + 4 <= image.len() {
        if u32_at(image, off) == Some(BLOCK_MARKER_START)
            && let Some(v) = block_version(image, off + 4)
        {
            return Some(v);
        }
        off += 4;
    }
    None
}

/// Walks the items of the block whose first item is at `start`. Only a block that ends as it should (the `LAST`
/// item, the link word and the end marker) counts: four bytes that look like the marker inside the code do not.
fn block_version(image: &[u8], start: usize) -> Option<FwVersion> {
    let mut p = start;
    let mut version = None;
    // A block is small (the datasheet caps it at 640 words): a walk that goes further is not a block.
    for _ in 0..64 {
        let kind = *image.get(p)?;
        let words = if kind & 0x80 != 0 {
            usize::from(u16::from_le_bytes([*image.get(p + 1)?, *image.get(p + 2)?]))
        } else {
            usize::from(*image.get(p + 1)?)
        };
        if kind == ITEM_LAST {
            return (u32_at(image, p + 8) == Some(BLOCK_MARKER_END))
                .then_some(version)
                .flatten();
        }
        if words == 0 {
            return None;
        }
        if kind == ITEM_VERSION && words >= 2 {
            version = Some(FwVersion::from_word(u32_at(image, p + 4)?));
        }
        p += 4 * words;
    }
    None
}

/// The version text of a bench test image, `0.2.0-test-never_buy`: the digits and dots before `-test-` and what
/// follows up to the first byte that is not a letter, a digit or `_`.
fn test_text(image: &[u8]) -> Option<String> {
    const MARK: &[u8] = b"-test-";
    let at = image.windows(MARK.len()).position(|w| w == MARK)?;
    let start = image[..at]
        .iter()
        .rposition(|b| !(b.is_ascii_digit() || *b == b'.'))
        .map_or(0, |i| i + 1);
    let end = image[at + MARK.len()..]
        .iter()
        .position(|b| !(b.is_ascii_alphanumeric() || *b == b'_'))
        .map_or(image.len(), |i| at + MARK.len() + i);
    std::str::from_utf8(&image[start..end])
        .ok()
        .map(str::to_owned)
}

// ----------------------------------------------------------------------------------- writing

/// Writes `data` as UF2 blocks of 256 bytes from flash address `base`, all with `family`. It is what picotool does,
/// for the tests and the simulated controller (the app copies the files it is given as they are).
pub fn encode(family: u32, base: u32, data: &[u8]) -> Vec<u8> {
    let chunks: Vec<&[u8]> = data.chunks(256).collect();
    let count = u32::try_from(chunks.len()).unwrap_or(u32::MAX);
    let mut out = Vec::with_capacity(chunks.len() * BLOCK);
    for (i, chunk) in chunks.iter().enumerate() {
        let n = u32::try_from(i).unwrap_or(u32::MAX);
        let mut block = [0u8; BLOCK];
        let header = [
            MAGIC_START0,
            MAGIC_START1,
            FLAG_FAMILY_ID,
            base + n * 256,
            u32::try_from(chunk.len()).unwrap_or(256),
            n,
            count,
            family,
        ];
        for (k, w) in header.iter().enumerate() {
            block[k * 4..k * 4 + 4].copy_from_slice(&w.to_le_bytes());
        }
        block[32..32 + chunk.len()].copy_from_slice(chunk);
        block[BLOCK - 4..].copy_from_slice(&MAGIC_END.to_le_bytes());
        out.extend_from_slice(&block);
    }
    out
}

/// A minimal v1 image for the tests and the simulated controller: an `IMAGE_DEF` block with the `VERSION` item of
/// `version` (as the firmware build writes it) and, after it, `version`'s own text, as the firmware carries it for
/// `hello.fw`. A version with a `test-…` suffix makes a bench test image. Encoded as UF2 with `family`.
pub fn synthetic_image(family: u32, version: &FwVersion) -> Vec<u8> {
    let mut data = vec![0u8; 0x138];
    let minor = version.minor * 100 + version.patch;
    let words = [
        BLOCK_MARKER_START,
        // IMAGE_TYPE item (one word): an executable image for the ARM Secure core.
        0x9021_0142,
        // VERSION item: two words.
        0x0000_0248,
        (version.major << 16) | (minor & 0xffff),
        // LAST item: three words of items before it, then the link and the end marker.
        0x0000_03ff,
        0,
        BLOCK_MARKER_END,
    ];
    for w in words {
        data.extend_from_slice(&w.to_le_bytes());
    }
    data.extend_from_slice(version.to_string().as_bytes());
    data.push(0);
    data.resize(data.len().div_ceil(256) * 256, 0);
    encode(family, 0x1000_0000, &data)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(text: &str) -> FwVersion {
        FwVersion::parse(text).unwrap()
    }

    #[test]
    fn versions_are_read_and_ordered_like_releases() {
        assert_eq!(v("0.2.0").to_string(), "0.2.0");
        assert_eq!(v("10.0.31").minor, 0);
        for bad in [
            "sim", "", "0.2", "0.2.0.1", "0..1", "a.b.c", "0.2.0-", " 0.2.0", "-1.0.0",
        ] {
            assert_eq!(FwVersion::parse(bad), None, "{bad:?}");
        }
        assert!(v("0.2.0") > v("0.1.0"));
        assert!(v("0.10.0") > v("0.9.9"), "numbers, not text");
        assert!(v("1.0.0") > v("0.99.99"));
        // A suffix is a pre-release: the release of the same numbers replaces it.
        assert!(v("0.2.0") > v("0.2.0-test-never_buy"));
        assert!(v("0.2.0-test-hang") > v("0.1.9"));
        assert!(v("0.2.0-test-hang").is_test());
        assert!(!v("0.2.0-rc1").is_test());
        assert!(!v("0.2.0").is_test());
    }

    #[test]
    fn each_board_has_a_loader_family_and_a_firmware_family() {
        for (board, a, b) in [
            ("rev04b", 0x51a5_040b, 0x51a6_040b),
            ("rev04d", 0x51a5_040d, 0x51a6_040d),
            ("rev05b", 0x51a5_050b, 0x51a6_050b),
            ("rev05c", 0x51a5_050c, 0x51a6_050c),
        ] {
            assert_eq!(board_loader_family(board), Some(a), "{board}");
            assert_eq!(board_family(board), Some(b), "{board}");
            assert_eq!(family_board(a), Some(board), "{board}");
            assert_eq!(family_board(b), Some(board), "{board}");
        }
        assert_eq!(board_family("rev03"), None);
        assert_eq!(board_loader_family("rev03"), None);
        // The family of the v1 0.2.x images is retired: no partition table of the new layout admits it.
        for old in [0x51a4_040b, 0x51a4_040d, 0x51a4_050b, 0x51a4_050c] {
            assert_eq!(family_board(old), None, "{old:#x}");
        }
        assert_eq!(family_board(FAMILY_ABSOLUTE), None);
    }

    #[test]
    fn a_table_names_the_families_it_admits() {
        let mut data = Vec::new();
        data.extend_from_slice(&board_loader_family("rev05b").unwrap().to_le_bytes());
        data.extend_from_slice(&board_family("rev05b").unwrap().to_le_bytes());
        data.resize(256, 0);
        let table = encode(FAMILY_ABSOLUTE, 0x1000_0000, &data);
        assert!(names_family(&table, 0x51a5_050b));
        assert!(names_family(&table, 0x51a6_050b));
        assert!(!names_family(&table, 0x51a6_040b));
        assert!(
            !names_family(&table, FAMILY_ABSOLUTE),
            "the block's own family is not its data"
        );
        assert!(!names_family(b"junk", 0x51a6_050b));
    }

    #[test]
    fn the_retired_family_is_only_the_old_flows() {
        // The 0.2.x images (`quad_v1_<board>.uf2`): the app recognises them to refuse them.
        for (board, old) in [
            ("rev04b", 0x51a4_040b),
            ("rev04d", 0x51a4_040d),
            ("rev05b", 0x51a4_050b),
            ("rev05c", 0x51a4_050c),
        ] {
            assert_eq!(legacy_family(board), Some(old), "{board}");
            assert_eq!(legacy_family_board(old), Some(board), "{board}");
            assert_eq!(family_board(old), None, "{board}");
            assert!(!is_new_layout(old), "{board}");
            assert!(is_new_layout(board_family(board).unwrap()), "{board}");
            assert!(
                is_new_layout(board_loader_family(board).unwrap()),
                "{board}"
            );
            assert_eq!(legacy_family_board(board_family(board).unwrap()), None);
        }
        assert_eq!(legacy_family("rev03"), None);
        assert!(!is_new_layout(FAMILY_ABSOLUTE));
    }

    #[test]
    fn a_version_word_reads_as_the_firmware_writes_it() {
        // (major << 16) | (MINOR * 100 + PATCH), as in IMAGE_DEF and in the event log (core/loader.h).
        assert_eq!(FwVersion::from_word(0x0000_012c), v("0.3.0"));
        assert_eq!(FwVersion::from_word(0x0000_00c8), v("0.2.0"));
        assert_eq!(FwVersion::from_word(0x0001_0000 | 342), v("1.3.42"));
        assert_eq!(FwVersion::from_word(0), v("0.0.0"));
    }

    #[test]
    fn a_synthetic_image_reads_back_with_its_family_and_version() {
        let img = synthetic_image(0x51a6_050b, &v("0.3.0"));
        assert_eq!(img.len() % BLOCK, 0);
        let u = parse(&img).unwrap();
        assert_eq!(u.family, 0x51a6_050b);
        assert_eq!(u.version, Some(v("0.3.0")));
        assert!(!u.is_test());
        assert_eq!(family_board(u.family), Some("rev05b"));
        assert_eq!(board_family("rev04b"), Some(0x51a6_040b));
        assert_eq!(board_family("rev03"), None);
        // A version with two-digit patch goes into the minor as MINOR * 100 + PATCH.
        assert_eq!(
            parse(&synthetic_image(1, &v("1.3.42"))).unwrap().version,
            Some(v("1.3.42"))
        );
    }

    #[test]
    fn a_test_image_is_recognised_by_its_text() {
        let u = parse(&synthetic_image(0x51a6_040b, &v("0.2.0-test-never_buy"))).unwrap();
        assert!(u.is_test());
        assert_eq!(
            u.version.map(|x| x.to_string()).as_deref(),
            Some("0.2.0-test-never_buy")
        );
    }

    #[test]
    fn the_partition_table_has_the_absolute_family_and_no_version() {
        let u = parse(&encode(FAMILY_ABSOLUTE, 0x1000_0000, &[0u8; 256])).unwrap();
        assert_eq!((u.family, u.blocks, u.version), (FAMILY_ABSOLUTE, 1, None));
    }

    #[test]
    fn what_is_not_a_well_formed_uf2_is_refused() {
        assert_eq!(parse(&[]), Err(Uf2Error::NotBlocks));
        assert_eq!(parse(&[0; 100]), Err(Uf2Error::NotBlocks));
        assert_eq!(parse(&[0; BLOCK]), Err(Uf2Error::BadBlock(0)));
        let good = synthetic_image(7, &v("0.2.0"));
        // A broken end marker in the second block.
        let mut bad = good.clone();
        bad[2 * BLOCK - 1] ^= 0xff;
        assert_eq!(parse(&bad), Err(Uf2Error::BadBlock(1)));
        // Blocks out of their numbering (the first one twice).
        let mut twice = good[..BLOCK].to_vec();
        twice.extend_from_slice(&good[..BLOCK]);
        assert!(matches!(parse(&twice), Err(Uf2Error::BadBlock(_))));
        // Two families in one file.
        let mut mixed = encode(1, 0x1000_0000, &[0u8; 512]);
        mixed[BLOCK + 28..BLOCK + 32].copy_from_slice(&2u32.to_le_bytes());
        assert_eq!(parse(&mixed), Err(Uf2Error::Family));
        // No family flag.
        let mut no_family = encode(1, 0x1000_0000, &[0u8; 256]);
        no_family[8..12].copy_from_slice(&0u32.to_le_bytes());
        assert_eq!(parse(&no_family), Err(Uf2Error::Family));
        assert_eq!(parse(&vec![0; MAX_UF2 + BLOCK]), Err(Uf2Error::TooLarge));
    }

    #[test]
    fn a_marker_inside_the_code_without_a_whole_block_is_not_a_version() {
        // The start marker followed by an item walk that never reaches LAST and the end marker.
        let mut data = BLOCK_MARKER_START.to_le_bytes().to_vec();
        data.extend_from_slice(&[0x48, 0x02, 0, 0, 0xc8, 0, 0, 0]);
        data.resize(256, 0);
        assert_eq!(parse(&encode(1, 0, &data)).unwrap().version, None);
    }
}
