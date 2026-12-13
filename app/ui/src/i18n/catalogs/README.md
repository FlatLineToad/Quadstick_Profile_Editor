# Translating the configurator

This folder holds the interface catalogs, one file per language. **English (`en.ts`, US English) is the
source**: every other language translates it. This file is the glossary and the style rules every
translator and reviewer follows.

> **Status (2026-11-11):** `en.ts` is the source catalog (`Texts = typeof en`) and `es.ts` is a translation with
> `satisfies Texts`. The keys are in English (table `ui/tools/i18n-keys.json`, already applied). A few
> dictionaries are indexed by an identifier of the code or of the core (`controllerNotice.searching`,
> `editor.groups.left`…), so their keys follow that identifier; the table's `stayBehind` lists the ones that kept their
> Spanish key until the code itself went to English (2026-11-12). The app shows the language chosen at start (§5) and
> the registry is `../languages.ts`. Glossary and catalog were reviewed on 2026-11-11 by Fable 5.2 (D-8), and the rules
> of §3.1 are a test: `../rules/en.test.ts`. Not checked yet: screenshots of every screen in `en` at 3 text
> scales and a screen reader.

## 1. What never gets translated

These are data, not text. They stay exactly as they are in every language:

- the names of the QuadStick CSV format: inputs (`mp_left_sip`, `right_puff_soft`, `lip`…), outputs
  (`left_bumper`, `dpad_N`, `A`…), functions (`normal`, `toggle`, `pulse`, `repeat`…) and preferences
  (`sip_puff_threshold_soft`, `joystick_dead_zone_shape`…);
- the Advanced keys (`ps1.puff.soft`, `joy.dz`, `az.n`…);
- commands, keys and codes of the protocol with the firmware (`hello`, `commit`, `stage_begin`… see
  `app/PROTOCOL.md`);
- file names (`prefs.csv`, `slots.csv`, `index.json`), USB ids (`1209:0001`), board names (`PS1`…`PS4`)
  and game names;
- the catalog **keys** themselves (`hardSip:`): only the values are translated.

Their visible **labels and descriptions** are translated.

## 2. Glossary

One name per concept, the same on every screen. A translation of a new language adds its own column
**before** translating (§4).

### 2.1 The device and the gestures

