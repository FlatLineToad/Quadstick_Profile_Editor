//! Simulator semantics that the conformance cases do not cover (PROTOCOL.md §9, last
//! sentence): staged state, atomic `commit`, DTR, bench firmware, telemetry, error precedence
//! (§4), limits (§6) and names.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use protocol::{
    ControllerFile, Hello, Incoming, MAX_CHUNK, ReadChunk, StagedStatus, crc_to_hex, crc32, decode,
};
use serde_json::{Map, Value, json};
use simulator::{SimConfig, Simulator, Staged};

// ---------------------------------------------------------------------------- helpers

fn sim() -> Simulator {
    Simulator::new(SimConfig::default())
}

/// A controller with the firmware prior to slots: a single profile, no `slots` in `hello` or in `status`.
fn no_slots() -> Simulator {
    Simulator::new(SimConfig {
        slots: false,
        ..SimConfig::default()
    })
}

fn object(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        other => panic!("not an object: {other}"),
    }
}

/// Sends the text as is and returns the responses (without events) already read.
fn raw(s: &mut Simulator, text: &str) -> Vec<Map<String, Value>> {
    s.handle(text)
        .iter()
        .map(|l| {
            assert!(l.ends_with('\n'), "{l:?}");
            object(serde_json::from_str(l).unwrap_or_else(|e| panic!("{l:?}: {e}")))
        })
        .filter(|m| !m.contains_key("ev"))
        .collect()
}

/// Sends a request (with `id` 1 if it carries none) and waits for exactly one response.
fn request(s: &mut Simulator, mut v: Value) -> Map<String, Value> {
    if let Some(o) = v.as_object_mut() {
        o.entry("id").or_insert(json!(1));
    }
    let mut r = raw(s, &format!("{v}\n"));
    assert_eq!(r.len(), 1, "one reply per request: {r:?}");
    r.pop().unwrap()
}

fn is_ok(m: &Map<String, Value>) -> bool {
    m["ok"] == json!(true)
}

fn code(m: &Map<String, Value>) -> &str {
    assert_eq!(m["ok"], json!(false), "an error was expected: {m:?}");
    assert!(m["msg"].is_string(), "the error carries `msg`: {m:?}");
    m["err"].as_str().unwrap()
}

fn b64(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

fn crc_of(bytes: &[u8]) -> String {
    crc_to_hex(crc32(bytes))
}

fn begin(s: &mut Simulator, name: &str, bytes: &[u8]) -> Map<String, Value> {
    request(
        s,
        json!({"cmd":"stage_begin","name":name,"size":bytes.len(),"crc":crc_of(bytes)}),
    )
}

/// `stage_begin` + `stage_data` in chunks of 512 + `stage_end`, all successful.
fn write(s: &mut Simulator, name: &str, bytes: &[u8]) {
    let r = begin(s, name, bytes);
    assert!(is_ok(&r), "stage_begin {name}: {r:?}");
    for (i, chunk) in bytes.chunks(MAX_CHUNK).enumerate() {
        let r = request(
            s,
            json!({"cmd":"stage_data","name":name,"off":i * MAX_CHUNK,"data":b64(chunk)}),
        );
        assert!(is_ok(&r), "stage_data {name}: {r:?}");
    }
    let r = request(s, json!({"cmd":"stage_end","name":name}));
    assert!(is_ok(&r), "stage_end {name}: {r:?}");
}

fn save(s: &mut Simulator, name: &str, bytes: &[u8]) {
    write(s, name, bytes);
    let r = request(s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "commit: {r:?}");
}

fn status(s: &mut Simulator) -> Map<String, Value> {
    let r = request(s, json!({"cmd":"status"}));
    assert!(is_ok(&r), "{r:?}");
    r
}

fn ls(s: &mut Simulator) -> Vec<(String, u64)> {
    let r = request(s, json!({"cmd":"ls"}));
    assert!(is_ok(&r), "{r:?}");
    r["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| {
            (
                f["name"].as_str().unwrap().to_owned(),
                f["size"].as_u64().unwrap(),
            )
        })
        .collect()
}

fn stream(s: &mut Simulator, on: bool) {
    let r = request(s, json!({"cmd":"stream","on":on}));
    assert!(is_ok(&r), "{r:?}");
}

const PREFS: &[u8] = b"QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\n\
Preference,Value,Units,Description,\nsip_puff_threshold,40,,\nsip_puff_threshold_soft,8,,\n";

const PREFS_HIGH: &[u8] = b"QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\n\
Preference,Value,Units,Description,\nsip_puff_threshold,60,,\nsip_puff_threshold_soft,20,,\n";

const PROFILE: &[u8] = b"QuadStick Configuration,Version 1.5,,game.csv\n\
Profile Name,,Left Joystick,,,,,,,,Comments\ngame.csv,,,,,,,,,,\n\
Xbox Outputs,Function,usb,,,,,,,,\n\
A,normal,mp_left_puff,,,,,,,,\n\
B,normal,mp_left_sip,,,,,,,,\n\
X,normal,mp_left_puff_soft,,,,,,,,\n\
right_trigger,normal,mp_center_puff,,,,,,,,\n\
left_trigger,normal,mp_center_sip_soft,,,,,,,,\n\
left_joy_right,normal,mp_center_puff_soft,,,,,,,,\n\
dpad_NE,normal,mp_left_center_sip,,,,,,,,\n\
guide,macro,mp_left_sip_soft,,,,,,,,\n\
Y,normal,left,,,,,,,,\n";

// ------------------------------------------------------------- staged and commit

#[test]
fn staged_active_and_revert() {
    let mut s = sim();
    let before = s.flash().clone();
    write(&mut s, "prefs.csv", PREFS);

    let st = status(&mut s);
    assert_eq!(st["staged"], json!(["prefs.csv"]));
    assert_eq!(st["removed"], json!([]));
    assert_eq!(st["profile"], Value::Null);
    assert_eq!(st["mode"], json!(1));
    assert_eq!(
        s.staged(),
        Staged {
            written: vec!["prefs.csv".into()],
            deleted: vec![],
        }
    );
    assert_eq!(
        *s.flash(),
        before,
        "what is staged does not touch the flash"
    );
    assert!(ls(&mut s).is_empty(), "`ls` does not see what is staged");
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"prefs.csv","off":0,"len":10}),
    );
    assert_eq!(code(&r), "nofile", "nor does `read`");

    let r = request(&mut s, json!({"cmd":"revert"}));
    assert!(is_ok(&r));
    let st = status(&mut s);
    assert_eq!(st["staged"], json!([]));
    assert_eq!(s.staged(), Staged::default());
    assert_eq!(*s.flash(), before);
}

#[test]
fn commit_is_all_or_nothing() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "game.csv", PROFILE);
    let before = s.flash().clone();
    let staged = s.staged();
    assert_eq!(staged.written, ["game.csv"]);

    s.fail_next_commit();
    let r = request(&mut s, json!({"cmd":"commit","id":9}));
    assert_eq!(code(&r), "busy");
    assert_eq!(r["id"], json!(9));
    assert_eq!(*s.flash(), before, "the flash stays as it was");
    assert_eq!(s.staged(), staged, "and what is staged stays where it was");
    assert_eq!(status(&mut s)["profile"], json!("game.csv"));

    // The failure is one-shot: it can be retried.
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert_eq!(s.flash().len(), 2);
    assert_eq!(s.flash()["game.csv"], PROFILE);
    assert_eq!(s.staged(), Staged::default());
    let files = ControllerFile::list_from(&r).unwrap();
    assert_eq!(files.len(), 2);
    assert_eq!(files[0].name, "game.csv");
    assert_eq!(files[0].crc, crc32(PROFILE));
}

// A controller that answers `ok` to `commit` without having saved anything. It is not a protocol fault
// (§3 does not foresee it): it serves to test that the app does not consider saved what the controller did not save.
#[test]
fn a_faked_commit_replies_ok_without_saving_or_touching_what_is_staged() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "game.csv", PROFILE);
    let before = s.flash().clone();
    let staged = s.staged();

    s.fake_next_commit();
    let r = request(&mut s, json!({"cmd":"commit","id":9}));
    assert!(is_ok(&r), "{r:?}");
    assert_eq!(r["id"], json!(9));
    // The list it brings is the one from BEFORE: `game.csv` is not there.
    let files = ControllerFile::list_from(&r).unwrap();
    assert_eq!(files.len(), 1, "{files:?}");
    assert_eq!(files[0].name, "prefs.csv");
    assert_eq!(*s.flash(), before, "the flash stays as it was");
    assert_eq!(s.staged(), staged, "and what is staged stays where it was");

    // It is one-shot: the next `commit` really saves.
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert_eq!(s.flash().len(), 2);
    assert_eq!(s.flash()["game.csv"], PROFILE);
    assert_eq!(s.staged(), Staged::default());
}

#[test]
fn a_faked_commit_is_not_used_up_by_a_commit_with_nothing_to_write() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    s.fake_next_commit();
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    // ...and it stays pending for the first one that does write.
    write(&mut s, "game.csv", PROFILE);
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert!(
        !s.flash().contains_key("game.csv"),
        "it faked it: it did not save"
    );
    assert_eq!(s.staged().written, ["game.csv"]);
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert!(s.flash().contains_key("game.csv"));
}

#[test]
fn a_commit_with_nothing_staged_neither_writes_nor_gives_busy() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    // The requested failure is not consumed by a `commit` that writes nothing (§3, `commit`).
    s.fail_next_commit();
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert_eq!(r["files"][0]["name"], json!("prefs.csv"));
    // ...and it stays pending for the first one that does write.
    write(&mut s, "game.csv", PROFILE);
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert_eq!(code(&r), "busy");
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r));
}

#[test]
fn commit_deletes_what_was_removed_and_replaces_what_was_written() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "game.csv", PROFILE);
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"game.csv"}));
    assert!(is_ok(&r));
    write(&mut s, "prefs.csv", PREFS_HIGH);
    assert_eq!(s.staged().deleted, ["game.csv"]);
    assert_eq!(s.staged().written, ["prefs.csv"]);
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r));
    assert_eq!(r["files"].as_array().unwrap().len(), 1);
    assert_eq!(s.flash().keys().collect::<Vec<_>>(), ["prefs.csv"]);
    assert_eq!(s.flash()["prefs.csv"], PREFS_HIGH);
}

#[test]
fn commit_discards_the_file_in_progress() {
    let mut s = sim();
    let r = begin(&mut s, "prefs.csv", PREFS);
    assert!(is_ok(&r));
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r));
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"prefs.csv","off":0,"data":b64(PREFS)}),
    );
    assert_eq!(code(&r), "nofile");
}

#[test]
fn a_commit_with_busy_changes_nothing_not_even_the_file_in_progress() {
    // `busy` leaves the flash, what is staged and the half-written file intact (PROTOCOL.md §3,
    // `commit`): the app can retry the `commit` without resending the chunks.
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "game.csv", PROFILE); // what is staged that `commit` would try to save
    let half = PREFS_HIGH.len() / 2;
    let r = begin(&mut s, "prefs.csv", PREFS_HIGH);
    assert!(is_ok(&r), "{r:?}");
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"prefs.csv","off":0,"data":b64(&PREFS_HIGH[..half])}),
    );
    assert!(is_ok(&r), "{r:?}");

    s.fail_next_commit();
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert_eq!(code(&r), "busy");

    // What is staged and the flash stay where they were...
    assert_eq!(s.staged().written, ["game.csv"]);
    assert_eq!(s.flash().keys().collect::<Vec<_>>(), ["prefs.csv"]);
    assert_eq!(s.flash()["prefs.csv"], PREFS);
    // ...and the file in progress too: it continues where it was, without resending the beginning.
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"prefs.csv","off":half,"data":b64(&PREFS_HIGH[half..])}),
    );
    assert!(is_ok(&r), "{r:?}");
    let r = request(&mut s, json!({"cmd":"stage_end","name":"prefs.csv"}));
    assert!(is_ok(&r), "{r:?}");
    assert_eq!(s.staged().written, ["game.csv", "prefs.csv"]);
    // And the retry saves both.
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert_eq!(s.flash()["prefs.csv"], PREFS_HIGH);
    assert_eq!(s.flash()["game.csv"], PROFILE);
}

#[test]
fn a_commit_that_saves_discards_the_file_in_progress() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "game.csv", PROFILE);
    let r = begin(&mut s, "prefs.csv", PREFS_HIGH);
    assert!(is_ok(&r), "{r:?}");
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"prefs.csv","off":0,"data":b64(PREFS_HIGH)}),
    );
    assert!(is_ok(&r), "{r:?}");
    // A `commit` that saves what is staged also discards what was half-written.
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert_eq!(
        s.flash()["prefs.csv"],
        PREFS,
        "what is half done is not saved"
    );
    assert_eq!(s.flash()["game.csv"], PROFILE);
    let r = request(&mut s, json!({"cmd":"stage_end","name":"prefs.csv"}));
    assert_eq!(code(&r), "nofile");
}

#[test]
fn unplugging_drops_what_is_staged() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    let flash = s.flash().clone();
    write(&mut s, "game.csv", PROFILE);
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"prefs.csv"}));
    assert!(is_ok(&r));
    // And a half-written file.
    let r = begin(&mut s, "prefs.csv", b"abc");
    assert!(is_ok(&r), "{r:?}");
    stream(&mut s, true);
    assert!(!s.tick(50).is_empty());

    s.unplug();
    // Plugged in again so it can be queried (when unplugged it does not answer).
    s.plug_in();

    assert_eq!(s.staged(), Staged::default());
    assert_eq!(*s.flash(), flash, "the flash is not lost");
    let st = status(&mut s);
    assert_eq!(st["staged"], json!([]));
    assert_eq!(st["removed"], json!([]));
    assert_eq!(st["profile"], Value::Null);
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"prefs.csv","off":0,"data":b64(b"abc")}),
    );
    assert_eq!(code(&r), "nofile", "the file in progress is lost too");
    assert!(s.tick(500).is_empty(), "and the telemetry is off");
}

#[test]
fn dtr_each_edge_is_revert_and_stream_off() {
    // Rising edge (opening the port).
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "game.csv", PROFILE);
    stream(&mut s, true);
    s.dtr(true);
    assert_eq!(s.staged(), Staged::default());
    assert!(s.tick(100).is_empty(), "stream off");
    assert_eq!(s.flash().len(), 1);

    // Without an edge (DTR was already active) nothing happens.
    write(&mut s, "game.csv", PROFILE);
    stream(&mut s, true);
    s.dtr(true);
    assert_eq!(s.staged().written, ["game.csv"]);
    assert!(!s.tick(200).is_empty());

    // Falling edge (closing the port).
    let r = begin(&mut s, "prefs.csv", b"abc");
    assert!(is_ok(&r), "{r:?}");
    s.dtr(false);
    assert_eq!(s.staged(), Staged::default());
    assert!(s.tick(300).is_empty());
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"prefs.csv","off":0,"data":b64(b"abc")}),
    );
    assert_eq!(code(&r), "nofile");

    // And lowering a DTR that was already low is not an edge either.
    write(&mut s, "game.csv", PROFILE);
    s.dtr(false);
    assert_eq!(s.staged().written, ["game.csv"]);
}

// --------------------------------------------------------------- plugged and unplugged

#[test]
fn a_new_controller_is_plugged_in() {
    assert!(sim().plugged_in());
}

#[test]
fn unplugged_it_neither_answers_nor_emits_telemetry() {
    let mut s = sim();
    stream(&mut s, true);
    assert!(!s.tick(50).is_empty());

    s.unplug();

    assert!(!s.plugged_in());
    assert!(
        s.handle(
            "{\"id\":1,\"cmd\":\"hello\"}
"
        )
        .is_empty(),
        "a controller without power does not reply"
    );
    assert!(
        s.handle(
            "this is not JSON
"
        )
        .is_empty(),
        "not even with an invalid line"
    );
    assert!(s.tick(1000).is_empty());
}

#[test]
fn unplugged_it_does_not_answer_even_in_bench_mode() {
    let mut s = Simulator::new(SimConfig {
        legacy: true,
        ..SimConfig::default()
    });
    assert!(
        !s.handle(
            "{\"cmd\":\"ping\"}
"
        )
        .is_empty()
    );
    s.unplug();
    assert!(
        s.handle(
            "{\"cmd\":\"ping\"}
"
        )
        .is_empty()
    );
}

#[test]
fn plugging_in_leaves_only_the_flash() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    let flash = s.flash().clone();
    write(&mut s, "game.csv", PROFILE);

    s.unplug();
    s.plug_in();

    assert!(s.plugged_in());
    assert_eq!(*s.flash(), flash, "the flash is kept");
    assert_eq!(
        s.staged(),
        Staged::default(),
        "what was staged was lost on unplugging"
    );
    // It answers again, and there is no telemetry until the app asks for it.
    let st = status(&mut s);
    assert_eq!(st["profile"], Value::Null);
    assert!(s.tick(500).is_empty(), "stream is still off");
    stream(&mut s, true);
    assert!(!s.tick(600).is_empty());
}

#[test]
fn after_a_power_cut_the_profile_starts_again_from_zero() {
    // The controller boots again when power returns: the toggles, the active mode and the mouse movement not collected
    // yet do not survive, even with the same profile in the flash.
    let profile = b"QuadStick Configuration,Version 1.5,,m.csv\nProfile Name\nm.csv\n\
Xbox Outputs,Function,usb\nA,toggle,mp_left_puff\nincrement_mode,normal,mp_center_puff\n\
mouse_right,normal,mp_left_puff_soft\nkb_a,normal,mp_left_puff_soft\n\n\
Profile Name,,Two\nm.csv\nXbox Outputs,Function,usb\nB,normal,constant\n";
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "m.csv", profile);
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x1000, "toggle on");
    s.set_pressure(1, 0.3); // soft: the mouse to the right and the `a` key
    let _ = s.tick(30);
    assert_eq!(s.hid().pressed_keys, 1);

    s.unplug();
    assert_eq!(
        s.hid(),
        simulator::Hid::default(),
        "without power, nothing pressed"
    );
    s.plug_in();
    stream(&mut s, true);
    s.set_pressure(1, 0.0);
    assert_eq!(
        telemetry(&s.tick(40)[0]).pad.buttons,
        0,
        "the toggle starts off"
    );
    assert_eq!(
        s.take_mouse(),
        simulator::MouseMotion::default(),
        "the movement not collected is lost"
    );

    // In mode 2, a power cut goes back to mode 1.
    s.set_pressure(2, 1.0);
    assert_eq!(telemetry(&s.tick(50)[0]).pad.buttons, 0x2000, "mode 2");
    s.unplug();
    s.plug_in();
    stream(&mut s, true);
    s.set_pressure(2, 0.0);
    assert_eq!(telemetry(&s.tick(60)[0]).pad.buttons, 0, "mode 1");
}

#[test]
fn plugging_in_a_plugged_in_controller_touches_nothing() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "game.csv", PROFILE);
    s.plug_in();
    assert!(s.plugged_in());
    assert_eq!(s.staged().written, ["game.csv"]);
}

