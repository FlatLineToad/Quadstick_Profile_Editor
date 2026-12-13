// The zones of the «Mando Xbox» photo that light up when a button is pressed, and that can also be pressed with the mouse and
// keyboard. They are the shapes the owner marked on the photo (`Controller Xbox botons.svg`), in pixels of the original photo
// (1536 × 1024). RT and RB are the mirror of LT and LB. The sticks are split into four sectors (one direction each) plus
// the disc in the centre (press); the d-pad, into its four arms.
//
// The other two controllers (DualSense and Switch 2 Pro) have theirs in `map-zones-dualsense.ts` and `map-zones-switch.ts`,
// generated from their photos with the same shapes and the helpers below; `map-controllers.ts` puts each one together.

/** The size of the original photo, in which all the coordinates below are expressed. */
export const PHOTO_WIDTH = 1536
export const PHOTO_HEIGHT = 1024

export type ZoneShape =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'path'; d: string }
  /** A d-pad arm: the same rectangle with its cap, rotated (`transform`) to each side. */
  | { kind: 'arm'; transform: string | null }

/** The d-pad's upper arm, unrotated. The other three are this same one rotated. */
export const ARM = {
  rectangle: { x: 533.671, y: 505.392, width: 60.63, height: 59.066, transform: 'matrix(0.96129,0,0,1,23.005439,0)' },
  cap: {
    d: 'M538.071,471.263C535.445,469.925 534.062,468.407 534.062,466.862C534.062,462.005 547.471,458.061 563.986,458.061C580.501,458.061 593.91,462.005 593.91,466.862C593.91,468.407 592.527,469.925 589.901,471.263L538.071,471.263Z',
    transform: 'matrix(0.972158,0,0,1,16.53569,40)',
  },
} as const

/** A stick: its centre and radius in the photo. */
export interface Stick {
  cx: number
  cy: number
  r: number
}

/** The centre of a d-pad, between its arms, and how far from it the tip of its longest arm is. */
export interface DpadReach {
  cx: number
  cy: number
  reach: number
}

/** The left and right sticks: centre and radius in the photo. */
export const LEFT_STICK = { cx: 382.2, cy: 364.5, r: 106.8 } as const
export const RIGHT_STICK = { cx: 967.5, cy: 598, r: 106.8 } as const
/** How long, in photo pixels, the d-pad's longest arm is from its centre, and the centre. */
export const DPAD: DpadReach = { cx: 565, cy: 598, reach: 115 }

const LB = 'M566 120 L549 114 L519 94 L518 95 L509 88 L504 87 L504 85 L502 86 L484 78 L465 76 L445 77 L402 84 L372 93 L369 92 L347 100 L337 106 L333 106 L332 108 L309 120 L305 120 L303 123 L298 124 L297 126 L296 125 L277 137 L272 136 L262 144 L253 156 L245 185 L245 196 L264 183 L266 179 L267 181 L269 179 L266 179 L270 176 L271 177 L274 173 L279 174 L278 173 L283 171 L284 168 L291 164 L293 165 L292 166 L294 165 L295 162 L301 159 L303 160 L322 150 L324 151 L327 148 L362 134 L423 116 L463 109 L465 107 L468 108 L470 106 L475 107 L475 105 L481 106 L483 104 L488 105 L488 103 L513 104 L518 106 L518 108 L520 107 L520 109 L525 110 L525 112 L530 113 L530 115 L532 114 L541 120 L540 121 L542 120 L542 122 L544 121 L549 125 L551 124 L561 128 Z'
const RB = 'M975 128 L985 124 L987 125 L992 121 L994 122 L994 120 L996 121 L995 120 L1004 114 L1006 115 L1006 113 L1011 112 L1011 110 L1016 109 L1016 107 L1018 108 L1018 106 L1023 104 L1048 103 L1048 105 L1053 104 L1055 106 L1061 105 L1061 107 L1066 106 L1068 108 L1071 107 L1073 109 L1113 116 L1174 134 L1209 148 L1212 151 L1214 150 L1233 160 L1235 159 L1241 162 L1242 165 L1244 166 L1243 165 L1245 164 L1252 168 L1253 171 L1258 173 L1257 174 L1262 173 L1265 177 L1266 176 L1270 179 L1267 179 L1269 181 L1270 179 L1272 183 L1291 196 L1291 185 L1283 156 L1274 144 L1264 136 L1259 137 L1240 125 L1239 126 L1238 124 L1233 123 L1231 120 L1227 120 L1204 108 L1203 106 L1199 106 L1189 100 L1167 92 L1164 93 L1134 84 L1091 77 L1071 76 L1052 78 L1034 86 L1032 85 L1032 87 L1027 88 L1018 95 L1017 94 L987 114 L970 120 Z'
const LT = 'M497 74 L464 22 L459 22 L453 13 L437 13 L436 12 L438 10 L422 13 L416 12 L406 16 L400 15 L393 19 L395 19 L395 21 L388 20 L383 24 L367 29 L364 27 L341 38 L338 42 L325 51 L324 50 L320 56 L318 56 L313 66 L314 68 L293 120 L302 116 L309 108 L312 108 L327 100 L335 103 L341 100 L344 101 L344 99 L349 99 L349 97 L352 98 L352 96 L355 97 L355 95 L360 95 L361 93 L374 89 L377 86 L381 88 L380 86 L390 82 L394 83 L395 81 L398 82 L399 80 L416 76 L422 77 L423 75 L428 76 L429 74 L435 73 L444 74 L446 72 L457 73 L457 71 L462 71 L469 74 L479 74 L491 78 Z'
const RT = 'M1045 78 L1057 74 L1067 74 L1074 71 L1079 71 L1079 73 L1090 72 L1092 74 L1101 73 L1107 74 L1108 76 L1113 75 L1114 77 L1120 76 L1137 80 L1138 82 L1141 81 L1142 83 L1146 82 L1156 86 L1155 88 L1159 86 L1162 89 L1175 93 L1176 95 L1181 95 L1181 97 L1184 96 L1184 98 L1187 97 L1187 99 L1192 99 L1192 101 L1195 100 L1201 103 L1209 100 L1224 108 L1227 108 L1234 116 L1243 120 L1222 68 L1223 66 L1218 56 L1216 56 L1212 50 L1211 51 L1198 42 L1195 38 L1172 27 L1169 29 L1153 24 L1148 20 L1141 21 L1141 19 L1143 19 L1136 15 L1130 16 L1120 12 L1114 13 L1098 10 L1100 12 L1099 13 L1083 13 L1077 22 L1072 22 L1039 74 Z'