| Concept | `en` (source) | `es` | `ca` | Never translated |
|---|---|---|---|---|
| The device | controller | mando | comandament | — |
| Inhaling / exhaling through a tube | sip / puff; together, in this order: “sip and puff”, “sip or puff”; one sips or puffs **on** a tube | sorbo / soplo | xuclada / bufada (feminine: the levels agree); together, in this order: «xuclada i bufada», «xuclada o bufada»; one sips or puffs **pel** tub | — |
| Doing it (gerund) | sipping / puffing | sorbiendo / soplando | xuclant / bufant | — |
| Pressure levels | release / soft / hard / maximum | suelta / suave / fuerte / máximo | alliberament / suau / fort / màxim; as the level of a gesture, feminine: Suau / Forta / Màxima | — |
| A level as a gesture | soft sip, hard puff (adjective first) | sorbo suave, soplo fuerte | xuclada suau, bufada forta (the noun first) | — |
| Pressure threshold | threshold | umbral | llindar | — |
| Each mouthpiece channel | left / center / right / side tube | tubo izquierdo / central / derecho / lateral | tub esquerre / central / dret / lateral | `PS1`…`PS4` |
| A tube with its board sensor | Left tube (PS1) — the tube first, the sensor after | Tubo izquierdo (PS1) | Tub esquerre (PS1) | `PSn` |
| The whole mouthpiece | mouthpiece | boquilla | broquet (TERMCAT; «boquilla» is a loan from Spanish) | — |
| Lip sensor | lip sensor; **Lip** as a short label | labio | sensor de llavi; **Llavi** as a short label | — |
| External switch jacks | switch (Switch 1) | pulsador | polsador (Polsador 1) | — |
| Output jack | Output jack (the Advanced group); Digital output 1; the OUT 1 jack | Minijack; salida digital; jack OUT | Jack de sortida; Sortida digital 1; el jack OUT 1 | `OUT 1`, `OUT 2` |
| A thing the user does | gesture | gesto | gest | — |
| A row's input / output | input / output | entrada / salida | entrada / sortida | the CSV names |
| Following the pressure | proportional | proporcional | proporcional | — |
| Side-tube hold that moves to the next slot | profile switch (with the side tube) | cambio de perfil (con el tubo lateral) | canvi de perfil (amb el tub lateral) | — |
| Swapping the lip for another input | swap | cambiar / intercambiar | canviar / intercanviar | `enable_swap_inputs` |
| Live pressure display | live pressure | presión en vivo | pressió en directe | — |
| The Controller screen's live card | test bench | banco de pruebas | banc de proves | — |
| Pressure at rest | at rest | reposo | repòs | — |
| Zeroing the pressure sensors | zero (the controller takes the current pressure as zero) | poner a cero | el comandament pren la pressió d’ara com a zero | — |
| Centering the joystick | calibrate; the joystick center | calibrar; el centro del joystick | calibrar; el centre del joystick | — |
| Firmware that speaks the old bench protocol | test firmware | firmware de pruebas | firmware de proves | — |
| Board / firmware | board / firmware; when the firmware in use was installed: Update date; the way out of rescue mode: Update the firmware | placa / firmware; Fecha actualización; Actualizar firmware | placa / firmware; Data d’actualització; Actualitzar el firmware | — |
| What the controller does with a row or a mode | run ("doesn't run", "runs them when a row changes mode") | ejecutar; hacer | executar («no s’executa») | — |
| Mounted / not mounted part | mounted / not mounted | montado / no montado | muntat / no muntat | — |
| Buzzer, LEDs | buzzer, beeps; LEDs, brightness | zumbador, pitidos; LED, brillo | brunzidor, bips; LED, brillantor | — |
| Units | kPa, ms, % — always metric, in every language (D-5) | kPa, ms, % | kPa, ms, %, with a decimal comma (`0,62 kPa`) | — |

### 2.2 The Xbox controller the game sees