// ------------------------------------------------------------------ bench firmware

#[test]
fn legacy_replies_like_the_bench() {
    let mut s = Simulator::new(SimConfig {
        legacy: true,
        ..SimConfig::default()
    });
    // Exact text, without `id` and with numeric `ok` (§8).
    let l = s.handle("{\"id\":1,\"cmd\":\"hello\"}\n");
    assert_eq!(l.len(), 1);
    assert_eq!(
        serde_json::from_str::<Value>(&l[0]).unwrap(),
        json!({"ok":0,"err":"cmd"})
    );
    assert!(l[0].ends_with('\n'));
    let l = s.handle("{\"cmd\":\"ping\"}\n");
    assert_eq!(
        serde_json::from_str::<Value>(&l[0]).unwrap(),
        json!({"ok":1,"pong":1})
    );
    // With `id` it is also the bench ping, and it still does not return it.
    let l = s.handle("{\"id\":4,\"cmd\":\"ping\"}\n");
    assert_eq!(
        serde_json::from_str::<Value>(&l[0]).unwrap(),
        json!({"ok":1,"pong":1})
    );
    // It does not speak v1: any other command is `cmd`.
    for command in [
        "ls",
        "status",
        "commit",
        "revert",
        "stream",
        "zero",
        "stage_end",
        "nothing",
    ] {
        let l = s.handle(&format!("{{\"id\":2,\"cmd\":\"{command}\",\"on\":true}}\n"));
        assert_eq!(l.len(), 1, "{command}");
        assert_eq!(
            serde_json::from_str::<Value>(&l[0]).unwrap(),
            json!({"ok":0,"err":"cmd"}),
            "{command}"
        );
    }
    // Without `cmd` too; what does not start with `{` is `json` (§8).
    let l = s.handle("{\"id\":3}\n");
    assert_eq!(l, ["{\"ok\":0,\"err\":\"cmd\"}\n"]);
    let l = s.handle("hello\n");
    assert_eq!(l, ["{\"ok\":0,\"err\":\"json\"}\n"]);
    // No v1 telemetry.
    assert!(s.tick(1000).is_empty());
    // The app's codec recognises it as a response without `id`.
    let l = s.handle("{\"id\":1,\"cmd\":\"hello\"}\n");
    match decode(&l[0]).unwrap() {
        Incoming::Reply { id, result } => {
            assert_eq!(id, None);
            assert_eq!(result.unwrap_err().code, "cmd");
        }
        other => panic!("{other:?}"),
    }
    let l = s.handle("{\"cmd\":\"ping\"}\n");
    match decode(&l[0]).unwrap() {
        Incoming::Reply { id, result } => {
            assert_eq!(id, None);
            assert_eq!(result.unwrap()["pong"], json!(1));
        }
        other => panic!("{other:?}"),
    }
}

// ------------------------------------------------------------------------ telemetry

fn telemetry(line: &str) -> protocol::Telemetry {
    match decode(line).unwrap() {
        Incoming::Telemetry(t) => t,
        other => panic!("{other:?}"),
    }
}

/// A controller with `prefs.csv` and `game.csv` saved and telemetry on.
fn controller_with_profile() -> Simulator {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "game.csv", PROFILE);
    stream(&mut s, true);
    s
}

#[test]
fn level_by_threshold() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS); // soft 8 %, hard 40 % of 2.0 kPa
    stream(&mut s, true);
    s.set_pressure(1, 1.0); // 50 %
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!(t.lvl[0], 2);
    assert_eq!(t.kpa[0], 1.0);
    assert_eq!(t.pct[0], 50.0);
    s.set_pressure(1, 0.3); // 15 %
    let t = telemetry(&s.tick(20)[0]);
    assert_eq!(t.lvl[0], 1);
    assert_eq!(t.pct[0], 15.0);
    s.set_pressure(1, 0.1); // 5 %
    assert_eq!(telemetry(&s.tick(30)[0]).lvl[0], 0);
}

#[test]
fn level_with_sign_and_without_prefs() {
    // Without `prefs.csv` the factory ones apply (8 and 40 %). Sip is negative.
    let mut s = sim();
    stream(&mut s, true);
    s.set_pressure(1, -1.0);
    s.set_pressure(2, -0.3);
    s.set_pressure(3, 5.0); // not mounted: sends 0
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!(t.lvl, [-2, -1, 0, 0]);
    assert_eq!(t.kpa, [-1.0, -0.3, 0.0, 0.0]);
    assert_eq!(t.pct, [-50.0, -15.0, 0.0, 0.0]);
    assert_eq!(t.joy, [0.0, 0.0]);
    assert_eq!(t.lip, 0.0);
    assert_eq!(t.mode, 1);
}

#[test]
fn the_level_uses_the_thresholds_of_what_is_active() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    stream(&mut s, true);
    s.set_pressure(1, 0.5); // 25 %: hard? no (40); soft yes (8)
    assert_eq!(telemetry(&s.tick(10)[0]).lvl[0], 1);
    // Staged: the new thresholds take effect at once (20 % / 60 %)...
    write(&mut s, "prefs.csv", PREFS_HIGH);
    assert_eq!(telemetry(&s.tick(20)[0]).lvl[0], 1);
    s.set_pressure(1, 0.3); // 15 %: no longer reaches the soft one
    assert_eq!(telemetry(&s.tick(30)[0]).lvl[0], 0);
    // ...and `revert` goes back to the saved ones.
    let _ = request(&mut s, json!({"cmd":"revert"}));
    stream(&mut s, true);
    assert_eq!(telemetry(&s.tick(40)[0]).lvl[0], 1);
}

#[test]
fn the_sip_and_puff_thresholds_are_replaced_if_they_are_not_zero() {
    let prefs = b"QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\n\
Preference,Value,Units,Description,\npuff_threshold,0,,\npuff_threshold_soft,30,,\n\
sip_puff_threshold,40,,\nsip_puff_threshold_soft,8,,\nsip_threshold,10,,\nsip_threshold_soft,0,,\n";
    let mut s = sim();
    save(&mut s, "prefs.csv", prefs);
    stream(&mut s, true);
    // Puff: soft 30 % (own), hard 40 % (common).
    s.set_pressure(1, 0.5); // 25 %
    s.set_pressure(2, 0.7); // 35 %
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!(t.lvl[..2], [0, 1]);
    // Sip: soft 8 % (common), hard 10 % (own).
    s.set_pressure(1, -0.1); // 5 %
    s.set_pressure(2, -0.17); // 8.5 %
    let t = telemetry(&s.tick(20)[0]);
    assert_eq!(t.lvl[..2], [0, -1]);
    s.set_pressure(1, -0.21); // 10.5 %
    let t = telemetry(&s.tick(30)[0]);
    assert_eq!(t.lvl[0], -2);
}

#[test]
fn a_missing_or_non_numeric_threshold_takes_the_factory_value() {
    let prefs = b"x\nPreference,Value,Units,Description,\nsip_puff_threshold,abc,,\n\
sip_puff_threshold_soft,-3,,\n";
    let mut s = sim();
    save(&mut s, "prefs.csv", prefs);
    stream(&mut s, true);
    s.set_pressure(1, 0.2); // 10 %: the factory soft is 8
    s.set_pressure(2, 0.1); // 5 %
    assert_eq!(telemetry(&s.tick(10)[0]).lvl[..2], [1, 0]);
}

#[test]
fn telemetry_rate() {
    let mut s = sim();
    assert!(s.tick(500).is_empty(), "without stream there is nothing");
    stream(&mut s, true);
    // The clock was already at 500 ms: there is no backlog to release all at once.
    assert!(s.tick(509).is_empty());
    let l = s.tick(510);
    assert_eq!(l.len(), 1);
    assert_eq!(telemetry(&l[0]).t, 510);
    let l = s.tick(600);
    assert_eq!(l.len(), 9);
    let ts: Vec<u32> = l.iter().map(|x| telemetry(x).t).collect();
    assert_eq!(ts, [520, 530, 540, 550, 560, 570, 580, 590, 600]);
    // The remainder of less than 10 ms is kept for the next one.
    assert!(s.tick(604).is_empty());
    assert_eq!(s.tick(611).len(), 1);
    assert_eq!(s.tick(611).len(), 0);
    // Turning stream off does not stop the clock: when turned on there is no backlog.
    stream(&mut s, false);
    assert!(s.tick(5000).is_empty());
    stream(&mut s, true);
    assert_eq!(s.tick(5010).len(), 1);
    // A clock that goes backwards is re-anchored, releasing nothing.
    assert!(s.tick(100).is_empty());
    assert_eq!(s.tick(120).len(), 2);
    // A very long pause does not fill the memory: at most 10 s of samples.
    let l = s.tick(120 + 3_600_000);
    assert_eq!(l.len(), 1000);
    assert_eq!(telemetry(l.last().unwrap()).t, 120 + 3_600_000);
}

#[test]
fn telemetry_carries_all_the_fields_of_section_5() {
    let mut s = sim();
    s.set_pressure(1, 0.62);
    s.set_pressure(2, -0.05);
    assert!(s.tick(123_440).is_empty()); // the clock is already there, without stream
    stream(&mut s, true);
    let l = s.tick(123_450);
    assert_eq!(l.len(), 1);
    let v = object(serde_json::from_str(&l[0]).unwrap());
    for field in [
        "ev", "t", "raw", "kpa", "pct", "lvl", "joy", "lip", "pad", "mode",
    ] {
        assert!(v.contains_key(field), "`{field}` is missing: {}", l[0]);
    }
    assert_eq!(v["ev"], json!("t"));
    for field in ["buttons", "lt", "rt", "lx", "ly", "rx", "ry"] {
        assert!(v["pad"].get(field).is_some(), "pad.{field} is missing");
    }
    assert_eq!(v["kpa"].as_array().unwrap().len(), 4);
    assert_eq!(v["pct"].as_array().unwrap().len(), 4);
    assert_eq!(v["lvl"].as_array().unwrap().len(), 4);
    assert_eq!(v["joy"].as_array().unwrap().len(), 2);
    // Written with the precision of an f32, not that of an f64 cast to f32.
    assert!(l[0].contains("\"kpa\":[0.62,-0.05,0.0,0.0]"), "{}", l[0]);
    assert!(l[0].contains("\"pct\":[31.0,-2.5,0.0,0.0]"), "{}", l[0]);
    assert!(l[0].ends_with("}\n"));
    // `t` of a large u32.
    let t = telemetry(&l[0]);
    assert_eq!(t.t, 123_450);
}

/// The ADC counts the simulator gives: `[JOY_X, JOY_Y, PS1, PS2, REF]` (rev04b), 12-bit.
fn raw_of(s: &mut Simulator, now_ms: u32) -> Vec<u16> {
    telemetry(&s.tick(now_ms)[0]).raw
}

#[test]
fn raw_at_rest_is_the_sensor_zero_the_joystick_centre_and_the_reference() {
    let mut s = sim();
    stream(&mut s, true);
    let l = s.tick(10);
    // Zero of an MPXV7002 at 5 V: 2.5 V = 2048 counts; the joystick, centred; REF_3V3 ~0.649 FS.
    assert_eq!(telemetry(&l[0]).raw, [2048, 2048, 2048, 2048, 2658]);
    // On the wire it goes as a list of five integers (the key order is not contractual).
    let v: Value = serde_json::from_str(&l[0]).unwrap();
    assert_eq!(v["raw"], json!([2048, 2048, 2048, 2048, 2658]), "{}", l[0]);
}

#[test]
fn raw_comes_from_the_pressure_at_819_2_counts_per_kpa() {
    let mut s = sim();
    stream(&mut s, true);
    s.set_pressure(1, 1.0); // 2048 + 819.2 = 2867.2
    s.set_pressure(2, -1.0); // 2048 - 819.2 = 1228.8
    let raw = raw_of(&mut s, 10);
    assert_eq!(raw, [2048, 2048, 2867, 1229, 2658]);
    // And it is consistent with `kpa`: the count above (or below) zero, divided by 819.2.
    let t = telemetry(&s.tick(20)[0]);
    for i in 0..2 {
        let kpa = (f64::from(t.raw[2 + i]) - 2048.0) / 819.2;
        assert!(
            (kpa - f64::from(t.kpa[i])).abs() < 1.0 / 819.2,
            "PS{}",
            i + 1
        );
    }
}

#[test]
fn raw_stays_within_the_12_bit_range() {
    let mut s = sim();
    stream(&mut s, true);
    s.set_pressure(1, 10.0); // far above the sensor's full scale
    s.set_pressure(2, -10.0);
    let raw = raw_of(&mut s, 10);
    assert_eq!((raw[2], raw[3]), (4095, 0));
    assert!(raw.iter().all(|&c| c <= 4095));
}

#[test]
fn raw_of_a_sensor_that_is_not_fitted_stays_at_zero() {
    // Like `kpa`: what is not mounted is not measured.
    let mut s = Simulator::new(SimConfig {
        fitted: protocol::Fitted {
            ps: [false, true, false, false],
            lip: false,
            joy: true,
            in_jack: false,
        },
        ..SimConfig::default()
    });
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    s.set_pressure(2, 1.0);
    assert_eq!(raw_of(&mut s, 10), [2048, 2048, 2048, 2867, 2658]);
}

#[test]
fn what_is_not_fitted_sends_zero_and_full_scale_is_that_of_each_sensor() {
    let mut s = Simulator::new(SimConfig {
        fitted: protocol::Fitted {
            ps: [true, false, true, true],
            lip: false,
            joy: true,
            in_jack: false,
        },
        ..SimConfig::default() // fs_kpa [2, 2, 6, 16]
    });
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    s.set_pressure(2, 1.0); // not mounted
    s.set_pressure(3, 3.0);
    s.set_pressure(4, 8.0);
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!(t.kpa, [1.0, 0.0, 3.0, 8.0]);
    assert_eq!(t.pct, [50.0, 0.0, 50.0, 50.0]);
    assert_eq!(t.lvl, [2, 0, 2, 2]);
}

#[test]
fn the_pad_comes_from_the_normal_rows_of_mode_1() {
    let mut s = controller_with_profile();
    // At rest, everything at zero.
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!(t.pad, protocol::Pad::default());

    // PS1 (mp_left) hard: A (0x1000).
    s.set_pressure(1, 1.0);
    let t = telemetry(&s.tick(20)[0]);
    assert_eq!(t.pad.buttons, 0x1000);
    // PS1 soft: X (0x4000) -- and not A, soft and hard do not add up.
    s.set_pressure(1, 0.3);
    let t = telemetry(&s.tick(30)[0]);
    assert_eq!(t.pad.buttons, 0x4000);
    // PS1 hard sip: B (0x2000). `guide` is `macro`, which the controller does not run, and `dpad_NE` needs PS1 and PS2 at
    // once (a combination): they do not come out.
    s.set_pressure(1, -1.0);
    assert_eq!(telemetry(&s.tick(40)[0]).pad.buttons, 0x2000);
    s.set_pressure(1, -0.3);
    assert_eq!(telemetry(&s.tick(50)[0]).pad.buttons, 0);

    // PS2 (mp_center): hard puff -> right trigger; soft sip -> left; soft puff ->
    // left stick to the right.
    s.set_pressure(1, 0.0);
    s.set_pressure(2, 1.0);
    let t = telemetry(&s.tick(60)[0]);
    assert_eq!((t.pad.rt, t.pad.lt, t.pad.lx), (255, 0, 0));
    s.set_pressure(2, -0.3);
    let t = telemetry(&s.tick(70)[0]);
    assert_eq!((t.pad.rt, t.pad.lt, t.pad.lx), (0, 255, 0));
    s.set_pressure(2, 0.3);
    let t = telemetry(&s.tick(80)[0]);
    assert_eq!((t.pad.rt, t.pad.lt, t.pad.lx, t.pad.ly), (0, 0, 32767, 0));
    // And several at once.
    s.set_pressure(1, 1.0);
    let t = telemetry(&s.tick(90)[0]);
    assert_eq!((t.pad.buttons, t.pad.lx), (0x1000, 32767));
}

#[test]
fn axis_outputs_and_button_outputs_go_to_their_bit() {
    // A profile with every output type in the table, one per input.
    let profile = b"QuadStick Configuration,Version 1.5,,t.csv\nProfile Name,,Left Joystick\nt.csv\n\
Xbox Outputs,Function,usb\n\
A,normal,mp_left_puff\nB,normal,mp_left_sip\nX,normal,mp_left_puff_soft\nY,normal,mp_left_sip_soft\n\
left_bumper,normal,mp_center_puff\nright_bumper,normal,mp_center_sip\nback,normal,mp_center_puff_soft\n\
start,normal,mp_center_sip_soft\nleft_stick,normal,mp_right_puff\nright_stick,normal,mp_right_sip\n\
guide,normal,mp_right_puff_soft\ndpad_N,normal,mp_right_sip_soft\ndpad_S,normal,right_puff\n\
dpad_W,normal,right_sip\ndpad_E,normal,right_puff_soft\n\
left_joy_left,normal,right_sip_soft\n,,\n\n\
start,normal,mp_left_puff\n";
    // `,,` is a row without content and does not end the mode; only the blank line after it does, as in the firmware
    // (`blank_line` in `qs_csv.c`): the `start` row after it is outside mode 1.
    let mut s = Simulator::new(SimConfig {
        fitted: protocol::Fitted {
            ps: [true; 4],
            lip: false,
            joy: true,
            in_jack: false,
        },
        fs_kpa: [2.0; 4],
        ..SimConfig::default()
    });
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "t.csv", profile);
    stream(&mut s, true);
    let cases: [(u8, f32, u16); 14] = [
        (1, 1.0, 0x1000),  // A
        (1, -1.0, 0x2000), // B
        (1, 0.3, 0x4000),  // X
        (1, -0.3, 0x8000), // Y
        (2, 1.0, 0x0100),  // left_bumper
        (2, -1.0, 0x0200), // right_bumper
        (2, 0.3, 0x0020),  // back
        (2, -0.3, 0x0010), // start
        (3, 1.0, 0x0040),  // left_stick
        (3, -1.0, 0x0080), // right_stick
        (3, 0.3, 0x0400),  // guide
        (3, -0.3, 0x0001), // dpad_N
        (4, 1.0, 0x0002),  // dpad_S
        (4, -1.0, 0x0004), // dpad_W
    ];
    let mut now = 0;
    for (sensor, kpa, bits) in cases {
        s.set_pressure(sensor, kpa);
        now += 10;
        let t = telemetry(&s.tick(now)[0]);
        assert_eq!(t.pad.buttons, bits, "sensor {sensor} a {kpa} kPa");
        s.set_pressure(sensor, 0.0);
    }
    s.set_pressure(4, 0.3); // dpad_E
    assert_eq!(telemetry(&s.tick(now + 10)[0]).pad.buttons, 0x0008);
    s.set_pressure(4, -0.3); // left_joy_left
    let t = telemetry(&s.tick(now + 20)[0]);
    assert_eq!((t.pad.buttons, t.pad.lx), (0, -32767));
}

