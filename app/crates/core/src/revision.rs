//! Which state of the working copy each view shows ([`profiles::ProfileView::revision`]), and from which revision the rows
//! and the modes keep their numbers.
//!
//! The interface addresses a row by its number in the CSV and a mode by its order, as a view showed them; the
//! edit arrives later (a queue of edits, a double activation of the mouth pointer). If an edit in between added, removed
//! or moved rows or modes, the same number may now name another row or another mode, and the edit would land
//! somewhere the user never pointed at. So each edit that names a row or a mode carries the revision of the view it was
//! computed from, and the core refuses it ([`GridReason::Stale`]) if the numbers it names changed since.
//!
//! The revision grows with **any** change to the working copy, also those that are not edits: opening, closing or
//! discarding, undo and redo, the file changing on disk, the controller's preferences adopted. A change it does not see
//! as it happens it sees on the next view or the next check ([`Revisions::observe`]), comparing what the working copy
//! holds. Only what the core knows to renumber nothing (an edit that keeps the layout, a change of the preferences alone)
//! keeps the numbers valid: two quick edits of the same mode do not refuse each other.

use profiles::{GridReason, Renumbered};

use crate::state::OpenProfile;

/// What an edit names by its number.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Names {
    /// A mode, by its order (`assign`, `rename_mode`…).
    Mode,
    /// A row of the CSV (and the mode it is in, if it names one): `set_output_at`, a sheet edit…
    Row,
}

/// What the working copy held when the revision was last taken: another file, another profile text or other preferences
/// is another state.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Seen {
    file: String,
    profile: String,
    prefs: String,
}

impl Seen {
    fn of(open: Option<&OpenProfile>) -> Option<Self> {
        open.map(|o| Self {
            file: o.disk.file.clone(),
            profile: o.editing.profile_csv(),
            prefs: o.editing.prefs_csv(),
        })
    }

    /// What going from `self` to `now` renumbers, with no edit to say more: only the preferences changing renumbers
    /// nothing; anything else may renumber everything.
    fn renumbered(before: Option<&Self>, now: Option<&Self>) -> Renumbered {
        match (before, now) {
            (Some(b), Some(n)) if b.file == n.file && b.profile == n.profile => {
                Renumbered::default()
            }
            _ => Renumbered::ALL,
        }
    }
}

/// The revisions of the working copy (one counter for the whole run of the app, so a later view never has a lower one,
/// whatever profile it shows).
#[derive(Debug, Default)]
pub(crate) struct Revisions {
    /// The revision of the working copy as it is.
    current: u64,
    /// The revision from which the rows keep their numbers.
    rows_since: u64,
    /// The revision from which the modes keep their numbers.
    modes_since: u64,
    /// What the working copy held at `current` (`None`: no open profile).
    seen: Option<Seen>,
}

impl Revisions {
    /// The revision of the working copy as it is.
    pub(crate) fn current(&self) -> u64 {
        self.current
    }

    /// Takes note of a change made outside an edit, if there was one since the last look.
    pub(crate) fn observe(&mut self, open: Option<&OpenProfile>) {
        let now = Seen::of(open);
        let renumbered = Seen::renumbered(self.seen.as_ref(), now.as_ref());
        self.note(now, renumbered);
    }

    /// Takes note of an edit, which knows what it renumbered. An edit that changed nothing leaves the revision as it is.
    pub(crate) fn edited(&mut self, open: Option<&OpenProfile>, renumbered: Renumbered) {
        self.note(Seen::of(open), renumbered);
    }

    fn note(&mut self, now: Option<Seen>, renumbered: Renumbered) {
        if now == self.seen {
            return;
        }
        self.current += 1;
        if renumbered.rows {
            self.rows_since = self.current;
        }
        if renumbered.modes {
            self.modes_since = self.current;
        }
        self.seen = now;
    }

    /// Whether an edit computed from a view of revision `revision` can still name what it names: refused if the rows or
    /// modes it names changed their numbers since, or if it says it comes from a view this core never gave.
    pub(crate) fn check(&self, revision: u64, names: Names) -> Result<(), GridReason> {
        let since = match names {
            Names::Mode => self.modes_since,
            // A row number counts from the top of the file: a mode added or removed above it moves it too.
            Names::Row => self.rows_since.max(self.modes_since),
        };
        if revision < since || revision > self.current {
            return Err(GridReason::Stale);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(profile: &str, prefs: &str) -> Option<Seen> {
        Some(Seen {
            file: "a.csv".into(),
            profile: profile.into(),
            prefs: prefs.into(),
        })
    }

    #[test]
    fn an_edit_that_keeps_the_layout_keeps_every_number() {
        let mut r = Revisions::default();
        r.note(seen("p", "x"), Renumbered::ALL);
        let first = r.current();
        r.note(seen("p2", "x"), Renumbered::default());
        assert_eq!(r.current(), first + 1);
        assert_eq!(r.check(first, Names::Row), Ok(()));
        assert_eq!(r.check(first, Names::Mode), Ok(()));
    }

    #[test]
    fn rows_renumbered_refuse_row_edits_only() {
        let mut r = Revisions::default();
        r.note(seen("p", "x"), Renumbered::ALL);
        let first = r.current();
        let rows = Renumbered {
            rows: true,
            modes: false,
        };
        r.note(seen("p2", "x"), rows);
        assert_eq!(r.check(first, Names::Row), Err(GridReason::Stale));
        assert_eq!(r.check(first, Names::Mode), Ok(()));
        assert_eq!(r.check(r.current(), Names::Row), Ok(()));
    }

    #[test]
    fn modes_renumbered_refuse_both() {
        let mut r = Revisions::default();
        r.note(seen("p", "x"), Renumbered::ALL);
        let first = r.current();
        let modes = Renumbered {
            rows: false,
            modes: true,
        };
        r.note(seen("p2", "x"), modes);
        assert_eq!(r.check(first, Names::Row), Err(GridReason::Stale));
        assert_eq!(r.check(first, Names::Mode), Err(GridReason::Stale));
    }

    #[test]
    fn a_revision_never_given_is_refused() {
        let mut r = Revisions::default();
        r.note(seen("p", "x"), Renumbered::ALL);
        assert_eq!(
            r.check(r.current() + 1, Names::Mode),
            Err(GridReason::Stale)
        );
    }

    #[test]
    fn a_change_seen_from_outside_renumbers_unless_only_the_preferences_changed() {
        let (a, b) = (seen("p", "x"), seen("p", "y"));
        assert_eq!(
            Seen::renumbered(a.as_ref(), b.as_ref()),
            Renumbered::default()
        );
        assert_eq!(
            Seen::renumbered(a.as_ref(), seen("q", "x").as_ref()),
            Renumbered::ALL
        );
        assert_eq!(Seen::renumbered(a.as_ref(), None), Renumbered::ALL);
        let other_file = Some(Seen {
            file: "b.csv".into(),
            ..a.clone().unwrap()
        });
        assert_eq!(
            Seen::renumbered(a.as_ref(), other_file.as_ref()),
            Renumbered::ALL
        );
    }
}
