//! Dónde están los datos de terceros que estos tests necesitan.
//!
//! Los perfiles y el oráculo de `fixtures/` del repositorio original no se redistribuyen: no
//! están en este repositorio. Si se tienen, se leen de `QCM_TERCEROS` o, si no existe, de
//! `%LOCALAPPDATA%\quad-build\perfiles-terceros\` (dentro hay una carpeta `fixtures/`).
//! Los tests que los usan están marcados `#[ignore]`: `cargo test -p qcm-config -- --ignored`.
//! Ver `ORIGIN.md`.

use std::path::{Path, PathBuf};

pub fn terceros(path: impl AsRef<Path>) -> PathBuf {
    let raiz = std::env::var_os("QCM_TERCEROS")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("LOCALAPPDATA").map(|l| {
                PathBuf::from(l)
                    .join("quad-build")
                    .join("perfiles-terceros")
            })
        })
        .unwrap_or_else(|| PathBuf::from("perfiles-terceros"));
    raiz.join(path)
}
