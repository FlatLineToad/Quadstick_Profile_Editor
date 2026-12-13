//! [`Fetch`] over WinHTTP, the HTTP client that comes with Windows: TLS, the certificates and the proxy are the system's,
//! so the app carries no HTTP or TLS library of its own (`deny.toml` keeps banning them).
//!
//! Each request opens and closes its own session: there are at most three per profile created. No cookies, no
//! authentication offered to the server, and redirects only to HTTPS (WinHTTP's default policy). Each phase (name
//! resolution, connecting, sending and each read) waits at most [`TIMEOUT_MS`]; the whole search also has a deadline,
//! set by whoever calls it (`app-core`).

use std::ffi::c_void;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Networking::WinHttp::{
    INTERNET_DEFAULT_HTTPS_PORT, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
    WINHTTP_DISABLE_AUTHENTICATION, WINHTTP_DISABLE_COOKIES, WINHTTP_FLAG_SECURE,
    WINHTTP_OPTION_DISABLE_FEATURE, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
    WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetOption,
    WinHttpSetTimeouts,
};

use crate::store::Fetch;

/// The client's name in the requests: the app's generic one, with nothing of the user or of the PC.
const AGENT: &str = "configurator";

/// How long each phase of a request waits, in milliseconds.
pub const TIMEOUT_MS: i32 = 4_000;

/// The real HTTPS client, over WinHTTP.
#[derive(Debug, Clone, Copy, Default)]
pub struct WinHttp;

/// A WinHTTP handle, closed when it goes out of scope (the request before its connection, and that before its session:
/// the reverse of the order they are declared in).
struct Handle(*mut c_void);

impl Drop for Handle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: a handle WinHTTP gave and that nothing else closes.
            unsafe {
                WinHttpCloseHandle(self.0);
            }
        }
    }
}

/// `text` as a null-terminated UTF-16 string, for the `PCWSTR` arguments.
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

impl Fetch for WinHttp {
    fn get(&self, host: &str, path: &str, cap: u64) -> Option<Vec<u8>> {
        let agent = wide(AGENT);
        let host = wide(host);
        let path = wide(path);
        let verb = wide("GET");
        // SAFETY: every pointer passed is either null where WinHTTP allows it, or points at a live buffer of this frame
        // (the UTF-16 strings above, `status`, `size`, `read`, `chunk`) of the length given; the handles are WinHTTP's
        // and are closed once, by `Handle`.
        unsafe {
            let session = Handle(WinHttpOpen(
                agent.as_ptr(),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                null(),
                null(),
                0,
            ));
            if session.0.is_null()
                || WinHttpSetTimeouts(session.0, TIMEOUT_MS, TIMEOUT_MS, TIMEOUT_MS, TIMEOUT_MS)
                    == 0
            {
                return None;
            }
            let connection = Handle(WinHttpConnect(
                session.0,
                host.as_ptr(),
                INTERNET_DEFAULT_HTTPS_PORT,
                0,
            ));
            if connection.0.is_null() {
                return None;
            }
            let request = Handle(WinHttpOpenRequest(
                connection.0,
                verb.as_ptr(),
                path.as_ptr(),
                null(),
                null(),
                null(),
                WINHTTP_FLAG_SECURE,
            ));
            if request.0.is_null() {
                return None;
            }
            let features: u32 = WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
            if WinHttpSetOption(
                request.0,
                WINHTTP_OPTION_DISABLE_FEATURE,
                (&raw const features).cast(),
                size_of::<u32>() as u32,
            ) == 0
            {
                return None;
            }
            if WinHttpSendRequest(request.0, null(), 0, null(), 0, 0, 0) == 0
                || WinHttpReceiveResponse(request.0, null_mut()) == 0
            {
                return None;
            }
            let mut status: u32 = 0;
            let mut size = size_of::<u32>() as u32;
            if WinHttpQueryHeaders(
                request.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                (&raw mut status).cast(),
                &raw mut size,
                null_mut(),
            ) == 0
                || status != 200
            {
                return None;
            }
            let mut body = Vec::new();
            let mut chunk = vec![0u8; 16 * 1024];
            loop {
                let mut read: u32 = 0;
                if WinHttpReadData(
                    request.0,
                    chunk.as_mut_ptr().cast(),
                    chunk.len() as u32,
                    &raw mut read,
                ) == 0
                {
                    return None;
                }
                if read == 0 {
                    return Some(body);
                }
                body.extend_from_slice(&chunk[..read as usize]);
                if body.len() as u64 > cap {
                    return None;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{CoverOrigin, store_cover};

    /// Against the real Steam store, over the network: run by hand with `cargo test -p games -- --ignored`.
    #[test]
    #[ignore = "uses the network"]
    fn the_real_store_gives_the_cover_of_hades() {
        let found = store_cover(&WinHttp, "Hades").expect("a cover for Hades");
        assert_eq!(found.appid, 1_145_360);
        assert_eq!(found.origin, CoverOrigin::Store);
        assert!(found.bytes.len() > 10_000, "{found:?}");
    }

    #[test]
    #[ignore = "uses the network"]
    fn a_title_no_game_has_gives_nothing() {
        assert_eq!(store_cover(&WinHttp, "zzqqxx nothing at all"), None);
    }
}
