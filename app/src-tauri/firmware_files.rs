//! Which files of `app/firmware/` the build embeds in the `.exe` (`build.rs`, `embed_firmware`): apart, so that the
//! tests of `main.rs` can check the choice. The images themselves are checked when the app starts
//! (`app_core::FirmwareImages::check`), not here.

/// The three files of a board, by prefix: the partition table, the loader A and the firmware B (`app/firmware/LEEME.md`).
pub const KINDS: [&str; 3] = ["quad_pt_", "quad_a_", "quad_b_"];

/// The prefix of the retired 0.2.x images (`quad_v1_<board>.uf2`): never embedded.
const RETIRED: &str = "quad_v1_";

/// What the build does with the file names of `app/firmware/`: the boards whose three files are all there, in order, and
/// a warning (for `cargo:warning`) for each board missing one, each name that is not a board's and each 0.2.x image.
pub fn choose<'a>(names: impl IntoIterator<Item = &'a str>) -> (Vec<String>, Vec<String>) {
    let mut found: std::collections::BTreeMap<String, [bool; 3]> = Default::default();
    let mut warnings = Vec::new();
    for name in names {
        let Some(stem) = name.strip_suffix(".uf2") else {
            continue;
        };
        if stem.starts_with(RETIRED) {
            warnings.push(format!(
                "app/firmware: {name} is a 0.2.x image (the layout before the loader A): it is not embedded"
            ));
            continue;
        }
        let Some((kind, board)) = KINDS
            .iter()
            .enumerate()
            .find_map(|(k, prefix)| Some((k, stem.strip_prefix(prefix)?)))
        else {
            continue;
        };
        if board.is_empty() || !board.bytes().all(|b| b.is_ascii_alphanumeric()) {
            warnings.push(format!(
                "app/firmware: {name}: the name is not a board's: it is not embedded"
            ));
            continue;
        }
        found.entry(board.to_owned()).or_default()[kind] = true;
    }
    let mut boards = Vec::new();
    for (board, have) in found {
        if have.iter().all(|h| *h) {
            boards.push(board);
            continue;
        }
        let missing: Vec<String> = KINDS
            .iter()
            .zip(have)
            .filter(|(_, h)| !h)
            .map(|(prefix, _)| format!("{prefix}{board}.uf2"))
            .collect();
        warnings.push(format!(
            "app/firmware: the {board} has no {} (its table, A and B go together): it is not embedded",
            missing.join(" nor ")
        ));
    }
    (boards, warnings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_board_is_embedded_only_with_its_three_files() {
        let (boards, warnings) = choose([
            "notes.md",
            "import_images.py",
            "quad_pt_rev04b.uf2",
            "quad_a_rev04b.uf2",
            "quad_b_rev04b.uf2",
            // The rev05b without its loader A: skipped, and the build says why.
            "quad_pt_rev05b.uf2",
            "quad_b_rev05b.uf2",
            // Only a B: skipped too.
            "quad_b_rev05c.uf2",
        ]);
        assert_eq!(boards, ["rev04b"]);
        assert_eq!(
            warnings,
            [
                "app/firmware: the rev05b has no quad_a_rev05b.uf2 (its table, A and B go together): it is not embedded",
                "app/firmware: the rev05c has no quad_pt_rev05c.uf2 nor quad_a_rev05c.uf2 (its table, A and B go together): it is not embedded",
            ]
        );
    }

    #[test]
    fn the_0_2_images_and_odd_names_are_not_embedded() {
        let (boards, warnings) = choose([
            "quad_v1_rev05b.uf2",
            "quad_pt_rev05b.uf2",
            "quad_a_rev05b.uf2",
            "quad_b_rev05b.uf2",
            "quad_b_rev-x.uf2",
            "quad_b_.uf2",
            "quad_b_rev04b.bin",
        ]);
        assert_eq!(boards, ["rev05b"], "{warnings:?}");
        assert_eq!(warnings.len(), 3, "{warnings:?}");
        assert!(warnings[0].contains("quad_v1_rev05b.uf2 is a 0.2.x image"));
        assert!(warnings[1].contains("quad_b_rev-x.uf2: the name is not a board's"));
        assert!(warnings[2].contains("quad_b_.uf2: the name is not a board's"));
    }
}