| Concept | `en` | `es` | `ca` | Never translated |
|---|---|---|---|---|
| The drawing | the Xbox controller (always "Xbox controller", to tell it from *the controller*) | el mando de Xbox | el comandament de l’Xbox | — |
| Face buttons | A, B, X, Y | A, B, X, Y | A, B, X, Y | `A`, `B`, `X`, `Y` |
| Shoulder buttons | bumper (LB, RB) | parachoques | botó superior (LB, RB) | `LB`, `RB` |
| Triggers | trigger (LT, RT) | gatillo | gallet (LT, RT) | `LT`, `RT` |
| Directional pad | D-pad | cruceta | creueta | — |
| Analog sticks | left stick / right stick; short: L stick / R stick; live display: left analog stick | stick izquierdo / derecho; stick izq. / der.; analógico izquierdo | palanca esquerra / dreta; live display: palanca analògica esquerra («Joystick» is only the device’s own) | — |
| Stick click | Left stick click / L stick click; on the map label: Click (a name, so it fits "Which gesture triggers …?") | Pulsar stick izquierdo / izq.; Pulsar | Clic de la palanca esquerra; on the map label: Clic | — |
| Menu buttons | Back, Start, Xbox button | Atrás, Inicio, Botón Xbox | Enrere, Inici, Botó Xbox | — |
| PlayStation names | Cross, Circle, Square, Triangle, PS button, Touchpad, with no platform suffix (the app works with Xbox names; owner, 2026-12-03) | Cruz, Círculo… | Creu, Cercle, Quadrat, Triangle, Botó PS, Plafó tàctil | `L1`…`R3`, `Select` |
| Directions | up / down / left / right | arriba / abajo / izquierda / derecha | amunt / avall / esquerra / dreta | arrows ↑ ↓ ← → |
| The drawing in a PS5 or Switch profile (`gameControllers`) | PS5 controller, Switch controller; titles: The PS5 controller the game sees | Mando de PS5, Mando de Switch | Comandament de la PS5, Comandament de la Switch | — |
| The PS5 controller’s buttons on the map (same outputs as the Xbox one) | Cross (✕), Circle (○), Square (□), Triangle (△); L1, R1, L2, R2, L3, R3; Create button, Options button, PS button; short: ✕ ○ □ △, Create, Options, PS | Cruz (✕)…; Botón Crear, Botón Options, Botón PS | Creu (✕)…; Botó Crear, Botó Options, Botó PS | ✕ ○ □ △, `L1`…`R3`, Options, PS |
| The Switch controller’s buttons on the map, **by position** (the profile’s A, the bottom button, is B) | B, A, Y, X; L, R, ZL, ZR; − button, + button, HOME button | Botón −, Botón +, Botón HOME | Botó −, Botó +, Botó HOME | `A`, `B`, `X`, `Y`, `L`, `R`, `ZL`, `ZR`, HOME |
| No gesture on a button | Unassigned | Sin asignar | Sense assignar | — |
| Mouse outputs (`EXTRA_OUTPUTS`) | Mouse left…; Mouse wheel up…; Left / Right / Wheel click (never “middle”: §2.5) | Ratón a la izquierda…; Rueda del ratón arriba…; Clic izquierdo / derecho / de la rueda | Ratolí cap a l’esquerra…; Roda del ratolí amunt…; Clic esquerre / dret / de la roda | `mouse_…` |
| A keyboard key (`kb_…`) | “<name> key”: A key, F5 key, Left Ctrl key; the key-cap names with their capitals (Caps Lock, Page Down) | “Tecla <nombre>”: Tecla A, Tecla Ctrl izquierda, Tecla Mayús derecha, Tecla Intro | “Tecla <nom>”: Tecla A, Tecla Ctrl esquerra, Tecla Maj dreta, Tecla Retorn | `kb_…`; Esc, Tab, Insert (the same key cap everywhere) |
| A numeric-keypad key | Keypad +, Keypad Enter | + del teclado numérico | + del teclat numèric | — |
| A mode row that sets a preference (`mouse_speed,normal,550`) | “<preference>: <value> in this mode”; one this version does not run: QuadStick setting | «<ajuste>: <valor> en este modo»; Ajuste del QuadStick | «<ajust>: <valor> en aquest mode»; Ajust del QuadStick | — |
| Joystick zones, the lip held part way and the inputs with no gesture (`EXTRA_INPUTS`) | Joystick all the way · up / up and right…; Joystick part way · left… (the inner ring); Joystick in any direction; Joystick at the center; Always, with no gesture; Lip part way | Joystick a fondo · arriba / arriba a la derecha…; Joystick a medias · a la izquierda…; Joystick hacia cualquier lado; Joystick en el centro; Siempre, sin gesto; Labio a medias | Joystick a fons · amunt / amunt a la dreta…; Joystick a mitges · cap a l’esquerra…; Joystick cap a qualsevol costat; Joystick al centre; Sempre, sense gest; Llavi a mitges | `N`…`NW`, `N_inner`…, `any_direction`, `center`, `constant`, `lip_soft` |

### 2.3 Profiles, slots and where a value comes from