#[test]
fn without_a_profile_the_outputs_are_at_rest() {
    let mut s = controller_with_profile();
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x1000);
    // `stage_rm` of the profile: without an active profile, everything at rest (§6).
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"game.csv"}));
    assert!(is_ok(&r));
    let t = telemetry(&s.tick(20)[0]);
    assert_eq!(t.pad, protocol::Pad::default());
    assert_eq!(t.lvl[0], 2, "the sensors keep measuring");
    // `revert` brings it back.
    let _ = request(&mut s, json!({"cmd":"revert"}));
    stream(&mut s, true);
    assert_eq!(telemetry(&s.tick(30)[0]).pad.buttons, 0x1000);
}

#[test]
fn status_always_reports_factory() {
    let mut s = sim();
    // New controller: no active or saved profile, runs the factory one.
    let st = status(&mut s);
    assert_eq!(st["factory"], json!(true));
    assert_eq!(st["profile"], Value::Null);
    // With a staged profile that one runs: it is not the factory one.
    write(&mut s, "game.csv", PROFILE);
    let st = status(&mut s);
    assert_eq!(
        (st["profile"].clone(), st["factory"].clone()),
        (json!("game.csv"), json!(false))
    );
    // With a saved profile, too.
    save(&mut s, "game.csv", PROFILE);
    let st = status(&mut s);
    assert_eq!(
        (st["profile"].clone(), st["factory"].clone()),
        (json!("game.csv"), json!(false))
    );
    // `prefs.csv` is not a profile: alone, the controller stays on factory.
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    let st = status(&mut s);
    assert_eq!(
        (st["profile"].clone(), st["factory"].clone()),
        (Value::Null, json!(true))
    );
}

#[test]
fn without_a_profile_in_flash_the_controller_runs_the_factory_one() {
    // Case (a) of PROTOCOL.md §6: new controller (flash without a profile) => factory profile, `profile` null and
    // `factory` true. The gestures are the firmware's: PS1 is the left-side tube (`mp_left`) and
    // PS2 the centre one (`mp_center`), with the `prefs.csv` thresholds (8 % and 40 % of 2 kPa).
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    stream(&mut s, true);
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!(t.pad, protocol::Pad::default(), "at rest, nothing");
    // PS1 (mp_left): hard puff -> right trigger; hard sip -> left trigger.
    s.set_pressure(1, 1.0);
    let t = telemetry(&s.tick(20)[0]);
    assert_eq!((t.pad.rt, t.pad.lt, t.pad.buttons), (255, 0, 0));
    s.set_pressure(1, -1.0);
    let t = telemetry(&s.tick(30)[0]);
    assert_eq!((t.pad.rt, t.pad.lt, t.pad.buttons), (0, 255, 0));
    // PS2 (mp_center): soft puff -> A, hard puff -> B, soft sip -> X, hard sip -> Y.
    s.set_pressure(1, 0.0);
    s.set_pressure(2, 0.3);
    assert_eq!(telemetry(&s.tick(40)[0]).pad.buttons, 0x1000, "A");
    s.set_pressure(2, 1.0);
    assert_eq!(telemetry(&s.tick(50)[0]).pad.buttons, 0x2000, "B");
    s.set_pressure(2, -0.3);
    assert_eq!(telemetry(&s.tick(60)[0]).pad.buttons, 0x4000, "X");
    s.set_pressure(2, -1.0);
    assert_eq!(telemetry(&s.tick(70)[0]).pad.buttons, 0x8000, "Y");
    // The factory one respects the `prefs.csv` thresholds: with the soft one at 15 %, 10 % is no longer soft.
    s.set_pressure(2, 0.0);
    let high = b"QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\n\
Preference,Value,Units,Description,\nsip_puff_threshold_soft,15,percent,\n";
    write(&mut s, "prefs.csv", high);
    s.set_pressure(2, 0.2); // 10 % of 2 kPa
    assert_eq!(telemetry(&s.tick(80)[0]).pad.buttons, 0);
    s.set_pressure(2, 0.4); // 20 %
    assert_eq!(telemetry(&s.tick(90)[0]).pad.buttons, 0x1000);
    // A staged profile takes precedence over the factory one, and `revert` brings it back.
    write(&mut s, "game.csv", PROFILE);
    s.set_pressure(2, 0.0);
    s.set_pressure(1, 1.0);
    assert_eq!(
        telemetry(&s.tick(100)[0]).pad.buttons,
        0x1000,
        "the A of game.csv"
    );
    let _ = request(&mut s, json!({"cmd":"revert"}));
    stream(&mut s, true);
    assert_eq!(
        telemetry(&s.tick(110)[0]).pad.rt,
        255,
        "the factory one again"
    );
}

#[test]
fn removing_the_only_profile_without_saving_leaves_the_outputs_at_rest_and_is_not_factory() {
    // Case (b): the flash HAS a profile and it is removed with `stage_rm` without saving => rest, `factory` false.
    let mut s = controller_with_profile();
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x1000);
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"game.csv"}));
    assert!(is_ok(&r));
    let st = status(&mut s);
    assert_eq!(
        (st["profile"].clone(), st["factory"].clone()),
        (Value::Null, json!(false))
    );
    assert_eq!(telemetry(&s.tick(20)[0]).pad, protocol::Pad::default());
    // If the deletion is saved, the flash no longer has a profile and the factory one returns.
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert!(s.flash().keys().all(|n| n == "prefs.csv"));
    let st = status(&mut s);
    assert_eq!(
        (st["profile"].clone(), st["factory"].clone()),
        (Value::Null, json!(true))
    );
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(30)[0]).pad.rt, 255);
    // A profile that only existed provisionally and is removed: the flash still has no profile, factory.
    let mut s = sim();
    write(&mut s, "ram_only.csv", PROFILE);
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"ram_only.csv"}));
    assert!(is_ok(&r));
    assert_eq!(status(&mut s)["factory"], json!(true));
}

#[test]
fn the_pad_follows_the_staged_profile() {
    let mut s = controller_with_profile();
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x1000);
    // A staged profile that replaces the saved one: it runs at once.
    let other = b"QuadStick Configuration,Version 1.5,,game.csv\nProfile Name\ngame.csv\n\
Xbox Outputs,Function,usb\nY,normal,mp_left_puff\n";
    write(&mut s, "game.csv", other);
    assert_eq!(telemetry(&s.tick(20)[0]).pad.buttons, 0x8000);
}

/// A controller with the four sensors fitted, all at 2 kPa of full scale, `prefs.csv` and `profile` saved and telemetry
/// on.
fn four_sensors_with(profile: &[u8]) -> Simulator {
    let mut s = Simulator::new(SimConfig {
        fitted: protocol::Fitted {
            ps: [true; 4],
            lip: false,
            joy: true,
            in_jack: false,
        },
        fs_kpa: [2.0; 4],
        ..SimConfig::default()
    });
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "m.csv", profile);
    stream(&mut s, true);
    s
}

#[test]
fn a_combination_runs_and_silences_the_lone_tubes_and_the_diagonal_dpad_presses_two_buttons() {
    let mut s = controller_with_profile();
    // PS1 and PS2 hard sip: `mp_left_center_sip` (dpad_NE = up + right); `B` (mp_left_sip) does not count alone.
    s.set_pressure(1, -1.0);
    s.set_pressure(2, -1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x0009);
    s.set_pressure(2, 0.0);
    assert_eq!(telemetry(&s.tick(20)[0]).pad.buttons, 0x2000, "B alone");
}

#[test]
fn with_the_joystick_at_rest_center_is_on() {
    let profile = b"QuadStick Configuration,Version 1.5,,m.csv\nProfile Name\nm.csv\n\
Xbox Outputs,Function,usb\nA,normal,center\nB,normal,any_direction\nX,normal,constant\n";
    let mut s = four_sensors_with(profile);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x1000 | 0x4000);
}

#[test]
fn the_side_tube_changes_mode_and_the_sensitivity_of_the_mode_rules_the_levels() {
    // Mode 2 raises the soft threshold to 30 %; the side tube (PS4) goes from one mode to the other.
    let profile = b"QuadStick Configuration,Version 1.5,,m.csv\nProfile Name\nm.csv\n\
Xbox Outputs,Function,usb\nincrement_mode,normal,right_puff\nA,normal,mp_left_puff_soft\n\n\
Profile Name,,Two\nm.csv\nXbox Outputs,Function,usb\nsip_puff_threshold_soft,normal,30\n\
increment_mode,normal,right_puff\nA,normal,mp_left_puff_soft\n";
    let mut s = four_sensors_with(profile);
    s.set_pressure(1, 0.3); // 15 %: soft in mode 1 (8 %), nothing in mode 2 (30 %)
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!((t.lvl[0], t.pad.buttons, t.mode), (1, 0x1000, 1));
    assert_eq!(
        request(&mut s, json!({"cmd":"status","id":1}))["mode"],
        json!(1)
    );
    // The puff that changes mode: that sample still has mode 1's levels, and mode 2 runs it (and `mode` says so).
    s.set_pressure(4, 1.0);
    let t = telemetry(&s.tick(20)[0]);
    assert_eq!((t.lvl[0], t.pad.buttons, t.mode), (1, 0x1000, 2));
    // From the next sample, mode 2's thresholds: 15 % is no longer soft. `mode` and `status` say 2, like the firmware.
    let t = telemetry(&s.tick(30)[0]);
    assert_eq!((t.lvl[0], t.pad.buttons, t.mode), (0, 0, 2));
    assert_eq!(
        request(&mut s, json!({"cmd":"status","id":2}))["mode"],
        json!(2)
    );
    s.set_pressure(4, 0.0);
    assert_eq!(telemetry(&s.tick(40)[0]).lvl[0], 0);
    s.set_pressure(4, 1.0);
    let _ = s.tick(50);
    let t = telemetry(&s.tick(60)[0]);
    assert_eq!(
        (t.lvl[0], t.pad.buttons, t.mode),
        (1, 0x1000, 1),
        "back in mode 1"
    );
    // In mode 2 again, a change of `prefs.csv` reloads the profile: it starts again in mode 1.
    s.set_pressure(4, 0.0);
    let _ = s.tick(70);
    s.set_pressure(4, 1.0);
    let _ = s.tick(80);
    s.set_pressure(4, 0.0);
    let t = telemetry(&s.tick(90)[0]);
    assert_eq!((t.lvl[0], t.mode), (0, 2), "mode 2");
    write(&mut s, "prefs.csv", PREFS_HIGH);
    // Until the next sample rebuilds the engine with the new `prefs.csv`, `status` already says mode 1.
    assert_eq!(
        request(&mut s, json!({"cmd":"status","id":3}))["mode"],
        json!(1)
    );
    stream(&mut s, true);
    s.set_pressure(1, 0.5); // 25 %: soft with PREFS_HIGH (20 %) in mode 1, nothing in mode 2 (30 %)
    let t = telemetry(&s.tick(100)[0]);
    assert_eq!(
        (t.lvl[0], t.pad.buttons, t.mode),
        (1, 0x1000, 1),
        "mode 1 again"
    );
}

#[test]
fn the_mouse_and_the_keyboard_come_out_through_hid_and_take_mouse_not_the_telemetry() {
    let profile = b"QuadStick Configuration,Version 1.5,,m.csv\nProfile Name\nm.csv\n\
Xbox Outputs,Function,usb\nkb_space,normal,mp_left_puff\nkb_left_control,normal,mp_left_puff\n\
mouse_left_button,normal,mp_center_puff\nmouse_right,normal,mp_center_puff_soft\n";
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "m.csv", profile);
    assert_eq!(
        s.hid(),
        simulator::Hid::default(),
        "before the first sample"
    );
    stream(&mut s, true);
    // PS1 hard puff: the space bar (usage 0x2C) and the left control (bit 0).
    s.set_pressure(1, 1.0);
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!(t.pad, protocol::Pad::default(), "not in the telemetry");
    let h = s.hid();
    assert_eq!(
        (h.keys, h.pressed_keys, h.modifiers, h.mouse_buttons),
        ([0x2C, 0, 0, 0, 0, 0], 1, 0x01, 0)
    );
    // PS2 hard puff: the left mouse button.
    s.set_pressure(1, 0.0);
    s.set_pressure(2, 1.0);
    let _ = s.tick(20);
    let h = s.hid();
    assert_eq!((h.pressed_keys, h.modifiers, h.mouse_buttons), (0, 0, 0x01));
    // PS2 soft puff: the mouse to the right at full, 10 counts per 10 ms sample.
    s.set_pressure(2, 0.3);
    let _ = s.tick(30);
    let m = s.take_mouse();
    assert_eq!((m.dx, m.dy, m.wheel, m.pan), (10, 0, 0, 0));
    assert_eq!(s.tick(130).len(), 10);
    assert_eq!(s.take_mouse().dx, 100);
    assert_eq!(
        s.take_mouse(),
        simulator::MouseMotion::default(),
        "already collected"
    );
    // Without telemetry the profile does not run: nothing accumulates.
    stream(&mut s, false);
    let _ = s.tick(1130);
    assert_eq!(s.take_mouse().dx, 0);
}

#[test]
fn only_mode_1_is_run() {
    // Without a row that changes mode, only mode 1 runs. Mode 2 is a second `Profile` sheet after a blank line. (A second
    // header row in the same sheet is not a new mode for the firmware: it is a row whose output does not exist, and the
    // rows below it are still mode 1.)
    let profile = b"QuadStick Configuration,Version 1.5,,m.csv\nProfile Name\nm.csv\n\
Xbox Outputs,Function,usb\nA,normal,mp_left_puff\n\n\
Profile Name,,Two\nm.csv\nXbox Outputs,Function,usb\nB,normal,mp_left_puff\n";
    let mut s = sim();
    save(&mut s, "m.csv", profile);
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x1000);
}

// ------------------------------------------------------------- hello and typed responses

#[test]
fn hello_reports_the_configuration() {
    let mut s = sim();
    let r = request(&mut s, json!({"cmd":"hello","id":0}));
    assert!(is_ok(&r));
    assert_eq!(r["id"], json!(0));
    assert_eq!(r["proto"], json!(1));
    assert_eq!(r["fw"], json!("sim"));
    assert_eq!(r["board"], json!("rev04b"));
    assert_eq!(
        r["fitted"],
        json!({"ps":[true,true,false,false],"lip":false,"joy":true})
    );
    assert_eq!(r["fs_kpa"], json!([2.0, 2.0, 6.0, 16.0]));
    assert_eq!(r["max_line"], json!(1024));
    assert_eq!(r["max_chunk"], json!(512));

    let mut s = Simulator::new(SimConfig {
        fitted: protocol::Fitted {
            ps: [true; 4],
            lip: true,
            joy: false,
            in_jack: false,
        },
        fs_kpa: [2.0, 2.5, 4.0, 7.5],
        board: "rev04d".into(),
        fw: "9.9".into(),
        built: Some("2026-11-05 14:14".into()),
        legacy: false,
        slots: true,
        bootsel: false,
        partition_table: false,
        loader: None,
        b_empty: false,
        store_lost_in_move: false,
    });
    let l = s.handle("{\"id\":5,\"cmd\":\"hello\"}\n");
    let Incoming::Reply { id, result } = decode(&l[0]).unwrap() else {
        panic!()
    };
    assert_eq!(id, Some(5));
    let h = Hello::from(&result.unwrap()).unwrap();
    assert_eq!(h.proto, 1);
    assert_eq!((h.fw.as_str(), h.board.as_str()), ("9.9", "rev04d"));
    assert_eq!(h.fs_kpa, [2.0, 2.5, 4.0, 7.5]);
    assert_eq!(h.built.as_deref(), Some("2026-11-05 14:14"));
    assert!(h.fitted.lip && !h.fitted.joy);
    // f32 written as f32: 2.5, not 2.5000000000000004.
    assert!(l[0].contains("\"fs_kpa\":[2.0,2.5,4.0,7.5]"), "{}", l[0]);
}

#[test]
fn the_replies_are_read_with_the_apps_codec() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "game.csv", PROFILE);

    let reply = |s: &mut Simulator, line: &str| match decode(&s.handle(line)[0]).unwrap() {
        Incoming::Reply { result, .. } => result,
        other => panic!("{other:?}"),
    };

    let m = reply(&mut s, "{\"id\":1,\"cmd\":\"ls\"}\n").unwrap();
    let files = ControllerFile::list_from(&m).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].name, "prefs.csv");
    assert_eq!(files[0].size as usize, PREFS.len());
    assert_eq!(files[0].crc, crc32(PREFS));

    let m = reply(&mut s, "{\"id\":2,\"cmd\":\"status\"}\n").unwrap();
    let e = StagedStatus::from(&m).unwrap();
    assert_eq!(e.staged, ["game.csv"]);
    assert!(e.removed.is_empty());
    assert_eq!(e.profile.as_deref(), Some("game.csv"));

    let m = reply(
        &mut s,
        "{\"id\":3,\"cmd\":\"read\",\"name\":\"prefs.csv\",\"off\":0,\"len\":512}\n",
    )
    .unwrap();
    let t = ReadChunk::from(&m).unwrap();
    assert_eq!(t.data, PREFS);
    assert!(t.eof);

    let e = reply(
        &mut s,
        "{\"id\":4,\"cmd\":\"read\",\"name\":\"x.csv\",\"off\":0,\"len\":5}\n",
    )
    .unwrap_err();
    assert_eq!(e.code, "nofile");
}

// ---------------------------------------------------------- lines, ids and precedence

#[test]
fn empty_lines_cr_and_no_terminator() {
    let mut s = sim();
    assert!(s.handle("\n").is_empty(), "empty lines are ignored");
    assert!(s.handle("").is_empty());
    assert!(s.handle("\r\n").is_empty());
    for line in [
        "{\"id\":1,\"cmd\":\"ls\"}\r\n",
        "{\"id\":1,\"cmd\":\"ls\"}\n",
        "{\"id\":1,\"cmd\":\"ls\"}",
    ] {
        let r = raw(&mut s, line);
        assert_eq!(r.len(), 1, "{line:?}");
        assert!(is_ok(&r[0]));
        assert_eq!(r[0]["id"], json!(1));
    }
    // Several lines in one call: one response for each, in order.
    let r = raw(
        &mut s,
        "{\"id\":1,\"cmd\":\"ls\"}\n\n{\"id\":2,\"cmd\":\"status\"}\n",
    );
    assert_eq!(r.len(), 2);
    assert_eq!(
        (r[0]["id"].clone(), r[1]["id"].clone()),
        (json!(1), json!(2))
    );
}

#[test]
fn unknown_fields_are_ignored() {
    let mut s = sim();
    let r = request(
        &mut s,
        json!({"cmd":"ls","extra":[1,2,{"a":null}],"name":5}),
    );
    assert!(is_ok(&r));
    let r = request(&mut s, json!({"cmd":"revert","off":"x"}));
    assert!(is_ok(&r));
}

