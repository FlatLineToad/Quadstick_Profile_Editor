# Controller protocol, version 1

Contract between the configuration app, the app's simulated controller and the firmware. All three implement it the same
way and all three pass the same conformance cases. Source design: `docs/superpowers/specs/2026-10-25-app-configuracion-design.md`
(§8.2 and §9).

| File | What it is |
|---|---|
| `app/PROTOCOL.md` | this document |
| `app/protocol/capabilities_v1.json` | inputs, outputs and functions that the v1 controller runs (§7) |
| `app/protocol/cases/*.jsonl` | conformance cases (§9) |

Command names, keys and error codes are the ones that travel over the wire, in English; the `msg` texts are in English (the simulator writes them, table in `crates/simulator/src/messages.rs`) and the rest of this document is in English too.

## 1. Transport and frame

**Transport.** The channel is the CDC serial port that the controller presents over USB. The app finds it by the device's
USB identifier, **VID `0x1209` and PID `0x0001`** (the bench identity; it will be changed to the product's PID once there
is one), or **PID `0x0002`** when the one answering is the **rescue mode** of loader A (“Rescue mode”, at the end of §3),
without opening ports blindly, and it **must assert DTR** when opening it: the controller knows someone is at the other end
by DTR. The speed configured on the port does not matter (it is USB). **Opening or closing the port (any DTR edge, rising
or falling) is equivalent to `revert` and to turning `stream` off**: an app that hangs or closes never leaves anything
provisional running.

**Frame.** Each message is **one UTF-8 JSON object on a single line ended with `\n`**, of **at most 1024 bytes counting the
`\n`** (`max_line`). The receiver ignores empty lines and a `\r` right before the `\n`.

| Class | Direction | Form |
|---|---|---|
| Request | app → controller | `{"id":<u32>,"cmd":"<command>",...}` |
| Successful response | controller → app | `{"id":<same>,"ok":true,...}` |
| Error response | controller → app | `{"id":<same>,"ok":false,"err":"<code>","msg":"<text>"}` |
| Event | controller → app, without a request | `{"ev":"t",...}` (telemetry, §5) or `{"ev":"log","level":"info\|warn\|error","msg":"..."}` |

Rules:

- `id` is an integer from 0 to 4294967295 chosen by the app. The controller copies it to the response.
- The controller handles requests **one at a time, in the order they arrive**, and answers each with **exactly one
  response**. Events may appear between a request and its response: the app recognizes responses because they carry
  `ok`, and events because they carry `ev`.
- An error response that cannot be attributed to a request (a line that is too long or is not JSON, §4) **carries no
  `id`**.
- `msg` is free text for people, in English. Nothing is decided by reading it and conformance does not compare it (§9).
  The simulator writes all of them in a single table, `crates/simulator/src/messages.rs`, meant to be copied to the firmware.
  ⚠️ **The real firmware (`firmware/core/v1.c`) still sends them in Spanish** (D-11: moving them to English with the same texts as
  the simulator is a separate task, outside the translations plan). The app does not compare them and, if one has to be shown,
  it passes it as an untranslated detail (the text the controller returns is not written by the app).
- Fields that the receiver does not know are ignored, in both directions (also when comparing cases, §9). This way fields
  can be added without changing `proto`.
- `data` is standard base64 with `=` padding (RFC 4648 §4), without line breaks.
- `crc` is the IEEE CRC-32 of the file's bytes (the one from zlib and `crc32fast`; that of the string `123456789` is `cbf43926`),
  written with **8 lowercase hexadecimal digits**.
- `off`, `len`, `size` are integers without a decimal part and non-negative, and fit in 32 bits (from 0 to 4294967295, like `id`).
  One that exceeds 4294967295 is `args` (§4) **even if it is a correct integer**: never `space`, `nofile` or another state
  error, because it can be seen by looking at the request alone.
- Timing recommendation for the app: 1 s per response, except `commit`, which may wait up to 5 s for idle and then
  write: 20 s (the idle wait plus the erase and write of several sectors can exceed 10 s).
- When the port is opened, when it is closed and when the controller is unplugged, `stream` is off and nothing is provisional.

## 2. What “saved”, “provisional” and “active” mean

```
boot, revert, DTR, unplug:           flash --copy--> active
stage_end, stage_rm:                 change what is active at once and note it as provisional
commit:                              active --copy, all or nothing--> flash
```

- The controller always runs what is **active**: flash plus the provisional changes. A successful `stage_end` or a `stage_rm`
  takes effect on the controller at that moment, so they can be tried by playing.
- Provisional state lives only in RAM. `revert`, a DTR edge (§1) or unplugging discards it and the controller goes back to the last
  saved state.
- `ls` and `read` look at the **flash** and never see anything provisional. `status` says what is provisional (`staged`, `removed`) and
  which profile is running.
- `commit` is **atomic**: after any interruption (a `busy` error, a power cut, unplugging), the flash
  holds either the whole previous set of files or the whole new one, never half of each.
- Writing a file takes three steps: `stage_begin` (expected name, size and CRC), `stage_data` (the chunks, in order) and
  `stage_end` (checks and activates). **There is only one file in progress at a time**: a `stage_begin` abandons the one
  that was unfinished, and so does a `revert`, as does a `commit` that saves or that had nothing to
  save; **a `commit` with `busy` changes nothing, not even the file in progress** (§3). What is in progress is not yet
  active and does not appear in `status`.

## 3. Commands

| `cmd` | Parameters | `ok:true` response | Errors |
|---|---|---|---|
| `hello` | — | `proto` (1), `fw`, `board`, `fitted`:{`ps`:[4 bool],`lip`:bool,`joy`:bool}, `fs_kpa`:[4], `max_line` 1024, `max_chunk` 512, and optional `built`, `slots`, `bootsel`, `mode`, `loader`, `part`, `trial` and `last_fault`. In rescue, a different `hello` (“Rescue mode”) | |
| `ls` | — | `files`:[{`name`,`size`,`crc`}] | |
| `read` | `name`, `off`, `len` (1 to 512) | `data` (base64), `eof` | `name` `nofile` `args` |
| `stage_begin` | `name`, `size`, `crc` | — | `name` `space` `args` |
| `stage_data` | `name`, `off`, `data` (base64, 1 to 512 bytes) | — | `name` `nofile` `size` `args` |
| `stage_end` | `name` | — | `name` `nofile` `size` `crc` |
| `stage_rm` | `name` | — | `name` `nofile` |
| `status` | — | `staged`:[names], `removed`:[names], `profile`: name of the running profile or `null`, `mode`: the running mode, from 1, `factory`: bool, and optional `slot` and `slots` | |
| `commit` | — | `files` like `ls` | `busy` |
| `revert` | — | — | |
| `stream` | `on`: bool | — | `args` |
| `zero`, `joycal` | — | — | |
| `slot` | `n`: integer from 1 to 5 | — | `args` |
| `bootsel` | — | — (and then the controller restarts in BOOTSEL) | |
| `log` | `from`: `seq` to read from (0 = from the oldest), `n`: integer from 1 to 10 | `entries`:[[`seq`,`boot`,`ms`,`type`,`writer`,`data`]], `next`: `seq` of the next page or `null` | `args` `busy` |
| `clock` | `time`: time in unix seconds, from 0 to 4294967295 | — | `args` |
| `rescue` | — | — (and then the controller restarts in rescue mode) | |
| `reboot` | — (rescue only) | — (and then loader A launches firmware B again) | |

“—” means that the response is just `{"id":N,"ok":true}`. Besides the ones in its row, any request can give `line`
(invalid line), `cmd` (unknown command) or `args` (an `id` that is not valid), §4. In the examples, `>` is what the app sends
and `<` what the controller answers; the examples use a `prefs.csv` of 126 bytes with CRC `013d1f1c` and a `juego.csv` of
208 bytes with CRC `4199ae0b`.

### `hello`

The first command of every session. The app writes nothing if `proto` is not 1.

```
> {"id":1,"cmd":"hello"}
< {"id":1,"ok":true,"proto":1,"fw":"0.1.0","board":"rev04b","fitted":{"ps":[true,true,false,false],"lip":false,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512}
```

- `fw`: firmware version, text. `board`: board, text (“rev04b”).
- `built` (optional): when the firmware was compiled, text `YYYY-MM-DD HH:MM` (time of the machine that compiled it, no zone).
  Sent by the firmware that knows it. The app does not show it: the “Update date” in “Controller” is the installation date, and
  comes from the controller's log (the last `B_UPDATED` of the running version: `log`, §3), not from here. An earlier
  firmware that does not send it is still v1 (fields added or missing of this kind do not change `proto`, §1).
- `slots` (optional): how many profile slots the firmware has (5 in the current one). If missing, the firmware stores **a single
  profile** (the pre-slots behavior) and the app shows no slots and does not send `slot`. It is a field added **without changing
  `proto`** (§1).
- `bootsel` (optional, boolean): the firmware knows the `bootsel` command. It is **the only way to know it before
  sending it**, because it restarts the controller. If missing, it is `false` (a firmware older than 0.2.0): the app asks to hold BOOTSEL
  while plugging it in to update it.
- `part` (optional, `"A"` or `"B"`): the flash partition the firmware booted from. If missing, the flash **has
  no partition table** (a firmware older than 0.2.0) and an update copies the table first.
- `trial` (optional, boolean): the image is **on trial** (*try before you buy*) and has not been bought yet; it goes away a
  moment after USB comes up. If missing, it is `false`. ⚠️ **Only 0.2.x images send it**: 0.3.0 has no
  trial purchase and never sends it. The app still reads it for 0.2.x.

  The three since firmware 0.2.0 (2026-11-19), **without changing `proto`** (§1). `fw` is the firmware version
  (`MAJOR.MINOR.PATCH`, plus a `-test-…` suffix on bench test images, which are never distributed).
- `mode` (optional, text) and `loader` (optional, text): the firmware (**B**) was launched by **loader A**, and
  `mode` is `"normal"` (it is not A's rescue mode, which answers a different `hello`, “Rescue mode”) and `loader` is A's version
  (`MAJOR.MINOR.PATCH`). The two go together. They are missing in a firmware older than 0.3.0 and in a B that booted without A (the
  bootrom started it because A is not valid, or LabWired). Since firmware 0.3.0 (2026-11-27), **without changing `proto`**
  (§1). Since 0.3.2 they are sent only if A launched that B in that boot, and B knows it from its log (the newest entry is A's
  `LAUNCH_B`), not from what is in A's partition: an A that the bootrom rejects (a bad hash, an interrupted update
  of A) keeps its blocks, and 0.3.0 and 0.3.1 reported it as their loader. A `mode` that the app does not know is read as a normal `hello`; only `"rescue"` is the other one.

  ```
  < {"id":1,"ok":true,"proto":1,"fw":"0.3.0","board":"rev05b","fitted":{"ps":[true,true,true,true],"lip":true,"joy":true},"fs_kpa":[2.0,2.0,2.0,2.0],"max_line":1024,"max_chunk":512,"slots":5,"bootsel":true,"mode":"normal","loader":"0.1.0","part":"B"}
  ```
- `last_fault` (optional, object): **the firmware's previous run ended in a fault** (HardFault: the controller
  restarted by itself) and this is what the handler saved. If missing, the previous run did not end that way. It goes in every
  `hello` of the session, the same (reading it does not clear it: `hello` changes nothing), and disappears at the next boot, whichever
  it is; if that fault was the third in a row and the controller entered BOOTSEL, the first boot of the image that
  the app copies carries it. A trial image (`trial`) keeps it until it is bought: if its trial fails, the image that comes back
  carries it again. It is lost when power is removed. Fields, the registers as 8 lowercase hexadecimal digits,
  like `crc`:
  - `mode`: `"thread"` (the main loop) or `"handler"` (inside an interrupt);
  - `pc`, `lr` and `xpsr`: where it failed, its `LR` and its `xPSR`, from the frame the exception stacks. All three are missing if that
    frame could not be read (for example, an overflowed stack);
  - `cfsr`, `hfsr`, `mmfar` and `bfar`: the Cortex-M33 fault registers. `mmfar` is valid only with bit 7 of `cfsr` and
    `bfar` with bit 15;
  - `part` (optional, `"A"` or `"B"`): the partition of the image that failed, which may not be the one answering;
  - `trial` (optional, `true`): the image that failed was on trial (and then the previous one came back).

  ```
  "last_fault":{"mode":"thread","pc":"1000a1b2","lr":"1000a0f1","xpsr":"61000000","cfsr":"00008200","hfsr":"40000000","mmfar":"e000ed34","bfar":"30000000","part":"A"}
  ```

  It is for debugging without SWD: the app can save it with the diagnostic log, and `pc` is translated to the code line
  with the `.elf` of that same image (`firmware/README.md`, “Fault record”). Added 2026-11-20, **without changing
  `proto`** (§1); 0.2.0 does not send it.