| Concept | `en` | `es` | `ca` | Never translated |
|---|---|---|---|---|
| A per-game file | profile | perfil | perfil | file names |
| A profile with no Steam game | profile with no game | perfil sin juego | perfil sense joc | — |
| A profile's name, platform and cover together, kept in the index (not in the CSV) | profile details (Profile details) | datos del perfil (Datos del perfil) | dades del perfil (Dades del perfil) | `index.json` |
| What a profile is for (`GamePlatform`) | platform | plataforma | plataforma | the four names: **PC**, **PS5**, **Switch**, **Xbox** |
| The image a card shows in Games | cover (its own cover, or the game's Steam one) | portada | portada | — |
| One of the 5 places on the controller | slot; the slot in use: active slot | ranura; ranura activa | ranura; ranura activa | `slots.csv` |
| What the open profile fixes | **From this game** (the label); in running text "this game's values" | **De este juego** | **D’aquest joc** | — |
| What the controller stores for all games (`prefs.csv`) | **From the controller** | **Del mando** | **Del comandament** | `prefs.csv` |
| What the device has before anything is touched | **Factory** (factory value, factory profile, factory folder) | **De fábrica** | **De fàbrica** | — |
| Only in Advanced: the value comes from the sensitivity | **From the sensitivity** | **De la sensibilidad** | **De la sensibilitat** | — |
| The value sip and puff share until one is changed | **Shared by sip and puff** | **Común a sorbo y soplo** | **Comú a xuclada i bufada** | — |
| The six threshold preferences | sensitivity; Controller sensitivity | sensibilidad; sensibilidad del mando | sensibilitat; Sensibilitat del comandament | — |
| Fine parameters | Advanced; advanced settings | Avanzado; ajustes avanzados | Avançat; ajustos avançats | `ps1.puff.soft`… |
| A ready-made set of values | preset | preajuste | preajust | — |
| Removing this game's value (it falls back) | Reset | Restablecer | Restablir | — |
| Setting the factory value | Use factory value | Volver a fábrica | Tornar al valor de fàbrica | — |
| A value that a range or rule rejects | isn't valid / Not valid | no vale | no és vàlid / No és vàlid | — |
| A value the controller cannot use (a row that is not valid, thresholds that do not fit together) | Can't be used; conflicting values | No se cumple; valores que chocan | No es compleix; valors que xoquen | — |
| Row behavior (the CSV `Function` column) | behavior: Normal, Toggle, Pulse, Repeat, Force off, Delay before turning on, Quick tap, Delay before turning off, Latch, Above / Below a percentage, Duty cycle | comportamiento: Normal, Conmutar, Pulso… | comportament: Normal, Commutar, Impuls, Repetir… | the function names |
| A sheet of the profile the controller switches between (mode 1, mode 2…) | mode | modo | mode | — |
| The time a soft gesture has to last | delay (Soft gesture delay) | espera | retard (Retard del suau) | `sip_puff_delay_soft` |
| The four joystick gains moving together | link (Link travel between directions) | enlazar | enllaçar (Enllaçar el recorregut per direcció) | — |
| A sequence of inputs | "a, then b" | «a, luego b» | «a, després b» | — |

### 2.4 Saving and the PC

| Concept | `en` | `es` | `ca` | Never translated |
|---|---|---|---|---|
| Sending changes so the controller runs them, unsaved | try (on the controller); in progress: Trying… | probar (en el mando); Probando… | provar (al comandament); Provant… | — |
| Making changes permanent on the controller | Save; saved on the controller | Guardar; guardado en el mando | Desar; desat al comandament | `commit` (never on screen) |
| Throwing changes away | Discard | Descartar | Descartar | — |
| The copy on the PC | PC copy; out of date | copia del PC; desfasada / sin actualizar | còpia del PC; desfasada / sense actualitzar | — |
| Where profiles live | profiles folder | carpeta de perfiles | carpeta de perfils | `index.json`, `backups/` |
| The section to import, export and choose the folder | Import and export | Importar y exportar | Importar i exportar | — |
| A file for asking for help | diagnostics report | informe de diagnóstico | informe de diagnòstic | — |
| The event list | log | registro | registre | — |
| Messages above the screen | notice | aviso | avís | — |
| The editor’s check of what the controller will not do as the profile says; one item of it | Review; finding (severity: Serious, Warning, Note) | Revisión; aviso (Grave, Advertencia, Nota) | Revisió; avís (Greu, Advertència, Nota) | the `Finding` codes |
| The demo without a real controller | mock-up; Demo | maqueta; Demo | maqueta; Demo | — |
| Replacing something on save | Replace | Sustituir | Substituir | — |
| Leaving a dialog without acting | Go back (Cancel where the original says Cancelar); acknowledging one: OK | Volver / Cancelar; Entendido | Tornar / Cancel·lar; D’acord | — |
| What is selected now in a list | Current; "Currently: …" | Ahora | Ara; «Ara: …» | — |
| The app | the app; its name: Configurator (a description, not a brand: the product name is the owner's to decide) | la app; Configurador | l’aplicació; Configurador | — |

### 2.5 Words that are no longer said

The same rule as the Spanish glossary (`../rules/es.test.ts`): these words come back only by mistake.

| Do not say | Say instead |
|---|---|
| default, by default, default value | **From the controller** (what the controller stores) or **Factory** (what it ships with) |
| own, its own value, on its own | **From this game**; "automatically", "by itself" |
| general value, General | **From the controller**, or **From the sensitivity** in Advanced |
| uses the shared one | **Shared by sip and puff** |
| Sensor 1, sensor on its own (for a tube) | **Left tube (PS1)**; in running text "the left tube" |
| centre, colour, cancelled, -ise | center, color, canceled, -ize |
| joystick button, Press left stick (as an output's name) | Left stick click |
| blow, inhale, exhale, suck, breath | puff, sip |
| puff and sip, sip/puff, sip-and-puff | sip and puff |
| middle tube | center tube |
| gamepad, device | the Xbox controller (the drawing); the controller (the device) |
| bench firmware | test firmware |
| testing, tested, preview | try (on the controller) |
| mini jack | Output jack; the OUT 1 jack |
| can't be met, honor | Can't be used |
| the controller does a row | the controller runs a row |
| config, configuration | profile; settings |

In Catalan the list is its own (`../rules/ca.test.ts`):

| Do not say (`ca`) | Say instead |
|---|---|
| per defecte, per omissió | **Del comandament** or **De fàbrica** |
| propi, pròpia | **D’aquest joc** |
| valor general, General | **Del comandament**, or **De la sensibilitat** in Advanced |
| sensor 1, sensor on its own (for a tube) | **Tub esquerre (PS1)**; «sensor» only for the lip sensor and the pressure sensors that are zeroed |
| boquilla | broquet |
| sorbo, soplo, xupada, xarrupada, bufit | xuclada, bufada |
| bufada i xuclada | xuclada i bufada |
| mando | comandament |
| umbral | llindar |
| gatillo, gatell | gallet |
| cruceta, crueta | creueta |
| pulsar, pulsador | prémer, polsador |
| guardar (to save) | desar |
| borrar | esborrar |
| arxiu, fichero | fitxer |
| app | l’aplicació |
| vale | D’acord |
| dispositiu, gamepad | el comandament (the device); el comandament de l’Xbox (the drawing) |
| minijack | Jack de sortida; el jack OUT 1 |
| stick, bumper | palanca; botó superior |

## 3. Style rules

### 3.1 English (`en`)

- **US English**: `center`, `color`, `behavior`, `canceled`, `-ize`, `analog`.
- **Sentence case** in titles, buttons and labels ("Advanced settings", not "Advanced Settings").
- **Buttons start with a verb in the imperative** and say what they do ("Save the slots to the
  controller", "Try this profile on the controller"). No "please".
- **Neutral and direct**, like the Spanish: the imperative or an impersonal sentence, not "you". Today no
  text says "you"; one that cannot do without it is listed in the test with its reason.
- **Errors say what happened and what to do**, without jargon. Internal names only under "Technical
  details".
- **Typographic punctuation**: quotes “ ” (never « »), apostrophe ’, ellipsis …, en dash and minus
  where the Spanish has them (`−100 %`).
- **Units**: a no-break space (U+00A0) between the number and the unit (`12 %`, `0.62 kPa`, `500 ms`),
  always metric. The percent sign takes the space too (SI style, the same in every language), although US
  usage often writes `12%`.
- **Plurals** with `Intl.PluralRules('en-US')`, never `n === 1`. A dedicated text for zero ("All factory")
  is fine.
- **Short labels stay short**: the controller map and the table have little room. Abbreviate as the
  glossary does ("L stick").
- The audience includes people who use assistive technology (switches, head mice, screen readers).
  Accessible names (`aria-*`) must make sense on their own and are written as full phrases.

### 3.2 Spanish (`es`)

The rules of today's tests, unchanged: neutral address (bare imperative «Elige», «Pulsa»; no *tú* with a
pronoun, no *vos*, no *usted*), the glossary, and plain Spanish.

### 3.3 Review

- `en`: the best available model (today Fable 5.2, D-8), against this glossary, these rules and screenshots
  of every screen at 3 text scales. The rules that a machine can check are in `../rules/en.test.ts`.
- `es`: the owner, on the entries the drift test marks.
- Other languages: the best available model and, if possible, a native speaker who knows the field
  (someone who uses the device or sets it up for someone else).
- Each review checks two screens with a screen reader (NVDA): that it reads with the language's voice and
  that accessible names make sense.
- The review status goes in the catalog header ("reviewed: date, app version"), with no personal data.

### 3.4 Catalan (`ca`)

Status (2026-12-04): translated by a model from `en.ts`, with `es.ts` as a guide; **not reviewed yet** by a native
speaker (§3.3). The rules a machine can check are in `../rules/ca.test.ts`.

- **Central Catalan**, with the terms of TERMCAT and Softcatalà: `broquet`, `desar`, `fitxer`, `llindar`, `gallet`,
  `creueta`, `polsador`, `registre`.
- **Neutral address**, like the Spanish: the bare imperative without a pronoun («Tria», «Prem», «Connecta el
  comandament»). Never *vostè*, *vós* or *vosaltres*; no pronoun of the second person (*et*, *t’*, *-te*, *’t*, *el
  teu*, *us*, *-vos*) and no conjugated second person («pots», «si canvies», «desaràs»). Write «es pot», «cal», «si es
  canvia». Buttons in the infinitive where the Spanish has one («Desar», «Descartar», «Provar al comandament»).
- **Agreement**: *xuclada* and *bufada* are feminine, so the level agrees: «xuclada forta», «bufada màxima», and the
  levels of the sensitivity block are Suau / Forta / Màxima. The pressure bars agree with *barra*: Esquerra / Dreta.
- **Contractions and lists**: *de* + *el(s)* is *del(s)*, *a* + *el(s)* is *al(s)*, *per* + *el(s)* is *pel(s)*, also when
  a text is assembled from pieces (`de «Hades» i dels valors del comandament`). A list joins its last item with « i ».
- **Typography**: quotes « » (never " or “ ”), apostrophe ’, the geminate «l·l» with the middle dot (U+00B7, not a
  period or ŀ), ellipsis …, minus − (`−100 %`). No ¿ or ¡.
- **Units**: decimal comma (`../format.ts` gives it for `ca`: `0,62 kPa`) and a no-break space before %, ms, kPa and
  KiB; always metric.
- **Plurals** with `format.plural` (CLDR for `ca`: *one* for 1, *other* for the rest), never comparing with 1. A
  dedicated text for zero is fine («Tot de fàbrica»).
- What is data is not translated (§1); the words equal to English (`Mode`, `Triangle`, the units) are in the
  `UNTRANSLATED` list of `../language-parity.test.ts`.

## 4. Adding a language

Nothing else changes: no component, no existing test, no Rust.

1. Choose the BCP 47 code and check it is not already in `../languages.ts`. One variant per language; `pt-BR` apart
   from `pt` only if it is really needed.
2. Add a column for the language to the tables of §2 and have the reviewer approve it **before** translating.
3. Copy `en.ts` to `<code>.ts`, rename the constant and add `satisfies Texts` (as `es.ts` does). `npx tsc -b` says
   what is missing and which function has other parameters. Plurals with `format.plural`, never `n === 1`; numbers
   and units with `../format.ts` (decimal comma or point, always metric: D-5).
4. Register it: **one line** in `LANGUAGES` (`../languages.ts`): code, endonym, BCP 47 tag, `dir` and catalog.
5. Create `../rules/<code>.test.ts` (the registry test in `../language-parity.test.ts` requires it; copy
   `es.test.ts` or `en.test.ts` and keep what applies: glossary words, address, characters).
6. Generate `<code>.source.json`: `npm run i18n:source` (from `app/ui`). It runs `../parity.test.ts` with
   `I18N_SOURCE=write`, which writes, for every translation, the English each entry was translated from.
7. `npx vitest run`. The tests that look at the new language by themselves (they walk `LANGUAGES`):
   - `../language-parity.test.ts`: same keys, types and arity as `en`; every parameter of every function appears in
     the output; plurals with 0, 1, 2, 3, 5, 11, 21 and 100; no unresolved markers; and **no text equal to the
     English one** unless it is in the closed list `UNTRANSLATED` of that file (`A`, `LB`, `kPa`, `PS1`…, each with
     its reason; the test also fails if an exception is no longer needed: add the new language's own there);
   - `../parity.test.ts`: the **drift test**. If a text of `en` changes and the entry's `source` does not, it fails
     with the list of entries to review; after reviewing them, `npm run i18n:source`.
8. Layout: `node tools/qps-layout.mjs --languages es,en,qps` (see below) shows whether 40 % longer text still fits. For
   the real window, `node tools/smoke.mjs --only english` is the smoke test in English; there is none per language.
   Screenshots: `tools/captures.mjs` takes the address as its argument (`http://localhost:5173/?demo&language=<code>`).
9. Review (§3.3).

**The pseudo-language `qps`** (`../pseudo-language.ts`) is not in the registry and is not in the `.exe`. It makes every
`en` text 40 % longer, accented and wrapped in `⟦…⟧`: a text that is not taken from the catalog shows up without
accents or brackets. Only in development and tests: `activatePseudoLanguage()` in a test, `?language=qps` in the mock-up
(`npm run dev`). `tools/qps-layout.mjs` measures the five screens at 5 widths × 3 text scales in Edge or Chrome with
`es`, `en` and `qps` (Chromium, not WebView2; exits with 1 if a cell from 900 px up is bad).

### 4.1 Adding a text

1. Write it in `en.ts` (a string, or a function if it has parameters or a plural). `Texts` is derived from it, so
   `tsc -b` now fails in every other catalog.
2. Add the translation to `es.ts` (and to every other registered language).
3. Use it from the component with `useTexts()` (`const t = useTexts()`), never importing a catalog file outside
   `../` (`tests/texts.test.ts`, `tests/texts-logic.test.ts` fail otherwise, and so do visible texts in `logic/` or
   `api/`, `Intl`/`toLocale*` outside `../format.ts`, and a catalog read at module level).
4. `npm run i18n:source` once reviewed, so the drift test has the new English.
5. Tests look for the text through the catalog (`es.x.y` / `t.x.y`), not by a literal.

### 4.2 What Rust sends (D-9, D-10)

Rust writes no sentence for the screen. A message that reaches the interface travels as a **code and parameters**
(`ProblemCode`, `CoreError.cause`, `FrameReason`, the codes of the notices…) and the interface composes the
sentence in the active language from `en.ts` (the keys under `errors.*`, `problems.*`, `controllerNotice.*`…). To add
one: a variant in Rust, its key in every catalog, and a test on the **code**, not on a sentence.

- `crates/core/tests/no_sentences_to_ui.rs` reads the types `ts-rs` writes to `ui/src/api/generated/`
  and fails if one carries a sentence field (`text`, `reason`, `problem`, `label`, `title`, `message`…) outside
  its closed list.
- `crates/core/tests/english_in_rust.rs` fails if a string literal in `crates/*/src` or `src-tauri/src` (outside
  `#[cfg(test)]`) has Spanish letters (`ñ`, acute vowels, `¿`, `¡`, `«»`) and is not in its closed list.
- What stays in Rust is in English and never translated: the log, the diagnostics report (D-3, D-7),
  `CoreError.text`, panics and the `Description` column of the CSV (D-2). The text of an operating-system error and
  the `msg` the controller returns travel as an untranslated `detail`.

## 5. Which language the app starts in

First one that is a registered language wins (`../choice.ts`, applied by `../state.ts` before the first paint):

1. `--language <code>` (or `--language=<code>`), otherwise the variable `CONFIGURATOR_LANGUAGE`;
2. `language` in `settings.json` (the selector writes it with the command `set_language`);
3. the system's: the first of `navigator.languages` whose primary subtag is registered (`es-MX` → `es`);
4. `en`.

An unknown code in 1 or 2 is ignored with a line in the log and is not removed from the file. The selector is in the
sidebar (`components/LanguageSelector.tsx`, where it used to say «SPA»): a native `<select>` named «Language ·
Idioma», with each option in its own language and `lang`; changing it is immediate and keeps the focus. The log and
the diagnostics report are always in English, whatever the language chosen.

The full procedure and the decisions are in `docs/superpowers/plans/2026-11-11-app-traducciones.md` §6.
