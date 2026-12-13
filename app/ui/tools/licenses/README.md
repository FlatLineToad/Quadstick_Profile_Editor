# License texts that do not come from the libraries themselves

`tools/third-party-notices.mjs` uses them for the notices of “Credits and licenses”. Almost every library brings its license
text in its package, and that is where it comes from; these files cover the rest. **They are not edited**: they are literal copies.

| File | What it is | Where it comes from (2026-12-10) |
|---|---|---|
| `Apache-2.0.txt` | the text of the Apache 2.0 license, the same for all the libraries used under it: it goes once | `LICENSE-APACHE` of the `serde` 1.0.229 crate (it ends at “END OF TERMS AND CONDITIONS”; the appendix is a guide, not part of the terms) |
| `MPL-2.0.txt` | the text of the Mozilla Public License 2.0, likewise: it goes once | `LICENSE.txt` of the `option-ext` 0.2.0 crate. The `serialport` crate only brings the header of Exhibit A |
| `repository/ts-rs.txt` | MIT of `ts-rs`, which is published without the file | <https://raw.githubusercontent.com/Aleph-Alpha/ts-rs/main/LICENSE> |
| `repository/webview2-rs.txt` | MIT of `webview2-com` and `webview2-com-sys`, which are published without the file | <https://raw.githubusercontent.com/wravery/webview2-rs/main/LICENSE> |
| `repository/react-remove-scroll-bar.txt` | MIT of `react-remove-scroll-bar`, which is published without the file | <https://raw.githubusercontent.com/theKashey/react-remove-scroll-bar/master/LICENSE> |
| `repository/microsoft-webview2-sdk.txt` | the license of Microsoft's WebView2 SDK. `webview2-com-sys` 0.39.1 links its `WebView2LoaderStatic.lib` (version 1.0.3650.58, according to its `CHANGELOG.md`) into the `.exe`, and that license requires reproducing the notice with the binary | <https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3650.58/License> |

## What the firmware links (`firmware/`, 2026-12-11)

When the `.exe` carries the controller firmware images (`app/firmware/`, not in this copy), each one links these
libraries, which ask for their notice with the binary. `FIRMWARE.libraries` of the generator lists them, with the version
the images are built with: pico-sdk 2.1.1, with its TinyUSB 0.18.0, and Arm GNU Toolchain 14.2.Rel1, which brings newlib
4.4.0. They come from the linker map of B 0.3.3. libgcc asks for no notice (GCC Runtime Library Exception).

| File | What it is | Where it comes from (2026-12-11) |
|---|---|---|
| `firmware/pico-sdk.txt` | BSD-3-Clause of the pico-sdk | `LICENSE.TXT` of the pico-sdk 2.1.1 the firmware is built with |
| `firmware/tinyusb.txt` | MIT of TinyUSB | `LICENSE` of `lib/tinyusb` of that pico-sdk (TinyUSB 0.18.0) |
| `firmware/pico-printf.txt` | MIT of Marco Paland's printf, which the pico-sdk carries as `pico_printf` | the header of `src/rp2_common/pico_printf/printf.c` of the pico-sdk 2.1.1, without the comment marks or Doxygen's `author` and `license` tags |
| `firmware/newlib.txt` | `COPYING.NEWLIB`: newlib is a collection of code under several BSD-style licenses, and this file gathers them | <https://sourceware.org/git/?p=newlib-cygwin.git;a=blob_plain;f=COPYING.NEWLIB;hb=refs/tags/newlib-4.4.0> |

⚠️ **If the firmware changes pico-sdk or compiler**, these texts have to be brought up to date, and so do the versions of
`FIRMWARE.libraries` and `FIRMWARE.picoSdk`. The generator stops if an image says another pico-sdk than
`FIRMWARE.picoSdk`; it cannot check newlib's version.

## The app's libraries

The three repository `LICENSE` files are from the main branch: the version tags (`v12.0.1`, `v0.39.1`, `v2.3.8`)
gave 404. If a new version of those libraries already brings its file, the generator uses it and the one here is redundant.

If a new library does not bring its text, the generator stops and names it: the text is looked up in its repository, copied
here as it is and noted in this table and in `TEXT_FROM` of the generator.
