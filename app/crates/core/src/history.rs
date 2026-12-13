//! Undo and redo of the open profile's edits ([`crate::Core::undo`], [`crate::Core::redo`]).
//!
//! Each edit that changes the working copy (the profile and the controller's preferences) keeps the whole [`Editing`] as it
//! was before: undoing gives it back exactly, rows in their place and in their order, which re-adding a removed assignment
//! could not do (it would go at the end, with only some of its columns, and the profile would stay "changed").
//!
//! A step only applies to the working copy it left behind: if something that is not an edit changed it afterwards (the
//! controller's preferences adopted on connecting), the history no longer describes it and is forgotten instead of undoing
//! that change. Saving, discarding and opening forget it too: a step from before a save would bring back what was saved
//! as "the base" then, and the app would say there are no changes when there are.

use profiles::Editing;

/// How many steps are kept: the oldest is forgotten beyond this.
const LIMIT: usize = 100;

/// The working copy as text: what an edit changes, to know whether it changed something and whether a step still applies.
type Key = (String, String);

fn key(editing: &Editing) -> Key {
    (editing.profile_csv(), editing.prefs_csv())
}

#[derive(Debug)]
struct Step {
    /// The working copy to go back to.
    state: Editing,
    /// The working copy this step was left from: it only applies to that one.
    from: Key,
}

#[derive(Debug, Default)]
pub(crate) struct History {
    undo: Vec<Step>,
    redo: Vec<Step>,
}

impl History {
    /// Notes an edit: `before` is the working copy before it, `after` the one now. If it changed nothing, nothing is noted (the
    /// redo steps are kept); if it did, it can be undone and what had been undone can no longer be redone.
    pub(crate) fn record(&mut self, before: Editing, after: &Editing) {
        let from = key(after);
        if key(&before) == from {
            return;
        }
        self.redo.clear();
        self.undo.push(Step {
            state: before,
            from,
        });
        if self.undo.len() > LIMIT {
            self.undo.remove(0);
        }
    }

    /// Takes `editing` back one step. `false` (and nothing changes) if there is nothing to undo, or if the working copy is not
    /// the one the last edit left (then the history is forgotten).
    pub(crate) fn undo(&mut self, editing: &mut Editing) -> bool {
        Self::step(&mut self.undo, &mut self.redo, editing)
    }

    /// Takes `editing` forward again to what the last [`History::undo`] undid; the same rules.
    pub(crate) fn redo(&mut self, editing: &mut Editing) -> bool {
        Self::step(&mut self.redo, &mut self.undo, editing)
    }

    fn step(from: &mut Vec<Step>, to: &mut Vec<Step>, editing: &mut Editing) -> bool {
        let Some(step) = from.pop() else {
            return false;
        };
        let now = key(editing);
        if now != step.from {
            from.clear();
            to.clear();
            return false;
        }
        let from_key = key(&step.state);
        let left = std::mem::replace(editing, step.state);
        debug_assert_eq!(key(&left), now);
        to.push(Step {
            state: left,
            from: from_key,
        });
        true
    }

    /// Forgets every step (after saving, or when something that is not an edit changed what the working copy is based on).
    pub(crate) fn clear(&mut self) {
        self.undo.clear();
        self.redo.clear();
    }
}
