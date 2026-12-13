//! Which numbers each edit may change ([`Editing::layout`], [`Layout::renumbered`], [`GridOp::reorders`]): the core
//! refuses an edit computed from a view older than the last edit that changed the numbers it names.

mod common;

use common::PROFILE;
use profiles::{Editing, GridOp, PrefScope, Renumbered};

const KEEPS: Renumbered = Renumbered {
    rows: false,
    modes: false,
};
const ROWS: Renumbered = Renumbered {
    rows: true,
    modes: false,
};

fn editing() -> Editing {
    Editing::new(PROFILE, None).unwrap()
}

/// What `edit` renumbers on [`PROFILE`] (mode 1: rows 2 to 8; mode 2: rows 9 to 12).
fn renumbers(edit: impl FnOnce(&mut Editing)) -> Renumbered {
    let mut e = editing();
    let before = e.layout();
    edit(&mut e);
    before.renumbered(&e.layout())
}

#[test]
fn edits_that_rewrite_rows_change_no_number() {
    assert_eq!(
        renumbers(|e| e.assign(1, "mp_center_puff", "B", None).unwrap()),
        KEEPS
    );
    assert_eq!(
        renumbers(|e| e.set_note_at(1, 5, "mp_center_puff", Some("note")).unwrap()),
        KEEPS
    );
    assert_eq!(
        renumbers(|e| e.move_row(1, 5, "mp_center_puff", "mp_right_puff").unwrap()),
        KEEPS
    );
    assert_eq!(renumbers(|e| e.rename_mode(2, "Menus").unwrap()), KEEPS);
    let set_cell = GridOp::SetCell {
        row: 12,
        col: 0,
        value: "X".into(),
    };
    assert!(!set_cell.reorders());
    assert_eq!(renumbers(|e| e.edit_sheet(&set_cell).unwrap()), KEEPS);
}

#[test]
fn rows_added_or_removed_change_the_row_numbers_only() {
    // A gesture mode 1 does not have yet gets a new row.
    assert_eq!(
        renumbers(|e| e.assign(1, "mp_right_sip", "X", None).unwrap()),
        ROWS
    );
    assert_eq!(
        renumbers(|e| {
            e.add_output(1, "mp_center_puff", "X", None).unwrap();
        }),
        ROWS
    );
    assert_eq!(
        renumbers(|e| e.remove_row(1, 5, "mp_center_puff").unwrap()),
        ROWS
    );
    let insert = GridOp::InsertRow { after: 4 };
    assert!(!insert.reorders());
    assert_eq!(renumbers(|e| e.edit_sheet(&insert).unwrap()), ROWS);
    let delete = GridOp::DeleteRows { rows: vec![6, 12] };
    assert_eq!(renumbers(|e| e.edit_sheet(&delete).unwrap()), ROWS);
}

#[test]
fn modes_added_at_the_end_keep_the_mode_numbers() {
    assert_eq!(
        renumbers(|e| {
            e.add_mode("Menus").unwrap();
        }),
        ROWS
    );
    assert_eq!(
        renumbers(|e| {
            e.duplicate_mode(1, "Copy").unwrap();
        }),
        ROWS
    );
}

#[test]
fn a_preferences_sheet_added_at_the_end_keeps_the_mode_numbers() {
    assert_eq!(
        renumbers(|e| e.set_pref("mouse_speed", 200, PrefScope::Game).unwrap()),
        ROWS
    );
}

#[test]
fn a_mode_removed_or_a_keyword_written_changes_every_number() {
    assert_eq!(renumbers(|e| e.remove_mode(1).unwrap()), Renumbered::ALL);
    assert_eq!(renumbers(|e| e.remove_mode(2).unwrap()), Renumbered::ALL);
    // Row 6 becomes the keyword of a new mode between the two.
    let keyword = GridOp::Paste {
        row: 6,
        col: 0,
        cells: vec![vec!["Profile Name".into(), String::new()]],
    };
    assert_eq!(
        renumbers(|e| e.edit_sheet(&keyword).unwrap()),
        Renumbered::ALL
    );
}

#[test]
fn only_moving_rows_reorders_them() {
    let moved = GridOp::MoveRows {
        rows: vec![5],
        before: 8,
    };
    assert!(moved.reorders());
    // The layout alone does not see it: the row count and the sheets are the same.
    assert_eq!(renumbers(|e| e.edit_sheet(&moved).unwrap()), KEEPS);
    let paste = GridOp::Paste {
        row: 5,
        col: 0,
        cells: vec![vec!["X".into()]],
    };
    assert!(!paste.reorders());
}
