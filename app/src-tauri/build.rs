use std::path::Path;

#[path = "firmware_files.rs"]
mod firmware_files;

fn main() {
    // Tauri embeds the interface at build time: without `ui/dist/index.html` it fails with an unclear error.
    let index = Path::new("../ui/dist/index.html");
    if !index.is_file() {
        panic!(
            "\n\napp/ui/dist/index.html is missing: the interface has not been built.\n\
             This crate (configurator) embeds the interface at build time. Build it first, from app/:\n\
             \n    npm --prefix ui run build\n\n\
             To work only on the Rust side, a placeholder index.html in app/ui/dist/ is enough \
             (see src-tauri/README.md).\n\n"
        );
    }
    embed_firmware();
    tauri_build::build();
}

/// The firmware images the app carries (`app/firmware/LEEME.md`): for each board, its partition table
/// (`quad_pt_<board>.uf2`), its loader A (`quad_a_<board>.uf2`) and its firmware B (`quad_b_<board>.uf2`) go into the
/// `.exe` (`$OUT_DIR/firmware_images.rs`, read by `main.rs`). A board missing any of the three is skipped with a build
/// warning ([`firmware_files::choose`]), and so is a 0.2.x image (`quad_v1_<board>.uf2`). Without the folder the app
/// carries nothing and offers only "from a file". The images are checked when the app starts
/// (`app_core::FirmwareImages::check`), not here.
fn embed_firmware() {
    let dir = Path::new("../firmware");
    println!("cargo:rerun-if-changed=../firmware");
    let names: Vec<String> = std::fs::read_dir(dir)
        .map(|d| {
            d.filter_map(Result::ok)
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    let (boards, warnings) = firmware_files::choose(names.iter().map(String::as_str));
    for w in warnings {
        println!("cargo:warning={w}");
    }
    let abs = |p: &Path| {
        std::fs::canonicalize(p)
            .unwrap_or_else(|e| panic!("{}: {e}", p.display()))
            .display()
            .to_string()
    };
    let mut code = String::from(
        "/// The firmware images embedded from `app/firmware/` by `build.rs`, one board each (`Embedded`, in `main.rs`).
         pub const EMBEDDED: &[Embedded] = &[
",
    );
    for board in boards {
        let [table, loader, image] =
            firmware_files::KINDS.map(|prefix| abs(&dir.join(format!("{prefix}{board}.uf2"))));
        code.push_str(&format!(
            "    Embedded {{ board: {board:?}, table: include_bytes!({table:?}), loader: include_bytes!({loader:?}), image: include_bytes!({image:?}) }},
"
        ));
    }
    code.push_str(
        "];
",
    );
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("cargo sets OUT_DIR"));
    std::fs::write(out.join("firmware_images.rs"), code).expect("writing firmware_images.rs");
}