- `fitted`: what is mounted. `ps[i]` is the sensor `PS(i+1)`. `lip` means that the board reads the lip: `true` on rev05b
  (through the middle minijack, channel `CH_LIP`), `false` on rev04b, which has no channel for it (since 2026-11-14;
  before that the firmware always sent `false`). What is not mounted can still be edited in a profile, but the controller does not measure it.
  `in` (**optional**, 2026-12-01, without changing `proto`): the board has the IN jack, two push buttons to ground (`digital_in_1` on
  the tip and `digital_in_2` on the ring). Only sent when it is `true` (rev05b, rev05c, rev06a); without it, `false`.
- `fs_kpa[i]`: full scale of sensor `i+1`, in kPa. The `pct` of the telemetry is `kpa / fs_kpa * 100`.
- `max_line` and `max_chunk`: the limits of the frame and of each `stage_data` / `read`, in unencoded bytes. With them, the
  longest legitimate line (a `stage_data` of 512 bytes with a 31-character name and a 10-digit `id`) measures
  784 bytes.

### `ls`

```
> {"id":2,"cmd":"ls"}
< {"id":2,"ok":true,"files":[{"name":"prefs.csv","size":126,"crc":"013d1f1c"}]}
```

Only what is saved in the flash, sorted by lowercase `name` (comparing bytes). Without files: `"files":[]`. It is the only
way to know **what the controller has saved**: `status` says what is running, which may be something else.

### `read`

```
> {"id":3,"cmd":"read","name":"prefs.csv","off":0,"len":100}
< {"id":3,"ok":true,"data":"UXVhZFN0aWNrIENvbmZpZ3VyYXRpb24sVmVyc2lvbiAxLjEKUHJlZmVyZW5jZXMsLCwsCnByZWZzLmNzdiwsLCwKUHJlZmVyZW5jZSxWYWx1ZSxVbml0cyxEZXNjcmlwdGlvbg==","eof":false}
```

- Reads from the flash, up to `len` bytes from `off`. If fewer remain, it returns what remains.
- `eof` is `true` when `off` plus the bytes returned reaches the end of the file. With `off` equal to `size` it returns
  `"data":""` and `eof:true`; with `off` greater than `size`, `args`.
- A valid name that is not in the flash gives `nofile`.

### `stage_begin`

```
> {"id":4,"cmd":"stage_begin","name":"prefs.csv","size":126,"crc":"013d1f1c"}
< {"id":4,"ok":true}
```

- Opens the file in progress, discarding any previous one. It changes nothing of what is active. `name`, `size` and `crc` are those of the
  **whole** file.
- `space` if it does not fit (§6): more than 64 KiB in total, or a second profile (how to change profile: “Switching profiles”, further
  down). `prefs.csv` does not count as a profile.
- If `name` already exists (case-insensitively), the new file will replace it when `stage_end` arrives.
- **`size` 0 is legal**: `stage_begin` with `size` 0 and `crc` `00000000`, no `stage_data` and `stage_end` create an empty
  file.

### `stage_data`

```
> {"id":5,"cmd":"stage_data","name":"prefs.csv","off":0,"data":"UXVhZFN0aWNrIENvbmZpZ3VyYXRpb24sVmVyc2lvbiAxLjEKUHJlZmVyZW5jZXMsLCwsCnByZWZzLmNzdiwsLCwKUHJlZmVyZW5jZSxWYWx1ZSxVbml0cyxEZXNjcmlwdGlvbiwKc2lwX3B1ZmZfdGhyZXNob2xkLDQwLCwK"}
< {"id":5,"ok":true}
```

- Chunks go **in order and without gaps**: `off` must be the number of bytes received so far (0 on the
  first one). Each chunk carries from 1 to 512 bytes.
- **If there are several defects, the first one in this list is reported** (it is the general rule of §4, made concrete):
  1. `args` from the request alone: `id`, a `name` that is not a string, an `off` that is not a non-negative integer, or a `data` that is
     not a string, is not valid base64 or decodes to 0 or to more than 512 bytes;
  2. `name` not valid;
  3. `nofile`: there is no `stage_begin` in progress with that name;
  4. `args`: `off` is not the number of bytes received so far;
  5. `size`: with this chunk the declared bytes would be exceeded.
- An error here consumes nothing and does not abort the file in progress.

### `stage_end`

```
> {"id":6,"cmd":"stage_end","name":"prefs.csv"}
< {"id":6,"ok":true}
```

- Order of the checks: `nofile` (there is no `stage_begin` in progress with that name), `size` (exactly the declared
  bytes were received) and `crc` (the CRC of what was received is the declared one). If everything matches, the file becomes
  **active at once** and goes to `staged`.
- If it fails by `size` or `crc`, the file in progress is discarded and nothing active changes.

### `stage_rm`

```
> {"id":7,"cmd":"stage_rm","name":"juego.csv"}
< {"id":7,"ok":true}
```

Provisional delete, active at once: the file stops being active and goes to `removed`, and it will be deleted from the flash with
`commit`. If it was the profile, the controller is left **without an active profile** (`profile` `null`): it runs no mapping and
all outputs are left at rest, until another `stage_end` activates a profile (if the flash had no other profile, §6; the
`stage_rm` of the only saved profile, without saving the deletion, is rest, and the controller only goes back to the factory one if the deletion is
saved). `nofile` if the file is not among the
active ones. If the file existed only provisionally (it is not in the flash), it stops being active and also stops being
`staged`: there is nothing to delete.

If the file **is in the flash and is also replaced by a provisional one** (a `stage_end` with its name, with different
capitalization or with the same), `stage_rm` discards the provisional version **and** removes the one in the flash: the name is left in
`removed`, as it is in the flash (with its capitalization, not that of the provisional version), and leaves `staged`. A
second `stage_rm` of that name gives `nofile`. The case `14_remove_a_replaced_file` reproduces it.

### `status`

```
> {"id":8,"cmd":"status"}
< {"id":8,"ok":true,"staged":["juego.csv","prefs.csv"],"removed":[],"profile":"juego.csv","mode":1,"factory":false,"slot":1,"slots":[{"n":1,"file":"juego.csv","color":"0050FF"},{"n":2,"file":null,"color":"0050FF"},{"n":3,"file":null,"color":"0050FF"},{"n":4,"file":null,"color":"0050FF"},{"n":5,"file":null,"color":"0050FF"}]}
```

- `staged`: files **written** provisionally (already active, pending `commit`), with their active name and
  sorted as in `ls`. With none: `[]`.
- `removed`: flash files **deleted** provisionally with `stage_rm`: they stay in the flash until `commit`,
  but are no longer active. A file deleted and written again (replaced) appears only in `staged`; the other way round, one in
  the flash that was replaced and then deleted appears only in `removed`, with the flash name (§3, `stage_rm`). With
  none: `[]`.
- `profile`: the profile that the controller **is running** now, that is, that of the active slot (`slot`), with the provisional state
  already applied. With slots but **without `slots.csv`** (active), the first profile in the flash, even if `slot` is `null`. Without
  slots on the controller (older firmware), the only `*.csv` that is not `prefs.csv`. `null` if there is
  none, even if there is a `prefs.csv` (what the controller does then: §6).
  **It does not say what is saved**: to know whether the controller stores another game's profile, the app looks at `ls`.
- `mode`: the mode of the profile the controller runs, counted from 1 (1 without a profile). It changes with the `increment_mode` and
  `decrement_mode` rows, and goes back to 1 when another profile is loaded or `prefs.csv` changes. Right after a `commit` it may
  still say that of the previous profile, until the controller loads the new one (a few milliseconds). Until the 2026-11-14 firmware it was
  always `1`, without changing `proto`.
- `factory`: `true` when the controller runs the built-in **factory profile** instead of `profile` (§6), `false` if it
  runs `profile` or, without an active profile, nothing. It is a field added **without changing `proto`** (§1): a receiver that does not know it
  ignores it, and the app treats its absence as `false`. The conformance cases do not carry it (the extra field is ignored).
- `slot` (optional): the active slot, from 1 to 5, or `null` if there is none. With `null`, what the controller runs depends on
  whether there is a `slots.csv`: **without `slots.csv`** it runs the **first profile in the flash** (the first file that is not reserved; that is what
  `profile` says), and **with a `slots.csv` with no slot with a profile** it runs the factory profile (§6). The app shows
  as the active profile that of `profile` in the first case. Missing in a firmware without slots.
- `slots` (optional): **always 5 entries, in order**, with `n` (1 to 5), `file` (the name of that slot's profile, or
  `null` if it is empty) and `color` (the LED color of that slot, 6 hexadecimal digits **in uppercase**, without `#`; by
  default `0050FF`; the app always writes `FFD000`, yellow, and does not let it be chosen). On the LEDs **only the LED with the number
  of the active slot** lights up (slot 3, LED 3), with that color and the others off; with fewer LEDs mounted than the slot number, the
  last one lights up (rev04b, 2 LEDs: slots 2 to 5 light LED 2). It reflects the **active** `slots.csv`, provisional state included, and already with the controller's filter: a slot that
  points to a file that is not active comes out with `file` `null`, and a file repeated in two slots stays in the one with the
  lower number. Missing in a firmware without slots.
- Neither of the two fields changes `proto`: a receiver that does not know them ignores them, and the app treats their absence as
  “the controller has no slots”.

### `commit`

```
> {"id":9,"cmd":"commit"}
< {"id":9,"ok":true,"files":[{"name":"juego.csv","size":208,"crc":"4199ae0b"},{"name":"prefs.csv","size":126,"crc":"013d1f1c"}]}
```

- Persists **everything provisional or nothing** (§2) and leaves `staged` and `removed` empty. The response carries the resulting flash,
  like `ls`. **With nothing provisional it does not write, answers at once with `files` and never gives `busy`.**
- Waits for the controller to be idle, up to 5 s (R-CFG-05: saving to the flash stops interrupts). If it does not reach
  idle or the write fails, it answers `busy`: **nothing changes**, neither the flash, nor the provisional state, nor the file in
  progress, so the `commit` can be retried without resending the chunks.
- **A `commit` that saves, or that had nothing to save, discards the file in progress.** A half-written file (between a
  `stage_begin` and its `stage_end`) is discarded by a `commit` that saves and also by one **with nothing provisional** (it answers at once with
  `files` and still discards it). A later `stage_data` or `stage_end` gives `nofile`, and to continue one has to start
  over with `stage_begin`. The case `13_empty_commit_discards_in_progress` reproduces the second; `busy` has no
  case, because a case cannot force a `busy`. With `busy`, on the other hand, the file in progress is kept: the next
  `stage_data` or `stage_end` continues where it was.

### `revert`

```
> {"id":10,"cmd":"revert"}
< {"id":10,"ok":true}
```

Discards the provisional state and the file in progress, and goes back to what is saved. It is also what the controller does when unplugged and on
every DTR edge (§1).

### `stream`

```
> {"id":11,"cmd":"stream","on":true}
< {"id":11,"ok":true}
```

Turns the telemetry (§5) on (`true`) or off (`false`). `args` if `on` is not a boolean.

### `zero` and `joycal`

```
> {"id":12,"cmd":"zero"}
< {"id":12,"ok":true}
> {"id":13,"cmd":"joycal"}
< {"id":13,"ok":true}
```

`zero` requests recalculating the zero of the pressure sensors with the mouthpiece at rest; `joycal` requests calibrating the joystick
center. They only request the operation: the controller does it when it can and the result is seen in the telemetry (and in `log`
events if it rejects it).

### `slot`

```
> {"id":12,"cmd":"slot","n":2}
< {"ev":"slot","n":2}
< {"id":12,"ok":true}
```

Sets slot `n` (integer from 1 to 5) as active: the controller starts running its profile **at once**. It lets the app
try a slot's profile live and lets anyone change game without touching the controller. It gives `args` if `n` is not an
integer from 1 to 5 (also a text like `"2"`) or if that slot is **empty** (no profile, or no `slots.csv`). The controller emits
the `slot` event (§5) **before** the response, as in the example, but clients must not depend on that order.

The command is **provisional**, like a `stage_end`: it changes what is active at once and is not saved. A `commit` also saves
the active slot (the slot that survives unplugging), and a `revert` or a DTR edge goes back to the **saved slot**.
The side tube gesture, on the other hand, saves it at that moment. After a `commit` or a `revert`, if the active slot no longer
has a profile, the controller moves to the first slot with a profile and, with none, to the factory profile. `commit` and `revert`
may therefore emit their own `slot` event.