#[test]
fn an_invalid_line_carries_no_id() {
    let mut s = sim();
    let long = format!(
        "{{\"id\":7,\"cmd\":\"nothing\",\"pad\":\"{}\"}}\n",
        "x".repeat(1100)
    );
    for line in [
        long.as_str(),
        "this is not json\n",
        "[1,2]\n",
        "\"text\"\n",
        "5\n",
        "null\n",
        "{\"id\":7,\"cmd\":\"ls\"\n",
        "{\"id\":7,\"cmd\":\"ls\"}}\n",
    ] {
        let r = raw(&mut s, line);
        assert_eq!(r.len(), 1, "{line:.40?}");
        assert_eq!(code(&r[0]), "line", "{line:.40?}");
        assert!(!r[0].contains_key("id"), "{:?}", r[0]);
    }
    // The session continues.
    let r = request(&mut s, json!({"cmd":"status"}));
    assert!(is_ok(&r));
}

#[test]
fn the_line_limit_is_1024_bytes_with_the_newline() {
    let mut s = sim();
    let with_padding = |total: usize| {
        let base = "{\"id\":1,\"cmd\":\"ls\",\"pad\":\"\"}\n";
        format!(
            "{{\"id\":1,\"cmd\":\"ls\",\"pad\":\"{}\"}}\n",
            "x".repeat(total - base.len())
        )
    };
    for (total, line_ok) in [(1023, true), (1024, true), (1025, false), (1100, false)] {
        let line = with_padding(total);
        assert_eq!(line.len(), total);
        let r = raw(&mut s, &line);
        assert_eq!(r.len(), 1);
        if line_ok {
            assert!(is_ok(&r[0]), "{total}: {:?}", r[0]);
        } else {
            assert_eq!(code(&r[0]), "line", "{total}");
            assert!(!r[0].contains_key("id"));
        }
    }
    // Without the final `\n` the limit is the same, as if it were there.
    let without_break = with_padding(1024);
    assert!(is_ok(&raw(&mut s, &without_break[..1023])[0]));
    let without_break = with_padding(1025);
    assert_eq!(code(&raw(&mut s, &without_break[..1024])[0]), "line");
}

#[test]
fn the_id_is_copied_and_if_it_is_invalid_the_reply_goes_out_without_it() {
    let mut s = sim();
    for id in [json!(0), json!(1), json!(4_294_967_295u64)] {
        let r = request(&mut s, json!({"cmd":"ls","id":id.clone()}));
        assert!(is_ok(&r));
        assert_eq!(r["id"], id);
    }
    // Missing or not a u32: `args`, without `id`.
    for line in [
        "{\"cmd\":\"ls\"}\n",
        "{\"id\":4294967296,\"cmd\":\"ls\"}\n",
        "{\"id\":-1,\"cmd\":\"ls\"}\n",
        "{\"id\":1.5,\"cmd\":\"ls\"}\n",
        "{\"id\":1.0,\"cmd\":\"ls\"}\n",
        "{\"id\":\"1\",\"cmd\":\"ls\"}\n",
        "{\"id\":null,\"cmd\":\"ls\"}\n",
        "{\"id\":true,\"cmd\":\"ls\"}\n",
        "{\"id\":[1],\"cmd\":\"ls\"}\n",
        "{\"id\":99999999999999999999999,\"cmd\":\"ls\"}\n",
    ] {
        let r = raw(&mut s, line);
        assert_eq!(r.len(), 1, "{line}");
        assert_eq!(code(&r[0]), "args", "{line}");
        assert!(!r[0].contains_key("id"), "{line}: {:?}", r[0]);
    }
    // `cmd` comes before `args`: an unknown command with an invalid `id` is `cmd`, without `id`;
    // with a good `id`, it carries it.
    let r = raw(&mut s, "{\"id\":-1,\"cmd\":\"nothing\"}\n");
    assert_eq!(code(&r[0]), "cmd");
    assert!(!r[0].contains_key("id"));
    let r = raw(&mut s, "{\"foo\":1}\n");
    assert_eq!(code(&r[0]), "cmd");
    assert!(!r[0].contains_key("id"));
    let r = raw(&mut s, "{\"id\":3,\"foo\":1}\n");
    assert_eq!(code(&r[0]), "cmd");
    assert_eq!(r[0]["id"], json!(3));
}

#[test]
fn a_cmd_that_is_not_a_known_command() {
    let mut s = sim();
    for v in [
        json!({"id":1,"cmd":"ping"}),
        json!({"id":1,"cmd":"HELLO"}),
        json!({"id":1,"cmd":""}),
        json!({"id":1,"cmd":5}),
        json!({"id":1,"cmd":null}),
        json!({"id":1,"cmd":["ls"]}),
        json!({"id":1}),
    ] {
        let r = request(&mut s, v.clone());
        assert_eq!(code(&r), "cmd", "{v}");
        assert_eq!(r["id"], json!(1));
    }
}

#[test]
fn precedence_line_cmd_args_name_state() {
    let mut s = sim();
    // `cmd` before `args` and `name`.
    let r = request(&mut s, json!({"cmd":"zzz","name":"con.csv","off":-1}));
    assert_eq!(code(&r), "cmd");
    // `args` (the request alone) before `name`.
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"con.csv","off":0,"len":0}),
    );
    assert_eq!(code(&r), "args");
    // `name` before the state.
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"con.csv","off":0,"len":10}),
    );
    assert_eq!(code(&r), "name");
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"nothing.csv","off":0,"len":10}),
    );
    assert_eq!(code(&r), "nofile");
    let r = request(&mut s, json!({"cmd":"stage_end","name":"con.csv"}));
    assert_eq!(code(&r), "name");
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"x.txt"}));
    assert_eq!(code(&r), "name");
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"x.csv"}));
    assert_eq!(code(&r), "nofile");
}

#[test]
fn args_of_the_request_alone() {
    let mut s = sim();
    let args = |s: &mut Simulator, v: Value| {
        let r = request(s, v.clone());
        assert_eq!(code(&r), "args", "{v}");
        assert_eq!(r["id"], json!(1), "{v}");
    };
    // read
    for (name, off, len) in [
        (json!("a.csv"), json!(0), json!(0)),
        (json!("a.csv"), json!(0), json!(513)),
        (json!("a.csv"), json!(0), json!(-1)),
        (json!("a.csv"), json!(0), json!(1.5)),
        (json!("a.csv"), json!(0), json!("5")),
        (json!("a.csv"), json!(-1), json!(5)),
        (json!("a.csv"), json!(1.0), json!(5)),
        (json!("a.csv"), json!(4_294_967_296u64), json!(5)),
        (json!("a.csv"), json!("0"), json!(5)),
        (json!(5), json!(0), json!(5)),
        (json!(null), json!(0), json!(5)),
    ] {
        args(
            &mut s,
            json!({"cmd":"read","name":name,"off":off,"len":len}),
        );
    }
    args(&mut s, json!({"cmd":"read","off":0,"len":5}));
    args(&mut s, json!({"cmd":"read","name":"a.csv","len":5}));
    args(&mut s, json!({"cmd":"read","name":"a.csv","off":0}));
    // stage_begin
    for (size, crc) in [
        (json!(-1), json!("00000000")),
        (json!(1.5), json!("00000000")),
        (json!("3"), json!("00000000")),
        (json!(3), json!("0000000")),   // 7 digits
        (json!(3), json!("000000000")), // 9 digits
        (json!(3), json!("0000000G")),
        (json!(3), json!("0000000A")), // upper case
        (json!(3), json!(0)),
        (json!(3), json!(null)),
    ] {
        args(
            &mut s,
            json!({"cmd":"stage_begin","name":"a.csv","size":size,"crc":crc}),
        );
    }
    args(
        &mut s,
        json!({"cmd":"stage_begin","name":"a.csv","crc":"00000000"}),
    );
    args(&mut s, json!({"cmd":"stage_begin","name":"a.csv","size":3}));
    // stage_data: empty data, not base64, more than 512 bytes, invalid off, no name.
    for data in [
        json!(""),
        json!("not base64!"),
        json!("QUJD="),  // padding that does not fit
        json!("QUJD\n"), // line break
        json!(b64(&[7u8; 513])),
        json!(5),
        json!(null),
    ] {
        args(
            &mut s,
            json!({"cmd":"stage_data","name":"a.csv","off":0,"data":data}),
        );
    }
    args(&mut s, json!({"cmd":"stage_data","name":"a.csv","off":0}));
    args(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":-1,"data":"QUJD"}),
    );
    args(&mut s, json!({"cmd":"stage_data","off":0,"data":"QUJD"}));
    // stage_end / stage_rm without name or with another type
    args(&mut s, json!({"cmd":"stage_end"}));
    args(&mut s, json!({"cmd":"stage_rm","name":5}));
    // stream
    for on in [json!(1), json!("true"), json!(null), json!([true])] {
        args(&mut s, json!({"cmd":"stream","on":on}));
    }
    args(&mut s, json!({"cmd":"stream"}));
    // exactly 512 bytes are valid (in the request alone).
    let r = begin(&mut s, "a.csv", &[7u8; 512]);
    assert!(is_ok(&r));
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":0,"data":b64(&[7u8; 512])}),
    );
    assert!(is_ok(&r), "{r:?}");
}

#[test]
fn stage_data_reports_the_first_fault_in_its_list() {
    let mut s = sim();
    let datum = b64(b"abc");
    // 1. args from the request alone, even if the name is bad and there is no file in progress.
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"con.csv","off":0,"data":"not base64!"}),
    );
    assert_eq!(code(&r), "args");
    // 2. invalid name, even if there is no file in progress either.
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"con.csv","off":0,"data":datum}),
    );
    assert_eq!(code(&r), "name");
    // 3. nofile, even if off does not fit either and exceeds the size.
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":9,"data":datum}),
    );
    assert_eq!(code(&r), "nofile");
    let _ = begin(&mut s, "a.csv", b"ab"); // declares 2 bytes
    // 4. off that is not what was received, even if the chunk also exceeds.
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":1,"data":datum}),
    );
    assert_eq!(code(&r), "args");
    // 5. size.
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":0,"data":datum}),
    );
    assert_eq!(code(&r), "size");
    // An error consumes nothing and does not abort the file in progress.
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":0,"data":b64(b"ab")}),
    );
    assert!(is_ok(&r), "{r:?}");
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"A.CSV","off":2,"data":b64(b"c")}),
    );
    assert_eq!(code(&r), "size", "the 2 declared bytes are already there");
    let r = request(&mut s, json!({"cmd":"stage_end","name":"a.csv"}));
    assert!(is_ok(&r), "{r:?}");
}

#[test]
fn stage_end_checks_nofile_size_and_crc_in_that_order_and_discards() {
    let mut s = sim();
    let r = request(&mut s, json!({"cmd":"stage_end","name":"a.csv"}));
    assert_eq!(code(&r), "nofile");

    // size: bytes are missing. The file in progress is discarded.
    let r = request(
        &mut s,
        json!({"cmd":"stage_begin","name":"a.csv","size":5,"crc":"00000000"}),
    );
    assert!(is_ok(&r));
    let _ = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":0,"data":b64(b"abc")}),
    );
    let r = request(&mut s, json!({"cmd":"stage_end","name":"a.csv"}));
    assert_eq!(code(&r), "size");
    let r = request(&mut s, json!({"cmd":"stage_end","name":"a.csv"}));
    assert_eq!(code(&r), "nofile", "discarded");

    // crc: all the bytes are there but it does not match. Also discarded, and nothing is active.
    let r = request(
        &mut s,
        json!({"cmd":"stage_begin","name":"a.csv","size":3,"crc":"00000000"}),
    );
    assert!(is_ok(&r));
    let _ = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":0,"data":b64(b"abc")}),
    );
    let r = request(&mut s, json!({"cmd":"stage_end","name":"a.csv"}));
    assert_eq!(code(&r), "crc");
    let r = request(&mut s, json!({"cmd":"stage_end","name":"a.csv"}));
    assert_eq!(code(&r), "nofile");
    assert_eq!(s.staged(), Staged::default());

    // size before crc: a byte is missing AND the crc does not match.
    let r = request(
        &mut s,
        json!({"cmd":"stage_begin","name":"a.csv","size":4,"crc":"00000000"}),
    );
    assert!(is_ok(&r));
    let _ = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":0,"data":b64(b"abc")}),
    );
    let r = request(&mut s, json!({"cmd":"stage_end","name":"a.csv"}));
    assert_eq!(code(&r), "size");
}

#[test]
fn read_nofile_before_args_and_reading_in_chunks() {
    let mut s = sim();
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"a.csv","off":999_999,"len":10}),
    );
    assert_eq!(code(&r), "nofile");

    let content: Vec<u8> = (0..1300u32).map(|i| (i * 7 % 251) as u8).collect();
    save(&mut s, "a.csv", &content);
    let mut read_back = Vec::new();
    let mut off = 0;
    loop {
        let r = request(
            &mut s,
            json!({"cmd":"read","name":"a.csv","off":off,"len":512}),
        );
        assert!(is_ok(&r), "{r:?}");
        let data = STANDARD.decode(r["data"].as_str().unwrap()).unwrap();
        off += data.len();
        read_back.extend_from_slice(&data);
        if r["eof"] == json!(true) {
            break;
        }
        assert_eq!(data.len(), 512, "only the last chunk is short");
    }
    assert_eq!(read_back, content);
    assert_eq!(off, 1300);

    // `eof` exactly at the limit and with `off` equal to `size`.
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"a.csv","off":788,"len":512}),
    );
    assert_eq!(r["eof"], json!(true));
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"a.csv","off":787,"len":512}),
    );
    assert_eq!(r["eof"], json!(false));
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"a.csv","off":1300,"len":512}),
    );
    assert_eq!(
        (r["data"].clone(), r["eof"].clone()),
        (json!(""), json!(true))
    );
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"a.csv","off":1301,"len":1}),
    );
    assert_eq!(code(&r), "args");
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"a.csv","off":1299,"len":512}),
    );
    assert_eq!(
        STANDARD.decode(r["data"].as_str().unwrap()).unwrap().len(),
        1
    );

    // An empty file is read whole with off 0.
    save(&mut s, "prefs.csv", b"");
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"prefs.csv","off":0,"len":512}),
    );
    assert_eq!(
        (r["data"].clone(), r["eof"].clone()),
        (json!(""), json!(true))
    );
}

#[test]
fn read_sees_the_flash_even_with_something_staged() {
    let mut s = sim();
    save(&mut s, "a.csv", b"older");
    write(&mut s, "a.csv", b"newer!");
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"a.csv","off":0,"len":512}),
    );
    assert_eq!(
        STANDARD.decode(r["data"].as_str().unwrap()).unwrap(),
        b"older"
    );
    let _ = request(&mut s, json!({"cmd":"stage_rm","name":"a.csv"}));
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"a.csv","off":0,"len":512}),
    );
    assert_eq!(
        STANDARD.decode(r["data"].as_str().unwrap()).unwrap(),
        b"older"
    );
    assert_eq!(ls(&mut s), [("a.csv".to_owned(), 5)]);
}

// ------------------------------- advanced settings: rows of the profile's Preferences sheet

/// The test profile with a `Preferences` sheet at the end that carries these `name,value[,…]` rows. It is what
/// the profile carries when the user changes an advanced setting (`PROTOCOL.md` §6.1).
fn profile_with(rows: &[&str]) -> Vec<u8> {
    let mut t = PROFILE.to_vec();
    t.extend_from_slice(b"\nPreferences\n\nPreference,Value,Units,Description\n");
    for f in rows {
        t.extend_from_slice(f.as_bytes());
        t.push(b'\n');
    }
    t
}

#[test]
fn a_file_named_like_the_advanced_profile_is_a_profile_like_any_other() {
    // There is no longer a reserved file for the advanced settings: the name is a normal name. With the
    // single-profile firmware this shows in that it counts for that rule.
    let mut s = no_slots();
    save(&mut s, "Perfil_AVANZADO.CSV", PROFILE);
    let st = status(&mut s);
    assert_eq!(st["profile"], json!("Perfil_AVANZADO.CSV"));
    assert_eq!(
        s.flash().keys().collect::<Vec<_>>(),
        ["Perfil_AVANZADO.CSV"]
    );
    // And it counts for the single-profile rule, without a limit of its own.
    let r = begin(&mut s, "other.csv", PROFILE);
    assert_eq!(code(&r), "space");
    let r = begin(&mut s, "perfil_avanzado.csv", &vec![b'x'; 17 * 1024]);
    assert!(is_ok(&r), "without the 16 KiB limit of before: {r:?}");
}

#[test]
fn the_rows_of_the_preferences_sheet_travel_with_the_profile_like_any_other_byte() {
    let mut s = sim();
    let p = profile_with(&["ps1.puff.soft,12", "ps2.sip.hard,60"]);
    save(&mut s, "game.csv", &p);
    // The profile exceeds one 512 chunk: it is read whole in chunks and comes out as it went in.
    let mut read_back = Vec::new();
    loop {
        let r = request(
            &mut s,
            json!({"cmd":"read","name":"game.csv","off":read_back.len(),"len":512}),
        );
        read_back.extend(STANDARD.decode(r["data"].as_str().unwrap()).unwrap());
        if r["eof"] == json!(true) {
            break;
        }
    }
    assert_eq!(read_back, p);
    assert!(p.len() > 512, "the test has to cross a chunk");
}

/// The telemetry of a controller with these files saved, after setting these pressures (kPa).
fn levels(files: &[(&str, &[u8])], pressures: [(u8, f32); 2]) -> [i8; 4] {
    let mut s = sim();
    for (n, d) in files {
        save(&mut s, n, d);
    }
    stream(&mut s, true);
    for (sensor, kpa) in pressures {
        s.set_pressure(sensor, kpa);
    }
    telemetry(&s.tick(10)[0]).lvl
}

#[test]
fn the_thresholds_of_the_profiles_preferences_sheet_rule_their_sensor_and_direction() {
    let p = profile_with(&["ps1.puff.soft,20", "ps1.puff.hard,60"]);
    let files: &[(&str, &[u8])] = &[("prefs.csv", PREFS), ("game.csv", &p)];
    // PS1 puff: 15 % no longer reaches the soft one (20); with the general ones (8) it would.
    assert_eq!(levels(files, [(1, 0.3), (2, 0.3)])[..2], [0, 1]);
    // 45 %: the hard one of PS1 is 60 (not 40) and that of PS2, the general one.
    assert_eq!(levels(files, [(1, 0.9), (2, 0.9)])[..2], [1, 2]);
    // 65 %: now it is hard for PS1.
    assert_eq!(levels(files, [(1, 1.3), (2, 0.0)])[..2], [2, 0]);
    // The sip of PS1 carries no settings of its own: it uses the general ones (8 and 40).
    assert_eq!(levels(files, [(1, -0.3), (2, -0.9)])[..2], [-1, -2]);
}