export type ZoneDirection = 'up' | 'down' | 'left' | 'right'

/** The disc inside a stick (press) measures this part of the radius; the sectors, the rest. */
export const DISK_PART = 0.42
const GAP_DEGREES = 4

/** A stick's sector (one direction) as an SVG path: a quarter of the ring, with a gap between sectors. */
export function stickSector(stick: Stick, direction: ZoneDirection): string {
  const center = { right: 0, down: 90, left: 180, up: 270 }[direction]
  const a1 = ((center - 45 + GAP_DEGREES / 2) * Math.PI) / 180
  const a2 = ((center + 45 - GAP_DEGREES / 2) * Math.PI) / 180
  const ri = stick.r * DISK_PART
  const ro = stick.r
  const p = (r: number, a: number) => `${(stick.cx + r * Math.cos(a)).toFixed(1)} ${(stick.cy + r * Math.sin(a)).toFixed(1)}`
  return `M${p(ro, a1)} A${ro} ${ro} 0 0 1 ${p(ro, a2)} L${p(ri, a2)} A${ri} ${ri} 0 0 0 ${p(ri, a1)} Z`
}

export const circle = (cx: number, cy: number, r: number): ZoneShape => ({ kind: 'circle', cx, cy, r })
export const path = (d: string): ZoneShape => ({ kind: 'path', d })
const sector = (stick: Stick, d: ZoneDirection): ZoneShape => path(stickSector(stick, d))

/** The five zones of a stick: the disc in the centre (press) and its four sectors. */
export function stickZones(side: 'left' | 'right', stick: Stick): Record<string, readonly ZoneShape[]> {
  return {
    [`${side}_stick`]: [circle(stick.cx, stick.cy, stick.r * DISK_PART)],
    [`${side}_joy_up`]: [sector(stick, 'up')],
    [`${side}_joy_down`]: [sector(stick, 'down')],
    [`${side}_joy_left`]: [sector(stick, 'left')],
    [`${side}_joy_right`]: [sector(stick, 'right')],
  }
}

/** The zones of each controller output. */
export const ZONES: Readonly<Record<string, readonly ZoneShape[]>> = {
  left_trigger: [path(LT)],
  right_trigger: [path(RT)],
  left_bumper: [path(LB)],
  right_bumper: [path(RB)],
  A: [circle(1170.3, 470.4, 56.7)],
  B: [circle(1277.5, 368.3, 56.8)],
  X: [circle(1059.5, 368.2, 56.8)],
  Y: [circle(1170, 266.5, 57.7)],
  back: [circle(662.1, 366.1, 37.2)],
  start: [circle(873.5, 366.1, 37.2)],
  guide: [circle(768, 200, 62)],
  ...stickZones('left', LEFT_STICK),
  ...stickZones('right', RIGHT_STICK),
  dpad_N: [{ kind: 'arm', transform: null }],
  dpad_S: [{ kind: 'arm', transform: 'matrix(-0.999527,-0.030767,0.030767,-0.999527,1113.416808,1211.666529)' }],
  dpad_W: [{ kind: 'arm', transform: 'matrix(0.001526,-0.999999,0.999999,0.001526,-34.501833,1162.637894)' }],
  dpad_E: [{ kind: 'arm', transform: 'matrix(0.00409,0.999992,-0.999992,0.00409,1159.691798,30.6402)' }],
}