### `bootsel`

```
> {"id":13,"cmd":"bootsel"}
< {"id":13,"ok":true}
```

Restarts the controller into the RP2350 bootrom's USB boot (**BOOTSEL**): it answers `ok`, waits for the response to go out
and restarts. Its serial port disappears (the host sees the controller being unplugged and releases all its buttons) and in its
place a **USB storage drive** appears whose `INFO_UF2.TXT` says `Board-ID: RP2350`. The provisional state is lost,
as with a DTR edge. Only a firmware that says `hello.bootsel` knows it; any other answers `cmd`, as to
any unknown command. The response may be lost with the port: that the controller went away is seen from the drive.

**In case the protocol does not answer:** opening the serial port at **1200 baud** and closing it also restarts into BOOTSEL (it
is handled by the USB stack, not by this protocol). The app always opens at 115200.

What is copied to the drive, and what the bootrom does with it (details in `firmware/partitions/LEEME.md`):

- `quad_pt_<board>.uf2`: the **partition table** (UF2 family `absolute`, `0xe48bff57`), with the layout
  `A | log | B | Bdata` since firmware 0.3.0. It is needed without a table (`hello` without `part`) and when moving from the 0.2.x layout
  (`hello` with `part` and without `loader`). The bootrom writes it, restarts and comes back out as a drive.
- `quad_a_<board>.uf2`: **loader A**, of its board's A family (`0x51a5` and the board: `0x51a5040b` for rev04b,
  `0x51a5050b` for rev05b). It goes in partition A.
- `quad_b_<board>.uf2`: **firmware B**, of its board's B family (`0x51a6` and the board: `0x51a6040b` for rev04b,
  `0x51a6050b` for rev05b). It goes in partition B. There is no trial purchase: A launches it on the next boot and, if it fails
  three times in a row, stays in rescue (“Rescue mode”).

The bootrom only writes an image whose family that board's table admits in that partition: one from another board, or A
where B goes, **is rejected by the chip itself** (the drive stays). The family of the 0.2.x images (`quad_v1_<board>.uf2`,
`0x51a4` and the board) **is retired**: no table of the new layout admits it. The `log` and `Bdata` partitions (the
log and the profiles) cannot be written by any UF2. The families are in `app/crates/protocol/src/uf2.rs`.

How the app does it (`app/crates/core/src/firmware.rs`, with the images of `app/firmware/`, which this copy does not
include: a build from it carries none and only installs from a file): it first copies the controller's files
to the backups folder (rescue mode has none), sends `bootsel` (and, if the drive does not appear, the 1200 baud
tap) and copies:

- to a controller with loader A (`hello.loader`) or in rescue mode, **only `quad_b`**;
- to one without A (the 0.2.x image layout, a v1 without a table, the bench firmware) or found in BOOTSEL, **the
  table, `quad_a` and `quad_b`**, in that order: it **moves it to the new layout**. Between two files it takes it back to
  BOOTSEL: after the table the old 0.2.x image boots from the new A, and after `quad_a`, A's rescue. No other
  0.2.x is ever installed;
- to a B 0.3.0 or later without A (the bootrom started it because A is not valid), **`quad_a` and `quad_b`**, without the table:
  its family only fits in the new table, so that table is already there.

