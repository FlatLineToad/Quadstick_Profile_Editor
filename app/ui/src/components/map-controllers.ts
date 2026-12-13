// The three controllers the map can show (which one, by the profile's platform: `logic/game-controller.ts`). Each brings
// its photo, the zones of its buttons (`map-zones*.ts`), its sticks and d-pad (for the press zones) and its controls
// (for the labels). The outputs are the same 25 in all three.
import type { ControllerKind } from '@/logic/game-controller'
import xboxPhoto from '@/assets/xbox-controller.webp'
import dualsensePhoto from '@/assets/dualsense-controller.webp'
import switchPhoto from '@/assets/switch2-pro-controller.webp'
import { CONTROLS, DUALSENSE_CONTROLS, SWITCH_CONTROLS, XBOX_FRAME, type MapFrame } from './map-geometry'
import type { PressModel } from './map-press'
import { DPAD, LEFT_STICK, PHOTO_HEIGHT, PHOTO_WIDTH, RIGHT_STICK, ZONES } from './map-zones'
import { DUALSENSE_DPAD, DUALSENSE_LEFT_STICK, DUALSENSE_PHOTO, DUALSENSE_RIGHT_STICK, DUALSENSE_ZONES } from './map-zones-dualsense'
import { SWITCH_DPAD, SWITCH_LEFT_STICK, SWITCH_PHOTO, SWITCH_RIGHT_STICK, SWITCH_ZONES } from './map-zones-switch'

export interface ControllerModel extends MapFrame, PressModel {
  kind: ControllerKind
  /** The photo's file (its URL once built). It is stretched over the frame, `width` × `height`. */
  photo: string
}

/**
 * The smallest photo (screen px, with the labels at the sides) at which each controller's press zones still measure 24 × 24
 * px without overlapping, measured in steps of 10 px with `map-press.test.ts`: the DualSense's Create and Options are small
 * and stuck to L1 and R1, and the Switch's ZL and ZR are a thin strip above L and R, with the left stick next to the d-pad.
 */
const XBOX_MIN_PHOTO = XBOX_FRAME.minPhoto
const DUALSENSE_MIN_PHOTO = 390
const SWITCH_MIN_PHOTO = 340

export const CONTROLLERS: Readonly<Record<ControllerKind, ControllerModel>> = {
  xbox: {
    kind: 'xbox',
    photo: xboxPhoto,
    width: PHOTO_WIDTH,
    height: PHOTO_HEIGHT,
    controls: CONTROLS,
    minPhoto: XBOX_MIN_PHOTO,
    zones: ZONES,
    leftStick: LEFT_STICK,
    rightStick: RIGHT_STICK,
    dpad: DPAD,
  },
  dualsense: {
    kind: 'dualsense',
    photo: dualsensePhoto,
    ...DUALSENSE_PHOTO,
    controls: DUALSENSE_CONTROLS,
    minPhoto: DUALSENSE_MIN_PHOTO,
    zones: DUALSENSE_ZONES,
    leftStick: DUALSENSE_LEFT_STICK,
    rightStick: DUALSENSE_RIGHT_STICK,
    dpad: DUALSENSE_DPAD,
  },
  switch: {
    kind: 'switch',
    photo: switchPhoto,
    ...SWITCH_PHOTO,
    controls: SWITCH_CONTROLS,
    minPhoto: SWITCH_MIN_PHOTO,
    zones: SWITCH_ZONES,
    leftStick: SWITCH_LEFT_STICK,
    rightStick: SWITCH_RIGHT_STICK,
    dpad: SWITCH_DPAD,
  },
}