#[test]
fn the_sensitivity_of_the_profiles_sheet_overrides_prefs_csv() {
    // Sensitivity is per game: the soft and hard of the profile sheet take precedence over those of
    // prefs.csv (8 and 40) in both directions and for the four sensors.
    let p = profile_with(&[
        "sip_puff_threshold_soft,20,percent,",
        "sip_puff_threshold,60,percent,",
    ]);
    let with: &[(&str, &[u8])] = &[("prefs.csv", PREFS), ("game.csv", &p)];
    let stem: &[(&str, &[u8])] = &[("prefs.csv", PREFS), ("game.csv", PROFILE)];
    // 0.3 kPa = 15 %: with prefs.csv it is already soft (8); with the profile sheet (20), it is not.
    assert_eq!(levels(stem, [(1, 0.3), (2, -0.3)])[..2], [1, -1]);
    assert_eq!(levels(with, [(1, 0.3), (2, -0.3)])[..2], [0, 0]);
    // 0.5 kPa = 25 %: soft with the profile sheet; 1.0 kPa = 50 %: not yet hard (60).
    assert_eq!(levels(with, [(1, 0.5), (2, -0.5)])[..2], [1, -1]);
    assert_eq!(levels(with, [(1, 1.0), (2, -1.0)])[..2], [1, -1]);
    assert_eq!(levels(with, [(1, 1.3), (2, -1.3)])[..2], [2, -2]);
    // And the profile's advanced settings still take precedence over everything.
    let q = profile_with(&["sip_puff_threshold_soft,20,percent,", "ps1.puff.soft,5"]);
    let with_advanced: &[(&str, &[u8])] = &[("prefs.csv", PREFS), ("game.csv", &q)];
    assert_eq!(levels(with_advanced, [(1, 0.3), (2, 0.3)])[..2], [1, 0]);
}

#[test]
fn a_bad_sensitivity_row_of_the_profile_does_not_override_prefs_csv() {
    // Like the firmware (`on_pref`): a row that is not a number is skipped and what is in prefs.csv remains.
    let p = profile_with(&[
        "sip_puff_threshold_soft,abc,percent,",
        "sip_puff_threshold,,percent,",
    ]);
    let files: &[(&str, &[u8])] = &[("prefs.csv", PREFS_HIGH), ("game.csv", &p)];
    // PREFS_HIGH: soft 20 and hard 60.
    assert_eq!(levels(files, [(1, 0.3), (2, 0.3)])[..2], [0, 0]);
    assert_eq!(levels(files, [(1, 0.5), (2, 1.3)])[..2], [1, 2]);
    // The preferences the simulator does not read (the delay) change nothing, not even when misspelled.
    let q = profile_with(&["sip_puff_delay_soft,123456,,x"]);
    let a: &[(&str, &[u8])] = &[("prefs.csv", PREFS_HIGH), ("game.csv", &q)];
    let b: &[(&str, &[u8])] = &[("prefs.csv", PREFS_HIGH), ("game.csv", PROFILE)];
    assert_eq!(
        levels(a, [(1, 0.5), (2, 1.3)]),
        levels(b, [(1, 0.5), (2, 1.3)])
    );
}

#[test]
fn the_sip_and_the_puff_of_the_preferences_sheet_are_independent() {
    let p = profile_with(&["ps2.sip.soft,30", "ps2.sip.hard,35"]);
    let files: &[(&str, &[u8])] = &[("game.csv", &p)];
    // Without prefs.csv the factory ones apply (8 and 40) where the profile says nothing: puff.
    assert_eq!(levels(files, [(1, 0.0), (2, 0.3)])[..2], [0, 1]);
    // Sip of PS2: soft 30, hard 35.
    assert_eq!(levels(files, [(1, 0.0), (2, -0.3)])[..2], [0, 0]);
    assert_eq!(levels(files, [(1, 0.0), (2, -0.8)])[..2], [0, -2]);
}

#[test]
fn an_empty_or_invalid_value_of_the_preferences_sheet_falls_back_to_the_general_one() {
    let p = profile_with(&[
        "ps1.puff.soft,,%,undefined",
        "ps1.puff.hard,abc,%,x",
        "ps2.puff.soft,-3,%,x",
        "ps2.puff.hard,0,%,x",
        "ps1.sip.soft,inf,%,x",
    ]);
    let files: &[(&str, &[u8])] = &[("prefs.csv", PREFS), ("game.csv", &p)];
    // The general ones of PREFS: soft 8 %, hard 40 %.
    assert_eq!(levels(files, [(1, 0.2), (2, 0.2)])[..2], [1, 1]);
    assert_eq!(levels(files, [(1, 0.9), (2, 0.9)])[..2], [2, 2]);
    assert_eq!(levels(files, [(1, -0.2), (2, 0.0)])[..2], [-1, 0]);
}

#[test]
fn the_other_rows_of_the_preferences_sheet_are_accepted_and_do_not_change_the_simulation() {
    let p = profile_with(&[
        "mouse_speed,30",
        "sip_puff_delay_soft,900,,the delay is not simulated",
        "joystick_deflection_maximum,30,,nor is the joystick",
        "ps1.fs,0.5,kPa,x",
        "ps1.hyst,5,%,x",
        "ps1.puff.release,1,%,x",
        "ps1.puff.max,99,%,x",
        "ps1.puff.delay,9000,ms,x",
        "joy.half,0.2,,x",
        "joy.dz,0.5,,x",
        "joy.expo,3,,x",
        "joy.invx,1,,x",
        "az.n,10,,x",
        "az.maxdev,500,,x",
        "led0.on,1,,a key this version does not know",
    ]);
    let with: &[(&str, &[u8])] = &[("game.csv", &p)];
    let stem: &[(&str, &[u8])] = &[("game.csv", PROFILE)];
    for pres in [
        [(1, 0.3), (2, 0.3)],
        [(1, 0.9), (2, -0.9)],
        [(1, 0.05), (2, 0.0)],
    ] {
        assert_eq!(levels(with, pres), levels(stem, pres), "{pres:?}");
    }
    // Not even the full scale the sheet states changes the kPa or the %.
    let mut s = sim();
    save(&mut s, "game.csv", &p);
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    let t = telemetry(&s.tick(10)[0]);
    assert_eq!((t.kpa[0], t.pct[0]), (1.0, 50.0));
}

#[test]
fn the_rows_of_the_staged_profile_take_effect_at_once_and_revert_removes_them() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "game.csv", PROFILE);
    stream(&mut s, true);
    s.set_pressure(1, 0.3); // 15 %
    assert_eq!(telemetry(&s.tick(10)[0]).lvl[0], 1);
    // The same profile with a new row, not saved: it takes effect at once.
    write(&mut s, "game.csv", &profile_with(&["ps1.puff.soft,20"]));
    assert_eq!(telemetry(&s.tick(20)[0]).lvl[0], 0);
    let _ = request(&mut s, json!({"cmd":"revert"}));
    stream(&mut s, true);
    assert_eq!(telemetry(&s.tick(30)[0]).lvl[0], 1);
    // Saved, it applies; and removing the profile provisionally stops applying its rows.
    save(&mut s, "game.csv", &profile_with(&["ps1.puff.soft,20"]));
    assert_eq!(telemetry(&s.tick(40)[0]).lvl[0], 0);
    let _ = request(&mut s, json!({"cmd":"stage_rm","name":"game.csv"}));
    assert_eq!(telemetry(&s.tick(50)[0]).lvl[0], 1);
}

#[test]
fn only_the_active_profile_sets_its_rows_and_its_sheet_is_the_one_read() {
    // A `prefs.csv` with a table that looks like ours does not set them: only the profile's counts.
    let fake = b"QuadStick Configuration,Version 1.1\nPreferences,,,,\nprefs.csv,,,,\n\
Preference,Value,Units,Description,\nsip_puff_threshold,40,,\nps1.puff.soft,50,%,x\n";
    let files: &[(&str, &[u8])] = &[("prefs.csv", fake), ("game.csv", PROFILE)];
    assert_eq!(
        levels(files, [(1, 0.3), (2, 0.0)])[0],
        1,
        "the psN rows of prefs.csv do not count: the factory soft (8 %) applies"
    );
    // What follows a blank line no longer belongs to the Preferences sheet.
    let p = profile_with(&["ps1.puff.soft,50", "", "ps1.puff.soft,2"]);
    let files: &[(&str, &[u8])] = &[("game.csv", &p)];
    assert_eq!(levels(files, [(1, 0.3), (2, 0.0)])[0], 0);
    // Without the table's header row there is nothing to read.
    let without_table = [PROFILE, b"\nPreferences\n\nps1.puff.soft,50\n".as_slice()].concat();
    let files: &[(&str, &[u8])] = &[("game.csv", &without_table)];
    assert_eq!(levels(files, [(1, 0.3), (2, 0.0)])[0], 1);
}

// ----------------------------------------------------------------- names and capacity

#[test]
fn invalid_name_in_the_five_commands_that_take_a_name() {
    let mut s = sim();
    let len = format!("{}.csv", "a".repeat(28));
    for n in [
        "",
        ".csv",
        "a.txt",
        "con.csv",
        "COM1.csv",
        "a b.csv",
        "a/b.csv",
        "ñ.csv",
        len.as_str(),
    ] {
        for v in [
            json!({"cmd":"read","name":n,"off":0,"len":1}),
            json!({"cmd":"stage_begin","name":n,"size":0,"crc":"00000000"}),
            json!({"cmd":"stage_data","name":n,"off":0,"data":"QUJD"}),
            json!({"cmd":"stage_end","name":n}),
            json!({"cmd":"stage_rm","name":n}),
        ] {
            let r = request(&mut s, v.clone());
            assert_eq!(code(&r), "name", "{v}");
        }
    }
    // Exactly 31 characters are valid.
    let exact = format!("{}.csv", "a".repeat(27));
    let r = request(
        &mut s,
        json!({"cmd":"stage_begin","name":exact,"size":0,"crc":"00000000"}),
    );
    assert!(is_ok(&r));
}

#[test]
fn capacity_of_64_kib_in_total() {
    let large = |n: usize| vec![b'x'; n];
    let mut s = sim();
    // A single file: 65,536 fit, 65,537 do not.
    let r = begin(&mut s, "prefs.csv", &large(65_537));
    assert_eq!(code(&r), "space");
    let r = begin(&mut s, "prefs.csv", &large(65_536));
    assert!(is_ok(&r));

    // Across all the active files.
    let mut s = sim();
    save(&mut s, "prefs.csv", &large(40_000));
    let r = begin(&mut s, "game.csv", &large(25_537));
    assert_eq!(code(&r), "space");
    let r = begin(&mut s, "game.csv", &large(25_536));
    assert!(is_ok(&r));
    // When replacing the same file the new one counts, not the old one.
    let r = begin(&mut s, "PREFS.csv", &large(40_000 + 25_536));
    assert!(is_ok(&r), "{r:?}");
    let r = begin(&mut s, "prefs.csv", &large(65_537));
    assert_eq!(code(&r), "space");
    // The staged profile already counts.
    let mut s = sim();
    save(&mut s, "prefs.csv", &large(40_000));
    write(&mut s, "game.csv", &large(25_536));
    let r = begin(&mut s, "game.csv", &large(25_537));
    assert_eq!(code(&r), "space");
    // Neither a `space` nor anything changes the active set.
    assert_eq!(s.staged().written, ["game.csv"]);
}

#[test]
fn a_single_profile_saved_or_staged() {
    // The firmware prior to slots (without `hello.slots`).
    let mut s = no_slots();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "game_a.csv", PROFILE);
    // A second profile: space (§3, «Cambiar de perfil»), with any capitalisation.
    let r = begin(&mut s, "game_b.csv", PROFILE);
    assert_eq!(code(&r), "space");
    // Replacing the same profile (case-insensitively) if it fits.
    let r = begin(&mut s, "GAME_A.CSV", PROFILE);
    assert!(is_ok(&r));
    // `prefs.csv`, in any capitalisation, is not a profile.
    let r = begin(&mut s, "PrEfS.cSv", PREFS);
    assert!(is_ok(&r));
    // With the old one removed (`stage_rm`), the new one fits.
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"game_a.csv"}));
    assert!(is_ok(&r));
    write(&mut s, "game_b.csv", PROFILE);
    // ...and now the staged one counts: a third gives `space`.
    let r = begin(&mut s, "game_c.csv", PROFILE);
    assert_eq!(code(&r), "space");
    // The space leaves nothing changed.
    assert_eq!(s.staged().written, ["game_b.csv"]);
    assert_eq!(s.staged().deleted, ["game_a.csv"]);
    // And a `revert` brings back the old profile and removes the new one.
    let _ = request(&mut s, json!({"cmd":"revert"}));
    assert_eq!(status(&mut s)["profile"], json!("game_a.csv"));
}

#[test]
fn stage_begin_abandons_the_file_in_progress_but_not_if_it_fails() {
    let mut s = sim();
    let _ = begin(&mut s, "a.csv", b"abcd");
    let _ = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":0,"data":b64(b"ab")}),
    );
    // A stage_begin that fails does not abandon the previous one...
    let r = request(
        &mut s,
        json!({"cmd":"stage_begin","name":"con.csv","size":1,"crc":"00000000"}),
    );
    assert_eq!(code(&r), "name");
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"a.csv","off":2,"data":b64(b"cd")}),
    );
    assert!(is_ok(&r), "{r:?}");
    // ...one that succeeds does.
    let _ = begin(&mut s, "b.csv", b"xy");
    let r = request(&mut s, json!({"cmd":"stage_end","name":"a.csv"}));
    assert_eq!(code(&r), "nofile");
    // And it starts over from zero (off 0).
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"b.csv","off":1,"data":b64(b"y")}),
    );
    assert_eq!(code(&r), "args");
    let r = request(
        &mut s,
        json!({"cmd":"stage_data","name":"b.csv","off":0,"data":b64(b"xy")}),
    );
    assert!(is_ok(&r));
}

#[test]
fn stage_rm_and_its_cases() {
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "game.csv", PROFILE);
    let flash = s.flash().clone();

    // Removing the profile: it stops being active, `status.profile` is null and the flash is untouched.
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"GAME.csv"}));
    assert!(is_ok(&r));
    let st = status(&mut s);
    assert_eq!(st["staged"], json!([]));
    assert_eq!(st["removed"], json!(["game.csv"]));
    assert_eq!(st["profile"], Value::Null);
    assert_eq!(*s.flash(), flash);
    assert_eq!(ls(&mut s).len(), 2, "`ls` still shows what is saved");
    // It is no longer among the active ones.
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"game.csv"}));
    assert_eq!(code(&r), "nofile");
    // Writing it again: only in `staged`.
    write(&mut s, "game.csv", PROFILE);
    let st = status(&mut s);
    assert_eq!(st["staged"], json!(["game.csv"]));
    assert_eq!(st["removed"], json!([]));
    // Removing a file that replaced one in flash: the one in flash will be deleted.
    let _ = request(&mut s, json!({"cmd":"revert"}));
    write(&mut s, "prefs.csv", PREFS_HIGH);
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"prefs.csv"}));
    assert!(is_ok(&r));
    let st = status(&mut s);
    assert_eq!(st["staged"], json!([]));
    assert_eq!(
        st["removed"],
        json!(["prefs.csv"]),
        "the one in flash will indeed be deleted"
    );
    assert_eq!(st["profile"], json!("game.csv"));

    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "ram_only.csv", PROFILE);
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"ram_only.csv"}));
    assert!(is_ok(&r));
    let st = status(&mut s);
    assert_eq!(
        (st["staged"].clone(), st["removed"].clone()),
        (json!([]), json!([]))
    );
    assert_eq!(st["profile"], Value::Null);
}

#[test]
fn upper_case_is_kept_and_the_order_is_by_lower_case() {
    let mut s = sim();
    save(&mut s, "PREFS.CSV", PREFS);
    save(&mut s, "ZZ_Game.CSV", PROFILE);
    // `prefs.csv` is always saved this way; the profile keeps its own.
    assert_eq!(
        s.flash().keys().collect::<Vec<_>>(),
        ["ZZ_Game.CSV", "prefs.csv"]
    );
    // `ls` and `status` sort by the lower-case name: prefs before zz.
    let names: Vec<String> = ls(&mut s).into_iter().map(|(n, _)| n).collect();
    assert_eq!(names, ["prefs.csv", "ZZ_Game.CSV"]);
    write(&mut s, "ZZ_Game.CSV", PROFILE);
    write(&mut s, "Prefs.csv", PREFS_HIGH);
    let st = status(&mut s);
    assert_eq!(st["staged"], json!(["prefs.csv", "ZZ_Game.CSV"]));
    assert_eq!(st["profile"], json!("ZZ_Game.CSV"));
    assert_eq!(s.staged().written, ["prefs.csv", "ZZ_Game.CSV"]);
    // `read` is case-insensitive.
    let r = request(
        &mut s,
        json!({"cmd":"read","name":"zz_game.csv","off":0,"len":4}),
    );
    assert!(is_ok(&r));
}

#[test]
fn zero_joycal_and_stream() {
    let mut s = sim();
    for cmd in ["zero", "joycal"] {
        let r = request(&mut s, json!({"cmd":cmd}));
        assert_eq!(Value::Object(r), json!({"id":1,"ok":true}), "{cmd}");
    }
    let r = request(&mut s, json!({"cmd":"stream","on":true}));
    assert_eq!(Value::Object(r), json!({"id":1,"ok":true}));
    assert_eq!(s.tick(30).len(), 3);
    let r = request(&mut s, json!({"cmd":"stream","on":false}));
    assert!(is_ok(&r));
    assert!(s.tick(60).is_empty());
}

#[test]
fn the_short_replies_are_only_id_and_ok() {
    let mut s = sim();
    let r = request(&mut s, json!({"cmd":"revert","id":12}));
    assert_eq!(Value::Object(r), json!({"id":12,"ok":true}));
    let begin_r = begin(&mut s, "a.csv", b"x");
    assert_eq!(Value::Object(begin_r), json!({"id":1,"ok":true}));
}

#[test]
fn the_crcs_of_ls_are_the_real_ones() {
    let mut s = sim();
    save(&mut s, "a.csv", b"123456789");
    let r = request(&mut s, json!({"cmd":"ls"}));
    assert_eq!(
        r["files"],
        json!([{"name":"a.csv","size":9,"crc":"cbf43926"}])
    );
}

#[test]
fn clean_initial_state() {
    let mut s = sim();
    assert!(s.flash().is_empty());
    assert_eq!(s.staged(), Staged::default());
    let st = status(&mut s);
    assert_eq!(st["staged"], json!([]));
    assert_eq!(st["profile"], Value::Null);
    assert!(s.tick(1000).is_empty(), "stream off at start-up");
}

#[test]
#[should_panic(expected = "sensor")]
fn setting_the_pressure_of_a_sensor_that_does_not_exist_is_a_caller_error() {
    sim().set_pressure(5, 1.0);
}

#[test]
fn a_pressure_that_is_not_a_number_is_taken_as_zero() {
    let mut s = sim();
    stream(&mut s, true);
    s.set_pressure(1, f32::NAN);
    s.set_pressure(2, f32::INFINITY);
    let l = s.tick(10);
    let t = telemetry(&l[0]);
    assert_eq!(t.kpa, [0.0; 4]);
}