Then it waits for the controller: if firmware B answers and keeps answering for a few seconds, **it stayed**; if the **rescue
mode** answers, the new firmware **does not boot**, with A's reason (there is no previous version to go back to); if the
drive comes back, **no image boots**. Loader A is only updated when the app offers it (it carries one newer than
`hello.loader` and B is healthy) and the user accepts, never together with B. A 0.2.x file (“Install from a file…” with
a `quad_v1`, family `0x51a4…`) is **rejected before touching anything** with its own reason (`old_layout_image`), and a
`quad_a` too (`loader_image`). If after any update the controller's store comes back empty and the copy made
before its last update exists, the app **offers** to give it back (`stage_*` and a `commit`); it never does it without asking.
The copy is **of that controller**: its board and the serial number of its USB port (the chip's unique identifier, which B
and A's rescue give), noted in `backups\restore-offers.json`, so that it is also offered after closing and opening the app,
and another controller of the same board neither receives it nor deletes it. The app only says the profiles are kept when the controller
has exactly the files of that copy (`app/crates/core/src/restore.rs`).

### `log`

```
> {"id":14,"cmd":"log","from":0,"n":3}
< {"id":14,"ok":true,"entries":[[1,1,3,1,1,"00ff0000000000000000000000000000"],[2,1,41,3,1,"2c010000000000000000000000000000"],[3,1,250,4,2,"00000000000000000000000000000000"]],"next":4}
> {"id":15,"cmd":"log","from":4,"n":3}
< {"id":15,"ok":true,"entries":[[4,1,612,10,2,"80190a6b000000000000000000000000"]],"next":null}
```

(In the example, a controller's first boot: `BOOT` and `LAUNCH_B` of 0.3.0, written by A, and `B_HEALTHY` and
`CLOCK`, written by B.) A page of the flash's **event log**, the controller's journal that loader A and firmware B write and that
survives power removal and any update of B (`firmware/core/evlog.h`; the events and their data, in
`firmware/partitions/LEEME.md`, “The event log”). Firmware B knows it since 0.3.0, and so does rescue mode.

- `from`: the `seq` to read from (`0` = from the oldest), integer from 0 to 4294967295. `n`: how many entries, from 1 to
  10. Outside that, or if either is missing, `args`.
- `entries`: the entries with `seq` ≥ `from`, in `seq` order (the ring wraps around, but they come out in order), at
  most `n`. Each is the list `[seq, boot, ms, type, writer, data]`:
  - `seq` (u32): 1, 2, 3…, only goes up;
  - `boot` (u16): the number of the boot it belongs to;
  - `ms` (u32): milliseconds since that boot, with the clock of whoever wrote it (A and B each start at 0);
  - `type` (u8): the event: 1 `BOOT`, 2 `B_UPDATED`, 3 `LAUNCH_B`, 4 `B_HEALTHY`, 5 `B_FAILED`, 6 `RESCUE`, 7 `FAULT`,
    8 `A_UPDATED`, 9 `LAYOUT`, 10 `CLOCK`, 11 `BOOTSEL`, 12 `RESCUE_REQ`. One the app does not know is kept as is;
  - `writer` (u8): 1 = loader A, 2 = firmware B;
  - `data`: its 16 bytes as **32 lowercase hexadecimal digits** (like `crc`); what the event does not use is set to 0.
    ⚠️ In `RESCUE`, byte 1 of `data` is `check`, the check of B that A made (`ldr_bcheck_t`): 0 `ok`, 1 `empty`,
    2 `no_image_def`, 3 `not_launchable`, 4 `refused`, 5 `bad_hash` (B's SHA-256 does not match its `HASH_VALUE`),
    6 `no_hash` (B has no `HASH_DEF` or `HASH_VALUE`); one the app does not know comes out as its number.
- `next`: the `seq` to ask for to get the next page, or `null` if there are no more. To read the whole log, one
  starts at `from` 0 and continues with `next` until `null`. A page always fits in the line: with all numbers at
  their maximum, 10 entries measure about 790 bytes; if they did not fit, the controller sends fewer and `next` is the first one it did not send.
- `busy` (§4): the log could not be read. It changes nothing and can be retried. ⚠️ A firmware B that could not open its
  log always answers `busy`: the app has to give it up for lost after a few attempts.

Reading the log changes nothing. `crates/protocol` reads it with `LogPage` and `LogEntry`, and `LogEntry::event` interprets the
data of each event.

### `clock`

```
> {"id":16,"cmd":"clock","time":1795824000}
< {"id":16,"ok":true}
```

The PC's time, in **unix seconds** (UTC; integer from 0 to 4294967295; if missing or not one, `args`). The firmware takes 0 like
any other time and would note it as 1970-01-01: the app does not send `clock` when the PC clock does not give a valid time
(1970 or earlier, or after 2106). Firmware B
notes it in the log as a `CLOCK` event, which dates the entries of that boot (the ones with its `boot`): the
date of each B entry is that of `CLOCK` plus the difference in `ms`, and A's entries of that boot are from before B
started (with its own clock, which also starts at 0). The controller has no clock of its own. Firmware B knows it
since 0.3.0 **if it could open its log**; one without a log, an earlier firmware and rescue mode answer `cmd`.
No `hello` field says so beforehand (not even `loader`: what decides it is the log): the app sends it when connecting to
the firmware (`app/crates/core/src/controller.rs`) and a `cmd` means that this controller cannot date its log, nothing more:
it is not noted as a problem. When saving the log, the app gives each entry of a boot with `CLOCK` the date of the last
`CLOCK` of that boot plus the difference in `ms`. Also to A's, whose `ms` count from when A started, before
launching B: their date comes out late, by how long A took to launch B (less than a second), and the file header says so. Those
of a boot without `CLOCK` go without a date (`app/crates/core/src/controller_log.rs`).

### `rescue`

```
> {"id":17,"cmd":"rescue"}
< {"id":17,"ok":true}
```

Firmware B answers `ok`, notes `RESCUE_REQ` in the log and restarts into loader A's **rescue mode**, with
the reason `requested` (“Rescue mode”). Its serial port disappears and A's appears, with another PID (`0x0002`, §1). The
provisional state is lost, as with a DTR edge. Only a B that was launched by A (`hello.loader`) knows it; any other
answers `cmd`. The response may be lost with the port: that the controller went away is seen from A's port.

### Switching profiles

The controller stores up to **5 profiles**, one per slot, and `slots.csv` (§6) says which goes in each. To have another
game's profile there is no need to remove the previous one: the app writes it into a free slot.

1. `ls` and `status` tell the app which slots are occupied. If all 5 are, the app asks which one to replace;
   nothing is lost without warning.
2. `stage_begin`, `stage_data` and `stage_end` of the new profile, **and** of a new `slots.csv` that puts it in its slot:
   both become active in RAM, to be tried by playing. `ls` keeps showing what is saved. With that profile's slot
   as the active one (`slot`), the controller runs it.
3. **Saving** is a single `commit`: the profile and `slots.csv` enter the flash **together**, or neither does. **Discarding**
   (or closing the app, or unplugging) is `revert`: the flash has not been touched.
4. Removing a profile is a `stage_rm` of the file and a `slots.csv` that no longer names it, also in the same `commit`.

```
> {"id":21,"cmd":"stage_begin","name":"juego_b.csv","size":256,"crc":"fb2249b2"}
< {"id":21,"ok":true}
> {"id":22,"cmd":"stage_data","name":"juego_b.csv","off":0,"data":"..."}
< {"id":22,"ok":true}
> {"id":23,"cmd":"stage_end","name":"juego_b.csv"}
< {"id":23,"ok":true}
> {"id":24,"cmd":"stage_begin","name":"slots.csv","size":68,"crc":"ee0e6d11"}
< {"id":24,"ok":true}
> {"id":25,"cmd":"stage_data","name":"slots.csv","off":0,"data":"..."}
< {"id":25,"ok":true}
> {"id":26,"cmd":"stage_end","name":"slots.csv"}
< {"id":26,"ok":true}
> {"id":27,"cmd":"slot","n":2}
< {"ev":"slot","n":2}
< {"id":27,"ok":true}
> {"id":28,"cmd":"commit"}
< {"id":28,"ok":true,"files":[{"name":"juego_a.csv","size":212,"crc":"09738be5"},{"name":"juego_b.csv","size":256,"crc":"fb2249b2"},{"name":"prefs.csv","size":126,"crc":"013d1f1c"},{"name":"slots.csv","size":68,"crc":"ee0e6d11"}]}
```

or `revert`, which leaves the flash and the slots as they were. The cases `09_switch_profile` and
`11_discard_profile_switch` reproduce the two endings with a single profile, and `16_slots_hello_status`,
`17_slots_switch` and `18_sixth_profile` cover the slots. With a controller **without** `hello.slots` (older firmware) the
app follows the old single-profile flow: `stage_rm` of the old one before writing the new one, because there `stage_begin` gives
`space` if it would leave a second profile.

### Rescue mode

Since firmware 0.3.0 the controller always boots **loader A**, which notes in the log, decides and launches
**firmware B** (the one with the profiles) or stays in **rescue** (`firmware/partitions/LEEME.md`, “Rescue (A)”). In rescue
the controller presents **another serial port**, with **PID `0x0002`** (§1; the VID is the same), and speaks this same protocol
(`proto` 1, 1024-byte lines, §1 and §4) with **only four commands**: `hello`, `log`, `bootsel` and `reboot`. Any
other, including those of firmware B (`status`, `ls`, `clock`…), is `cmd`. In rescue the controller neither reads nor writes profiles,
sends no telemetry, and does not act as a game controller.

```
> {"id":1,"cmd":"hello"}
< {"id":1,"ok":true,"proto":1,"mode":"rescue","board":"rev05b","loader":"0.1.0","fw":null,"reason":"b_invalid","max_line":1024,"max_chunk":512}
```

The rescue `hello` is not that of firmware B: **it carries no `fitted` or `fs_kpa`** (A measures nothing), and it is distinguished by
`mode` = `"rescue"`. In the app it is `RescueHello`, and `ControllerHello` chooses between the two.

- `board`: the board, as in B's `hello`. `loader`: A's version.
- `fw`: the version of the firmware B that A found in its partition, or **`null`** if there is no valid one.
- `reason`: why it stayed in rescue:
  - `b_invalid`: there is no valid firmware B (the partition is empty, is not an image, its hash does not match or it does
    not carry one, or the bootrom rejected it). A checks the hash since 0.1.3, before launching B: with it wrong or missing, A
    does not launch it;
  - `b_failed`: B failed to boot **three times in a row**: each time, a restart by the watchdog before 30 s of
    running or a processor fault at any moment (POWMAN's fault log);
  - `requested`: requested with the `rescue` command.

  ⚠️ A may also send **`unknown`** (it should not happen), and the app has to tolerate it, like any reason it does not
  know: in `crates/protocol` `reason` is a text, not a closed list.
- `max_line` and `max_chunk`: the same limits as in B's `hello`.
- `log`: the same command and the same response as in firmware B (§3, `log`).
- `bootsel`: `ok` and the chip's BOOTSEL, to copy a firmware B (§3, `bootsel`). The 1200 baud tap also
  works here.
- `reboot`: `ok`, and A boots again and launches firmware B again, with three new attempts:

  ```
  > {"id":5,"cmd":"reboot"}
  < {"id":5,"ok":true}
  ```

  It only exists in rescue: firmware B answers it with `cmd`.

Rescue is left with `reboot`, with `bootsel` and a new firmware B, or by unplugging (on power-up, B gets
three attempts again). It is entered on purpose with firmware B's `rescue` command.


## 4. Error codes

| `err` | When |
|---|---|
| `line` | The line is longer than 1024 bytes (the controller discards all of it up to the next `\n`), or it is not a valid UTF-8 JSON object. It carries no `id`. |
| `cmd` | `cmd` is missing, or it is a command this controller does not know **in its mode**: in rescue mode only `hello`, `log`, `bootsel` and `reboot` exist (“Rescue mode”, §3), and firmware B does not know `reboot` (nor `clock` without a log, nor `rescue` without loader A). |
| `args` | A parameter is missing, has another type or is out of range: `id` missing or not a u32 (the response goes out without `id`), `off`, `len`, `size`, `from` or `time` that are not an integer from 0 to 4294967295 (**a larger one is `args`, never `space`**), `len` outside 1 to 512, `n` of `log` outside 1 to 10, `crc` that is not 8 lowercase hexadecimal digits, `data` that is not base64 or that decodes to 0 or to more than 512 bytes, `on` that is not a boolean. Also, depending on the state: `stage_data` with an `off` that is not the expected one, and `read` with `off` greater than `size`. |
| `name` | The file name is not valid (§6). |
| `nofile` | `read` or `stage_rm` of a file that does not exist; `stage_data` or `stage_end` without a `stage_begin` in progress with that `name`. |
| `size` | `stage_data` would go past the declared bytes, or `stage_end` with more or fewer than declared. |
| `crc` | `stage_end`: the CRC of what was received is not the declared one. |
| `space` | `stage_begin`: it does not fit (§6). |
| `busy` | `commit`: there was no idle moment in 5 s or the write failed. **It changes nothing**: not the flash, not the provisional files, not the file in progress (§3). `log`: the log could not be read (or the firmware could not open it at boot: then it is always `busy`, and the app has to stop asking for it after a few attempts), or the response would not fit in a line (it should not happen: a page always fits). It changes nothing either, and it can be retried. |

**Precedence.** If a request has several defects, the first one in this list is reported:

1. `line`;
2. `cmd`;
3. `args` of the kind that can be seen by looking at **the request alone** (types, ranges, integers over 32 bits, `id`, base64);
4. `name`;
5. those that depend on the state, in this order for each command:

| Command | State errors, in order of checking |
|---|---|
| `read` | `nofile`, `args` (`off` greater than `size`) |
| `stage_begin` | `space` |
| `stage_data` | `nofile`, `args` (`off` is not the expected one), `size` |
| `stage_end` | `nofile`, `size`, `crc` |
| `stage_rm` | `nofile` |
| `commit` | `busy` |
| `log` | `busy` |

An error changes nothing, except `stage_end` with `size` or `crc`, which discards the file in progress. (`commit` with `busy` changes nothing, not even the file in progress.)

Example of an error:

```
> {"id":14,"cmd":"stage_end","name":"prefs.csv"}
< {"id":14,"ok":false,"err":"crc","msg":"the checksum does not match: the file is not activated"}
```

## 5. Telemetry and log

With `stream` on, the controller sends a `t` event every 10 ms (100 Hz). The app's interface uses them at 30 Hz at most:
the rest are discarded in the app, not in the controller.

```
< {"ev":"t","t":123450,"raw":[2048,2048,2556,2007,2658],"kpa":[0.62,-0.05,0.0,0.0],"pct":[31.0,-2.5,0.0,0.0],"lvl":[1,0,0,0],"joy":[0.0,0.0],"lip":0.0,"pad":{"buttons":0,"lt":0,"rt":0,"lx":0,"ly":0,"rx":0,"ry":0},"mode":1}
```

| Field | What it is |
|---|---|
| `t` | milliseconds since the controller booted (u32) |
| `raw` | raw ADC readings (12-bit counts, 0–4095), in the board's order; on the rev04b `[JOY_X, JOY_Y, PS1, PS2, REF]`, and on the boards that read all eight channels (rev05b and rev05c, since firmware 0.2.1) also `PS3, PS4, LIP` after them, 8 in total; an array whose length varies with the board; the app treats it as uninterpreted numbers until the Test bench screen. **Optional**: firmware that does not send it is decoded just the same (it stays empty) |
| `kpa` | pressure of the 4 sensors in kPa; **+ puff, − sip** |
| `pct` | the same as a % of full scale (`fs_kpa`), with sign |
| `lvl` | level of each sensor, from −2 to 2: ±1 soft, ±2 hard, 0 at rest |
| `joy` | `[x, y]` of the joystick, from −1 to 1 |
| `lip` | lip position, from 0 (at rest) to 1 (the potentiometer at the end of its travel): the reading of the lip channel divided by the reading of the potentiometer at full scale, 4096 · 10/11 counts, because it hangs from the same +5 V as the ADC through `R5lip` (since 2026-11-14; before, it was divided by the `REF` channel, +3V3, and reached 1 at 73 % of the travel); always 0 on a board without a lip sensor (`fitted.lip` `false`), and also with the lip jack empty: the firmware reads it as the lip at rest (since 2026-11-14) |
| `pad` | the virtual controller being sent: `buttons` (u16, XInput `wButtons` bits, as in `firmware/core/mapping.c`), `lt` and `rt` from 0 to 255, `lx`, `ly`, `rx`, `ry` (i16) |
| `mode` | mode of the profile being run, from 1 (the same as `status.mode`; in the sample where it changes it already carries the new one). Until the 2026-11-14 firmware, always 1 |
| `mouse` | **optional**: what is sent over the USB mouse. `buttons` (bit 0 left, 1 right, 2 middle, 3 back, 4 forward); `dx`, `dy` (i16, counts; + = right / down), `wheel` and `pan` (i8, notches; + = wheel up / right): what has gone out to the PC since the previous sample |
| `jacks` | **optional** (2026-12-01, without changing `proto`), only on boards with jacks (rev05b, rev05c, rev06a): `lip` and `in`, whether there is a plug in the lip jack and in the IN jack (0 unknown, 1 plugged in, 2 empty); `din`, the buttons of the IN jack that are pressed (bit 0 `digital_in_1`, the tip; bit 1 `digital_in_2`, the ring); `mono`, a mono plug in the IN jack, whose sleeve ties the ring to ground: `digital_in_2` is not read while it is there. On the rev05b `lip` comes from the lip channel (`LIP_ABSENT_CODE`): 2 also with a plug whose sensor does not reach ground (a 4-pole one) or a broken cable; since the rev05c, from the jack's rest contact. It goes last, after `keyboard`, and lenient like `mouse` |
| `keyboard` | **optional**: what is sent over the USB keyboard. `modifiers` (bit 0 left control, 1 left shift, 2 left alt, 3 left GUI, 4 to 7 the right-hand ones); `keys`, the HID codes (*usage*) of the pressed keys in the order of the key table (`firmware/core/qs_kb_names.inc`), 6 at most; `count`, how many are pressed, also more than 6 |

`mouse` and `keyboard` go at the end, after `mode`, and were added **without changing `proto`** (§10):

```
,"mode":1,"mouse":{"buttons":1,"dx":3,"dy":0,"wheel":0,"pan":0},"keyboard":{"modifiers":2,"keys":[4,5],"count":2}}
```

Firmware that does not send them (the bench firmware too, §8) is decoded just the same and the app shows “No signal”. They are
**lenient like `raw`**: a malformed one (a number outside its type, a missing field, `null`, a string...) counts as absent
and the rest of the sample stays whole.

What is not fitted (`fitted`) sends 0. `raw` is the exception: they are the counts as the ADC reads them and are not set to
0 (a channel without a sensor can read anything; the simulated controller leaves an unfitted sensor at zero, 2048).

About `raw`: the receiver accepts any integer from 0 to 65535 (the 12-bit range is what is expected, not a requirement) and
any length, also 0. **It is lenient: a malformed `raw` is treated as absent.** If it is not a list of integers from 0 to
65535 (a negative, a decimal, one greater than 65535, `null`, a string, a bare number...), or only some of its elements are,
the receiver takes it as empty and **the rest of the sample stays whole**: telemetry is never discarded because of `raw`. On
the rev04b, for the MPXV7002 pressure sensors at 5 V, the counts are `2048 + kPa · 819.2` (`COUNTS_PER_KPA` in the firmware,
R-ADC-09).

A log event:

```
< {"ev":"log","level":"warn","msg":"zero rejected: there is pressure on the mouthpiece"}
```

`level` is `info`, `warn` or `error`. It feeds the app's visible log; nothing depends on it.

A `slot` event reports that the active slot changed, through the side-tube gesture or the `slot` command:

```
< {"ev":"slot","n":3}
```

`n` is the new active slot (1 to 5), or **0 if there is none left** with a profile (e.g. a `commit` that deletes the active one's
profile and leaves no other): the app treats it as “no active slot”, like `status.slot` = `null`. It is sent only when it really
changes and never at boot. It carries no more data: for the profile and the colors, the app asks for `status`. It is a new
event **without changing `proto`** (§1): a receiver that does not know it ignores it.

## 6. Files, names and limits (v1)

- The controller holds at most **7 files**: **`prefs.csv`** (the controller's **default** sensitivity: each profile can carry
  its own in its `Preferences` sheet, §6.1), **`slots.csv`** (which profile goes in each slot, below) and **up to 5
  profiles** (any other `*.csv`), one per slot. The firmware runs the profile of the active slot,
  starting at its mode 1 (it goes from one mode to another with `increment_mode` and `decrement_mode`, §7). `prefs.csv` and `slots.csv` are the **two reserved names**: they never
  count as a profile (neither for the limit of 5, nor in `status.profile`), and no profile can be called that.
- **`slots.csv`** is text with three kinds of row, without a header: `slot,<1 to 5>,<file or empty>,<RRGGBB>` (the profile of
  that slot and the color of its LED), `hold_ms,<500 to 5000>` (how long the side-tube puff has to be held
  to change slot; 2000 by default) and `direction,puff|sip` (the puff that counts; `puff` by default). A bad row, an
  out-of-range value or an unknown `direction` is ignored with its default value, with a `log` `warn` and the LEDs in
  fading red. Example (the one in case `17_slots_switch`):

  ```
  slot,1,a.csv,0050FF
  slot,2,b.csv,FF8800
  hold_ms,2000
  direction,puff
  ```

  A missing or empty `slots.csv` leaves all the slots empty. Without `slots.csv`, the controller runs the **first profile in
  the flash** (the first file that is not reserved), if there is any; with an empty `slots.csv` or one with no slot that has a
  profile, the factory profile. When saving with slots, the app removes from the controller, in the same `commit`, every profile that does not stay in a
  slot (first it leaves in the PC's backup folder the ones the PC does not have): otherwise they would take space in the limit of 5. The protocol treats it
  as bytes, like the others: the controller interprets it. **The advanced settings of each sensor have no file of their own**: they are rows of the `Preferences` sheet of the
  profile (§6.1). (Until task 14b they were a separate `perfil_avanzado.csv`, with its own reserved name and its 16 KiB limit;
  no longer: a file with that name is a profile like any other.)
- The files are QuadStick CSV text, but the protocol treats them as bytes: it neither interprets nor changes them.
- **Valid name:**
  - at most 31 characters (`MAX_FILE_NAME` of the `sheetfile` validator);
  - only `[A-Za-z0-9_.-]`;
  - ends in `.csv`, case-insensitive, with at least one character before it;
  - is not a reserved Windows name (`is_reserved_name` of `sheetfile`: what comes before the first dot, in uppercase, is not
    `CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9` or `LPT1` to `LPT9`).

  If it does not comply, error `name`.
- **Case:** names are **compared case-insensitively** (ASCII only): `Juego.csv` and
  `juego.csv` are the same file in `read`, `stage_begin`, `stage_data`, `stage_end`, `stage_rm`, in the replacement of a
  file and in the profile limit (five, one per slot; just one in firmware without slots). The controller **keeps the case** the file was written with (that of the
  `stage_begin` of the last successful `stage_end`), and that is the case shown in `ls`, `commit`, `staged`, `removed` and
  `profile`; `ls` and `status` sort by the lowercase name. **`prefs.csv`, in any combination of
  case, is the preferences file and is always saved as `prefs.csv`**; no profile can be called that.
- **Empty files:** `size` 0 is legal (`stage_begin` with `size` 0 and `crc` `00000000`, no `stage_data`, `stage_end`).
- **Capacity:** 64 KiB (65,536 bytes) in total across all active files, and at most 5 profiles. `stage_begin`
  gives `space` if, replacing or removing the file of the same name, the total would exceed 65,536 bytes or 6
  active profiles would remain (saved or provisional). `prefs.csv` and `slots.csv` do not count as a profile. To put in a sixth, the
  app first does `stage_rm` of one: see “Changing profile” in §3.
- **Format of the controller's flash (`QV2F`):** the saved image holds the 7 files. An image of the previous format
  (`QV1F`, 4 files) is not recognized: the controller boots without a profile, with the factory one, and the app sees it in `ls` and `status`. It
  is not a change of the protocol, but of what is in the controller, so `proto` stays at 1.
- **No active profile**: depends on what is in the flash.
  - The flash **has no profile at all** (a new controller, or the deletion of the profile was saved): the controller runs the built-in **factory
    profile**, so that it always works as a controller, and warns with the LEDs in fading red. `status.profile` is
    `null` and `status.factory` is `true`.
  - The flash **does have a profile** and it is removed with `stage_rm` without saving (before another `stage_end`): the controller runs
    no mapping and all outputs stay at rest. `status.profile` is `null` and `status.factory` is `false`.
- **Factory profile with a saved profile** (`status.profile` is its name and `status.factory` is `true`): the controller
  runs it if the saved profile cannot be used (mode 1 is not for USB, it has no Profile sheet, the file is not
  recognized) or `prefs.csv` is missing. The factory one respects the valid preferences of `prefs.csv`.
  ⚠️ **An empty `prefs.csv` (0 bytes) also sends it to the factory one**, even though an empty file is legal in the protocol
  (“Empty files”, above): the firmware finds no sheet in it and treats it like one that is not recognized
  (`QS_E_FORMAT`; final review of the core, N-1). **The app never writes it that way**: if the controller has no `prefs.csv`
  (or has it empty), it starts from the factory values and when saving writes the complete `prefs.csv`, with its sheet. The same
  if the controller's `prefs.csv` **cannot be used as it is** (re-review, M-3): the app does not understand it, the controller does not
  recognize it (no sheet, one extra row) or it reads its preferences from other sheets than the app does (§6.1). The app does not fix it: it starts
  from the factory values, says so in the log and, when saving, asks before replacing it with its own
  (`NeedsConfirmation` with `replaces` = `prefs.csv` and `reason` = `UnusableControllerPrefs`, without a name), because it is a file that another program wrote.
  **“Not recognized”**, in the firmware (`qs_csv.c`/`qs_run.c`): the profile or `prefs.csv` has no sheet at all (cell A
  has to **start with** `Profile`, `Preferences` or `Infrared` with that capitalization; only the space and the
  tab at the edges are stripped), or it has a row of **more than 1023 bytes counting the `\r`** and without the `\n` (a row with
  `\r\n` reads at most 1022 bytes of text). “Mode 1 is not for USB”: the channel of the first profile sheet (cell C
  of its third row) is neither `usb` nor `both`, case-insensitive; the other modes do not count. **The app does not send to the
  controller** (neither tests it live nor saves it) a profile that, as it would be sent, falls into one of these cases, nor one
  whose mode 1 the firmware does not find where the app sees it (it would run another mode), nor one whose mode 1 the firmware **ends
  earlier** than the app does: inside a sheet, from its fourth row, a cell A that is exactly `Preferences` or
  `Infrared` opens another, or one that starts with one of the three words with cell B empty (`Preferences2,,lip`), and the app only sees a
  sheet there if the cell says `Preferences`, `Infrared` or carries `Profile` (re-review, M-1). It says so with the row and what to do
  (`Editing::format_problems`, final review of the core, I-1).
- **A bad preference** in `prefs.csv` (out of range, non-numeric or impossible together with others) does not bring the profile down: the profile
  continues and that preference takes its default value; a `log` `warn` event is sent and the LEDs go fading red.
- **The fading red of the warnings is dimmed with `brightness`** (the effective one, §6.1), but **never goes below 10 %**, so that
  a warning can still be seen with `brightness` at 0 (since firmware 0.2.3, `LED_NOTICE_MIN_PCT` of `core/slotleds.h`;
  before it always went at full brightness). Without a warning, all as before: `brightness` dims the LEDs and with 0 they go off. The app changes the
  **general** `brightness` (the one in `prefs.csv`) from “Controller”, without opening any profile: it sends a provisional `prefs.csv` with that
  row changed and the others as they were, and saves it with a `commit`. It does not do so while a profile is being tested without saving
  or with a slot activated from the app without saving (`slot`), because the `commit` would save those too (§2 and §3 `slot`).
- **The factory profile** that mode 1 runs (the same on all controllers; the thresholds are those of `prefs.csv` or the factory ones of
  §6.1):

  | Output | Input |
  |---|---|
  | `left_trigger` | `mp_left_sip` |
  | `right_trigger` | `mp_left_puff` |
  | `A` | `mp_center_puff_soft` |
  | `B` | `mp_center_puff` |
  | `X` | `mp_center_sip_soft` |
  | `Y` | `mp_center_sip` |
  | `left_joy_left`, `left_joy_right`, `left_joy_up`, `left_joy_down` | `left`, `right`, `up`, `down` |

  **The app's simulated controller only simulates the first case** (flash without a profile => factory, and the rest state of the second): **it does not judge the
  content of the profile**, so it does not simulate an unusable saved profile, a bad preference or a missing `prefs.csv`
  falling back to the factory profile (`profile` with the profile's name and `factory` `true`), nor the `warn` notice. It is a
  known difference from the firmware.
- **Unplugging, closing the app or opening/closing the port (a DTR edge, §1) is `revert`**: provisional data lives in RAM.

### 6.1 Advanced settings in the profile's `Preferences` sheet

> **Contract for the firmware.** This section says which rows of the **profile's** `Preferences` sheet the engine has to read
> and what to do with them. The protocol (§1 to §5) knows nothing about these rows: they are profile content, bytes like the rest.
> There are no conformance cases for them (§9).

The fine parameters of the **pressure sensors**, the **joystick** and the **autozero**. **They belong to each profile** (each
game carries its own and they travel with it) and are written as `name,value` rows of the `Preferences` sheet of the profile's CSV, with the
same columns as any QuadStick preference (the name in column A, the value in column B). This is how a complete profile looks,
the file `juego.csv`, with one mode, one preference of QuadStick's own and two advanced settings:

```
QuadStick Configuration,Version 1.5,,Mi juego
Profile Name,,Modo uno
juego.csv
XBox Outputs,Function,usb
A,normal,mp_center_puff
B,normal,mp_center_sip

Preferences

Preference,Value,Units,Description
mouse_speed,30,,
ps1.puff.soft,12
joy.dz,0.4
```

The first sheet of a file carries the file name (`juego.csv`) in its second row; the others, like `Preferences`
here, leave it blank. The sheet ends at the first blank line or where another sheet starts. If the profile has no
`Preferences` sheet, the app creates it **at the end of the file**, after a blank line, with this shape (title, blank line,
header `Preference,Value,Units,Description`).

- **One row per own value. No row, no own value**: the general value from `prefs.csv` or the factory one is used. The app creates the
  sheet when saving the first own value of a profile that lacks it, writes the rows at the end of the sheet and, if the last value
  is reset and the sheet is its own (it created it, or on opening it only had its own rows), removes it: a sheet that was empty to begin with is
  left alone. **It never touches the other rows of the sheet** (QuadStick's own preferences) nor keys with a value
  that is not valid, except the one being changed or reset.
- **Compatibility with the QuadStick.** The v1 firmware **skips** preference names it does not know (`on_pref` of
  `qs_run.c`), and the original QuadStick reader does the same with its own: a profile with these rows opens in its
  tools, which may warn of an “unknown preference” on those rows. Our app recognizes them as its own, keeps them
  when exporting and importing (CSV and Excel) and does not flag them as a problem.

**What the engine has to do with each row** (contract for the firmware). The engine reads the `Preferences` sheet of the **active
profile** as it already reads that of the QuadStick preferences (§6, `qs_load`) and applies these rows **on top of** what the
preferences of `prefs.csv` and of that sheet say, and of the default values, parameter by parameter. Exact rules:

1. **The names are EXACT and lowercase**: `ps1.puff.soft`, not `PS1.Puff.Soft` nor `ps1.puff.soft ` with a space. The engine
   compares them with `strcmp`. The app always writes them that way: when opening or importing a profile, it lowercases and strips the spaces from
   the names of these 58 keys, so the engine does not have to tolerate any other form. A row whose name does not match
   exactly one of the table is, for the engine, a preference it does not know: it is skipped without warning.
2. **Values are decimals with a point, nothing else**: `12`, `0.4`, `-3`, `.5`. **The engine has to read them with a strict reader,
   not a bare `strtod`/`strtol`**: `strtod` accepts `0x10` (16), `inf`, `nan`, exponents (`1e2`) and leading
   spaces, and the app admits none of that. The grammar is: **optional sign (`+` or `-`), digits and, if any, a point with more
   digits** (`[+-]?(\d+(\.\d*)?|\.\d+)`), and **nothing before or after**: no spaces, no `%`, no decimal comma, no thousands separator, no
   `0x` prefix, no `inf`/`nan`, no exponent. Integers, digits only; yes/no values, `0` or `1`. Anything that does not comply is a
   **bad value** (rule 4). The app treats them the same: `0x10`, `inf` and `nan` are a bad row (a row error), and the forms it does
   understand but that are not canonical —Excel's decimal comma, `12 %`, `sí`, an exponent (`1e-1` → `0.1`), spaces— it **normalizes**
   on opening or importing (`0,4` → `0.4`, `12 %` → `12`, `sí` → `1`; a note in the import report says so), so a
   file that has passed through the app only carries the form above.
   **Spaces at the edges** (round 3 of track A, N-2). The firmware's cell reader (`qs_csv.c`) trims from
   each cell **only the space and the tab** (`' '` and `'\t'`) and reads no more than 63 characters. The no-break
   space (U+00A0, the one Excel and web pages sneak in), the ideographic one (U+3000), the form feed and the other Unicode
   spaces are **not** trimmed: a value that carries one at the start or the end does not meet the grammar and is a
   bad value (rule 4). The app reads the same way (the criterion is that trimming only space and tab does not match
   the Unicode trimming of `str::trim`): when **opening** a profile, as it is on the controller or on disk, that row is a
   bad row —an error of that row, with the character named—, the setting goes back to its default and the row **is not touched** until
   that setting is changed or reset. When **importing** a file, which is rewritten to the canonical form, the
   space is removed like any other extra one and the note says so. The space and tab at the edges are still
   read and normalized. The QuadStick preferences the app edits (28, §“Sensitivity belongs to each game”) follow their reader (`on_pref`: `strtol`, which also skips
   the leading C whitespace) and the app applies the same, with the same space-and-tab criterion for
   the rest. **Except in the profile's `Preferences` sheet** (final review of the core, M-2): there the app reads the rows of
   those preferences **as they are sent**, because the writer (see ⚠️ below) strips the Unicode space at the edges and the controller
   never receives it; reading them as they are would show a bad row that the controller does apply. On opening, a note in the
   log says which row is read that way; the file on disk changes when saving. **The same in the controller's `prefs.csv`**
   (re-review, N-9; before, it was read as it was): the controller ignores that row today, but the app sends it its `prefs.csv`
   with each profile, when testing it and when saving, and applies it from the first test; the log note starts with
   “controller prefs.csv:”. The key **name**
   is tolerated (case and spaces, normalized as rule 1 says).
   **Which sheets are preferences sheets** (re-review, M-2): for the firmware, every sheet whose cell A **starts with**
   `Preferences` with that capitalization (`Preferences2`, `Preferences Profile`); for the app (`sheetfile`), the whole word,
   case-insensitive (`preferences` yes, `Preferences2` no). If because of that the QuadStick preferences the controller applies are not
   the ones that are seen, the app neither saves nor sends the profile and says which sheet the two read differently and which cell to change
   (`Editing::format_problems`). A sheet that only one of the two reads, without any of those preferences, changes nothing and passes.
   ⚠️ **When saving**, the `sheetfile` writer trims columns A to J of the whole file with Unicode, so the
   file that comes out of the app no longer carries that space and the row becomes valid: no value is lost, and the strict reading
   only warns of what the controller would do with the file as it was. Keeping such a row as it is when
   saving would require changing the `sheetfile` writer and has not been done.
3. **If a key is repeated, the last row wins**, good or bad. The app collapses repeated ones on opening or importing, but the
   contract is this: if the last one is bad, that preference goes back to its default (rule 4) and **the value of an earlier
   row is not kept**. **This is not what `on_pref` does today** with QuadStick's own preferences (a bad row is skipped and the
   earlier value stays): for these 58 keys a bad row **erases** the value of its key. **No second pass**: in a single
   walk over the sheet, each row of one of these keys **rewrites the state of that key**; a good row leaves it defined
   with its value and a bad row or one with an empty value leaves it **undefined** (one `defined[key]` per key, set to false). At the
   end, whatever remains defined is applied and the rest stays at its default. QuadStick's preferences in the same sheet
   keep their usual rule.
4. **A bad value** —one that is not a number (per the grammar of rule 2), that is out of its range, that is not an integer where one
   is needed or that is not 0 or 1 in a yes/no— makes **only that preference** (that row) go back to its default, the value it
   would have without the row, and a `log` `warn` event is sent and the LEDs go fading red, as with a bad preference of
   `prefs.csv` (§6). **The profile is not dropped nor are the other rows ignored.** A row with an empty value is “no own value”,
   without a warning.
5. **“That sensor” and “both directions”.** A `psN.puff.*` row affects **only the puff of sensor N** and a `psN.sip.*` only the
   sip of sensor N; the two do not touch each other. `psN.fs` and `psN.hyst` apply to the whole sensor N, and `joy.*` and `az.*`
   belong to the device. With the **effective** values of **one direction of one sensor** it must hold that **release < soft < hard <
   max with a gap of at least 1 point** (`SP_MIN_GAP`, `sp_cfg_valid`); if it does not hold, the firmware goes back to the factory thresholds
   **of that direction of that sensor** and warns. **“Factory” means the four thresholds of that direction** (release, soft, hard
   and max = **4 / 8 / 40 / 70**, the default values, not the general ones of `prefs.csv`) and **only those four**: its
   delay (`psN.{puff,sip}.delay`), `psN.fs` and `psN.hyst` are not touched, nor the other direction nor the other sensors. The app does not let it be saved
   that way. (The preferences of `prefs.csv` and of the profile's sheet, `sip_puff_threshold_soft`…, have no sensor or direction: they apply
   to the four sensors and both directions, and if their thresholds cannot be met the firmware goes back to the factory ones **in
   both directions** of all of them: see “What the firmware applies when a value is missing”.)
6. **They only count in the `Preferences` sheet of the active profile.** The `psN.*`, `joy.*` and `az.*` rows found in `prefs.csv` (or in
   any other file) **are ignored**: they are not preferences of `prefs.csv`, and the firmware does not read them from there. The app does not
   write them there either.
7. A key in the `psN.`, `joy.` or `az.` space that is not in the table below (one from another version of the app) is skipped without
   warning.

**Parameters** (`N` from 1 to 4 = `PS1` to `PS4`; `puff` is puff and `sip` is sip, and they have independent values):

| Key | Unit | Range | Factory | Firmware (`cfg_t`) |
|---|---|---|---|---|
| `psN.fs` | kPa | 0.1 – 2 | 2.0 | `fs_kpa[N-1]` |
| `psN.hyst` | % | 0 – 10 | 2 | `sp[N-1].hyst` = value / 100 |
| `psN.{puff,sip}.release` | % | 0 – 100 | 4 (half the soft one) | `release` = value / 100 |
| `psN.{puff,sip}.soft` | % | 0 – 100 | 8 | `soft` = value / 100 |
| `psN.{puff,sip}.hard` | % | 0 – 100 | 40 | `hard` = value / 100 |
| `psN.{puff,sip}.max` | % | 0 – 100 | 70 | `max` = value / 100 |
| `psN.{puff,sip}.delay` | ms | 0 – 10000, integer | 1300 | `soft_delay_ms` |
| `joy.half` | fraction | 0.05 – 0.5 | 0.25 | `joy.half_range` |
| `joy.dz` | fraction | 0 – 0.9 | 0.32 | `joy.deadzone` |
| `joy.expo` | exponent | 0.3 – 4 | 1.0 | `joy.expo` |
| `joy.invx`, `joy.invy` | 0 / 1 | 0 or 1 | 0 | `joy.inv_x`, `joy.inv_y` |
| `az.n` | samples | 1 – 65535, integer | 500 | `az.boot_samples` |
| `az.maxdev` | counts | 1 – 4095, integer | 120 | `az.max_dev` |
| `az.band` | counts | 1 – 4095, integer | 6 | `az.flat_band` |
| `az.ms` | ms | 100 – 65535, integer | 3000 | `az.flat_ms` |
| `az.step` | counts | 0 – 4095, integer | 30 | `az.max_step` |

58 keys. **“Factory” is what the v1 firmware applies when there is nothing else** (the default values of the preferences,
which apply to all **four** sensors equally: there is no longer separate treatment for `PS1`; the trigger preset 3 / 6 / 12 / 60 of
`PS1` is a preset that is requested on purpose, not the factory one). The ranges in the table are the ones the app validates; the firmware may
be more permissive, never stricter. Since the release the firmware computes is half the soft threshold and needs that point of margin,
**the effective soft threshold of sip and of puff (its own, or the general one if its own is 0) has to be 2 % or more**: the app
rejects 1 % just like a wrong order, both in the preferences and in the advanced settings, and “Save” refuses. A value shaped like
thousands (`1.200`, `1,200`, `12.500`) **in an integer parameter is an error of that row**, because it is not guessed whether it is one thousand
two hundred or one with three decimals; in a decimal one (percentages, kPa, fractions and the exponent, none reaches a thousand) it is read
as it is and there is nothing to warn about. The integers are the delays (`psN.{puff,sip}.delay`), `az.n`, `az.ms` and, **since round 2 of 16b,
`az.maxdev`, `az.band` and `az.step`**, which used to be decimals: `120.5` or `1.200` in them is now a bad value (rule 4), `120.0` is
normalized to `120`, and the firmware has to read them with the integer reader (rule 2: “integers, digits only”). Internally they can
still be `float` (`cfg_t` declares them so), but **the text row has to be rejected if it is not digits**: if the firmware accepted
`120.5` while the app considers it bad, the controller would apply a value that the screen says is not valid.

> ⚠️ **Pending firmware work (round 3 note, N-3).** Today `firmware/core/config.c` registers `az.maxdev` (line
> 90), `az.band` (91) and `az.step` (93) as `CFG_F32` and validates them as `float` (lines 50-53). The text reader of this
> section, which the v1 firmware does not have yet, **has to reject the row if the value is not digits**, even if it
> then stores the number in a `float`: the grammar of rule 2 for an integer is “digits only” and `120.5` or `1.200` are a
> bad value (rule 4). The same goes for `az.n` and `az.ms`. Without this the controller would apply a value that the screen says is
> not valid. The reader must also not trim more than the space and the tab (above, “Spaces at the edges”). `firmware/` has not been
> touched.

**What “own”, “general” and “factory” are.** For each parameter, this order rules: 1) the **own** value, the profile's row; 2) the
**general** one, for the release, the soft threshold, the hard one, the max, the soft delay and the joystick's travel and
dead zone: the **sensitivity of that profile** (its own row of the 12 preferences for thresholds, delay and joystick, of the 28 in §“Sensitivity belongs to each
game”) and, if it does not carry one, that of `prefs.csv`; 3) the **factory** one. The screen says where each value comes from. The general ones are:

| Advanced parameter | General (QuadStick preference) | Counts if |
|---|---|---|
| `psN.puff.soft` / `psN.sip.soft` | `puff_threshold_soft` / `sip_threshold_soft` and, if that one is 0 or missing, `sip_puff_threshold_soft` | it is greater than 0 |
| `psN.puff.hard` / `psN.sip.hard` | `puff_threshold` / `sip_threshold` and, if not, `sip_puff_threshold` | it is greater than 0 |
| `psN.puff.max` / `psN.sip.max` | `puff_maximum` / `sip_maximum` and, if not, `sip_puff_maximum` | it is greater than 0 |
| `psN.puff.delay` / `psN.sip.delay` | `sip_puff_delay_soft` (it is the same for both directions) | the row is there |
| `psN.puff.release` / `psN.sip.release` | **half the general soft one** (the firmware sets `release` = soft / 2) | there is a general soft one |
| `joy.half` | `joystick_deflection_maximum` / 100 | the row is there |
| `joy.dz` | `joystick_deflection_minimum` / `joystick_deflection_maximum`, capped at 0.9 | either of the two rows is there (the missing one takes its default value, 25 and 8) |

They apply equally to the four sensors. `hyst`, `fs`, `joy.expo`, `joy.invx`, `joy.invy` and the autozero have no general value.

#### What the firmware applies when a value is missing

What the user sees as “factory” or “general” has to be **what the firmware really runs**, and that comes from `qs_load`
and `qs_apply_prefs` (`firmware/core/qs_run.c`):

- **The preferences are applied to the four sensors.** `qs_apply_prefs` copies the same soft, hard, max and delay of the sip
  to `sp[i].sip` and the same of the puff to `sp[i].puff`, for `i` from 0 to 3, and the release is **soft / 2** (`soft / 200` as a fraction).
  Without `prefs.csv` the default values of `prefs_defaults` apply: soft 8, hard 40, max 70, delay 1300, and the joystick with
  maximum deflection 25 and minimum 8. That is all it writes: `qs_apply_prefs` does not touch `fs`, `hyst`, `joy.expo`, `joy.inv*` or the
  autozero.
- **The joystick comes from the preferences.** `joy.half_range` = `joystick_deflection_maximum` / 100 and `joy.deadzone` =
  `joystick_deflection_minimum` / `joystick_deflection_maximum` capped at 0.9: by default, 0.25 and 0.32.
- **A preferences row outside the firmware's range is ignored** (`on_pref` does not store it and flags `QS_E_PREFS`):
  `sip_puff_threshold_soft` 5 – 100, `sip_puff_threshold` and `sip_puff_maximum` 10 – 100, `sip_puff_delay_soft` 100 – 3000,
  `joystick_deflection_maximum` 10 – 50, `joystick_deflection_minimum` 0 – 20, and 0 – 100 for the sip and puff ones separately
  (a 0 is “use the general one”). The app's sensitivity editor has the same ranges.
- **If the thresholds cannot be met** (`sp_cfg_valid`: release < soft < hard < max with the minimum gap, max up to
  100), `qs_load` goes back to the factory thresholds **in both directions**, sets the separate sip and puff ones to 0 and warns
  (`QS_E_PREFS`, with a `log` `warn`). **The profile continues**: a bad or impossible preference is no reason to fall back to the factory
  profile (§6, “A bad preference”). The app takes this into account: general values that the firmware cannot meet are shown
  as factory.
- **The profile's own `Preferences` sheet overrides `prefs.csv`** for the QuadStick preferences (`qs_load` reads
  `prefs.csv` first and then the profile). **The app has modeled this since task 16a**: it is the sensitivity of each game (next
  section), and those values are the general ones from which the advanced settings of that profile come.
- **The `psN.*`, `joy.*` and `az.*` rows of the profile's sheet are applied on top of all that**: first the preferences to
  all the sensors and then the defined rows, sensor by sensor, with the rules above. (Today's v1 firmware does not yet
  read these rows.)

#### Sensitivity belongs to each game (task 16a)

> **Contract for the firmware: nothing new.** What follows is what `on_pref` and `qs_load` already do today with the
> QuadStick preferences; the app just starts writing those rows in the profile's sheet. This section says what the app
> expects, so that both parts read the same thing.

The QuadStick preferences that the app edits are **28** (the `V1` table of `crates/profiles/src/prefs.rs`): the 12 for
thresholds, delay and joystick (`sip_puff_threshold_soft`, `sip_puff_threshold`, `sip_puff_maximum`,
`sip_puff_delay_soft`, `sip_threshold_soft`, `sip_threshold`, `sip_maximum`, `puff_threshold_soft`, `puff_threshold`,
`puff_maximum`, `joystick_deflection_maximum` and `joystick_deflection_minimum`) and another 16 (`deflection_multiplier_up`, `_down`,
`_left` and `_right`, `joystick_D_Pad_inner`, `joystick_D_Pad_outer`, `mouse_speed`, `mouse_response_curve`,
`joystick_dead_zone_shape`, `brightness`, `volume`, `digital_out_1`, `digital_out_2`, `lip_position_minimum`,
`lip_position_maximum` and `enable_swap_inputs`). All of them **belong to each game**: the app writes them in the profile's
`Preferences` sheet like any other QuadStick preference, with their three columns (`name,value,unit`, e.g.
`sip_puff_threshold,50,percent`). `prefs.csv` stays as **the controller's default value** (the app always writes it
when saving) and a profile row overrides it for that game. Per preference, the effective value is: the **profile's row**, if not that of
`prefs.csv`, if not the **factory** one; on top of this, for the thresholds and the delay of a sensor, the profile's `psN.*` rows
rule (the table above). What the app expects from the firmware is what it already does:

- The names are **exact**, lowercase; the value is a base-10 integer that fits the range of the preference (those
  in the table above, those of the firmware). A row with a name it does not know or a value that is not valid is **skipped** and the
  preference keeps the value it had before (that of `prefs.csv` or the factory one). If a preference appears twice, **the last
  good row wins**. (This is the rule of `on_pref`, different from that of the 58 keys `psN.*`, `joy.*` and `az.*`, where a bad row
  erases the value.)
- The profile's sheet is read **after** `prefs.csv`, so it wins. If with the two together the thresholds cannot be met,
  the firmware goes back to the factory ones in both directions and warns (`sp_cfg_valid`), as it already does.
- The app **rejects on change** a value that leaves the effective thresholds **of that profile** badly ordered or the soft one below
  2 % (with the own row or, if there is none, the controller's value). It also checks **absolutely**, with the firmware's rule
  (the sip chain and the puff chain with their own value or the general one; gap of 1 point and soft of 2 % or more), the effective
  sensitivity of a profile that arrives already made (an import, a controller value that changed while that profile inherited it): if the
  firmware cannot meet it, it throws away the thresholds and loads the factory ones, and the app says so on opening, importing and connecting (log
  and the preferences involved) and **refuses to save** until it is fixed, with a text that says which value clashes with which and where it
  comes from. When changing the controller's default value (`prefs.csv`) it can only check the open profile and `prefs.csv` itself:
  other profiles with own rows that end up wrong with the new value are not rejected at that moment, they are flagged when opened.
- **No migration.** A profile that already carried sensitivity rows (from another program or an earlier version) **uses** them: on
  importing it the report says in a single informative line that the profile brings its own sensitivity and how many preferences it has.
  Before, the app warned that they won over `prefs.csv` without modeling it.
- What it does with the rows: it keeps them when saving, exporting and importing (CSV and Excel); “reset” in the game removes its row (and
  the sheet, if it was its own and is left empty: R49) and the game goes back to inheriting the controller's value.

The app's simulated controller reads, from the `Preferences` sheet of the **active profile** (the provisional one if there is one), the rows of those
sensitivity preferences (which override those of `prefs.csv`) and the `psN.puff|sip.soft` and `.hard` for the telemetry
levels (`lvl`); the rest it accepts and stores without changing the simulation.
**It is more tolerant than the firmware**: it reads row by row, skipping only a row whose value is not a number (the firmware also skips
those that are out of the preference's range or are not integers: the simulator does not look at that and accepts `150`, `4` or `50.5`) and does not look at the
order of the thresholds. The sheet ends at the first blank line, and without the header row
`Preference,` there is nothing to read.

## 7. Capabilities

`app/protocol/capabilities_v1.json` lists what the v1 controller runs from a profile, with the names of the catalog of
`sheetfile` (`crates/sheetfile/data/names.json`):

```
{"version":1,"inputs":[...],"outputs":[...],
 "functions":["normal","toggle","pulse","repeat","force_off","delay_on","tap","delay_off","delayed_latch","greater_than","less_than","duty"],
 "commands":[...],"rescue_commands":["hello","log","bootsel","reboot"],"events":["t","log","slot"],"slots":5,"max_profiles":5,
 "reserved_files":["prefs.csv","slots.csv"],
 "optional_fields":{"hello":["built","slots","bootsel","mode","loader","part","trial","last_fault"],"status":["factory","slot","slots"]},
 "extra_inputs":[...],"extra_outputs":[...],"keyboard":[...],
 "mode_settings":{"sip_puff_threshold_soft":[5,100],...,"mouse_speed":[0,1000],...}}
```

`inputs` and `outputs` are also **what the app's editor offers** (one row per input, and the outputs that can be
assigned); `extra_inputs`, `extra_outputs`, `keyboard` and `mode_settings` are what the controller runs and the editor does not offer. The
import report and the verdict of each row use both together.

- `inputs`: for each tube, sip and puff, soft (`_soft`) and normal; the joystick (`left`, `right`, `up`, `down`) and the
  lip (`lip`), and the buttons of the IN jack (`digital_in_1`, `digital_in_2`, below). The sensors are assigned to the tubes like this, for now: `mp_left_*` = `PS1`, `mp_center_*` = `PS2`,
  `mp_right_*` = `PS3`, `right_*` = `PS4` (the side tube). That correspondence lives in a single constant shared by
  the app and the firmware.
- `outputs`: buttons, triggers, sticks, d-pad and the two joysticks of an Xbox 360 controller.
- `functions`: the 12 output functions the controller runs (column B of the row): `normal`, `toggle`, `pulse`, `repeat`,
  `force_off`, `delay_on`, `tap`, `delay_off`, `delayed_latch`, `greater_than`, `less_than` and `duty`. The cell is the name of the
  function and, depending on the function, one or two integer parameters separated by spaces or tabs (`pulse 300`); an empty cell is
  `normal` and a missing parameter takes its default value. A name that is not in the list, a parameter that is not an
  integer in its range or an extra one makes the row not run. The parameters, their ranges and their default values are in
  `app/crates/protocol/src/functions.rs` (those of `FUNCS` in `firmware/core/qs_run.c`), and `app/protocol/function_vectors.txt`
  holds the reference cases that the firmware and the app's simulator run with the same file.
- `extra_inputs`: the combinations of mouthpiece tubes, which are met when sipping or puffing on those tubes at the same time
  (`mp_left_center_*` = `PS1` and `PS2`, `mp_right_center_*` = `PS2` and `PS3`, `mp_left_right_*` = `PS1` and `PS3`, `mp_triple_*` =
  all three; for sip and puff, soft and normal); the eight joystick zones, from north clockwise
  (`N`, `NE`… `NW`, outer ring; `N_inner`… `NW_inner`, inner ring); `any_direction`, `center` and `constant`; and
  `lip_soft`, the lip held between `lip_position_minimum` and `lip_position_maximum` for `sip_puff_delay_soft` (like the
  soft level of a tube). In a mode that uses `lip_soft`, `lip` only counts from the maximum and the two exclude each other; in the
  other modes `lip` is as always (`firmware/COMPATIBILIDAD_PERFILES_QUADSTICK.md`). Since 2026-12-03 the app's editor
  assigns the 16 tube combinations even though they stay in `extra_inputs`, as it assigns the mode change of
  `extra_outputs` (`Capabilities::assignable_input`); the file and the firmware do not change.
- The two buttons of the IN jack, `digital_in_1` (tip) and `digital_in_2` (ring), are in `inputs` (since
  2026-12-01; the editor offers them in the “IN jack” group). On a board without an IN jack (`fitted.in` absent, the rev04b) the
  row comes out as “this board has no IN jack”. `digital_in_3` to `_8` do not exist on this board.
- `extra_outputs`: the diagonal d-pad (`dpad_NE`, `dpad_SE`, `dpad_SW`, `dpad_NW`), the mouse (`mouse_left`, `mouse_right`,
  `mouse_up`, `mouse_down`, the wheel and the sideways scroll, and the buttons `mouse_back`, `mouse_forward`,
  `mouse_left_button`, `mouse_right_button` and `mouse_middle_button`) and the mode change (`increment_mode`,
  `decrement_mode`, on the edge of their input).
- `keyboard`: the 215 keys the controller runs; the output is `kb_` and the name (`kb_a`, `kb_enter`, `kb_left_shift`). It is the
  list of `firmware/core/qs_kb_names.inc`, in its order.
- `mode_settings`: the 26 preferences that a row of a mode sheet sets while that mode is active
  (`mouse_speed,normal,200`), with the range of their value, both ends included. They are the entries of `PREFS` in
  `firmware/core/qs_run.c` with the mode mark: all but `digital_out_1` and `digital_out_2`, which in a mode sheet are
  not a preference (they are the relays). The value goes in column C and has to be the only entry: an integer (optional
  sign and digits, nothing else) within the range. Column B does not count. A value that is not valid skips the row (the app says
  so with the range) and the mode keeps that of the profile. ⚠️ If, when joining the values of the mode with those of the profile, the
  thresholds or the d-pad rings cannot be met, the firmware goes back, for that group, to those of the profile (and warns
  with `QS_E_PREFS`); the app does not check it row by row.

Input and output names are case-sensitive (`kb_a` yes, `kb_A` no), like `input_id` and `output_id` of the
firmware; those of `mode_settings` are not (`Mouse_Speed` is `mouse_speed`), like its `pref_name_cmp`.

PlayStation names are not in the list: the controller only reads the Xbox ones (`x` is PlayStation's cross and `X`, the
Xbox X button). **The app converts them when importing a profile** (the twelve outputs with an equivalent, `circle` → `B`…, in
all modes, and the label “PlayStation Outputs”; owner's decision of 2026-11-13), and the report says how many outputs it
changed. A profile that reaches the folder without being imported keeps them until it is converted from the editor, and one copied to the
controller without going through the app is not converted.
- `commands` and `events`: the commands (§3) of firmware B and the events (§5) of the version: `hello`, `ls`, `read`,
  `stage_begin`, `stage_data`, `stage_end`, `stage_rm`, `status`, `commit`, `revert`, `stream`, `zero`, `joycal`, `slot`,
  `bootsel`, `log`, `clock` and `rescue`; `t`, `log` and `slot`.
- `rescue_commands`: the four commands of loader A's rescue mode (§3, “Rescue mode”): `hello`, `log`, `bootsel` and
  `reboot`. `app/crates/protocol/tests/cases.rs` checks that the two lists are those of its oracle, the same one it
  reads the cases with.
- `slots` and `max_profiles`: the profile slots and the profiles that fit in the flash, 5 and 5.
- `reserved_files`: the names that are not a profile, `prefs.csv` and `slots.csv`.
- `optional_fields`: the fields added without changing `proto`, which earlier firmware does not send: `built`, `slots`,
  `bootsel`, `mode`, `loader`, `part`, `trial` (only the 0.2.x) and `last_fault` in `hello`, and `factory`, `slot` and `slots`
  in `status`.

A profile row whose input, output or function token is not there does not run, and the app says so. A row
whose sensor is not fitted (`fitted`) is kept, but not measured. The app checks the rows of all modes, like the firmware. A mode whose channel is neither `usb` nor `both` stays in the mode
cycle, but none of its rows run (nor the mode change), and the app warns of it. Modes past the 16th are not
loaded. At most 128 rows per mode run (the mode's preferences do not count). If the controller numbers the modes
differently from the app, it is a file error that prevents saving; if the controller would run the factory profile, the report
says so. The controller goes from one mode to another with the rows of `increment_mode` and `decrement_mode`.

The list does not travel over the wire: the protocol version fixes it. Adding what the firmware of that version already runs, like
any field a receiver can ignore (§10), does not change `version`; removing something or changing what it means does. ⚠️
So an up-to-date app with an earlier v1 firmware assumes as run some rows that firmware skips: those of `extra_inputs`,
`extra_outputs` and `keyboard` reached the firmware on 2026-11-07 and those of `mode_settings` on 2026-11-13.

Three tests check it: `app/crates/protocol/tests/capabilities_firmware_source.rs` reads the lists and the ranges from the
firmware source (`qs_run.c` and `qs_kb_names.inc`) and fails if they are not those of the JSON; `app/crates/profiles/tests/firmware_contract.rs`
compiles the real `qs_load` and compares, mode by mode and row by row, what the app takes as run with what the firmware runs; and
`app/ui/src/logic/capabilities.test.ts` compares with the JSON the interface's copy (`capabilities.ts`, which the mockup uses).
Outside CI, `factory_profiles_say_mode_by_mode_what_the_firmware_does` (in `firmware_contract.rs`, `#[ignore]`) does the
same comparison with the 316 QuadStick factory profiles, which are not in the repository: from `app/`, `cargo test -p
profiles --test firmware_contract -- --ignored factory_profiles --nocapture`, with the profiles in `QUAD_FACTORY_PROFILES` (by default
`%LOCALAPPDATA%\quad-build\perfiles-qs\csv`). On 2026-11-13 the 312 game profiles matched (1,280 modes, 49,295 rows that
run); the other 4 are `prefs.csv`, which neither the app nor the firmware takes as a profile.

## 8. Bench firmware (legacy)

The bench firmware does not speak this protocol (`firmware/core/proto.c`, lines 103 to 154). Its traits, to recognize it:

- **It sends no `id`**, and `ok` is a number (`1` or `0`), not a boolean: `{"ok":1}` or `{"ok":0,"err":"<code>"}`.
- To an unknown command, or one without `cmd`, it answers `{"ok":0,"err":"cmd"}`. To a line that does not start with `{`,
  `{"ok":0,"err":"json"}`.
- `{"cmd":"ping"}` answers `{"ok":1,"pong":1}`. Its commands are `ping get set apply discard defaults save zero joycal
  stream`; `zero`, `joycal` and `stream` (with `on`) share their names with those of v1, and answer `{"ok":1}`.
- Its telemetry is another line: without `ev`, with `t`, `raw`, `kpa`, `lvl`, `prop`, `joy`, `zero`, `pad` (as a list),
  `rdy`, `zrej` and `reff`.

The app detects it by sending `hello`: if `{"ok":0,"err":"cmd"}` arrives without `id`, it is the bench firmware, and it is confirmed with
`{"cmd":"ping"}`. Then the app warns that the firmware has to be updated and **writes nothing**.

```
> {"id":1,"cmd":"hello"}
< {"ok":0,"err":"cmd"}
> {"cmd":"ping"}
< {"ok":1,"pong":1}
```

## 9. How the cases are used

`app/protocol/cases/*.jsonl` are transcripts. Each line is `{"tx":{...}}` (the complete request, what the app sends) or
`{"rx":{...}}` (what the controller answers), in the order in which they happen. All implementations have to pass them: the simulated
controller, the app's client and the firmware's PC tests.

- **Initial state.** Each case starts with a controller with **empty flash and nothing provisional**, with `stream` off and the
  rev04b reference configuration: `board` `rev04b`, `fitted` `{"ps":[true,true,false,false],"lip":false,"joy":true}`
  and `fs_kpa` `[2.0,2.0,2.0,2.0]`. The cases are not chained to each other. Cases 20 and 21 ask for a firmware B with its
  log (`log` and `clock`), like the one loader A launches. What is in the log is not fixed by any case: the
  cases only ask for empty pages (`from` 4294967295), which come out the same with any history.
- **Cases that start in rescue.** ⚠️ A case whose name is **`NN_rescue_<what>.jsonl`** (a number, `_rescue_` and the
  rest) starts in loader A's **rescue mode**, with the reason `b_invalid` and no valid firmware B (`fw` `null`),
  the same board and an empty log; all the others start in firmware B. Today it is only case 22. It is the rule used by the
  three readers of the cases: `firmware/tests/run_v1_cases.py` (it starts `v1_stdio` with `--rescue`, which answers with
  `core/rescue.c`), `crates/protocol/tests/cases.rs` and `crates/simulator/tests/cases.rs`. The first `hello` of a case
  has to state the same mode as its name (`crates/protocol/tests/cases.rs` checks it).
- **Replay.** Each `tx` is sent in order, serialized compactly and terminated with `\n`. After each `tx`, the
  lines the controller answers are read and compared with the `rx` that follow in the file. Each `tx` is followed by exactly one
  `rx`. Any `ev` events that sneak in are ignored (the cases do not turn on `stream`).
- **Comparison.** The real `rx` has to carry **at least all the fields of the expected `rx`, with the same value**; extra
  fields in the real `rx` are ignored, like any unknown field (§1). This also holds inside nested objects (`fitted`, each element of
  `files`); lists are compared element by element and with the same length. Key order does not count and numbers are compared by
  value (`2` and `2.0` are equal). Exceptions:
  - `msg`: free text. It is not compared; in an error response it has to be present and be text.
  - `fw` and `loader`: they are the implementer's versions. They are not compared; they have to be text. Except for a `fw` that the expected `rx`
    gives as `null` (the rescue `hello` without a valid firmware B, case 22): the real one also has to be `null`.
  - `id`: if the expected `rx` **does not carry** `id` (the `line` errors), the real one cannot carry it either. It is part of the contract
    (§1): a line that could not be read cannot be attributed to any request.
- **Lines at the limit (cases 07 and 10).** The `tx` of case 07 is 1100 bytes with the `\n`; in case 10, the first one is
  **exactly 1024** (accepted) and the second **1025** (gives `line`). They have to be sent as they are, byte by byte: they cannot
  be passed through an encoder that rejects long lines or changes their length. The `rx` of `line` carry no
  `id`. A valid command with data chunks does not reach 1024 bytes (the longest possible one is 784, §3 `hello`), so
  case 10 pads a short command with an unknown field, `pad`, which the controller ignores (§1).
- **Integers over 32 bits (case 15).** The `tx` of case 15 carry 33-bit numbers (4294967296 and 4294967297). A
  case reader in C, or in any language with 32-bit integers, has to **keep them** (read them as 64 bits,
  as `double` or as text) and resend them **as they are**, digit by digit: if it truncates or wraps them to 32 bits,
  `size` 4294967296 becomes 0 and 4294967297 becomes 1, and the case stops checking what it says.
- **Line endings.** The files are stored with `\n` (the repository's `.gitattributes` forces it in
  `app/protocol/`), but the case reader also trims a `\r\n` in case someone opens and saves them with another
  editor.
- **The data is real.** All the `crc` are the CRC-32 IEEE of their `data` and are lowercase; the `data` are standard
  base64. They are runnable as they are.

| Case | What it checks |
|---|---|
| `01_hello` | `hello` of the rev04b: protocol version, fitting, full scales and limits |
| `02_ls_empty` | `ls` with empty flash |
| `03_write_and_save` | `prefs.csv` of 600 bytes in two chunks (512 + 88), `stage_end`, `commit` and `ls` with size and CRC |
| `04_bad_crc` | `stage_end` with a CRC that does not match: `crc`, and the file is neither activated nor saved |
| `05_revert` | a written profile is active immediately (`status`) but `ls` does not see it and `read` gives `nofile`; `revert` throws it away and the flash was not touched |
| `06_unknown_command` | a command that does not exist and a request without `cmd`: `cmd`; the session continues |
| `07_long_line` | a 1100-byte line: `line` without `id`, and the next line is served properly |
| `08_read_in_chunks` | a 1317-byte file, written and saved, read in three `read` (512 + 512 + 293) until `eof:true`, and `nofile` |
| `09_switch_profile` | with a saved profile, a second one gives `space`; `stage_rm` of the old one, `stage_end` of the new one (`staged`, `removed`, `profile`), `ls` still shows the old one and `commit` leaves the new one |
| `10_line_limit` | a line of exactly 1024 bytes is accepted; one of 1025 gives `line` without `id`; the next one is served |
| `11_discard_profile_switch` | the same profile change ended with `revert`: the old one runs again |
| `12_names_and_empties` | a file of `size` 0, case-insensitive names (canonical `prefs.csv`, order of `ls`, replacement), `commit` with nothing provisional |
| `13_empty_commit_discards_in_progress` | a half-written file (between `stage_begin` and `stage_end`) does not appear in `status`; a `commit` with nothing provisional answers right away with `files: []` and discards it (`stage_end` and `stage_data` give `nofile`) |
| `14_remove_a_replaced_file` | a saved file is replaced provisionally (other case) and removed: `removed` carries the flash's name, `staged` stays empty, a second `stage_rm` gives `nofile`, `ls` still shows the saved one and `commit` deletes it |
| `15_integers_beyond_u32` | `size` 4294967295 gives `space`, but `size` and `off` of 4294967296 and `len` of 4294967297 give `args` (before `space` and `nofile`; a parser that wraps to 32 bits would read 0, 0 and 1); nothing changes |
| `16_slots_hello_status` | with slots: `hello` carries `slots: 5` and, with empty flash, `status` gives `slot: null` and the 5 `slots` entries empty (`file: null`, color `0050FF`) |
| `17_slots_switch` | two profiles and a `slots.csv` saved: `status` gives slot 1 active; `slot` with `n: 2` changes profile (`profile` and `slot`); an empty slot, one that does not exist (6) and an `n` that is not a number give `args` without changing anything; `revert` goes back to slot 1 |
| `18_sixth_profile` | with five profiles, `slots.csv` and `prefs.csv` provisional, a sixth profile gives `space`; replacing one with other case (`P3.csv`) does fit; `commit` saves the seven files and the sixth still gives `space` |
| `19_bootsel` | `hello` carries `bootsel: true` and `bootsel` answers `ok` (the reboot into BOOTSEL that follows is not seen by the case) |
| `20_log` | `log` from beyond the last entry (`from` 4294967295) gives an empty page with `next: null`; `n` 0 and 11, a missing `from` and a 33-bit `from` (4294967296) give `args` |
| `21_clock` | `clock` with a time answers `ok`; without `time`, with `time` as text, 33-bit or negative gives `args` (on a board, the case leaves in its log a `CLOCK` of 2026-11-28 at 00:00 UTC) |
| `22_rescue_hello` | in rescue mode: `hello` with `mode: "rescue"`, `loader`, `fw: null` and `reason: "b_invalid"`, without `fitted` or `fs_kpa`; `status` and `clock` give `cmd` (there are only `hello`, `log`, `bootsel` and `reboot`); `log` gives the empty page; `reboot` answers `ok` (A launching B again is not seen by the case) |

What the cases **do not** cover (`stream` and telemetry, `zero`, `joycal`, `stage_rm` outside the profile change and
case 14, the rest of `name`, `space`, `size`, `args` and `busy`, the precedence of §4, the advanced-settings rows of the
profile's `Preferences` sheet, §6.1, the log entries and the step from one page to the next, `rescue`, the firmware B
`hello` with `mode` and `loader`, and the other reasons for rescue) is tested by each implementation with its
own tests.

⚠️ **Who replays cases 20 to 22 (2026-11-28).** The app's codec reads them (`crates/protocol/tests/cases.rs`), and
the firmware's PC tests pass all of them (`run_v1_cases.py` over `v1_stdio`, which is firmware B as A launches it,
with its log in RAM, `clock` and `rescue`, and with `--rescue` A's rescue). The simulated controller does too, since
task 11 of the loader plan (2026-11-28): `crates/simulator/tests/cases.rs` replays all the cases with the loader A
layout (`SimConfig::loader`), and the `NN_rescue_*` ones with the B partition empty (`SimConfig::b_empty`), so they
start in rescue with the reason `b_invalid`. `firmware/tools/v1_cases_serial.py`, against a board, does not know the rule for the rescue
cases: a firmware B 0.3.0 launched by A passes cases 20 and 21, and 22 fails (against B it is not the rescue, and with the
board in rescue its prior flash erase uses `ls`, which the rescue does not have).

## 10. Versioning

`proto` is an integer. Adding new fields or codes that a receiver can ignore does not change it; any change that
breaks a client of the previous version raises it and forces an update of this document, `capabilities_v1.json` (or its
successor) and the cases. An app that receives a `proto` it does not know says so and writes nothing.
