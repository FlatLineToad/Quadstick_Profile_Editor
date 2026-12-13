//! A new profile's cover when no image was chosen («Perfil nuevo» in Games): the cover of the Steam game its name names
//! (`games::store`), looked for first among the installed games and then on the Steam store, **over the network**. It is
//! the one network request of the app (`app/README.md`, «La red»).
//!
//! In three steps, like the controller's poll, so that the network is never waited for with the core's lock held:
//!
//! 1. [`Core::cover_search`], with the lock: refuses at once what creating would refuse first (unsaved changes), and looks
//!    among the installed games (local disk only);
//! 2. [`CoverSearch::run`], without the lock: if nothing was found there, the Steam store, for at most the deadline
//!    ([`STORE_DEADLINE`] unless [`Core::with_store_deadline`] says otherwise);
//! 3. [`Core::new_standalone_profile_with`], with the lock: creates the profile with what was found.
//!
//! Finding nothing is not an error: the profile is created without a cover, as before. Without [`Core::with_store_covers`]
//! (the tests, and any core the app did not give a client) the store is never asked: only the installed games are looked at.

use std::sync::{Arc, mpsc};
use std::thread;
use std::time::Duration;

use games::{CoverOrigin, Fetch, FoundCover, installed_cover};
use profiles::MAX_TITLE;

use crate::log::Level;
use crate::{Core, CoreError, NewProfileDetails};

/// The longest the store is waited for: the search and the image, with a slow network. The details dialog waits with it,
/// so it is short; a store that answers later is ignored (its thread ends on its own, at the client's timeouts).
pub const STORE_DEADLINE: Duration = Duration::from_secs(8);

/// Step 2 of the search ([`CoverSearch::run`]), taken out of the core with what it needs. `Send`: it runs on another
/// thread.
pub struct CoverSearch {
    title: String,
    found: Option<FoundCover>,
    store: Option<Arc<dyn Fetch>>,
    deadline: Duration,
}

impl CoverSearch {
    /// A search that finds nothing and asks nothing: an image was chosen, or the name would be refused anyway.
    fn nothing() -> Self {
        Self {
            title: String::new(),
            found: None,
            store: None,
            deadline: Duration::ZERO,
        }
    }

    /// The cover found among the installed games or, if none, the one on the Steam store; `None` if neither has a game of
    /// that name, there is no network, or the store does not answer within the deadline. **Without the core's lock.**
    pub fn run(self) -> Option<FoundCover> {
        if self.found.is_some() {
            return self.found;
        }
        let store = self.store?;
        let title = self.title;
        let (answer, wait) = mpsc::channel();
        thread::Builder::new()
            .name("store-cover".into())
            .spawn(move || {
                // Nobody may be listening any more (the deadline passed): then the answer is dropped.
                let _ = answer.send(games::store_cover(&*store, &title));
            })
            .ok()?;
        wait.recv_timeout(self.deadline).ok().flatten()
    }
}

impl Core {
    /// The client that asks the Steam store for a new profile's cover ([`games::WinHttp`] in the app). Without it the
    /// store is never asked.
    #[must_use]
    pub fn with_store_covers(mut self, client: Arc<dyn Fetch>) -> Self {
        self.store_covers = Some(client);
        self
    }

    /// How long [`CoverSearch::run`] waits for the store (by default, [`STORE_DEADLINE`]). For the tests.
    #[must_use]
    pub fn with_store_deadline(mut self, deadline: Duration) -> Self {
        self.store_deadline = deadline;
        self
    }

    /// Step 1 of creating a profile without a game: what [`Core::new_standalone_profile`] refuses before anything else
    /// (unsaved changes) is refused here too, so that nothing is looked for in vain; and, when no image was chosen and the
    /// name could be a profile's, the cover of the installed game with that name, from Steam's cache on this PC (local
    /// disk only). What it gives runs without the lock ([`CoverSearch::run`]).
    pub fn cover_search(&self, details: &NewProfileDetails) -> Result<CoverSearch, CoreError> {
        if self.has_changes() {
            return Err(CoreError::PendingChanges);
        }
        let title = details.name.trim();
        if details.cover.is_some() || title.is_empty() || title.chars().count() > MAX_TITLE {
            return Ok(CoverSearch::nothing());
        }
        Ok(CoverSearch {
            title: title.to_owned(),
            found: installed_cover(&self.installed_games(), title),
            store: self.store_covers.clone(),
            deadline: self.store_deadline,
        })
    }

    /// Step 3: creates a profile without a game with `details`, like [`Core::new_standalone_profile`], and with `found` as
    /// its own cover when no image was chosen. That cover is a bonus: if it cannot be written, the profile stays without
    /// it and the log says so.
    pub fn new_standalone_profile_with(
        &mut self,
        details: NewProfileDetails,
        found: Option<FoundCover>,
    ) -> Result<profiles::ProfileView, CoreError> {
        if self.has_changes() {
            return Err(CoreError::PendingChanges);
        }
        let disk = self.create_with_details(&details)?;
        if let Some(cover) = found.filter(|_| details.cover.is_none()) {
            self.adopt_found_cover(&disk.file, &cover);
        }
        self.open(disk)
    }

    /// Writes `cover` as the own cover of the profile `file` just created, or says in the log why not.
    fn adopt_found_cover(&mut self, file: &str, cover: &FoundCover) {
        let origin = match cover.origin {
            CoverOrigin::Installed => "installed",
            CoverOrigin::Store => "on the Steam store",
        };
        let written = match self.store_mut() {
            Ok(store) => store
                .set_cover_bytes(file, &cover.bytes, cover.kind)
                .map_err(|e| e.to_string()),
            Err(e) => Err(e.to_string()),
        };
        match written {
            Ok(()) => self.record(
                Level::Info,
                format!("{file}: its cover is that of the Steam game {} ({origin})", cover.appid),
            ),
            Err(e) => self.record(
                Level::Warn,
                format!("{file}: the cover of the Steam game {} could not be written, so it has none: {e}", cover.appid),
            ),
        }
    }
}