#[test]
fn each_of_the_six_sensitivity_preferences_of_the_profiles_sheet_is_applied() {
    // A mutation that left only two of the six surviving. With `prefs.csv` at 8 and 40,
    // 0.4 kPa (20 %) is soft and 1.0 kPa (50 %) is hard; each profile row moves one of the two directions.
    let stem: &[(&str, &[u8])] = &[("prefs.csv", PREFS), ("game.csv", PROFILE)];
    assert_eq!(levels(stem, [(1, 0.4), (2, -0.4)])[..2], [1, -1]);
    assert_eq!(levels(stem, [(1, 1.0), (2, -1.0)])[..2], [2, -2]);
    // (profile row, puff and sip pressures, levels that come out for the puff and for the sip)
    type Case = (&'static str, [(u8, f32); 2], [i8; 2]);
    let cases: [Case; 6] = [
        // For both directions.
        (
            "sip_puff_threshold_soft,30,percent,",
            [(1, 0.4), (2, -0.4)],
            [0, 0],
        ),
        (
            "sip_puff_threshold,60,percent,",
            [(1, 1.0), (2, -1.0)],
            [1, -1],
        ),
        // Only the sip.
        (
            "sip_threshold_soft,30,percent,",
            [(1, 0.4), (2, -0.4)],
            [1, 0],
        ),
        ("sip_threshold,60,percent,", [(1, 1.0), (2, -1.0)], [2, -1]),
        // Only the puff.
        (
            "puff_threshold_soft,30,percent,",
            [(1, 0.4), (2, -0.4)],
            [0, -1],
        ),
        ("puff_threshold,60,percent,", [(1, 1.0), (2, -1.0)], [1, -2]),
    ];
    for (row, pressures, expected) in cases {
        let p = profile_with(&[row]);
        let files: &[(&str, &[u8])] = &[("prefs.csv", PREFS), ("game.csv", &p)];
        assert_eq!(levels(files, pressures)[..2], expected, "{row}");
    }
}

// ------------------------------------------------------------------------------ slots

/// A minimal profile with its name in the header: the hard puff of the left tube gives `A`.
fn profile_named(name: &str) -> Vec<u8> {
    profile_with_button(name, "A")
}

/// A minimal profile with its name in the header: the hard puff of the left tube gives `button`.
fn profile_with_button(name: &str, button: &str) -> Vec<u8> {
    format!(
        "QuadStick Configuration,Version 1.5,,{name}\nProfile Name,,Left Joystick,,,,,,,,Comments\n\
{name},,,,,,,,,,\nXbox Outputs,Function,usb,,,,,,,,\n{button},normal,mp_left_puff,,,,,,,,\n"
    )
    .into_bytes()
}

/// Handles a request and returns all the lines read as objects, events included and in order.
fn request_with_events(s: &mut Simulator, mut v: Value) -> Vec<Map<String, Value>> {
    if let Some(o) = v.as_object_mut() {
        o.entry("id").or_insert(json!(1));
    }
    s.handle(&format!("{v}\n"))
        .iter()
        .map(|l| object(serde_json::from_str(l).unwrap()))
        .collect()
}

/// The `n` of the `slot` events of some lines.
fn slot_events(lines: &[Map<String, Value>]) -> Vec<u64> {
    lines
        .iter()
        .filter(|m| m.get("ev") == Some(&json!("slot")))
        .map(|m| m["n"].as_u64().unwrap())
        .collect()
}

/// The `n` of the `slot` events of some text lines.
fn slot_events_of(lines: &[String]) -> Vec<u64> {
    let objects: Vec<Map<String, Value>> = lines
        .iter()
        .map(|l| object(serde_json::from_str(l).unwrap()))
        .collect();
    slot_events(&objects)
}

/// The files of the slots according to `status.slots`.
fn slots_files(st: &Map<String, Value>) -> Vec<Value> {
    st["slots"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["file"].clone())
        .collect()
}

/// Writes and saves `a.csv` and `b.csv` and a `slots.csv` that puts them in slots 1 and 2.
fn controller_with_two_slots() -> Simulator {
    let mut s = sim();
    write(&mut s, "prefs.csv", PREFS);
    write(&mut s, "a.csv", &profile_named("a.csv"));
    // b.csv gives `B` where a.csv gives `A`: the telemetry says which one is running.
    write(&mut s, "b.csv", &profile_with_button("b.csv", "B"));
    write(
        &mut s,
        "slots.csv",
        b"slot,1,a.csv,0050FF\nslot,2,b.csv,FF8800\nhold_ms,2000\ndirection,puff\n",
    );
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    s
}

#[test]
fn hello_and_status_report_the_slots() {
    let mut s = sim();
    let r = request(&mut s, json!({"cmd":"hello"}));
    assert_eq!(r["slots"], json!(5));
    let st = status(&mut s);
    assert_eq!(st["slot"], Value::Null);
    assert_eq!(st["slots"].as_array().unwrap().len(), 5);
    for (i, r) in st["slots"].as_array().unwrap().iter().enumerate() {
        assert_eq!(*r, json!({"n": i + 1, "file": null, "color": "0050FF"}));
    }
    // And it is read with the app's codec.
    let e = StagedStatus::from(&st).unwrap();
    assert_eq!(e.slot, None);
    assert_eq!(e.slots.unwrap().len(), 5);
}

#[test]
fn several_profiles_fit_and_the_sixth_does_not() {
    let mut s = sim();
    write(&mut s, "prefs.csv", PREFS);
    write(&mut s, "slots.csv", b"");
    for i in 1..=5 {
        let n = format!("p{i}.csv");
        write(&mut s, &n, &profile_named(&n));
    }
    // With 5 active profiles, the sixth does not fit (`prefs.csv` and `slots.csv` do not count)...
    let r = begin(&mut s, "p6.csv", &profile_named("p6.csv"));
    assert_eq!(code(&r), "space");
    // ...but replacing one of them, with other capitalisation, does, and so do the reserved ones.
    assert!(is_ok(&begin(&mut s, "P3.csv", b"")));
    assert!(is_ok(&begin(&mut s, "SLOTS.CSV", b"")));
    assert!(is_ok(&begin(&mut s, "Prefs.csv", PREFS)));
    // Saved, it stays the same.
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r), "{r:?}");
    assert_eq!(s.flash().len(), 7);
    let r = begin(&mut s, "p6.csv", b"");
    assert_eq!(code(&r), "space");
    // `slots.csv` is always saved in lower case.
    write(&mut s, "SLOTS.CSV", b"");
    assert_eq!(s.staged().written, ["slots.csv"]);
    // Removing one, the sixth fits.
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"p1.csv"}));
    assert!(is_ok(&r));
    assert!(is_ok(&begin(&mut s, "p6.csv", b"")));
}

#[test]
fn the_active_slot_decides_the_profile() {
    let mut s = controller_with_two_slots();
    let st = status(&mut s);
    assert_eq!(
        (st["slot"].clone(), st["profile"].clone()),
        (json!(1), json!("a.csv"))
    );
    assert_eq!(
        slots_files(&st),
        [
            json!("a.csv"),
            json!("b.csv"),
            Value::Null,
            Value::Null,
            Value::Null
        ]
    );
    assert_eq!(st["slots"][1]["color"], json!("FF8800"));
    assert_eq!(st["factory"], json!(false));
    // The telemetry comes from the active slot's profile.
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x1000);

    let l = request_with_events(&mut s, json!({"cmd":"slot","n":2}));
    assert_eq!(slot_events(&l), [2]);
    // The same puff now gives the `B` of b.csv, not the `A` of a.csv.
    assert_eq!(telemetry(&s.tick(20)[0]).pad.buttons, 0x2000);
    let st = status(&mut s);
    assert_eq!(
        (st["slot"].clone(), st["profile"].clone()),
        (json!(2), json!("b.csv"))
    );
    // Requesting the slot that is already active is not a change: no event.
    let l = request_with_events(&mut s, json!({"cmd":"slot","n":2}));
    assert!(slot_events(&l).is_empty());
    assert!(is_ok(l.last().unwrap()));
}

/// Removing the profile of the active slot (and those of the others) announces `slot` = 0 when the active one is left with none, without
/// the app polling `status`: the controller runs what is staged, so the event comes out when the change is prepared, and the `commit` that
/// saves it repeats nothing.
#[test]
fn removing_the_profile_of_the_active_slot_emits_slot_0() {
    let mut s = controller_with_two_slots();
    assert_eq!(status(&mut s)["slot"], json!(1));
    // Without 1, the controller moves to 2 (and announces it); without 2 none remains: slot 0.
    let l = request_with_events(&mut s, json!({"cmd":"stage_rm","name":"a.csv"}));
    assert_eq!(slot_events(&l), vec![2], "{l:?}");
    let l = request_with_events(&mut s, json!({"cmd":"stage_rm","name":"b.csv"}));
    assert_eq!(slot_events(&l), vec![0], "{l:?}");
    assert_eq!(l.iter().position(|m| m.get("ev").is_some()), Some(0));
    assert_eq!(status(&mut s)["slot"], Value::Null);
    let l = request_with_events(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(l.last().unwrap()), "{l:?}");
    assert_eq!(slot_events(&l), Vec::<u64>::new(), "{l:?}");
    assert_eq!(status(&mut s)["slot"], Value::Null);
}

#[test]
fn without_slots_csv_the_profile_is_the_first_non_reserved_one() {
    let mut s = sim();
    write(&mut s, "zeta.csv", &profile_named("zeta.csv"));
    write(&mut s, "alpha.csv", &profile_named("alpha.csv"));
    let st = status(&mut s);
    assert_eq!(st["profile"], json!("alpha.csv"));
    assert_eq!(st["slot"], Value::Null);
    // And no slot can be chosen: there is no `slots.csv`.
    let r = request(&mut s, json!({"cmd":"slot","n":1}));
    assert_eq!(code(&r), "args");
}

#[test]
fn slot_to_an_empty_slot_gives_args() {
    let mut s = controller_with_two_slots();
    for n in [
        json!(3),
        json!(0),
        json!(6),
        json!(300),
        json!("2"),
        json!(2.5),
        json!(-1),
        Value::Null,
    ] {
        let r = request(&mut s, json!({"cmd":"slot","n":n}));
        assert_eq!(code(&r), "args", "n = {n}");
    }
    let r = request(&mut s, json!({"cmd":"slot"}));
    assert_eq!(code(&r), "args");
    // None changes anything.
    assert_eq!(status(&mut s)["slot"], json!(1));
}

#[test]
fn the_slot_event_goes_before_the_reply() {
    let mut s = controller_with_two_slots();
    let l = request_with_events(&mut s, json!({"cmd":"slot","n":2,"id":12}));
    assert_eq!(l.len(), 2, "{l:?}");
    assert_eq!(l[0], object(json!({"ev":"slot","n":2})));
    assert_eq!(l[1], object(json!({"id":12,"ok":true})));
    // The event is read with the app's codec.
    let lines = s.handle("{\"id\":13,\"cmd\":\"slot\",\"n\":1}\n");
    assert_eq!(decode(&lines[0]).unwrap(), Incoming::Slot { n: 1 });
}

#[test]
fn the_slot_command_is_staged_and_commit_saves_it() {
    // Not saved: revert goes back to the saved one, with its event.
    let mut s = controller_with_two_slots();
    let _ = request(&mut s, json!({"cmd":"slot","n":2}));
    let l = request_with_events(&mut s, json!({"cmd":"revert"}));
    assert_eq!(slot_events(&l), [1]);
    assert_eq!(status(&mut s)["slot"], json!(1));
    // Unplugging also loses it, and at boot there is no event.
    let _ = request(&mut s, json!({"cmd":"slot","n":2}));
    s.unplug();
    s.plug_in();
    let l = request_with_events(&mut s, json!({"cmd":"status"}));
    assert!(slot_events(&l).is_empty());
    assert_eq!(l[0]["slot"], json!(1));

    // With `commit` (nothing else to save) the slot survives revert, DTR and unplugging.
    let _ = request(&mut s, json!({"cmd":"slot","n":2}));
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r));
    let l = request_with_events(&mut s, json!({"cmd":"revert"}));
    assert!(slot_events(&l).is_empty());
    s.dtr(true);
    s.dtr(false);
    s.unplug();
    s.plug_in();
    assert_eq!(status(&mut s)["profile"], json!("b.csv"));
}

#[test]
fn a_commit_with_busy_does_not_save_the_slot() {
    let mut s = controller_with_two_slots();
    let _ = request(&mut s, json!({"cmd":"slot","n":2}));
    write(&mut s, "prefs.csv", PREFS_HIGH);
    s.fail_next_commit();
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert_eq!(code(&r), "busy");
    let _ = request(&mut s, json!({"cmd":"revert"}));
    assert_eq!(status(&mut s)["slot"], json!(1));
}

#[test]
fn dtr_returns_to_the_saved_slot_and_notifies_on_open() {
    let mut s = controller_with_two_slots();
    let _ = request(&mut s, json!({"cmd":"slot","n":2}));
    // On opening the port (rising edge) the event comes out with whatever the controller answers next.
    s.dtr(true);
    let l = request_with_events(&mut s, json!({"cmd":"status"}));
    assert_eq!(slot_events(&l), [1]);
    assert_eq!(l.last().unwrap()["slot"], json!(1));
    // On closing it, the notice is lost with the port.
    let _ = request(&mut s, json!({"cmd":"slot","n":2}));
    s.dtr(false);
    let l = request_with_events(&mut s, json!({"cmd":"status"}));
    assert!(slot_events(&l).is_empty());
    assert_eq!(l[0]["slot"], json!(1));
}

#[test]
fn at_start_up_an_empty_saved_slot_moves_to_the_first_one_with_a_profile() {
    let mut s = controller_with_two_slots();
    let _ = request(&mut s, json!({"cmd":"slot","n":2}));
    let _ = request(&mut s, json!({"cmd":"commit"}));
    // b.csv is deleted and a slots.csv that no longer names it is written: the active one moves to slot 1, with its
    // event, and the commit saves it.
    let r = request(&mut s, json!({"cmd":"stage_rm","name":"b.csv"}));
    assert!(is_ok(&r));
    let st = status(&mut s);
    assert_eq!(
        (st["slot"].clone(), st["profile"].clone()),
        (json!(1), json!("a.csv"))
    );
    write(&mut s, "slots.csv", b"slot,1,a.csv,0050FF\n");
    let r = request(&mut s, json!({"cmd":"commit"}));
    assert!(is_ok(&r));
    s.unplug();
    s.plug_in();
    assert_eq!(status(&mut s)["profile"], json!("a.csv"));

    // Without any slot with a profile: `slot` null, `profile` null and the factory one.
    write(&mut s, "slots.csv", b"");
    let st = status(&mut s);
    assert_eq!(
        (
            st["slot"].clone(),
            st["profile"].clone(),
            st["factory"].clone()
        ),
        (Value::Null, Value::Null, json!(true))
    );
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.rt, 255, "factory profile");
}

#[test]
fn a_slot_with_a_missing_or_repeated_file_counts_as_empty() {
    let mut s = sim();
    write(&mut s, "a.csv", &profile_named("a.csv"));
    write(
        &mut s,
        "slots.csv",
        b"slot,1,missing.csv,0050FF\r\nslot,2,A.CSV,00FF00\nslot,3,a.csv,FF0000\n\
slot,4,prefs.csv,0050FF\nslot,5,slots.csv,zzzzzz\nslot,9,a.csv,0050FF\ngarbage\n",
    );
    let st = status(&mut s);
    // Slot 1 points to a file that is not there; 3 repeats that of 2 (the lower wins); 4 and 5
    // name reserved files. Slot 5 carries a bad colour: the default one.
    assert_eq!(
        slots_files(&st),
        [
            Value::Null,
            json!("A.CSV"),
            Value::Null,
            Value::Null,
            Value::Null
        ]
    );
    assert_eq!(st["slots"][1]["color"], json!("00FF00"));
    assert_eq!(st["slots"][4]["color"], json!("0050FF"));
    assert_eq!(
        (st["slot"].clone(), st["profile"].clone()),
        (json!(2), json!("a.csv"))
    );
    // When the missing file appears, slot 1 fills (the active one does not change).
    write(&mut s, "missing.csv", &profile_named("missing.csv"));
    let st = status(&mut s);
    assert_eq!(st["slots"][0]["file"], json!("missing.csv"));
    assert_eq!(st["slot"], json!(2));
}

#[test]
fn writing_slots_csv_activates_the_first_slot_with_an_event() {
    let mut s = sim();
    write(&mut s, "a.csv", &profile_named("a.csv"));
    let data = b"slot,1,a.csv,0050FF\n";
    let _ = begin(&mut s, "slots.csv", data);
    let _ = request(
        &mut s,
        json!({"cmd":"stage_data","name":"slots.csv","off":0,"data":b64(data)}),
    );
    let l = request_with_events(&mut s, json!({"cmd":"stage_end","name":"slots.csv"}));
    assert_eq!(slot_events(&l), [1]);
    // Removing it leaves no slot (`slot` event 0: none active) and goes back to the first profile.
    let l = request_with_events(&mut s, json!({"cmd":"stage_rm","name":"slots.csv"}));
    assert_eq!(slot_events(&l), [0]);
    let st = status(&mut s);
    assert_eq!(
        (st["slot"].clone(), st["profile"].clone()),
        (Value::Null, json!("a.csv"))
    );
}

#[test]
fn the_switch_gesture_emits_the_event() {
    let mut s = controller_with_two_slots();
    // An empty slot in the middle is skipped, and from the last it wraps to the first.
    write(&mut s, "c.csv", &profile_named("c.csv"));
    write(
        &mut s,
        "slots.csv",
        b"slot,1,a.csv,0050FF\nslot,2,b.csv,FF8800\nslot,4,c.csv,0050FF\n",
    );
    let _ = request(&mut s, json!({"cmd":"commit"}));
    assert_eq!(slot_events_of(&s.switch_gesture()), [2]);
    assert_eq!(slot_events_of(&s.switch_gesture()), [4]);
    assert_eq!(status(&mut s)["profile"], json!("c.csv"));
    assert_eq!(slot_events_of(&s.switch_gesture()), [1]);
    assert_eq!(slot_events_of(&s.switch_gesture()), [2]);
    // The gesture saves it at once: revert and unplugging do not undo it.
    let l = request_with_events(&mut s, json!({"cmd":"revert"}));
    assert!(slot_events(&l).is_empty());
    s.unplug();
    s.plug_in();
    assert_eq!(status(&mut s)["slot"], json!(2));
    // Unplugged it does nothing.
    s.unplug();
    assert!(s.switch_gesture().is_empty());
    s.plug_in();
    assert_eq!(status(&mut s)["slot"], json!(2));
    // With a single slot with a profile, or without slots.csv, there is no change or event.
    let mut s = sim();
    write(&mut s, "a.csv", &profile_named("a.csv"));
    assert!(s.switch_gesture().is_empty());
    write(&mut s, "slots.csv", b"slot,3,a.csv,0050FF\n");
    assert!(s.switch_gesture().is_empty());
    assert_eq!(status(&mut s)["slot"], json!(3));
}

