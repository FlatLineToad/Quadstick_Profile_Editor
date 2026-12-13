# Test game for the configuration app

Task 12 needs a real Steam game to test the creation of a profile end to end.

List of the games installed on this machine (2026-10-25), as printed by
`cargo test -p games -- --ignored --nocapture real_steam` from `app/`, sorted by name
case-insensitively. Steam is in `C:\Program Files (x86)\Steam`; the redistributables have been removed
(228980, Steamworks Common Redistributables).

| appid | Name | Cover (`library_600x900.jpg`) |
|---:|---|---|
| 1086940 | Baldur's Gate 3 | yes |
| 4308410 | Beware of the Cartographer! Demo | no |
| 632470 | Disco Elysium | yes |
| 3091140 | Lootbound | no |
| 2059170 | Quasimorph | no |
| 1663850 | REPLACED | yes |
| 4465080 | Rivage Demo | no |
| 3566870 | The Dark Rites of Arkham | yes |

Choice: *(empty)* — name and appid of the chosen game.

Status: waiting for the user to choose the test game