#[test]
fn without_slots_it_behaves_as_before() {
    let mut s = no_slots();
    let r = request(&mut s, json!({"cmd":"hello"}));
    assert!(!r.contains_key("slots"), "{r:?}");
    save(&mut s, "a.csv", &profile_named("a.csv"));
    let st = status(&mut s);
    assert!(
        !st.contains_key("slot") && !st.contains_key("slots"),
        "{st:?}"
    );
    // The second profile still gives `space`. `slots.csv` is a reserved name of `protocol` on all
    // controllers (like `prefs.csv`), so it does not count as a second profile; the app never writes it on a controller
    // without slots.
    let r = begin(&mut s, "b.csv", b"");
    assert_eq!(code(&r), "space");
    let r = begin(&mut s, "slots.csv", b"");
    assert!(is_ok(&r), "{r:?}");
    // And the `slot` command is not known to it.
    let r = request(&mut s, json!({"cmd":"slot","n":1}));
    assert_eq!(code(&r), "cmd");
    assert!(s.switch_gesture().is_empty());
}

/// LNK-10: a reply that echoes what the app sent (an unknown command, an invalid name) never exceeds the line limit,
/// even when the request is close to it or its text grows when escaped.
#[test]
fn replies_that_echo_the_request_fit_in_a_line() {
    // Close to the limit as is, and quotes, which grow when the name is quoted and escaped again.
    let requests = [
        json!({"id": 1, "cmd": "x".repeat(990)}),
        json!({"id": 1, "cmd": "read", "name": "x".repeat(950), "off": 0, "len": 1}),
        json!({"id": 1, "cmd": "read", "name": "\"".repeat(450), "off": 0, "len": 1}),
    ];
    for p in requests {
        let text = format!("{p}\n");
        assert!(text.len() <= protocol::MAX_LINE, "the request itself fits");
        let mut s = sim();
        let replies = s.handle(&text);
        assert_eq!(replies.len(), 1, "{replies:?}");
        let r = &replies[0];
        assert!(r.len() <= protocol::MAX_LINE, "{} bytes: {r}", r.len());
        assert!(matches!(decode(r), Ok(Incoming::Reply { .. })), "{r}");
    }
}

/// LNK-01: rows the way the app and the QuadStick write them, with a comment in K and the action name in L, a quoted
/// note with a comma, and the input in D: the simulated pad runs them, like the firmware.
#[test]
fn rows_with_comments_action_names_and_quotes_run() {
    let profile = b"QuadStick Configuration,Version 1.5,,c.csv\nProfile Name,,C,,,,,,,,Comments\nc.csv,,,,,,,,,,\n\
Xbox Outputs,Function,usb,,,,,,,,\n\
A,normal,mp_left_puff,,,,,,,,Jump in the game,Jump\n\
B,normal,mp_left_sip,,,,,,,,\"crouch, then slide\",Crouch\n\
X,normal,,mp_center_puff,,,,,,,,\n";
    let mut s = sim();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "c.csv", profile);
    stream(&mut s, true);
    s.set_pressure(1, 1.0);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0x1000);
    s.set_pressure(1, -1.0);
    assert_eq!(telemetry(&s.tick(20)[0]).pad.buttons, 0x2000);
    s.set_pressure(1, 0.0);
    s.set_pressure(2, 1.0);
    assert_eq!(telemetry(&s.tick(30)[0]).pad.buttons, 0x4000);
}

// ------------------------------------------------------------- the rev05b board and the lip

/// The rev05b, as its firmware announces itself: the four sensors (MPXV7002, 2 kPa), the lip (by the middle minijack) and
/// the joystick.
fn rev05b() -> Simulator {
    Simulator::new(SimConfig::for_board("rev05b").expect("the rev05b exists"))
}

#[test]
fn the_rev05b_reports_four_sensors_the_lip_the_joystick_and_the_in_jack() {
    let mut s = rev05b();
    let r = request(&mut s, json!({"cmd":"hello","id":0}));
    assert_eq!(r["board"], json!("rev05b"));
    assert_eq!(
        r["fitted"],
        json!({"ps":[true,true,true,true],"lip":true,"joy":true,"in":true})
    );
    assert_eq!(r["fs_kpa"], json!([2.0, 2.0, 2.0, 2.0]));
}

#[test]
fn the_boards_are_chosen_by_name() {
    assert_eq!(SimConfig::for_board("rev04b"), Some(SimConfig::default()));
    assert_eq!(
        SimConfig::for_board("rev05b").map(|c| c.board),
        Some("rev05b".to_owned())
    );
    assert_eq!(SimConfig::for_board("rev05c"), None);
    assert_eq!(SimConfig::for_board(""), None);
}

#[test]
fn the_lip_goes_in_the_telemetry_where_it_is_fitted() {
    let mut s = rev05b();
    stream(&mut s, true);
    assert_eq!(telemetry(&s.tick(10)[0]).lip, 0.0, "at rest");
    s.set_lip(0.5);
    assert_eq!(telemetry(&s.tick(20)[0]).lip, 0.5);
    s.set_lip(1.7);
    assert_eq!(telemetry(&s.tick(30)[0]).lip, 1.0, "from 0 to 1");
    s.set_lip(-0.2);
    assert_eq!(telemetry(&s.tick(40)[0]).lip, 0.0, "from 0 to 1");
    s.set_lip(f32::NAN);
    assert_eq!(telemetry(&s.tick(50)[0]).lip, 0.0, "not a number: at rest");
    // The rev04b has no lip: 0 whatever is set.
    let mut s = sim();
    stream(&mut s, true);
    s.set_lip(0.5);
    assert_eq!(telemetry(&s.tick(10)[0]).lip, 0.0);
}

#[test]
fn a_lip_row_fires_with_the_lip_pressed() {
    let profile = b"QuadStick Configuration,Version 1.5,,m.csv\nProfile Name\nm.csv\n\
Xbox Outputs,Function,usb\nA,normal,lip\n";
    let mut s = rev05b();
    save(&mut s, "prefs.csv", PREFS);
    save(&mut s, "m.csv", profile);
    stream(&mut s, true);
    assert_eq!(telemetry(&s.tick(10)[0]).pad.buttons, 0);
    // Past lip_position_minimum (8 % by default) a button is pressed, like the firmware.
    s.set_lip(0.6);
    assert_eq!(telemetry(&s.tick(20)[0]).pad.buttons, 0x1000);
    s.set_lip(0.0);
    assert_eq!(telemetry(&s.tick(30)[0]).pad.buttons, 0);
}

// ------------------------------------------------------------- the bootrom and the update without buttons

/// The `hello` of the simulator, typed.
fn hello(s: &mut Simulator) -> Hello {
    Hello::from(&request(s, json!({"cmd":"hello"}))).unwrap()
}

fn v(text: &str) -> protocol::uf2::FwVersion {
    protocol::uf2::FwVersion::parse(text).unwrap()
}

fn image(board: &str, version: &str) -> Vec<u8> {
    // The simulated flash is the old layout: its images are the 0.2.x family (task 11 brings the new one).
    protocol::uf2::synthetic_image(protocol::uf2::legacy_family(board).unwrap(), &v(version))
}

fn table() -> Vec<u8> {
    protocol::uf2::encode(protocol::uf2::FAMILY_ABSOLUTE, 0x1000_0000, &[0u8; 256])
}

/// `bootsel` answers `ok` and then the controller is in BOOTSEL: the reply goes out first, and the reboot happens on
/// the next `tick` (or when the port closes), as on the controller.
#[test]
fn bootsel_answers_and_then_the_drive_appears() {
    let mut s = sim();
    let h = hello(&mut s);
    assert!(h.bootsel && !h.trial);
    assert_eq!(h.part.as_deref(), Some("A"));
    assert!(is_ok(&request(&mut s, json!({"cmd":"bootsel"}))));
    assert!(s.in_bootsel());
    assert!(
        s.plugged_in(),
        "the port is still there until the reply has gone out"
    );
    assert!(s.tick(10).is_empty());
    assert!(!s.plugged_in() && s.in_bootsel());
    assert!(s.handle("{\"id\":2,\"cmd\":\"hello\"}\n").is_empty());
    // Closing the port also lets the reboot happen.
    let mut s = sim();
    request(&mut s, json!({"cmd":"bootsel"}));
    s.dtr(true);
    s.dtr(false);
    assert!(!s.plugged_in() && s.in_bootsel());
}

/// A v1 older than 0.2.0: no `bootsel`, `part` or `trial` in `hello`, `bootsel` is an unknown command and the 1200-baud
/// touch does nothing.
#[test]
fn an_older_v1_does_not_know_bootsel() {
    let mut s = Simulator::new(SimConfig {
        bootsel: false,
        partition_table: false,
        ..SimConfig::default()
    });
    let h = hello(&mut s);
    assert!(!h.bootsel && h.part.is_none() && !h.trial);
    let line = s.handle("{\"id\":2,\"cmd\":\"hello\"}\n")[0].clone();
    for field in ["bootsel", "part", "trial"] {
        assert!(!line.contains(field), "{field}: {line}");
    }
    assert_eq!(code(&request(&mut s, json!({"cmd":"bootsel"}))), "cmd");
    assert!(!s.touch_1200());
    assert!(s.plugged_in());
}

/// Holding BOOTSEL while plugging in: the drive. A v1 image without a table is refused (the bootrom does not admit the
/// family), the table goes in and the drive comes back (no image left), and then the image boots on trial in A and buys
/// itself after its first `hello`. The profiles (the data partition) are not touched.
#[test]
fn an_older_v1_takes_the_table_and_then_the_image() {
    let mut s = Simulator::new(SimConfig {
        bootsel: false,
        partition_table: false,
        fw: "0.1.0".into(),
        ..SimConfig::default()
    });
    save(&mut s, "prefs.csv", PREFS);
    s.plug_in_holding_bootsel();
    assert!(s.in_bootsel() && !s.plugged_in());
    assert_eq!(
        s.bootrom_write(&image("rev04b", "0.2.0")),
        simulator::BootromWrite::Refused
    );
    assert!(s.in_bootsel());
    assert_eq!(s.bootrom_write(&table()), simulator::BootromWrite::Accepted);
    assert!(
        s.in_bootsel(),
        "with the table and no image, the drive comes back"
    );
    assert_eq!(
        s.bootrom_write(&image("rev04b", "0.2.0")),
        simulator::BootromWrite::Accepted
    );
    assert!(s.plugged_in() && !s.in_bootsel());
    let h = hello(&mut s);
    assert_eq!(
        (h.fw.as_str(), h.part.as_deref(), h.trial),
        ("0.2.0", Some("A"), true)
    );
    assert!(h.bootsel);
    let h = hello(&mut s);
    assert!(!h.trial, "it bought itself");
    assert!(s.flash().contains_key("prefs.csv"), "the store is kept");
}

/// An update from A: the image goes to B, boots on trial and buys itself; the next one goes back to A. Another board's
/// image is refused, and so is anything that is not a UF2.
#[test]
fn an_update_goes_to_the_other_partition() {
    let mut s = sim();
    assert_eq!(s.bootrom_write(&table()), simulator::BootromWrite::NoDrive);
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(10);
    assert_eq!(
        s.bootrom_write(&image("rev05b", "0.2.0")),
        simulator::BootromWrite::Refused
    );
    assert_eq!(
        s.bootrom_write(b"not a uf2"),
        simulator::BootromWrite::Refused
    );
    assert_eq!(
        s.bootrom_write(&image("rev04b", "0.3.0")),
        simulator::BootromWrite::Accepted
    );
    let h = hello(&mut s);
    assert_eq!(
        (h.fw.as_str(), h.part.as_deref(), h.trial),
        ("0.3.0", Some("B"), true)
    );
    assert!(!hello(&mut s).trial);
    assert!(s.touch_1200(), "0.3.0 knows the 1200-baud touch");
    assert!(s.in_bootsel());
    s.bootrom_write(&image("rev04b", "0.4.0"));
    hello(&mut s);
    assert_eq!(hello(&mut s).part.as_deref(), Some("A"));
}

/// An image that never buys: `hello` says it is on trial for a while, and then the previous image comes back, in its
/// partition and with its version.
#[test]
fn an_image_that_never_buys_rolls_back() {
    let mut s = sim();
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(10);
    s.bootrom_write(&image("rev04b", "0.3.0-test-never_buy"));
    for _ in 0..simulator::NEVER_BUY_HELLOS {
        let h = hello(&mut s);
        assert_eq!((h.fw.as_str(), h.trial), ("0.3.0-test-never_buy", true));
    }
    let h = hello(&mut s);
    assert_eq!(
        (h.fw.as_str(), h.part.as_deref(), h.trial),
        ("sim", Some("A"), false)
    );
}

/// An image that hangs: it buys itself and then crashes until the controller is in BOOTSEL by itself; plugging it back
/// in without BOOTSEL boots it again, and it crashes again.
#[test]
fn an_image_that_hangs_ends_in_bootsel() {
    let mut s = sim();
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(10);
    s.bootrom_write(&image("rev04b", "0.3.0-test-hang"));
    assert!(hello(&mut s).trial);
    s.tick(20);
    assert!(s.in_bootsel() && !s.plugged_in());
    s.unplug();
    s.plug_in();
    assert!(s.plugged_in());
    assert_eq!(hello(&mut s).part.as_deref(), Some("B"));
    s.tick(30);
    assert!(s.in_bootsel());
    // A good image goes to A and stays.
    s.bootrom_write(&image("rev04b", "0.3.1"));
    hello(&mut s);
    let h = hello(&mut s);
    assert_eq!(
        (h.fw.as_str(), h.part.as_deref(), h.trial),
        ("0.3.1", Some("A"), false)
    );
}

// ---------------------------------------------------- the loader A, its event log and the rescue mode (0.3.0 on)

/// The layout of the loader A (`A | log | B | Bdata`, firmware B 0.3.0 on): A 0.1.0 and B 0.3.0.
fn with_loader() -> SimConfig {
    SimConfig {
        loader: Some("0.1.0".into()),
        fw: "0.3.0".into(),
        ..SimConfig::default()
    }
}

/// The same, with partition B empty: A stays in rescue (`b_invalid`).
fn without_b() -> SimConfig {
    SimConfig {
        b_empty: true,
        ..with_loader()
    }
}

/// A firmware B image, of the board's B family.
fn b_image(board: &str, version: &str) -> Vec<u8> {
    protocol::uf2::synthetic_image(protocol::uf2::board_family(board).unwrap(), &v(version))
}

/// A loader A image, of the board's A family.
fn a_image(board: &str, version: &str) -> Vec<u8> {
    protocol::uf2::synthetic_image(
        protocol::uf2::board_loader_family(board).unwrap(),
        &v(version),
    )
}

/// The `hello` of the rescue mode, typed (it fails if the controller answers a normal one).
fn rescue_of(s: &mut Simulator) -> protocol::RescueHello {
    match protocol::ControllerHello::from(&request(s, json!({"cmd":"hello"}))).unwrap() {
        protocol::ControllerHello::Rescue(r) => r,
        protocol::ControllerHello::Normal(h) => panic!("a rescue hello was expected: {h:?}"),
    }
}

/// The whole event log through the protocol: pages of 10 from the oldest, following `next`.
fn log_of(s: &mut Simulator) -> Vec<protocol::LogEntry> {
    let mut entries = Vec::new();
    let mut from = 0;
    loop {
        let r = request(s, json!({"cmd":"log","from":from,"n":10}));
        assert!(is_ok(&r), "{r:?}");
        let page = protocol::LogPage::from(&r).unwrap();
        assert!(page.entries.len() <= 10);
        entries.extend(page.entries);
        match page.next {
            Some(n) => from = n,
            None => break,
        }
    }
    assert_eq!(entries, s.event_log(), "the pages are the log in the flash");
    entries
}

/// Who wrote each entry and its event name, to compare a log at a glance: `"A BOOT"`, `"B CLOCK"`...
fn kinds(entries: &[protocol::LogEntry]) -> Vec<String> {
    entries
        .iter()
        .map(|e| {
            let who = if e.writer == protocol::LogEntry::WRITER_A {
                "A"
            } else {
                "B"
            };
            format!("{who} {}", e.kind_name().unwrap_or("?"))
        })
        .collect()
}

/// The `in_a_row` of every `B_FAILED` of the log, in order.
fn failures(entries: &[protocol::LogEntry]) -> Vec<u8> {
    entries
        .iter()
        .filter_map(|e| match e.event() {
            protocol::LogEvent::BFailed { in_a_row } => Some(in_a_row),
            _ => None,
        })
        .collect()
}

/// B fails to boot three times in a row (a watchdog reset before it has run 30 s): A launches it again after the first
/// two and stays in rescue after the third, with the reason `b_failed` and B's version. A reset of A in rescue stays
/// in rescue, and unplugging gives B three new tries (owner, 2026-11-27).
#[test]
fn simulator_enters_rescue_after_three_failures() {
    let mut s = Simulator::new(with_loader());
    let h = hello(&mut s);
    assert_eq!(
        (
            h.fw.as_str(),
            h.mode.as_deref(),
            h.loader.as_deref(),
            h.part.as_deref(),
            h.trial
        ),
        ("0.3.0", Some("normal"), Some("0.1.0"), Some("B"), false)
    );
    assert_eq!(s.usb_pid(), Some(protocol::USB_PID));
    for _ in 0..2 {
        assert!(s.crash(), "B hangs and the watchdog resets the chip");
        assert!(!s.in_rescue() && s.plugged_in(), "A launches B again");
        assert_eq!(hello(&mut s).mode.as_deref(), Some("normal"));
    }
    assert!(s.crash());
    assert!(s.in_rescue() && s.plugged_in() && !s.in_bootsel());
    assert_eq!(s.usb_pid(), Some(protocol::USB_PID_RESCUE));
    let r = rescue_of(&mut s);
    assert_eq!(
        (r.reason.as_str(), r.fw.as_deref(), r.loader.as_str()),
        ("b_failed", Some("0.3.0"), "0.1.0")
    );
    let log = log_of(&mut s);
    assert_eq!(failures(&log), [1, 2, 3]);
    assert_eq!(
        log.last().unwrap().event(),
        protocol::LogEvent::Rescue {
            reason: 2,
            check: 0,
            chain_result: 0
        },
        "b_failed, with B ok: A did not chain into it"
    );

    assert!(s.crash(), "A itself resets in rescue");
    assert_eq!(rescue_of(&mut s).reason, "b_failed", "and stays there");

    s.unplug();
    s.plug_in();
    assert_eq!(hello(&mut s).mode.as_deref(), Some("normal"));
    let log = log_of(&mut s);
    let boot = log
        .iter()
        .rev()
        .find(|e| e.kind == protocol::LogEntry::BOOT)
        .unwrap();
    assert!(
        matches!(boot.event(), protocol::LogEvent::Boot { cause: 0, .. }),
        "power-on: {boot:?}"
    );
    assert_eq!(
        kinds(&log[log.len() - 3..]),
        ["A BOOT", "A LAUNCH_B", "B B_HEALTHY"],
        "no B_FAILED after power-on"
    );
}

/// A B that runs 30 s without failing puts the count of failed boots back to 0, and a watchdog reset after that is not
/// a failed boot (`firmware/core/bootctl.h`): two failures, 30 s, a reset that counts nothing, and then two more
/// failures are the first and the second again.
#[test]
fn thirty_seconds_running_put_the_count_back_to_zero() {
    let mut s = Simulator::new(with_loader());
    for _ in 0..2 {
        assert!(s.crash());
    }
    hello(&mut s);
    s.tick(30_000);
    assert!(s.crash());
    assert_eq!(
        failures(&log_of(&mut s)),
        [1, 2],
        "B was stable: not a failure"
    );
    for _ in 0..2 {
        assert!(s.crash());
    }
    assert!(!s.in_rescue(), "the count started again from 0");
    assert_eq!(failures(&log_of(&mut s)), [1, 2, 1, 2]);
}

/// A bench image of B that hangs (`-test-hang`): it answers its first `hello`, hangs, and so do the two runs after it,
/// so the controller ends up in A's rescue (`b_failed`) by itself.
#[test]
fn a_b_that_hangs_ends_in_rescue() {
    let mut s = Simulator::new(with_loader());
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(10);
    assert_eq!(
        s.bootrom_write(&b_image("rev04b", "0.3.1-test-hang")),
        simulator::BootromWrite::Accepted
    );
    assert_eq!(hello(&mut s).fw, "0.3.1-test-hang");
    s.tick(20);
    assert!(s.in_rescue());
    assert_eq!(rescue_of(&mut s).reason, "b_failed");
    assert_eq!(failures(&log_of(&mut s)), [1, 2, 3]);
}

/// The rescue mode of a controller with no valid B: its own `hello` (no `fitted`, no `fs_kpa`, `fw` null), only four
/// commands, no telemetry, and the event log A wrote at this boot. `reboot` tries B again: still none, so rescue again,
/// with a new boot in the log.
#[test]
fn rescue_hello_and_log() {
    let mut s = Simulator::new(without_b());
    assert!(s.in_rescue() && s.plugged_in());
    assert_eq!(s.usb_pid(), Some(protocol::USB_PID_RESCUE));
    let line = request(&mut s, json!({"cmd":"hello"}));
    assert!(!line.contains_key("fitted") && !line.contains_key("fs_kpa"));
    assert_eq!(line["fw"], Value::Null);
    let r = rescue_of(&mut s);
    assert_eq!(
        r,
        protocol::RescueHello {
            proto: 1,
            board: "rev04b".into(),
            loader: "0.1.0".into(),
            fw: None,
            reason: "b_invalid".into(),
            max_line: 1024,
            max_chunk: 512,
        }
    );
    for cmd in [
        "status", "ls", "clock", "rescue", "stream", "zero", "commit", "slot",
    ] {
        assert_eq!(code(&request(&mut s, json!({"cmd":cmd}))), "cmd", "{cmd}");
    }
    // An unknown command is `cmd` before a missing `id`, as in the firmware B (§4).
    let r = raw(&mut s, "{\"cmd\":\"status\"}\n");
    assert_eq!((code(&r[0]), r[0].contains_key("id")), ("cmd", false));
    let r = raw(&mut s, "{\"cmd\":\"hello\"}\n");
    assert_eq!(code(&r[0]), "args");
    assert!(s.tick(1000).is_empty(), "no telemetry in rescue");

    let log = log_of(&mut s);
    // The first boot of an empty log: A says the table's version and its own (`ldr_log_boot`, 0.1.2 on).
    assert_eq!(
        kinds(&log),
        ["A BOOT", "A LAYOUT", "A A_UPDATED", "A RESCUE"]
    );
    assert_eq!(
        (log[0].seq, log[0].boot, log[3].seq, log[3].boot),
        (1, 1, 4, 1)
    );
    assert!(matches!(
        log[0].event(),
        protocol::LogEvent::Boot { cause: 0, .. }
    ));
    assert_eq!(
        log[1].event(),
        protocol::LogEvent::Layout { table: 0x0001_0000 }
    );
    assert_eq!(
        log[2].event(),
        protocol::LogEvent::AUpdated { version: 100 },
        "the loader A 0.1.0"
    );
    assert_eq!(
        log[3].event(),
        protocol::LogEvent::Rescue {
            reason: 1,
            check: 1,
            chain_result: 0
        },
        "b_invalid, B empty"
    );
    let r = request(&mut s, json!({"cmd":"log","from":5,"n":10}));
    assert_eq!((&r["entries"], &r["next"]), (&json!([]), &Value::Null));
    let r = request(&mut s, json!({"cmd":"log","from":0,"n":1}));
    assert_eq!(r["next"], json!(2));

    assert!(is_ok(&request(&mut s, json!({"cmd":"reboot"}))));
    s.tick(1010);
    assert_eq!(rescue_of(&mut s).reason, "b_invalid");
    let log = log_of(&mut s);
    // The same A, and a log that is no longer empty: neither again.
    assert_eq!(
        kinds(&log),
        [
            "A BOOT",
            "A LAYOUT",
            "A A_UPDATED",
            "A RESCUE",
            "A BOOT",
            "A RESCUE"
        ]
    );
    assert_eq!(log[4].boot, 2);
    assert!(matches!(
        log[4].event(),
        protocol::LogEvent::Boot { cause: 1, .. }
    ));
}

/// From the rescue, `bootsel` and the drive: it refuses the images of another board and of the old layout, takes B's,
/// and A launches it as new (`B_UPDATED` from none). The firmware B answers its normal `hello`, on its own USB identity.
#[test]
fn rescue_bootsel_then_b_image_returns_to_normal() {
    let mut s = Simulator::new(without_b());
    assert!(is_ok(&request(&mut s, json!({"cmd":"bootsel"}))));
    s.tick(10);
    assert!(s.in_bootsel() && !s.plugged_in());
    assert_eq!(s.usb_pid(), None);
    for refused in [
        b_image("rev05b", "0.3.0"),
        image("rev04b", "0.2.3"),
        b"not a uf2".to_vec(),
    ] {
        assert_eq!(s.bootrom_write(&refused), simulator::BootromWrite::Refused);
        assert!(s.in_bootsel());
    }
    assert_eq!(
        s.bootrom_write(&b_image("rev04b", "0.3.0")),
        simulator::BootromWrite::Accepted
    );
    assert!(s.plugged_in() && !s.in_rescue());
    assert_eq!(s.usb_pid(), Some(protocol::USB_PID));
    let h = hello(&mut s);
    assert_eq!(
        (h.fw.as_str(), h.mode.as_deref(), h.loader.as_deref()),
        ("0.3.0", Some("normal"), Some("0.1.0"))
    );
    let log = log_of(&mut s);
    assert_eq!(
        kinds(&log),
        [
            "A BOOT",
            "A LAYOUT",
            "A A_UPDATED",
            "A RESCUE",
            "A BOOTSEL",
            "A BOOT",
            "A B_UPDATED",
            "A LAUNCH_B",
            "B B_HEALTHY"
        ]
    );
    assert!(matches!(
        log[5].event(),
        protocol::LogEvent::Boot { cause: 2, .. }
    ));
    assert_eq!(
        log[6].event(),
        protocol::LogEvent::BUpdated {
            from: 0,
            to: 0x0000_012C
        }
    );
    assert_eq!(
        log[7].event(),
        protocol::LogEvent::LaunchB {
            version: 0x0000_012C
        }
    );
    assert_eq!(
        (log[5].boot, log[8].boot),
        (2, 2),
        "B's entries go with A's boot"
    );
}

/// `clock` is written by B in the log as a `CLOCK` entry of this boot. A v1 older than 0.3.0 does not know `clock`,
/// `log`, `rescue` nor `reboot`; the firmware B does not know `reboot`.
#[test]
fn clock_is_logged() {
    let mut s = Simulator::new(with_loader());
    assert!(is_ok(&request(
        &mut s,
        json!({"cmd":"clock","time":1_795_824_000u32})
    )));
    let log = log_of(&mut s);
    let last = log.last().unwrap();
    assert_eq!(
        (last.writer, last.event()),
        (
            protocol::LogEntry::WRITER_B,
            protocol::LogEvent::Clock {
                unix_s: 1_795_824_000
            }
        )
    );
    let launch = log
        .iter()
        .find(|e| e.kind == protocol::LogEntry::LAUNCH_B)
        .unwrap();
    assert_eq!(last.boot, launch.boot);
    assert_eq!(code(&request(&mut s, json!({"cmd":"reboot"}))), "cmd");
    assert_eq!(code(&request(&mut s, json!({"cmd":"clock"}))), "args");

    let mut old = sim();
    for cmd in [
        json!({"cmd":"clock","time":1}),
        json!({"cmd":"log","from":0,"n":10}),
        json!({"cmd":"rescue"}),
        json!({"cmd":"reboot"}),
    ] {
        assert_eq!(code(&request(&mut old, cmd.clone())), "cmd", "{cmd}");
    }
    assert!(old.event_log().is_empty());
}

/// `rescue` from the firmware B: it answers, writes `RESCUE_REQ` and A stays in rescue (`requested`, with B's
/// version); `reboot` from there launches B again, with its staged files gone and its saved ones kept.
#[test]
fn rescue_is_asked_for_and_reboot_goes_back_to_b() {
    let mut s = Simulator::new(with_loader());
    hello(&mut s);
    save(&mut s, "prefs.csv", PREFS);
    write(&mut s, "game.csv", b"QuadStick Configuration,Version 1.1\n");
    assert!(is_ok(&request(&mut s, json!({"cmd":"rescue"}))));
    assert!(!s.in_rescue(), "the reply goes out first");
    s.tick(10);
    assert!(s.in_rescue());
    let r = rescue_of(&mut s);
    assert_eq!(
        (r.reason.as_str(), r.fw.as_deref()),
        ("requested", Some("0.3.0"))
    );
    assert!(is_ok(&request(&mut s, json!({"cmd":"reboot"}))));
    s.tick(20);
    assert!(!s.in_rescue());
    assert_eq!(hello(&mut s).mode.as_deref(), Some("normal"));
    assert!(status(&mut s)["staged"].as_array().unwrap().is_empty());
    assert!(s.flash().contains_key("prefs.csv"));
    let log = log_of(&mut s);
    assert_eq!(
        kinds(&log),
        [
            "A BOOT",
            "A LAYOUT",
            "A A_UPDATED",
            "A B_UPDATED",
            "A LAUNCH_B",
            "B B_HEALTHY",
            "B RESCUE_REQ",
            "A BOOT",
            "A RESCUE",
            "A BOOT",
            "A LAUNCH_B",
            "B B_HEALTHY"
        ]
    );
    assert!(
        failures(&log).is_empty(),
        "neither reset was a failure: they were asked for"
    );
    assert_eq!(
        log[8].event(),
        protocol::LogEvent::Rescue {
            reason: 3,
            check: 0,
            chain_result: 0
        }
    );
}

/// A B with a bad hash (a bit flipped): A checks its hash, does not launch it and stays in rescue as `b_invalid`, with
/// `fw` null and `bad_hash` in `RESCUE` (the loader A 0.1.3); copying B again brings it back. The 1200-baud touch works
/// in rescue too.
#[test]
fn a_corrupt_b_is_not_launched_and_is_copied_again() {
    let mut s = Simulator::new(with_loader());
    s.corrupt_b();
    s.unplug();
    s.plug_in();
    let r = rescue_of(&mut s);
    assert_eq!((r.reason.as_str(), r.fw), ("b_invalid", None));
    let log = log_of(&mut s);
    assert_eq!(
        kinds(&log[log.len() - 2..]),
        ["A BOOT", "A RESCUE"],
        "no LAUNCH_B: A does not chain into a B whose hash is wrong"
    );
    assert_eq!(
        log.last().unwrap().event(),
        protocol::LogEvent::Rescue {
            reason: 1,
            check: 5,
            chain_result: 0
        }
    );
    assert_eq!(protocol::LogEvent::b_check_name(5), Some("bad_hash"));
    assert!(s.touch_1200());
    assert!(s.in_bootsel());
    assert_eq!(
        s.bootrom_write(&b_image("rev04b", "0.3.0")),
        simulator::BootromWrite::Accepted
    );
    assert_eq!(hello(&mut s).mode.as_deref(), Some("normal"));

    // An update whose B arrives corrupt: the controller comes up in rescue; the next copy is good.
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(10);
    s.corrupt_next_b();
    assert_eq!(
        s.bootrom_write(&b_image("rev04b", "0.3.1")),
        simulator::BootromWrite::Accepted
    );
    assert_eq!(rescue_of(&mut s).reason, "b_invalid");
    let log = log_of(&mut s);
    assert_eq!(
        kinds(&log[log.len() - 2..]),
        ["A BOOT", "A RESCUE"],
        "the corrupt 0.3.1 is neither launched nor a change of B"
    );
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(20);
    s.bootrom_write(&b_image("rev04b", "0.3.1"));
    assert_eq!(hello(&mut s).fw, "0.3.1");
    let log = log_of(&mut s);
    let updated: Vec<_> = log
        .iter()
        .filter(|e| e.kind == protocol::LogEntry::B_UPDATED)
        .map(protocol::LogEntry::event)
        .collect();
    assert_eq!(
        updated.len(),
        2,
        "the first boot's and the good 0.3.1's: the corrupt one was not launched, so it was no change of B"
    );
    assert_eq!(
        updated.last(),
        Some(&protocol::LogEvent::BUpdated { from: 300, to: 301 }),
        "the good 0.3.1 follows the last B A launched, the 0.3.0"
    );
    assert!(kinds(&log).contains(&"A BOOTSEL".to_owned()));
}

/// From v1 0.2.x to the new layout, as `firmware/partitions/LEEME.md` says: the new table (the 0.2.x image in the old A
/// boots again, now from the new A), `quad_a` (A in rescue, `b_invalid`) and, from the rescue, `quad_b`. The profiles
/// are kept, and a 0.2.x image is refused once the new table is there.
#[test]
fn the_old_layout_moves_to_the_new_one() {
    let mut s = Simulator::new(SimConfig {
        fw: "0.2.3".into(),
        ..SimConfig::default()
    });
    save(&mut s, "prefs.csv", PREFS);
    let h = hello(&mut s);
    assert_eq!((h.part.as_deref(), h.loader), (Some("A"), None));
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(10);
    assert_eq!(
        s.bootrom_write(&a_image("rev04b", "0.1.0")),
        simulator::BootromWrite::Refused,
        "the old table refuses A"
    );
    assert_eq!(
        s.bootrom_write(&simulator::new_layout_table("rev04b").unwrap()),
        simulator::BootromWrite::Accepted
    );
    let h = hello(&mut s);
    assert_eq!(
        (h.fw.as_str(), h.part.as_deref(), h.loader),
        ("0.2.3", Some("A"), None),
        "the 0.2.x image boots from the new A"
    );
    assert!(s.event_log().is_empty(), "nothing writes the log yet");
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(20);
    assert_eq!(
        s.bootrom_write(&image("rev04b", "0.2.3")),
        simulator::BootromWrite::Refused,
        "the new table refuses a 0.2.x"
    );
    assert_eq!(
        s.bootrom_write(&a_image("rev04b", "0.1.0")),
        simulator::BootromWrite::Accepted
    );
    let r = rescue_of(&mut s);
    assert_eq!((r.reason.as_str(), r.fw), ("b_invalid", None));
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(30);
    assert_eq!(
        s.bootrom_write(&b_image("rev04b", "0.3.0")),
        simulator::BootromWrite::Accepted
    );
    let h = hello(&mut s);
    assert_eq!(
        (h.fw.as_str(), h.loader.as_deref()),
        ("0.3.0", Some("0.1.0"))
    );
    assert!(s.flash().contains_key("prefs.csv"), "the store is kept");
}

/// With `store_lost_in_move` the store comes back empty from the move to the new layout: the new table empties it (a
/// refused image touches nothing) and the move goes on as usual, with the store still empty after A and B. Without it
/// the store survives the same steps, as the rev05b's did on 2026-11-28.
#[test]
fn a_store_lost_in_the_move_comes_back_empty() {
    for lost in [false, true] {
        let mut s = Simulator::new(SimConfig {
            fw: "0.2.3".into(),
            store_lost_in_move: lost,
            ..SimConfig::default()
        });
        save(&mut s, "prefs.csv", PREFS);
        request(&mut s, json!({"cmd":"bootsel"}));
        s.tick(10);
        assert_eq!(
            s.bootrom_write(&a_image("rev04b", "0.1.0")),
            simulator::BootromWrite::Refused
        );
        assert!(
            s.flash().contains_key("prefs.csv"),
            "lost {lost}: a refused image touches nothing"
        );
        assert_eq!(
            s.bootrom_write(&simulator::new_layout_table("rev04b").unwrap()),
            simulator::BootromWrite::Accepted
        );
        assert_eq!(
            s.flash().contains_key("prefs.csv"),
            !lost,
            "lost {lost}: after the new table"
        );
        assert_eq!(
            hello(&mut s).fw,
            "0.2.3",
            "the 0.2.x image boots from the new A"
        );
        request(&mut s, json!({"cmd":"bootsel"}));
        s.tick(20);
        assert_eq!(
            s.bootrom_write(&a_image("rev04b", "0.1.0")),
            simulator::BootromWrite::Accepted
        );
        assert_eq!(rescue_of(&mut s).reason, "b_invalid");
        request(&mut s, json!({"cmd":"bootsel"}));
        s.tick(30);
        assert_eq!(
            s.bootrom_write(&b_image("rev04b", "0.3.0")),
            simulator::BootromWrite::Accepted
        );
        let h = hello(&mut s);
        assert_eq!(
            (h.fw.as_str(), h.loader.as_deref()),
            ("0.3.0", Some("0.1.0"))
        );
        assert_eq!(
            s.flash().is_empty(),
            lost,
            "lost {lost}: at the end of the move"
        );
    }
}

/// A 0.2.x image that was in the old partition B no longer boots once the new table is there (it is inside Bdata now):
/// the drive comes back.
#[test]
fn with_the_old_image_in_b_the_new_table_leaves_the_drive() {
    let mut s = sim();
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(10);
    s.bootrom_write(&image("rev04b", "0.2.3"));
    assert_eq!(hello(&mut s).part.as_deref(), Some("B"));
    request(&mut s, json!({"cmd":"bootsel"}));
    s.tick(20);
    assert_eq!(
        s.bootrom_write(&simulator::new_layout_table("rev04b").unwrap()),
        simulator::BootromWrite::Accepted
    );
    assert!(s.in_bootsel() && !s.plugged_in());
}
