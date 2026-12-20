// The interface texts in Spanish (Castilian): a translation of the source catalog `en.ts`, with `satisfies Texts`.
// When a text of `en.ts` changes, `i18n/parity.test.ts` lists the entries here to review (traducción desfasada), and
// `npm run i18n:source` records them as reviewed. Until phase 7 the app always shows this language.
//
// Rules: plain Spanish, neutral address (commands use the bare imperative without «tú»: «Guarda…», never «te», «tu» or «puedes»), no jargon. Buttons start with a verb and say what
// they do. Errors say what happened and what to do. Texts that come from the core (reasons, the log, the
// game names) are not here: they are shown as they are. Core errors with a `cause` (a disk failure, a
// file that is not a profile, a value out of range) are not shown as they are either: their message comes from `errors.cause`,
// with the file or control name, and the raw text goes to the log.
//
// `tests/texts.test.ts` fails if a component writes Spanish text by hand in the JSX.

import { createFormatters } from '../format'
import type { PrefsChain } from '../../api/generated/PrefsChain'
import type { Direction } from '../../api/generated/Direction'
import type { Threshold } from '../../api/generated/Threshold'
import type { OpenedSheet } from '../../api/generated/OpenedSheet'
import type { SeenAs } from '../../api/generated/SeenAs'
import type { Texts } from './en'

/** The name of the section where the profiles folder is chosen: it appears in the menu, in its title and in the messages that point there. */
const IMPORT_AND_EXPORT = 'Importar y exportar'

/**
 * The «no open profile» state is worded the same in the header, the Editor and Avanzado: a title and a hint, written
 * only once. Each screen may add its own below (Avanzado explains why), but does not change these two sentences.
 */
const NO_PROFILE_TITLE = 'Ningún perfil abierto'
const NO_PROFILE_HINT = 'Elige un juego, crea un perfil sin juego o importa uno.'

/**
 * GLOSSARY: one name per concept, the same on every screen. A new text that names one of these concepts uses the
 * word from the table (and these constants where the word is a label); `i18n/rules/es.test.ts` fails if one of the
 * words in the «Ya no se dice» (no longer said) column comes back.
 *
 *   Concept                                                    Se dice                  Ya no se dice
 *   What the open profile fixes (its sensitivity and its       «De este juego»          Propio, valor(es) propio(s), Este juego
 *   advanced settings)
 *   What the controller itself stores for all games            «Del mando»              Valor por omisión del mando, valor general
 *   (`prefs.csv`)
 *   What the device has before anything is touched             «De fábrica»             por defecto, por omisión
 *   Only in Avanzado: the value comes from the sensitivity     «De la sensibilidad»     General (it was confused with «Del mando»; the core
 *   (this game's or, if it defines none, the controller's)                              does not say which of the two it is)
 *   The value that sip and puff share until one of them        «Común a sorbo y soplo»  Usa el común (it is not the controller's scope)
 *   is changed
 *   Each mouthpiece through which one puffs or sips            «Tubo izquierdo (PS1)»   Sensor 1, PS1 alone, «sensor» on its own
 *                                                              (the «(PSn)» only where the board matters)
 *
 * The tube and its sensor: PS1 is the left tube, PS2 the centre, PS3 the right and PS4 the side one. The person playing knows the tube; the
 * PSn belongs to the board and is only written where the board is being looked at (the card of what the controller has mounted, the pressure bars and the
 * header of each tube in the table), always after the tube. In running text it says «el tubo izquierdo», without a number. The title of
 * each Avanzado group and the parameter texts come from the core (`profiles/src/advanced.rs`) with the same name.
 *
 * Left out of the table is the Xbox «mando» in the drawing, which is already distinguished by carrying «de Xbox».
 */
const FROM_THIS_GAME = 'De este juego'
const FROM_CONTROLLER = 'Del mando'
const FACTORY = 'De fábrica'
/** «tubo izquierdo» (in running text) of the board's sensor `n`: PS1 the left, PS2 the centre, PS3 the right, PS4 the side one. */
/** How the app sees a sheet that the controller reads as preferences (`problems.device_prefs_sheet_only`), by the core's `SeenAs`. */
const SEEN_AS: Record<SeenAs, string> = {
  mode: 'que aquí se ve como un modo',
  other_sheet: 'que aquí se ve como otra hoja',
  not_a_sheet: 'que aquí no es una hoja',
}
/** The sheet that the controller opens on a row, by the core's `OpenedSheet`. */
const SHEET: Record<OpenedSheet, string> = { preferences: 'una hoja de preferencias', infrared: 'una hoja de infrarrojos', other_mode: 'otro modo' }
/** What the controller does when it doesn't find mode 1 where the app sees it: another sheet's row, or the factory profile. */
const consequence = (other: number | null): string =>
  other === null ? 'el mando no usa este perfil y pone el de fábrica' : `el mando ejecuta la hoja de la fila ${other}, que no es la que se ve aquí`
/** What happens when the controller numbers the modes differently from the app (`problems.mode_numbering`). */
const DIFFERENT_MODE = 'una fila que cambia de modo llevaría el mando a un modo distinto del que se ve'
/** What the import report adds after a workbook limit. */
const SPLIT_HINT = 'Se puede dividir el libro en perfiles más pequeños.'

/** Sip or puff in running text, by the core's `Direccion`. */
const DIRECTION: Record<Direction, string> = { puff: 'soplo', sip: 'sorbo' }

const tubeOf = (n: number): string => `tubo ${['izquierdo', 'central', 'derecho', 'lateral'][n - 1] ?? ''}`.trim()

/** The thresholds of a chain, by the core's `Threshold`: as the subject of a sentence and after «por debajo». The sensitivity
 * preferences use the short form («del fuerte»); the advanced settings, the long one («del umbral fuerte»). */
const PREFS_THRESHOLD: Record<Threshold, [string, string]> = {
  release: ['La suelta', 'de la suelta'],
  soft: ['El umbral suave', 'del suave'],
  hard: ['El umbral fuerte', 'del fuerte'],
  maximum: ['El máximo', 'del máximo'],
}
const ADVANCED_THRESHOLD: Record<Threshold, [string, string]> = {
  release: ['El umbral de suelta', 'del umbral de suelta'],
  soft: ['El umbral suave', 'del umbral suave'],
  hard: ['El umbral fuerte', 'del umbral fuerte'],
  maximum: ['El máximo', 'del máximo'],
}
/** Which chain of the sensitivity preferences, by the core's `PrefsChain`. */
const CHAIN: Record<PrefsChain, string> = { general: 'de sorbo y soplo', sip: 'del sorbo', puff: 'del soplo' }
/** Why the soft threshold can't go lower: what follows the colon. */
const HALF_OF_SOFT = 'la suelta es la mitad del suave y necesita un punto de margen por debajo de él'

/** The formatters of this catalog's language (plurals and case): `Intl` only lives in `../format.ts`. */
const f = createFormatters('es-ES')
/** Whether `n` takes the singular form in Spanish. */
const isOne = (n: number): boolean => f.plural(n, { one: true, other: false })

/** The buttons of a list, quoted: «A», «B» y «X» (or «e» before an i sound: «… e «Inicio»»). */
const listOf = (items: readonly string[]): string => {
  const q = items.map((x) => `«${x}»`)
  if (q.length < 2) return q.join('')
  const last = items[items.length - 1]
  return `${q.slice(0, -1).join(', ')} ${/^h?[iíIÍ](?![eEaAoO])/.test(last) ? 'e' : 'y'} ${q[q.length - 1]}`
}

export const es = {
  app: {
    name: 'Quadstick Profile Editor',
    windowTitle: (mode: 'real' | 'simulated' | 'silent') =>
      mode === 'simulated' ? 'Quadstick Profile Editor (mando simulado)' : mode === 'silent' ? 'Quadstick Profile Editor (mando de prueba que no contesta)' : 'Quadstick Profile Editor',
    languageSelector: {
      label: 'Language · Idioma',
      changed: (name: string) => `Idioma de la app: ${name}`,
      notSaved: 'El idioma ha cambiado, pero no se ha podido guardar para la próxima vez.',
    },
  },

  nav: {
    title: 'Secciones',
    controller: 'Mando',
    games: 'Juegos',
    editor: 'Editor',
    advanced: 'Avanzado',
    skipToContent: 'Ir al contenido',
  },

  // What the controller sidebar says, in few words. With no controller it is a final state, in the same tone as the notice above
  // («No hay ningún mando conectado»): not «Buscando», which said the opposite on the same screen.
  shortStatus: {
    searching: 'Sin mando',
    connected: 'Mando conectado',
    bench_firmware: 'Hay que actualizar el mando',
    incompatible: 'Mando no compatible',
    original_quadstick: 'QuadStick original',
    bootloader: 'Mando esperando su firmware',
    rescue: 'Mando en modo rescate',
    updating: 'Actualizando el firmware',
    error: 'Sin conexión con el mando',
  },

  // The notice above when the controller is not ready.
  controllerNotice: {
    searching: {
      title: 'No hay ningún mando conectado',
      // A single sentence, which says what to do: the rest is visible (the controls that depend on the controller are disabled).
      text: 'Enchúfalo por USB y la app lo encontrará sola.',
    },
    bench_firmware: {
      title: 'Este mando tiene el firmware de pruebas; hay que actualizarlo',
      text:
        'Hasta entonces la app no puede enviarle ni guardarle nada. Se pueden seguir editando perfiles y exportarlos.',
    },
    incompatible: {
      title: 'Este mando y la app no se entienden',
      text:
        'Tienen versiones distintas: hay que actualizar la app o el mando. Mientras tanto la app no le envía nada.',
    },
    original_quadstick: {
      title: 'Es un QuadStick original',
      text:
        'Esta app no lo configura: no le envía ni le guarda nada. Se pueden seguir editando perfiles y exportarlos.',
    },
    bootloader: {
      title: 'Hay un mando esperando su firmware',
      text: 'Hay que instalarlo en «Mando». Mientras tanto la app no puede enviarle ni guardarle nada.',
    },
    rescue: {
      title: 'El mando está en modo rescate',
      text: 'Hay que actualizar su firmware en «Mando». Mientras tanto la app no puede enviarle ni guardarle nada.',
    },
    updating: {
      title: 'Actualizando el firmware del mando',
      text: 'No hay que desenchufar el mando hasta que termine. Tarda un minuto más o menos.',
    },
    error: {
      title: 'No se puede conectar con el mando',
      text:
        'La app lo vuelve a intentar sola. Si no se arregla, desenchufa el mando y vuelve a enchufarlo.',
    },
    protocolDetails: (proto: number) => `Versión de protocolo del mando: ${proto}`,
    usbDetails: (id: string) => `Identificador USB: ${id}`,
    details: (text: string) => `Detalle: ${text}`,
    causes: {
      search_failed_retrying: 'falló la búsqueda del mando; se reintentará',
      port_busy: (port: string) =>
        `el mando está enchufado (${port}), pero otro programa tiene abierto su puerto: cierra la web de banco, el monitor serie o el programa que lo use`,
    },
  },

  technicalDetails: 'Detalles técnicos',

  changesBar: {
    region: 'Estado del perfil',
    noProfile: NO_PROFILE_TITLE,
    noProfileText: NO_PROFILE_HINT,
    includesAdvanced: 'incluye ajustes avanzados',
    // «Todo guardado» (with the green mark) only when what is stored on the PC and what the controller stores are the same.
    saved: 'Todo guardado',
    // If they are not, it says which part is stored and what happens with the controller, without the green mark.
    savedOnPc: 'Guardado en el PC',
    controller: {
      noController: 'No hay ningún mando conectado.',
      none: 'El mando no tiene ningún perfil guardado.',
      other: (name: string) => `El mando tiene guardado el perfil «${name}».`,
      otherVersion: 'El mando tiene guardada otra versión de este perfil.',
    },
    pcCopy: 'Guardado en el mando, falta la copia del PC',
    pending: 'Cambios sin guardar',
    pendingWithController: 'Ya se están probando en el mando. «Guardar» los deja fijos; «Descartar» vuelve a lo último guardado.',
    pendingWithoutController: 'Sin el mando no se pueden probar ni guardar en él. «Guardar» ofrece dejarlos en el PC.',
    pendingControllerValuesWithoutController: 'Son valores del mando: solo se guardan en el mando, con el mando conectado.',
    save: 'Guardar',
    saving: 'Guardando…',
    discard: 'Descartar',
    discarding: 'Descartando…',
  },

  /** Where the open profile stands relative to the controller: the block at the top of the editor. */
  onController: {
    trying: 'Este perfil se está probando en el mando (sin guardar).',
    saved: 'Este perfil está guardado en el mando.',
    otherVersion: (name: string) =>
      `El mando tiene guardada otra versión de «${name}». Lo que se enciende en el dibujo es esa versión.`,
    other: (name: string) =>
      `El mando está usando el perfil «${name}» (el que tiene guardado), no este. Lo que se enciende en el dibujo es ese perfil.`,
    none:
      'El mando no tiene ningún perfil guardado y usa el de fábrica. Lo que se enciende en el dibujo no es este perfil.',
    noSlot:
      'Este perfil no está en ninguna ranura del mando. Al guardarlo va a la primera ranura libre; lo que se enciende en el dibujo es el perfil de la ranura activa.',
    try: 'Probar este perfil en el mando',
    tryInProgress: 'Probando…',
  },

  /** The controller's profile slots (up to 5 stored profiles, one per slot). */
  slots: {
    saved: 'Ranuras guardadas en el mando.',
    savedExceptNotOnController: (names: string[]): string => {
      const cited = names.map((n) => `«${n}»`)
      const list = cited.length < 2 ? (cited[0] ?? '') : `${cited.slice(0, -1).join(', ')} y ${cited[cited.length - 1]}`
      if (cited.length === 0) return 'Algunas ranuras quedan sin guardar: los perfiles de esas ranuras todavía no están en el mando. Abre cada uno y guárdalo.'
      return isOne(cited.length)
        ? `${list} todavía no está en el mando, así que su ranura queda sin guardar. Abre ese perfil y guárdalo.`
        : `${list} todavía no están en el mando, así que sus ranuras quedan sin guardar. Abre cada perfil y guárdalo.`
    },
    /** Two profiles are shown with the same name: the option's also carries the file, to tell them apart. */
    optionWithFile: (name: string, file: string) => `«${name}» (${file})`,
    noSlot: 'Sin ranura',
    /** The chip of a slot with no number (the profile is in none). */
    emptyChip: '—',
    pending: 'Hay cambios en las ranuras del mando sin guardar.',
    save: 'Guardar las ranuras en el mando',
    saving: 'Guardando…',
    discard: 'Descartar los cambios de las ranuras',
    discarding: 'Descartando…',
    /** «Guardar las ranuras» with the controller changed from another PC. */
    changedOnController: {
      title: 'Las ranuras del mando han cambiado',
      text: 'Desde otro PC se ha cambiado lo que guarda el mando en sus ranuras. Al guardar las de aquí, se sustituyen las del mando.',
      goBack: 'Volver',
      replace: 'Guardar y sustituir',
    },
    /** «Guardar» a profile that is in no slot, with all 5 taken by others: which one is replaced. */
    needsSlot: {
      title: 'Las 5 ranuras del mando están ocupadas',
      text: (name: string) =>
        `Para guardar «${name}» en el mando, su perfil tiene que ir en lugar de otro. El perfil que sale del mando sigue en el PC.`,
      replace: (n: number, name: string) => `Sustituir la ranura ${n}: ${name}`,
      goBack: 'Volver sin guardar',
    },
    /** The «En el mando» row of Juegos: one tile per slot, with a small menu to choose its profile. */
    controller: {
      title: 'En el mando',
      text: 'El mando guarda hasta 5 perfiles, uno en cada ranura. Al pasar a una ranura, el LED con su número se enciende en amarillo.',
      slot: (n: number) => `Ranura ${n}`,
      free: 'Libre',
      slotProfile: (n: number) => `Perfil de la ranura ${n}`,
      nowIn: (n: number) => `ahora en la ${n}`,
      unsaved: 'Sin guardar',
      active: 'En uso',
      try: 'Probar en el mando',
      offline: 'Conecta el mando para elegir qué perfil va en cada ranura.',
      noSlots: 'El firmware de este mando guarda un solo perfil, sin ranuras.',
      notReady: 'Las ranuras se eligen cuando el mando esté listo.',
    },
    /** In the Editor header: which slot the open profile is in (chosen in Juegos). */
    editor: {
      choose: 'Cambiar de ranura en Juegos',
    },
    /** The top bar in Mando and in Juegos with no open profile: the slot the controller runs. */
    bar: {
      region: 'Ranura activa del mando',
      active: (n: number) => `Ranura activa del mando: ${n}`,
    },
    /** The Mando screen: the side-tube gesture that moves to the next slot. */
    gesture: {
      title: 'Cambio de perfil con el tubo lateral',
      explanation: (direction: 'puff' | 'sip') =>
        `Para cambiar de perfil sin el PC: ${direction === 'puff' ? 'un soplo fuerte' : 'un sorbo fuerte'} por el tubo lateral (PS4), mantenido el tiempo de aquí, pasa a la siguiente ranura con perfil. El LED con el número de la ranura se enciende en amarillo. Solo avanza: de la ranura 5 vuelve a la 1, y las vacías se saltan.`,
      time: 'Tiempo que hay que mantenerlo',
      timeShort: 'Tiempo',
      timeCompactName: 'Tiempo: cuánto hay que mantenerlo',
      timeHelp: 'Tiene que ser mayor que lo que hay que mantener un soplo o sorbo, suave o fuerte, en los perfiles.',
      unit: 'ms',
      tooShort: (ms: number) => `${ms} ms es muy poco: el mínimo son 500 ms.`,
      tooLong: (ms: number) => `${ms} ms es demasiado: el máximo son 5000 ms.`,
      direction: 'Gesto',
      puff: 'Soplo fuerte',
      sip: 'Sorbo fuerte',
    },
  },

  /** The field for typing a value with the keyboard (`NumberField`). */
  field: {
    empty: 'Escribe un número.',
    notANumber: (text: string) => `«${text}» no es un número: usa cifras, con coma o con punto decimal.`,
    notAWholeNumber: (text: string) => `«${text}» no es un número entero: aquí no se usan decimales.`,
    range: (min: string, max: string, unit: string) => (unit === '' ? `De ${min} a ${max}` : `De ${min} a ${max} ${unit}`),
    outOfRange: (min: string, max: string, unit: string) =>
      unit === '' ? `Tiene que estar entre ${min} y ${max}.` : `Tiene que estar entre ${min} y ${max} ${unit}.`,
    // The «−» and «+» beside a field (on «Avanzado»), with what it changes in lower case: «Bajar umbral suave del soplo…».
    lower: (what: string) => `Bajar ${what}`,
    raise: (what: string) => `Subir ${what}`,
  },

  /** The controller stores something that the PC profiles folder does not have yet. Persistent until fixed. */
  pcCopy: {
    title: 'Guardado en el mando, falta la copia del PC',
    text:
      'Lo último que se guardó está en el mando, pero no se ha podido copiar en la carpeta de perfiles de este PC. Se vuelve a intentar al guardar, al volver a conectar el mando y al cerrar la app.',
    reason: (reason: string) => `Motivo: ${reason}`,
    retry: 'Reintentar la copia',
    retrying: 'Reintentando…',
    withChanges:
      'Al guardar los cambios de ahora también se vuelve a intentar; si son de otro perfil, hay que poner la copia al día antes.',
    upToDate: 'La copia del PC vuelve a estar al día con el mando.',
    stillOutOfDate: 'Sigue sin poderse copiar en el PC. El motivo está en el aviso de arriba.',
  },

  /** The controller runs the built-in factory profile (`status.factory`). It is a notice, not an error. */
  factory: {
    title: 'El mando está usando el perfil de fábrica',
    text:
      'No es el de ningún juego: al editar el perfil de un juego, la prueba en vivo no refleja los cambios, porque el mando no ejecuta ese perfil. El mando deja el perfil de fábrica en cuanto se prueba o se guarda un perfil en él.',
  },

  log: {
    title: 'Registro',
    show: 'Ver el registro',
    hide: 'Ocultar el registro',
    empty: 'Todavía no ha pasado nada.',
    level: {
      info: 'Información',
      warn: 'Aviso',
      error: 'Error',
    } as Record<string, string>,
  },

  diagnostics: {
    button: 'Informe de diagnóstico',
    help: 'Guarda en un fichero lo necesario para pedir ayuda. No se envía a ningún sitio.',
    done: (path: string) => `Informe de diagnóstico guardado en ${path}`,
    fileName: 'diagnostico',
  },

  credits: {
    button: 'Créditos y licencias',
    title: 'Créditos y licencias',
    statement: 'Todo el código de la aplicación es GPL-3.0-or-later; las bibliotecas que usa y algunas imágenes conservan su licencia y su autor.',
    app: 'La app es software libre con la Licencia Pública General de GNU, versión 3 o cualquier posterior, que permite compartirla y modificarla en sus términos. Este es su aviso, en inglés, y debajo la licencia:',
    close: 'Cerrar',
    iconsTitle: 'Iconos',
    icons: 'Los iconos de la cruceta de «Mando» son de Mustofa Bayu, de Noun Project, que pide esta atribución, en inglés:',
    firmwareTitle: 'Firmware del mando',
    firmware:
      'La app lleva el firmware del mando, para instalarlo al actualizar el firmware. Es un programa aparte, software libre con la Licencia Pública General de GNU, versión 3 o cualquier posterior, que permite compartirlo y modificarlo en sus términos. Este es su aviso, en inglés, y debajo la licencia:',
    firmwareOthers: (count: number) =>
      `El firmware lleva a su vez ${count} bibliotecas de código abierto, cada una con su licencia. Estos son sus textos, en inglés:`,
    othersTitle: 'Otras bibliotecas',
    others: (count: number) =>
      `La app lleva además ${count} bibliotecas de código abierto, cada una con su licencia. Estos son sus textos, en inglés:`,
    source: (place: string) => `Código fuente: ${place}`,
  },

  notices: {
    close: 'Cerrar el aviso',
    saved: (name: string) => `«${name}» está guardado en el mando.`,
    savedWithAdvanced: (name: string) => `«${name}» y los ajustes avanzados están guardados en el mando.`,
    savedOnPc: (name: string) => `«${name}» está guardado en el PC.`,
    savedOnPcWithAdvanced: (name: string) => `«${name}» y los ajustes avanzados están guardados en el PC.`,
    controllerValuesPending: 'Los valores del mando que se han cambiado siguen sin guardar: se guardan en el mando, con el mando conectado.',
    discarded: 'Cambios descartados: el mando vuelve a lo último guardado.',
    reloaded: 'El perfil ha cambiado fuera de la app y se ha vuelto a leer.',
    didSave: 'El guardado que se cortó sí llegó a hacerse: el perfil está guardado.',
    didNotSave: 'El guardado que se cortó no llegó al mando. Los cambios siguen sin guardar.',
    // The core refuses to save values the controller cannot honour (thresholds that do not fit, or are misordered): it
    // writes nothing. That is said first, then its own part (which value clashes with which) and what to do. `reason` already comes
    // capitalised and without a final full stop.
    saveRefused: (reason: string) => `No se ha guardado nada. ${reason}. Cambia alguno de los valores que chocan y vuelve a guardar.`,
    zeroDone: 'Hecho: el mando toma la presión de ahora como cero.',
    calibrateDone: 'Hecho: el mando toma la posición de ahora como centro del joystick.',
    converted: 'Hecho: las salidas de PlayStation ya tienen su nombre de Xbox.',
    removed: (gesture: string, output: string) => `Se ha quitado «${gesture}» de ${output}.`,
    removedSetting: (setting: string, mode: number) => `Se ha quitado «${setting}» del modo ${mode}.`,
    deletedRows: (count: number) => f.plural(count, { one: 'Se ha borrado 1 fila.', other: `Se han borrado ${count} filas.` }),
    undo: 'Deshacer',
    redo: 'Rehacer',
    undone: 'Se ha deshecho el último cambio.',
    redone: 'Se ha rehecho el cambio deshecho.',
    nothingToUndo: 'No hay ningún cambio que deshacer.',
    nothingToRedo: 'No hay ningún cambio que rehacer.',
  },

  errors: {
    screenTitle: 'Algo ha fallado en esta pantalla',
    screenText: 'La app ha tenido un fallo y no puede enseñarla. Lo guardado en el mando y en el PC no se pierde.',
    startupTitle: 'La app no ha podido arrancar',
    reload: 'Volver a cargar',
    details: (text: string) => `Detalle: ${text}`,
    noDemo: 'Esta versión solo funciona dentro de la app Quadstick Profile Editor.',
    listenFailed:
      'La app no recibe los avisos del mando, así que la pantalla no se actualizará sola. Cierra la app y vuelve a abrirla.',
    unknown:
      'Algo ha fallado y la app no sabe qué. Prueba otra vez; si sigue pasando, guarda un informe de diagnóstico.',
    // One message per cause, with what was being touched and what to do. The core also sends its raw text, with internal
    // names and the operating-system error: that goes to the log, not the alert. `file` is the name as the
    // person sees it (the one in the profiles folder, or the one chosen in the dialog); without it the profiles folder is mentioned.
    cause: {
      // A failure reading or writing on the disk, according to its reason.
      ioAlreadyExists: (file: string | null) =>
        file === null
          ? `No se puede usar la carpeta de perfiles: en esa ruta hay un fichero en lugar de una carpeta. Elige otra carpeta en «${IMPORT_AND_EXPORT}», al final de «Juegos».`
          : `No se puede usar «${file}»: ya hay otro fichero o carpeta con ese nombre. Elige otro nombre o otra carpeta.`,
      ioNotFound: (file: string | null) =>
        file === null
          ? `No se encuentra la carpeta de perfiles. Puede que se haya movido o borrado: elige otra en «${IMPORT_AND_EXPORT}», al final de «Juegos».`
          : `No se encuentra «${file}». Puede que se haya movido o borrado: vuelve a Juegos para ver lo que hay.`,
      ioNoPermission: (file: string | null) =>
        file === null
          ? `El sistema no deja usar la carpeta de perfiles: no hay permiso. Elige otra carpeta en «${IMPORT_AND_EXPORT}», al final de «Juegos».`
          : `El sistema no deja usar «${file}»: no hay permiso. Elige otra carpeta o cambia sus permisos.`,
      ioOther: (file: string | null) =>
        file === null
          ? `No se pudo leer o escribir en la carpeta de perfiles. Comprueba que existe y que hay espacio en el disco, o elige otra en «${IMPORT_AND_EXPORT}», al final de «Juegos». El detalle queda en el registro.`
          : `No se pudo leer o escribir «${file}». Comprueba que existe, que no está protegido y que hay espacio en el disco. El detalle queda en el registro.`,
      // When opening a profile the core cannot read. The core does not distinguish between the file and the settings the controller stores
      // (the same error for both), so both possibilities are stated and the exact detail stays in the log.
      // The PC copy of another profile is still behind what the controller holds: it has to be fixed before saving this one.
      pc_copy_outdated: (file: string) =>
        `El PC no tiene la última versión de ${file} que el mando ya guarda: hay que arreglarlo antes de guardar otro perfil. Pulsar «Reintentar la copia» en el aviso de arriba; si sigue fallando, cerrar lo que tenga abierto ese fichero.`,
      notAProfile: (file: string) =>
        `«${file}» no se puede abrir: el perfil, o los ajustes que guarda el mando, no se pueden usar. Puede que el fichero venga vacío, dañado o de otro programa. Vuelve a importar el original o elige otro perfil; el detalle queda en el registro.`,
      notText: (file: string | null) =>
        `${file === null ? 'El fichero' : `«${file}»`} no es un texto, así que no vale como perfil. Puede estar dañado: vuelve a importar el original.`,
      tooLarge: (file: string | null, maxKib: number) =>
        `${file === null ? 'El fichero' : `«${file}»`} pesa demasiado para ser un perfil (más de ${maxKib} KiB). Comprueba que es el fichero que se quería abrir.`,
      xlsx: (file: string | null) =>
        `No se pudo usar el libro de Excel${file === null ? '' : ` «${file}»`}. Ábrelo con Excel, guárdalo como .csv e inténtalo de nuevo.`,
      // A value that falls outside its range, with the label and range seen on the control.
      outOfRange: (value: number, label: string | null, min: number, max: number, unit: string) =>
        `${value} no vale${label === null ? '' : ` para «${label}»`}: tiene que estar entre ${min} y ${max}${unit}.`,
      gameNotFound: (appid: number) => `no se encuentra el juego ${appid} entre los instalados en Steam`,
      // Why the profiles folder cannot be used or changed. The operating-system text stays in the log.
      folder: {
        bad_chars: 'la ruta lleva caracteres que la app no puede guardar',
        none_chosen: 'no se ha elegido ninguna carpeta',
        network_path: 'las carpetas de red (\\\\servidor\\carpeta) no se admiten todavía: elige una carpeta de un disco del PC',
        not_absolute: 'la ruta tiene que ser completa, desde la letra del disco (por ejemplo C:\\Perfiles)',
        colon_misplaced: 'la ruta lleva «:» donde no puede ir (solo se usa justo después de la letra del disco)',
        not_a_folder: (path: string) => `${path} no es una carpeta`,
        inside_backups: 'esa carpeta no puede estar dentro de la de las copias de seguridad de la app',
        not_writable: 'no se puede escribir en esa carpeta; el detalle queda en el registro',
        fixed_by_installer: 'la carpeta de perfiles la fijó quien instaló la app: desde aquí no se puede cambiar',
        pending_save_unknown:
          'un guardado se cortó a medias y todavía no se sabe si el mando llegó a hacerlo. Para poder cambiar la carpeta, conecta el mando (así se comprueba) o cierra y vuelve a abrir la app (que no recuerda ese guardado cortado); si no, el perfil podría acabar en la carpeta nueva',
        pc_copy_outdated: (file: string | null) =>
          `la copia del PC de ${file ?? 'lo último que se guardó'} está desfasada: el mando lo guarda pero no se ha podido escribir en la carpeta de perfiles de ahora. Arregla esa carpeta y vuelve a intentarlo, o cierra y vuelve a abrir la app (lo que guarda el mando se conserva, pero la app olvida esta copia); si se cambiara ahora, la copia acabaría en la carpeta nueva`,
      },
      // Why a slot datum is not valid.
      slots: {
        file_not_slot_name: (file: string, max: number) =>
          `«${file}» no puede ir en una ranura: el nombre tiene que valer para el mando (como mucho ${max} letras sin tildes, números, «_», «.» o «-», acabado en .csv, y que no sea prefs.csv ni slots.csv)`,
        slot_out_of_range: (n: number, max: number) => `la ranura ${n} no existe: el mando tiene las ranuras 1 a ${max}`,
        hold_out_of_range: (value: number, min: number, max: number) =>
          `${value} ms no vale para el gesto: tiene que estar entre ${min} y ${max} ms`,
        unknown_on_controller: (file: string) =>
          `no se sabe qué guarda el mando de ${file}: no se quita del mando. Desenchufar y volver a enchufar el mando para que la app lo lea`,
      },
      unreadable: {
        not_quadstick_profile: 'no es un perfil de QuadStick: no tiene ninguna hoja «Profile»',
        profile_without_profile_sheet: 'el perfil no tiene ninguna hoja «Profile»',
        file_without_profile_sheet: 'el fichero no tiene ninguna hoja «Profile» de QuadStick',
        no_preferences_sheet: 'falta la hoja «Preferences»',
        preferences_sheet_not_added: 'no se pudo añadir la hoja «Preferences» al perfil',
        prefs_not_quadstick: 'las preferencias no son un prefs.csv de QuadStick: falta la hoja «Preferences»',
        prefs_unusable: (reasons: string) => reasons,
      },
      unsupportedFormat: (extension: string) =>
        extension === '' ? 'el fichero no tiene extensión; hace falta .csv o .xlsx' : `no se pueden importar ficheros .${extension}; hace falta .csv o .xlsx`,
      invalidProfileName: (name: string) =>
        `«${name}» no vale como nombre de perfil para el mando (hasta 31 caracteres: letras sin acento, cifras, «_», «.» o «-», y acabado en .csv)`,
      invalidInput: (input: string) => `«${input}» no es una entrada de este mando`,
      invalidOutput: (output: string) => `«${output}» no es una salida de este mando`,
      unknownSetting: (name: string) => `«${name}» no es un ajuste que se pueda cambiar desde aquí`,
      action: {
        invalid_name: (name: string) => `«${name}» no vale como nombre de acción (hasta 40 caracteres, y no puede ser el nombre de una salida)`,
        name_taken: (name: string) => `ya hay otra acción llamada «${name}» con una salida distinta`,
        could_not_set: (name: string) => `no se pudo poner «${name}» como nombre de la acción`,
        no_gesture: (name: string) => `no se puede poner «${name}»: ningún gesto de este modo activa ese botón`,
      },
      note: {
        no_row: 'ese gesto no tiene fila en este modo: elige primero qué hace y luego escribe su nota',
        line_break: 'una nota tiene que caber en una línea: quita los saltos de línea',
        too_long: (fits: number) =>
          `la nota es demasiado larga para el mando: en esta fila caben ${fits} bytes (una letra con tilde ocupa 2, y las comas y las comillas ocupan más)`,
      },
      function: {
        invalid_function: (cell: string) =>
          `«${cell}» no vale como función: el nombre no es de este mando o algún parámetro no es un entero dentro de su rango`,
        no_output: 'esa entrada no tiene salida: elige primero qué hace',
      },
      mode: {
        not_found: (mode: number) => `El perfil no tiene modo ${mode}.`,
        too_many: (max: number) => `Un perfil admite como mucho ${max} modos.`,
        only_one: 'Un perfil necesita al menos un modo.',
        invalid_name: 'El nombre de un modo admite hasta 40 caracteres, sin saltos de línea.',
        could_not_change: (mode: number) => `No se pudo cambiar el modo ${mode}.`,
      },
      mode_order: (mode: number, detail: string) =>
        `Con eso los umbrales del modo ${mode} no se podrían usar junto con los del perfil: ${detail}. No ha cambiado nada: cambia antes los valores de ese modo.`,
      grid: {
        no_such_row: (row: number) =>
          `La fila ${row} ya no está en el perfil, así que no ha cambiado nada. Revisa la hoja y vuelve a intentarlo.`,
        row_moved: (row: number) =>
          `La fila ${row} ya no es la de ese gesto, así que no ha cambiado nada. Revisa la hoja y vuelve a intentarlo.`,
        no_such_column: (column: string) => `La columna ${column} no se puede editar: la hoja va de la A a la L. No ha cambiado nada.`,
        protected_cell: (cell: string) =>
          `La celda ${cell} guarda el nombre de fichero del perfil, que lleva la app: no se puede cambiar, ni borrar o mover su fila. No ha cambiado nada.`,
        already_there: (row: number) => `Ese gesto ya activa lo mismo, en la fila ${row}, así que no ha cambiado nada.`,
        would_not_open:
          'Con ese cambio la app no podría volver a abrir el perfil (por ejemplo, si no quedara ningún modo). No ha cambiado nada.',
        stale:
          'No ha cambiado nada: mientras este cambio llegaba se movieron filas o modos, y podía acabar en otro sitio. Revisa el perfil y vuelve a intentarlo.',
      },
      profile_data: {
        empty_name: 'El nombre no puede quedar vacío: escribe uno.',
        name_too_long: (max: number) => `El nombre admite hasta ${max} caracteres: acórtalo.`,
        cover_not_image: 'La portada tiene que ser una imagen JPEG o PNG: elige otro fichero.',
        cover_too_large: (mib: number) => `La portada admite imágenes de hasta ${mib} MiB: elige una más pequeña.`,
        platform_removed: 'Un perfil que ya tiene plataforma no puede quedarse sin ella: elige una.',
      },
      setting: {
        sensor_out_of_range: (n: number, max: number) => `el sensor ${n} no existe: son del 1 al ${max}`,
        no_threshold_value: (sensor: number, direction: Direction) =>
          `no se ha dicho ningún valor para los umbrales del ${DIRECTION[direction] ?? direction} del ${tubeOf(sensor)}`,
        reset_all_needs_true: '«todo» solo vale con true: para restablecerlo todo hay que pedirlo así',
      },
      settingOutOfRange: (value: string, name: string, min: string, max: string) =>
        `${value} no vale para «${name}»: tiene que estar entre ${min} y ${max}`,
      order: {
        soft_below_minimum: (chain: PrefsChain, value: number, minimum: number) =>
          `El umbral suave ${CHAIN[chain] ?? chain} (${value} %) tiene que valer ${minimum} % o más: ${HALF_OF_SOFT}`,
        not_below: (lower: Threshold, chain: PrefsChain, a: number, gap: number, greater: Threshold, b: number) =>
          `${PREFS_THRESHOLD[lower]?.[0] ?? lower} ${CHAIN[chain] ?? chain} (${a}) tiene que quedar al menos ${gap} ${isOne(gap) ? 'punto' : 'puntos'} por debajo ${PREFS_THRESHOLD[greater]?.[1] ?? greater} (${b})`,
        advanced_soft_below_minimum: (direction: Direction, sensor: number, value: string, minimum: number) =>
          `El umbral suave del ${DIRECTION[direction] ?? direction} del ${tubeOf(sensor)} (${value} %) tiene que valer ${minimum} % o más: ${HALF_OF_SOFT}`,
        advanced_not_below: (lower: Threshold, direction: Direction, sensor: number, a: string, greater: Threshold, b: string) =>
          `${ADVANCED_THRESHOLD[lower]?.[0] ?? lower} del ${DIRECTION[direction] ?? direction} del ${tubeOf(sensor)} (${a} %) tiene que quedar al menos 1 punto por debajo ${ADVANCED_THRESHOLD[greater]?.[1] ?? greater} (${b} %)`,
      },
      // A failure of the app itself. The runtime's text stays in the log.
      internal: {
        slots_not_read: 'fallo interno de la app: las ranuras del mando no se han leído',
        thread_failed:
          'fallo interno de la app: un hilo de la app falló mientras trabajaba con el mando y los perfiles, y lo que hay en memoria puede estar a medias. Cierra la app y vuelve a abrirla (lo guardado en el mando y en el PC no se pierde)',
        command_failed: 'fallo interno de la app: una orden de la app ha fallado de forma inesperada. Cierra la app y vuelve a abrirla',
      },
      // Why the link with the controller failed. What the controller says stays in the log.
      link: {
        firmware_bank_too_old: 'el mando tiene el firmware de pruebas antiguo: hay que actualizarlo antes de configurarlo',
        not_a_controller_protocol: 'el dispositivo no habla el protocolo del mando',
        protocol_version_mismatch: (device: number, app: number) =>
          `el mando habla la versión ${device} del protocolo y esta app solo conoce la ${app}`,
        no_reply_in_time: 'el mando no ha contestado a tiempo',
        disconnected: 'el mando se ha desconectado',
        device_no_room:
          'el mando no tiene sitio para esto o ya guarda otro perfil (o todos los que admite): el perfil y las preferencias juntos tienen que caber en los 64 KiB que guarda, y caben como mucho 5 perfiles (uno solo con el firmware anterior a las ranuras). Quita asignaciones o ajustes avanzados del perfil, o usa un perfil más pequeño, y vuelve a intentarlo',
        device_rejected: (err: string) => `el mando ha rechazado la orden: ${err}`,
      },
      firmware: {
        not_available: 'esta conexión no puede actualizar el firmware',
        no_controller: 'no hay ningún mando que actualizar: hay que conectarlo y volver a intentarlo',
        update_in_progress: 'ya hay una actualización del firmware en marcha: hay que esperar a que termine',
        search_in_progress: 'la app está buscando el mando en este momento: se puede volver a intentar enseguida',
        board_unknown: 'el mando no dice qué placa es: hay que elegirla (va impresa en la placa) y volver a intentarlo',
        no_image: (board: string) => `la app no tiene firmware para la ${board}: se puede instalar uno desde un archivo`,
        no_table: (board: string) =>
          `a la app le falta una parte de lo que esta ${board} necesita para actualizarse: hay que actualizar la app`,
        not_an_image: 'el archivo no es una imagen de firmware para este mando: hay que elegir un archivo .uf2 hecho para él',
        wrong_board: (board: string, imageBoard: string | null) =>
          imageBoard === null
            ? `el archivo no es una imagen de firmware para la ${board}: hay que elegir una hecha para ella`
            : `el archivo es el firmware de la ${imageBoard} y este mando es una ${board}: hay que elegir el de la ${board}`,
        file_unreadable: 'no se pudo leer el archivo: hay que comprobar que sigue ahí y volver a intentarlo',
        old_layout_image:
          'el archivo es un firmware anterior a la 0.3.0, que esta app ya no sabe instalar: hay que elegir un firmware 0.3.0 o posterior',
        loader_image: 'el archivo es el firmware de rescate del mando, y de instalarlo se encarga la app: hay que elegir el firmware',
        loader_not_newer: 'la app no tiene un firmware de rescate más nuevo para este mando',
        loader_needs_healthy_b: 'el firmware de rescate solo se puede actualizar con el mando funcionando con normalidad',
      },
      controller_log: {
        not_supported: 'el firmware de este mando no tiene registro: hay que actualizarlo antes',
        unavailable: 'el mando no pudo leer su registro: hay que desenchufarlo, volver a enchufarlo y volver a intentarlo',
      },
      unreadableReply: (text: string) => `respuesta del mando ilegible: ${text}`,
      // What is wrong with an unreadable reply, after `unreadableReply`. A library's text stays in the log.
      frame: {
        line_too_long: (max: number) => `la línea pasa de ${max} bytes`,
        empty_line: 'línea vacía',
        not_json: 'no es JSON',
        malformed: 'mensaje mal formado',
        unknown_event: (ev: string) => `evento desconocido: ${ev}`,
        crc_bad_format: 'mensaje mal formado: el crc tiene que ser de 8 hexadecimales en minúsculas',
        crc_invalid: 'mensaje mal formado: el crc no se puede leer',
        not_object: 'mensaje mal formado: la línea no es un objeto JSON',
        ev_not_string: 'mensaje mal formado: `ev` no es una cadena',
        ok_not_0_or_1: 'mensaje mal formado: `ok` no es 0 ni 1',
        ok_not_bool: 'mensaje mal formado: `ok` no es un booleano',
        no_ev_no_ok: 'mensaje mal formado: ni `ev` ni `ok`',
        id_not_u32: 'mensaje mal formado: `id` no es un u32',
        error_without_err: 'mensaje mal formado: respuesta de error sin `err`',
        chunk_too_big: 'mensaje mal formado: el mando devolvió un trozo de más de 512 bytes',
        file_too_big_device: 'mensaje mal formado: el mando devolvió un fichero de más de 64 KiB',
        empty_chunk: 'mensaje mal formado: el mando devolvió un trozo vacío sin llegar al final',
        file_too_big_local: 'mensaje mal formado: el fichero es demasiado grande',
      },
    },
    // An error without a cause the screen can explain, by its kind: the core's raw text goes to the log.
    kind: {
      pending_changes: 'hay cambios sin guardar: hay que guardarlos o descartarlos antes de seguir',
      no_open_profile: 'no hay ningún perfil abierto',
      no_controller: 'no hay ningún mando conectado que se pueda configurar',
      game_not_found: 'no se encuentra el juego entre los instalados en Steam',
      not_confirmed: 'el mando dice que ha guardado, pero lo que tiene no es lo que se le envió: no se ha guardado en el PC',
      profile: 'No se ha podido usar el perfil. El detalle queda en el registro.',
      link: 'Algo ha fallado al hablar con el mando. Desenchúfalo y vuelve a enchufarlo; el detalle queda en el registro.',
      folder: `No se ha podido usar la carpeta de perfiles. Elige otra en «${IMPORT_AND_EXPORT}», al final de «Juegos»; el detalle queda en el registro.`,
      io: 'No se ha podido leer o escribir un fichero. Comprueba que hay espacio en el disco y vuelve a intentarlo; el detalle queda en el registro.',
      no_slots: 'el mando conectado no tiene ranuras de perfil: su firmware guarda un solo perfil',
      no_free_slot: 'las 5 ranuras del mando están ocupadas por otros perfiles: hay que elegir cuál se sustituye',
      slots: 'No se han podido cambiar las ranuras del mando. Vuelve a intentarlo; el detalle queda en el registro.',
      internal:
        'Ha fallado algo dentro de la app. Cierra la app y vuelve a abrirla (lo guardado en el mando y en el PC no se pierde).',
      firmware: 'No se pudo actualizar el firmware. El detalle queda en el registro.',
      controller_log: 'No se pudo leer el registro del mando. El detalle queda en el registro de la app.',
      under_test:
        'Hay algo a prueba en el mando sin guardar (un perfil, o una ranura cambiada desde la app): guárdalo o descártalo, o desenchufa el mando, para cambiar el brillo.',
    },
  },

  // ---------------------------------------------------------------------- screens

  controller: {
    title: 'Mando',
    noController: 'Hace falta el mando conectado.',
    rescueNoCalibration: 'En el modo rescate no se puede calibrar ni cambiar el brillo: primero hay que actualizar el firmware.',
    description: 'Comprueba que el mando está conectado y que los tubos responden.',
    statusTitle: 'Estado',
    board: 'Placa',
    chipId: 'Id del chip',
    firmwareInUse: 'Firmware en uso',
    inUseFirmware: (fw: string) => `B · ${fw}`,
    inUseRescue: (loader: string) => `A (rescate) · ${loader}`,
    updateDate: {
      label: 'Fecha actualización',
      reading: 'Leyendo…',
      unknown: 'No se sabe',
    },
    rescueFirmware: 'Firmware de rescate',
    noRescueFirmware: 'Todavía ninguno: se añade al actualizar el firmware',
    log: {
      button: 'Guardar el registro del mando',
      saving: 'Leyendo el registro del mando…',
      help: 'Guarda en un fichero de texto lo que el mando apunta al arrancar, al actualizarse y al fallar. La primera vez tarda unos segundos. No se envía a ningún sitio.',
      done: (entries: number, path: string) =>
        isOne(entries) ? `Registro del mando guardado en ${path} (${entries} suceso)` : `Registro del mando guardado en ${path} (${entries} sucesos)`,
      fileName: 'registro-del-mando',
      fileTitle: 'Guardar el registro del mando',
      fileFilter: 'Registro del mando (.txt)',
    },
    testBenchTitle: 'Banco de pruebas',
    testBench: {
      mouthpiece: 'Boquilla vista desde arriba',
      puffing: 'Soplando',
      sipping: 'Sorbiendo',
      pressed: 'Pulsado',
      lip: 'Labio',
      externalSwitch: (n: number) => `Pulsador ${n}`,
      inJackContact: (n: number) => (n === 1 ? 'jack IN, punta' : 'jack IN, anillo'),
      noSignal: 'Sin señal',
      unplugged: 'Sin enchufar',
      lipUnplugged: 'Sin enchufar o sin masa',
      monoPlug: 'Clavija mono: no se lee',
      leftStick: 'Stick izquierdo',
      rightStick: 'Stick derecho',
      dpad: 'Cruceta',
      dpadUp: 'arriba',
      dpadDown: 'abajo',
      dpadLeft: 'izquierda',
      dpadRight: 'derecha',
      dpadAtRest: 'Cruceta sin pulsar',
      profile: 'Perfil',
      mode: 'Modo',
      modeGesturePending: 'Todavía no disponible: por ahora el modo solo cambia con las filas «Pasar al modo siguiente» y «Volver al modo anterior» del perfil.',
      activeProfile: (n: number) => `Perfil ${n} en uso`,
      activeMode: (n: number) => `Modo ${n} en uso`,
      maximumRange: 'Rango máximo',
      maximumRangeText: 'Recorrido completo del joystick.',
      activeRange: 'Rango activo',
      activeRangeText: 'Zona donde se detecta la entrada.',
      deadZone: 'Zona muerta',
      deadZoneText: 'Pequeña zona central que se ignora para evitar entradas sin querer.',
      position: 'Posición del joystick',
      ofTravel: (n: number) => `${n} % del recorrido`,
    },
    /** The sensor's name on the board, in the card of what the controller has mounted: it goes under the tube name («PS1 · Montado»). */
    sensor: (n: number) => `PS${n}`,
    mounted: 'Montado',
    notMounted: 'No montado',
    pressureTitle: 'Presión en vivo',
    pressureHelp: 'Sopla o sorbe por cada tubo para comprobar que responde.',
    calibrationTitle: 'Calibrar',
    zero: 'Sensores de presión',
    zeroHelp: 'Con la boquilla en reposo, sin soplar ni sorber: el mando toma esa presión como cero.',
    calibrate: 'Joystick',
    calibrateHelp: 'Suelta el joystick para que quede en el centro y pulsa el botón.',
    cancelCountdown: (seconds: number) => `Cancelar (${seconds})`,
    zeroCountdown: (seconds: number) => `El cero se toma en ${seconds} s: boquilla en reposo, sin soplar ni sorber.`,
    calibrateCountdown: (seconds: number) => `El centro del joystick se toma en ${seconds} s: suelta el joystick.`,
    countdownCanceled: 'Cancelado: no ha cambiado nada.',
    ledBrightness: 'Brillo de los LED',
    ledBrightnessHelp: 'Se guarda en el mando para todos los juegos. Un aviso nunca baja del 10 %.',
    ledBrightnessUnderTest:
      'Hay algo a prueba en el mando sin guardar (un perfil, o una ranura cambiada desde la app): guárdalo o descártalo, o desenchufa el mando, para cambiar el brillo.',
    ledBrightnessOwn: (pct: string) => `Este juego usa su brillo (${pct} %), no el del mando: cámbialo en «Sensibilidad».`,
    ledBrightnessBusy:
      'No se ha guardado: el mando no estaba en reposo. Muestra este brillo hasta cerrar la app o desenchufar el mando. Para guardarlo, vuelve a cambiarlo.',
    noData: 'Sin datos del mando.',
  },

  firmware: {
    title: 'Firmware',
    available: (version: string) => `Hay un firmware ${version} para este mando.`,
    upToDate: 'El firmware está al día.',
    update: (version: string) => `Actualizar el firmware a ${version}`,
    updateHelp:
      'El mando se reinicia y la actualización tarda un minuto más o menos. No hay que desenchufarlo hasta que termine.',
    migrateHelp:
      'La actualización también añade el firmware de rescate. La app copia antes los perfiles del mando al PC y, si el mando vuelve sin ellos, ofrece devolverlos.',
    profilesKept: 'Los perfiles del mando se conservan.',
    profilesCopied: 'Puede que los perfiles ya no estén en el mando: la app tiene una copia y ofrece devolverla cuando arranque su firmware.',
    manualHelp:
      'El firmware de este mando no se reinicia solo para actualizarse: en ese paso hay que desenchufarlo y volver a enchufarlo con el botón BOOTSEL pulsado, solo esta vez.',
    fromFile: 'Instalar desde un archivo…',
    fileTitle: 'Instalar una imagen de firmware',
    fileFilter: 'Imagen de firmware (.uf2)',
    unknownBoard: 'El mando no dice qué placa es. Hay que elegir la que lleva impresa.',
    board: 'Placa',
    install: (version: string) => `Instalar el firmware ${version}`,
    confirmTitle: (version: string) => `¿Actualizar el firmware a ${version}?`,
    confirmInstallTitle: (version: string, board: string) => `¿Instalar el firmware ${version} en la placa ${board}?`,
    whileUpdating: 'Mientras se actualiza, el mando no funciona en los juegos.',
    goBack: 'Volver',
    stepsTitle: 'Actualizando el firmware',
    doNotUnplug: 'No hay que desenchufar el mando hasta que termine.',
    steps: {
      backing_up: 'Copiando al PC los ficheros del mando',
      restarting: 'Reiniciando el mando',
      waiting_for_bootsel: 'Esperando al mando en BOOTSEL',
      writing_table: 'Preparando la memoria del mando',
      writing_loader: 'Copiando el firmware de rescate',
      writing_image: 'Copiando el firmware',
      verifying: 'Comprobando que el firmware nuevo arranca',
    },
    holdBootsel:
      'Desenchufa el mando, mantén pulsado su botón BOOTSEL y vuelve a enchufarlo sin soltarlo. La actualización sigue sola.',
    cancel: 'Cancelar',
    rescueMode: {
      title: 'El mando está en modo rescate',
      reasons: {
        b_invalid: 'El mando no tiene un firmware que pueda arrancar: falta o está dañado.',
        b_failed: 'Su firmware no arrancó en tres intentos seguidos.',
        requested: 'Se le pidió que se quedara en modo rescate.',
        unknown: 'El firmware de rescate no dice por qué.',
      },
      update: 'Actualizar firmware',
      updateHelp: (version: string) => `La app graba el firmware ${version} y el mando se reinicia con él.`,
    },
    loader: {
      available: (version: string) => `Hay un firmware de rescate ${version}. Casi nunca hace falta.`,
      update: (version: string) => `Actualizar el firmware de rescate a ${version}`,
      confirmTitle: (version: string) => `¿Actualizar el firmware de rescate a ${version}?`,
      confirmText:
        'El firmware de rescate arranca el mando y lo repara cuando su firmware no arranca. El mando se reinicia y la actualización tarda un minuto más o menos. Si se corta a medias, el mando sigue arrancando su firmware y se puede volver a intentar. Los perfiles del mando se conservan.',
      confirm: 'Actualizar el firmware de rescate',
      goBack: 'Volver',
    },
    restore: {
      title: '¿Devolver los perfiles al mando?',
      text: 'La memoria del mando está vacía y la app tiene una copia de sus ficheros de antes de actualizar el firmware.',
      made: (date: string) => `Copia hecha el ${date}`,
      folder: (name: string) => `Copia: ${name}`,
      files: (n: number) => (isOne(n) ? `Tiene ${n} fichero:` : `Tiene ${n} ficheros:`),
      check: 'Es la copia del último mando de esta placa que actualizó la app: solo hay que devolverla si es este.',
      send: 'Devolver los perfiles',
      sending: 'Devolviendo los perfiles…',
      notNow: 'Ahora no',
      done: (n: number) => (isOne(n) ? 'El mando tiene de nuevo su fichero.' : `El mando tiene de nuevo sus ${n} ficheros.`),
      nothing: 'Esa copia ya no se ofrece: no se envió nada.',
    },
    outcome: {
      stayed: {
        title: 'Firmware actualizado',
        text: (fw: string) => `El mando tiene ahora el firmware ${fw}.`,
      },
      migrated: { text: (fw: string) => `El mando tiene ahora el firmware ${fw} y el de rescate.` },
      loaderStayed: {
        title: 'Firmware de rescate actualizado',
        text: (version: string) => `El mando tiene ahora el firmware de rescate ${version}. Los perfiles del mando se conservan.`,
      },
      rescue: {
        title: 'El firmware nuevo no arranca',
        text: 'El mando está en modo rescate. Se puede actualizar el firmware, o instalarlo desde un archivo.',
      },
      no_image_boots: {
        title: 'El mando no tiene ningún firmware que arranque',
        text: 'Espera su firmware en BOOTSEL: hay que volver a instalarlo.',
      },
      failed: { title: 'No se actualizó el firmware' },
      loaderFailed: { title: 'No se actualizó el firmware de rescate' },
      cancelled: { title: 'Actualización cancelada', text: 'No se copió nada al mando.' },
    },
    failures: {
      backup_failed:
        'No se pudieron copiar antes al PC los ficheros del mando, así que no se tocó nada. Hay que comprobar que queda sitio en el disco y volver a intentarlo.',
      no_drive:
        'El mando no se reinició para la actualización. Desenchúfalo, vuelve a enchufarlo con el botón BOOTSEL pulsado y vuelve a intentarlo.',
      table_not_taken: 'El mando no aceptó la preparación de su memoria. Desenchúfalo, vuelve a enchufarlo y vuelve a intentarlo.',
      image_refused: 'El mando no aceptó el firmware: puede que sea de otra placa. Hay que comprobar la placa y volver a intentarlo.',
      drive_did_not_return:
        'El mando no se reinició para recibir la siguiente parte de la actualización. Desenchúfalo, vuelve a enchufarlo con el botón BOOTSEL pulsado y vuelve a intentarlo.',
      loader_did_not_start: 'El firmware de rescate nuevo no arranca. El mando sigue funcionando: se puede volver a intentar.',
      copy_failed: 'No se pudo copiar el firmware al mando. Desenchúfalo, vuelve a enchufarlo y vuelve a intentarlo.',
      controller_did_not_return: 'El mando no volvió después de la actualización. Desenchúfalo y vuelve a enchufarlo.',
      internal: 'Algo falló dentro de la app. Cierra la app y vuelve a abrirla.',
    },
    close: 'Cerrar',
  },

  games: {
    title: 'Juegos',
    noGameName: (n: number) => `Perfil ${n}`,
    hasProfile: 'Tiene perfil',
    open: 'Abierto ahora',
    opening: 'Abriendo…',
    loading: 'Buscando los juegos de Steam…',
    emptyTitle: 'No hay juegos de Steam en este PC',
    emptyText:
      'La app busca los juegos instalados con Steam. Sin Steam, crea un perfil sin juego o importa uno.',
    gameList: 'Juegos y perfiles',
    search: 'Buscar un juego o un perfil',
    noMatch: 'Ningún juego ni perfil con ese nombre.',
    noGame: 'Sin juego',
    inSlot: (n: number) => `En la ranura ${n}`,
    newProfile: 'Perfil nuevo',
  },

  // The platform of a profile (`GamePlatform`): written under the card's name in Games. The same in every language.
  platforms: {
    pc: 'PC',
    ps5: 'PS5',
    switch: 'Switch',
    xbox: 'Xbox',
  },

  profileDetails: {
    title: 'Datos del perfil',
    name: 'Nombre',
    nameHelp: (max: number) => `Hasta ${max} caracteres.`,
    platform: 'Plataforma',
    cover: 'Portada',
    coverHelp: (mib: number) => `Una imagen JPEG o PNG, de hasta ${mib} MiB.`,
    chooseImage: 'Elegir imagen…',
    removeCover: 'Quitar portada',
    coverStatus: {
      none: (game: boolean) => (game ? 'Sin imagen: se usa la portada del juego en Steam.' : 'Sin imagen.'),
      own: 'Tiene una imagen.',
      chosen: (file: string) => `Imagen elegida: ${file}.`,
      removed: 'Al guardar, se quita la imagen.',
      searchOnCreate: 'Sin imagen: al crearlo, se busca la portada del juego en Steam.',
      searching: 'Buscando la portada del juego en Steam…',
    },
    inGames: 'Así queda en Juegos',
    create: 'Crear perfil',
    import: 'Importar',
    save: 'Guardar',
    cancel: 'Cancelar',
    editAria: (name: string) => `Editar los datos de «${name}»`,
    delete: 'Borrar perfil',
    deleteTitle: (name: string) => `¿Borrar «${name}»?`,
    deleteText: 'Su fichero sale de la carpeta de perfiles, y queda una copia en la carpeta de copias de seguridad de la app.',
    deleteGame: 'El juego sigue en la lista, sin perfil.',
    deleteChanges: 'Se pierden los cambios sin guardar.',
    deleteSlot: (slot: number) => `El mando conserva su copia, en la ranura ${slot}.`,
    deleted: (name: string, copy: string | null) =>
      copy === null ? `Se ha borrado «${name}».` : `Se ha borrado «${name}». Hay una copia en ${copy}`,
  },

  editor: {
    title: 'Editor',
    noProfileTitle: NO_PROFILE_TITLE,
    noProfileText: NO_PROFILE_HINT,
    goToGames: 'Ir a Juegos',
    details: 'Datos del perfil',
    groups: {
      left: 'Tubo izquierdo',
      center: 'Tubo central',
      right: 'Tubo derecho',
      side: 'Tubo lateral',
      leftCenter: 'Tubos izquierdo + central',
      centerRight: 'Tubos central + derecho',
      leftRight: 'Tubos izquierdo + derecho',
      triple: 'Los tres tubos',
      lip: 'Labio',
      inJack: 'Jack IN',
      joystick: 'Joystick',
      other: 'Filas que esta versión no cambia',
    },
    arrow: '→',
    nothing: 'Nada',
    changed: 'Cambiado',
    inputDetail: (x: string) => `Entrada: ${x}`,
    outputDetail: (x: string) => `Salida: ${x}`,
    playstationTitle: 'Este perfil usa nombres de PlayStation',
    playstationText: 'El mando no ejecuta esas filas hasta que se pasan a sus equivalentes de Xbox.',
    convert: 'Convertir a nombres de Xbox',
    file: (f: string) => `Fichero: ${f}`,
    mode: (n: number) => `Modo ${n}`,
    factoryProfile:
      'El mando no usaría este perfil: ejecutaría el de fábrica. Hasta corregirlo no se puede guardar el perfil, y el error dice qué celda revisar.',
    modes: {
      tabsLabel: 'Modos',
      onController: 'En el mando',
      add: 'Añadir modo',
      addLimit: (max: number) => `Un perfil admite como mucho ${max} modos.`,
      rename: 'Renombrar',
      duplicate: 'Duplicar',
      remove: 'Quitar',
      nameTitleAdd: 'Modo nuevo',
      nameTitleRename: (mode: string) => `Renombrar ${mode}`,
      nameTitleDuplicate: (mode: string) => `Duplicar ${mode}`,
      nameLabel: 'Nombre (opcional)',
      nameHelp: 'Hasta 40 caracteres.',
      copyOf: (name: string) => `${name} (copia)`,
      accept: 'Aceptar',
      cancel: 'Cancelar',
      removeTitle: (mode: string) => `¿Quitar ${mode}?`,
      removeText: (rows: number) => `Sus ${rows} ${isOne(rows) ? 'fila sale' : 'filas salen'} del perfil. «Descartar» lo recupera mientras no se guarde.`,
      lightsElsewhere: (n: number) => `El mando está en el modo ${n}: las luces del mapa se encienden en esa pestaña.`,
      warning: 'Aviso',
      flaws: {
        mode_unreachable: 'Aviso: no se llega nunca',
        mode_no_exit: 'Aviso: sin salida',
      },
    },
  },

  /** The Xbox controller map in the editor: the photo with one label per button. */
  xboxController: {
    title: 'El mando de Xbox que ve el juego',
    help:
      'Junto a cada botón pone qué gesto lo activa; se ilumina en verde mientras se envía. Pulsa un botón para cambiarlo. Con el teclado: Tab entra en el mapa, las flechas pasan de un botón a otro (Inicio y Fin, al primero y al último) e Intro o Espacio eligen el botón.',
    /** The names of the labels that group several outputs (the others are named after their button: «LT», «Atrás»). */
    leftStick: 'Stick izquierdo',
    rightStick: 'Stick derecho',
    dpad: 'Cruceta',
    /** What a label of a button (or part of a stick) that triggers no gesture says. */
    unassigned: 'Sin asignar',
    nameWithAction: (name: string, action: string) => `${name} - ${action}`,
    actionBelow: (action: string, note: string | null) => (note ? `${action} · ${note}` : action),
    /** A pressure gesture in its label on the map: the tube, the direction arrow and the words («Central ▲ Soplo fuerte»). */
    gesture: (tube: number, direction: 'sip' | 'puff', level: 'soft' | 'hard') =>
      [['Izquierdo', 'Central', 'Derecho', 'Lateral'][tube - 1], direction === 'sip' ? '▼ Sorbo' : '▲ Soplo', level === 'soft' ? 'suave' : 'fuerte']
        .filter(Boolean)
        .join(' '),
    /** What is added to the gesture of an analogue output (trigger, stick axis) when it follows the pressure. */
    proportional: 'proporcional',
    /** A gesture this controller does not do: the sensor is not mounted, or the row is not for what it runs (with the core's reason). */
    notMounted: 'no montado',
    doesNotRun: 'no se ejecuta',
    doesNotRunAria: (reason: string | null) => (reason ? `no se ejecuta: ${reason}` : 'no se ejecuta'),
    /** What screen readers announce when an output is triggered by more gestures than the one written. */
    moreGestures: (n: number) => `y ${n} más`,
    /** How each part of a stick or of the d-pad is named in its label. */
    parts: {
      left_stick: 'Pulsar',
      right_stick: 'Pulsar',
      left_joy_up: '↑',
      left_joy_down: '↓',
      left_joy_left: '←',
      left_joy_right: '→',
      right_joy_up: '↑',
      right_joy_down: '↓',
      right_joy_left: '←',
      right_joy_right: '→',
      dpad_N: '↑',
      dpad_S: '↓',
      dpad_W: '←',
      dpad_E: '→',
    } as Record<string, string | undefined>,
    buttonAria: (output: string, gestures: string | null) => (gestures ? `${output}: lo activa ${gestures}` : `${output}: sin asignar`),
    /** The legend below the map. */
    legend: {
      tube: 'Tubo:',
      level: 'Fuerza:',
      directions: '▼ sorbo · ▲ soplo',
    },
  },

  /** The panel of a controller button chosen in the drawing. */
  deviceView: {
    drawing: 'Dibujo',
    xbox: 'Mando de Xbox',
    mouthpiece: 'Boquilla',
    title: 'Asignación de botones',
    photoAlt: 'El mando de boquilla visto de frente: cuatro tubos en fila, la placa del labio debajo y el joystick al fondo.',
    free: 'libre',
    notFitted: 'no montado',
    empty: 'Elige una parte del mando para ver y cambiar lo que hace.',
    combinations: 'Combinaciones de tubos',
    noCombinations: 'Ninguna en uso',
  },

  gameControllers: {
    dualsense: {
      name: 'Mando de PS5',
      title: 'El mando de PS5 que ve el juego',
      note: null,
      outputs: {
        A: 'Cruz (✕)',
        B: 'Círculo (○)',
        X: 'Cuadrado (□)',
        Y: 'Triángulo (△)',
        left_bumper: 'L1',
        right_bumper: 'R1',
        left_trigger: 'L2',
        right_trigger: 'R2',
        left_stick: 'L3 (pulsar stick izquierdo)',
        right_stick: 'R3 (pulsar stick derecho)',
        back: 'Botón Crear',
        start: 'Botón Options',
        guide: 'Botón PS',
      },
      briefOutputs: {
        A: '✕',
        B: '○',
        X: '□',
        Y: '△',
        left_bumper: 'L1',
        right_bumper: 'R1',
        left_trigger: 'L2',
        right_trigger: 'R2',
        left_stick: 'L3',
        right_stick: 'R3',
        back: 'Crear',
        start: 'Options',
        guide: 'PS',
      },
    },
    switch: {
      name: 'Mando de Switch',
      title: 'El mando de Switch que ve el juego',
      note: 'Los botones van por posición, como los ve la consola: el de abajo es B, el que el perfil llama A.',
      outputs: {
        A: 'B',
        B: 'A',
        X: 'Y',
        Y: 'X',
        left_bumper: 'L',
        right_bumper: 'R',
        left_trigger: 'ZL',
        right_trigger: 'ZR',
        back: 'Botón −',
        start: 'Botón +',
        guide: 'Botón HOME',
      },
      briefOutputs: {
        A: 'B',
        B: 'A',
        X: 'Y',
        Y: 'X',
        left_bumper: 'L',
        right_bumper: 'R',
        left_trigger: 'ZL',
        right_trigger: 'ZR',
        back: '−',
        start: '+',
        guide: 'HOME',
      },
    },
  },

  outputDetail: {
    triggeredBy: 'Este botón lo activa:',
    noGesture: 'Ningún gesto activa este botón todavía.',
    chooseGesture: 'Elegir un gesto',
    anotherGesture: 'Añadir otro gesto',
    anotherOutput: 'Otra salida',
    anotherOutputAria: (gesture: string) => `Otra salida para «${gesture}»`,
    withOutput: (gesture: string, output: string) => `${gesture} (${output})`,
    gestureAria: (gesture: string) => `Gesto «${gesture}»`,
    tube: 'Tubo u otra entrada',
    direction: 'Sorbo o soplo',
    strength: 'Fuerza',
    which: 'Dirección o pulsador',
    sip: 'Sorbo',
    puff: 'Soplo',
    hard: 'Fuerte',
    soft: 'Suave',
    takenBy: (output: string) => `Ese gesto ya activa ${output}, y lo seguirá haciendo.`,
    takenHere: 'Ese gesto ya activa este botón.',
    combinationNote: (tubes: 2 | 3): string =>
      tubes === 3
        ? 'Mientras se usan los tres tubos a la vez, los gestos de cada tubo suelto no cuentan.'
        : 'Mientras se usan dos tubos a la vez, los gestos de cada tubo suelto no cuentan.',
    take: 'Usarlo aquí también',
    keep: 'Dejarlo como estaba',
    remove: 'Quitar',
    removeAria: (gesture: string, output: string) => `Quitar «${gesture}» de ${output}`,
    close: 'Cerrar',
    action: 'Qué hace en el juego',
    /** The same field in the panel of a part of the mouthpiece, where there is one per gesture: it says whose it is. */
    actionOf: (output: string) => `Qué hace ${output} en el juego`,
    actionPlaceholder: 'Por ejemplo, saltar',
    actionHelp: 'Opcional. Se ve en los dos dibujos, junto al nombre del botón.',
    actionNoGesture: 'Asígnale primero un gesto: el nombre se guarda con su gesto.',
    note: 'Nota',
    noteOf: (gesture: string) => `Nota de «${gesture}»`,
    noteHelp: 'Opcional. Se guarda en el perfil con este gesto; el mando no la usa.',
    empty: 'Elige un botón del mando para ver y cambiar qué lo activa.',
  },

  /** How a gesture's output behaves (the profile's «Function» column) and the parameters of each behaviour. */
  functions: {
    label: 'Comportamiento',
    labelAria: (gesture: string) => `Comportamiento de «${gesture}»`,
    /** The controller's default value used if the box is left empty. */
    controllerValue: (v: number) => `Valor del mando: ${v}`,
    outOfRange: (min: number, max: number) => `Un número entero de ${min} a ${max}.`,
    names: {
      normal: 'Normal (mientras dure el gesto)',
      toggle: 'Conmutar (un gesto enciende y otro apaga)',
      pulse: 'Pulso',
      repeat: 'Repetir (mientras dure el gesto)',
      force_off: 'Forzar apagado al mantener el gesto',
      delay_on: 'Retardo al activar',
      tap: 'Toque rápido',
      delay_off: 'Retardo al soltar',
      delayed_latch: 'Enganchar al mantener el gesto',
      greater_than: 'Por encima de un porcentaje',
      less_than: 'Por debajo de un porcentaje',
      duty: 'Ciclo de trabajo (según la presión)',
    },
    /** One sentence per behaviour, under the selector. */
    help: {
      normal: 'La salida está activa mientras dure el gesto.',
      toggle: 'Cada vez que se hace el gesto, la salida cambia entre activa y apagada.',
      pulse: 'Al hacer el gesto, la salida da el número de pulsos indicado, cada uno de la duración indicada, aunque el gesto acabe antes.',
      repeat: 'Mientras dure el gesto, la salida se enciende y se apaga el número de veces por segundo indicado, con una espera inicial.',
      force_off: 'Si el gesto se mantiene el tiempo indicado, apaga la salida a la fuerza, también si estaba conmutada.',
      delay_on: 'La salida solo se activa si el gesto dura más que el retardo; soltarlo antes anula la activación.',
      tap: 'Un gesto más breve que el tiempo indicado cuenta como toque y activa la salida un rato; uno largo no hace nada.',
      delay_off: 'La salida sigue activa el tiempo indicado después de soltar el gesto.',
      delayed_latch: 'Mantener el gesto el tiempo indicado deja la salida enganchada; otro gesto la suelta.',
      greater_than: 'La salida se activa cuando la presión pasa del porcentaje indicado y se apaga al bajar del segundo.',
      less_than: 'La salida se activa mientras la presión sea menor que el porcentaje indicado.',
      duty: 'La salida se enciende y se apaga con el periodo indicado, y cuanta más presión, más tiempo encendida.',
    },
    toggleTwice: 'Si el juego ya conmuta esta acción, activa la conmutación solo en uno de los dos sitios: con los dos, cada cambio pide dos gestos.',
    short: {
      toggle: 'Conmutar',
      pulse: 'Pulso',
      repeat: 'Repetir',
      force_off: 'Forzar apagado',
      delay_on: 'Retardo',
      tap: 'Toque',
      delay_off: 'Retardo al soltar',
      delayed_latch: 'Enganchar',
      greater_than: 'Por encima',
      less_than: 'Por debajo',
      duty: 'Ciclo',
    },
    /** The parameters of each behaviour, in order. */
    params: {
      pulse: ['Duración de cada pulso (ms)', 'Número de pulsos'],
      repeat: ['Veces por segundo', 'Espera inicial (ms)'],
      force_off: ['Tiempo que se mantiene el gesto (ms)'],
      delay_on: ['Retardo (ms)', 'Después del retardo (vacío = mientras dure el gesto, 1 = conmutar, otro valor = duración del pulso en ms)'],
      tap: ['Duración máxima del toque (ms)', 'Salida (ms; 1 = conmutar)'],
      delay_off: ['Tiempo que sigue activa (ms)'],
      delayed_latch: ['Tiempo que se mantiene el gesto (ms)'],
      greater_than: ['Se activa por encima de (%)', 'Se apaga por debajo de (%; 0 = el mismo valor)'],
      less_than: ['Se activa por debajo de (%)'],
      duty: ['Periodo (ms)'],
    } as Record<string, string[]>,
    /** The behavior guide (see `en.ts`): one entry per function, and the texts of the dialog and of the README section. */
    guide: {
      normal: {
        what: 'La salida está activa mientras dura el gesto y se apaga en cuanto acaba, como un botón que se mantiene pulsado.',
        when: 'Para casi todo: el juego ve el botón pulsado justo el tiempo que dura el gesto.',
        example: 'Apuntar con la mira mientras dura un sorbo.',
        drawing: 'En todos los casos, la salida se enciende cuando empieza el gesto y se apaga cuando acaba.',
        params: [],
      },
      toggle: {
        what: 'Cada gesto cambia la salida: el primero la enciende y el siguiente la apaga. Entre un gesto y otro, la salida se queda como está, así que no hay que mantener nada.',
        when: 'Para una acción que dura mucho rato, sin tener que mantener el gesto todo ese tiempo.',
        example: 'Agacharse con un soplo y levantarse con el siguiente.',
        drawing: 'Un gesto corto y uno largo encienden la salida, y se queda encendida. Con dos gestos cortos, el primero la enciende y el segundo la apaga.',
        params: [],
      },
      pulse: {
        what: 'Cada gesto da el número de pulsos indicado, cada uno de la duración indicada, con una pausa igual de larga entre ellos. Empiezan con el gesto y siguen aunque acabe antes; mantenerlo más rato no añade ninguno.',
        when: 'Para juegos que piden una pulsación rápida y no un botón mantenido, o una doble pulsación que cuesta hacer a tiempo.',
        example: 'Un soplo que da dos pulsos rápidos, para un doble salto.',
        drawing: 'Cada gesto, corto o largo, da un pulso de 0,1 s al empezar.',
        params: ['Cuánto dura cada pulso, y también la pausa entre dos pulsos.', 'Cuántos pulsos da cada gesto.'],
      },
      repeat: {
        what: 'Mientras dura el gesto, la salida se enciende y se apaga una y otra vez, el número de veces por segundo indicado, y se detiene al acabar el gesto. Con una espera inicial, la salida se queda primero encendida ese tiempo, como un botón mantenido, y luego empieza a repetir.',
        when: 'Para una acción que pide pulsar el botón una y otra vez.',
        example: 'Disparar una y otra vez un arma de tiro a tiro mientras dura un soplo.',
        drawing: 'El gesto corto da dos pulsos. El gesto largo da un pulso cada 0,1 s hasta que acaba.',
        params: ['El número de pulsos en cada segundo.', 'Cuánto tiempo se queda encendida la salida antes de empezar a repetir; con 0, repite desde el principio.'],
      },
      force_off: {
        what: 'Cuando el gesto se ha mantenido el tiempo indicado, la salida queda apagada mientras dure, hagan lo que hagan los otros gestos de esa salida, y se anula una conmutación que la hubiera dejado encendida. Solo actúa sobre los gestos que van antes en el perfil, y nunca enciende la salida. Su dibujo lleva una fila más, «Otros gestos», que mantiene la salida encendida todo el rato para que se vea el efecto.',
        when: 'Para asegurarse de que una acción está apagada, por ejemplo para anular una conmutación sin tener que recordar si estaba encendida.',
        example: 'Dejar de correr con un sorbo, aunque correr se hubiera conmutado con otro gesto.',
        drawing: 'Una fila más, «Otros gestos», mantiene la salida encendida todo el rato. La salida se apaga mientras dura cada gesto y vuelve a encenderse cuando acaba.',
        params: ['Cuánto tiempo hay que mantener el gesto para que la salida se apague a la fuerza; con 0, se apaga enseguida.'],
      },
      delay_on: {
        what: 'La salida solo se activa si el gesto dura más que el retardo; soltarlo antes lo anula, así que un gesto corto no hace nada. Pasado el retardo, la salida puede seguir activa mientras dure el gesto, conmutar o dar un pulso de la duración indicada.',
        when: 'Para una acción que no debe ocurrir sin querer: un gesto corto o casual no hace nada.',
        example: 'Lanzar una granada solo después de mantener un soplo un segundo.',
        drawing: 'Los gestos cortos no hacen nada. El gesto largo enciende la salida 1 s después de empezar, hasta que acaba.',
        params: [
          'Cuánto tiene que durar el gesto para que se active la salida.',
          'Qué hace la salida pasado el retardo: con 0, sigue activa mientras dure el gesto; con 1, conmuta; con otro valor, da un pulso de esa cantidad de milisegundos.',
        ],
      },
      tap: {
        what: 'Un gesto más breve que el tiempo indicado cuenta como toque: al acabar, la salida da un pulso de la duración indicada. Un gesto más largo no hace nada, así que el mismo gesto mantenido puede servir para otra cosa.',
        when: 'Para que un gesto sirva para dos cosas: un toque rápido para una, y el mismo gesto mantenido, con «Retardo al activar», para la otra.',
        example: 'Un sorbo rápido recarga, y uno largo abre el mapa.',
        drawing: 'Cada gesto corto da un pulso de 0,1 s justo al acabar. El gesto largo no da nada.',
        params: ['Lo más que puede durar un gesto para que cuente como toque.', 'Cuánto dura el pulso después del toque; con 1, conmuta la salida en su lugar.'],
      },
      delay_off: {
        what: 'La salida se enciende con el gesto y sigue encendida el tiempo indicado después de que acabe. Un gesto nuevo dentro de ese tiempo la mantiene encendida.',
        when: 'Para una acción que tiene que durar un poco más que el gesto, o para unir gestos rápidos en una sola pulsación larga.',
        example: 'Seguir corriendo un segundo después de acabar un soplo.',
        drawing: 'La salida sigue encendida 1 s más que cada gesto. Con dos gestos cortos seguidos, sigue encendida desde el primero hasta 1 s después del segundo.',
        params: ['Cuánto tiempo sigue encendida la salida después de acabar el gesto.'],
      },
      delayed_latch: {
        what: 'La salida está activa mientras dura el gesto. Si el gesto se mantiene el tiempo indicado, la salida se engancha y sigue encendida después de que acabe. El siguiente gesto la suelta: la salida se apaga cuando acaba ese gesto.',
        when: 'Para que un mismo gesto haga dos cosas: corto, funciona como un botón mantenido; largo, deja la acción encendida.',
        example: 'Un soplo corto avanza mientras dura, y uno largo sigue avanzando hasta el siguiente soplo.',
        drawing: 'Los gestos cortos funcionan como siempre. El gesto largo engancha la salida, que sigue encendida hasta el final del dibujo.',
        params: ['Cuánto tiempo hay que mantener el gesto para que la salida se enganche.'],
      },
      greater_than: {
        what: 'La salida se activa cuando el gesto pasa del porcentaje indicado y se apaga cuando vuelve a bajar. Con un segundo porcentaje más bajo, solo se apaga por debajo de ese, y así una presión que sube y baja alrededor del primero no la enciende y la apaga sin parar. En un tubo, 0 % es el umbral fuerte y 100 % el máximo; en el joystick, cuánto se empuja.',
        when: 'Para dar una segunda acción a un gesto fuerte, o al final del recorrido del joystick.',
        example: 'Correr solo cuando el joystick pasa del 90 %.',
        drawing: 'La presión sube de 0 a 100 % y vuelve a bajar. La salida está activa mientras la presión pasa del 50 %.',
        params: ['El porcentaje a partir del cual se activa la salida.', 'El porcentaje por debajo del cual se vuelve a apagar; con 0, vale el primero.'],
      },
      less_than: {
        what: 'La salida está activa mientras el gesto se queda por debajo del porcentaje indicado, y se apaga cuando lo alcanza. También está activa en reposo, sin ningún gesto. En un tubo, 0 % es el umbral fuerte y 100 % el máximo; en el joystick, cuánto se empuja.',
        when: 'Para una acción que tiene que estar activa salvo cuando el gesto es fuerte o el joystick se empuja mucho.',
        example: 'Mantener pulsada la tecla de andar mientras el joystick se empuja menos de la mitad, de modo que un empujón pequeño anda y uno grande corre.',
        drawing: 'La presión sube de 0 a 100 % y vuelve a bajar. La salida está activa en reposo, se apaga cuando la presión llega al 50 % y se vuelve a encender cuando baja de ahí.',
        params: ['El porcentaje por debajo del cual la salida está activa.'],
      },
      duty: {
        what: 'Mientras dura el gesto, la salida se enciende una vez en cada periodo y se queda encendida parte de él: cuanto más fuerte el gesto, más rato, desde 0,1 s hasta el periodo entero. Una tecla que solo puede estar encendida o apagada da así un efecto gradual, como un gatillo.',
        when: 'Para sacar un efecto gradual de un botón o una tecla que solo se enciende o se apaga.',
        example: 'Pulsar la tecla de avanzar más rato en cada periodo cuanto más fuerte es el soplo, de modo que un soplo flojo avanza despacio y uno fuerte, más deprisa.',
        drawing: 'La presión sube de 0 a 100 % y vuelve a bajar. Con un periodo de 1 s, solo caben tres periodos: la salida está encendida 0,1 s en el primero, casi todo el segundo y menos de la mitad del tercero.',
        params: ['Cuánto dura cada periodo.'],
      },
    } as Record<string, { what: string; when: string; example: string; drawing: string; params: string[] }>,
    guideTitle: 'Cómo funciona cada comportamiento',
    guideIntro: 'El comportamiento de un gesto dice qué hace su salida con el tiempo. Cada dibujo muestra un gesto arriba y lo que hace la salida debajo.',
    guideReadOnly: 'Solo explica: nada de lo que hay aquí cambia el perfil.',
    guideOpen: 'Explicar los comportamientos',
    guideList: 'Comportamientos',
    guideWhat: 'Qué hace',
    guideWhen: 'Cuándo sirve',
    guideExample: 'Ejemplo',
    guideSettings: 'Ajustes',
    guideNoSettings: 'No tiene ajustes.',
    guideDefault: (value: string, unit: string) => `Si se deja vacío, el mando usa ${value}${unit}.`,
    guideGesture: 'Gesto',
    guideOutput: 'Salida',
    guideOthers: 'Otros gestos',
    guideScenarios: {
      short: 'Gesto corto (0,2 s)',
      long: 'Gesto largo (1,5 s)',
      double: 'Dos gestos cortos',
      ramp: 'Presión de 0 a 100 % y vuelta',
    } as Record<string, string>,
    guideSeconds: (seconds: number) => `${seconds} s`,
    guideTimeline: (name: string, drawing: string) => `Dibujo de «${name}» durante 3 segundos, con el gesto arriba y la salida debajo. ${drawing}`,
    guideClose: 'Cerrar',
  },

  /** Choosing which gesture triggers a button (the reverse of the output selector). */
  gestureSelector: {
    title: (output: string) => `¿Qué gesto activa ${output}?`,
    description: 'Elige un gesto. Si ya hace otra cosa, la seguirá haciendo también.',
    free: 'Libre',
    current: (output: string) => `Ahora: ${output}`,
    alreadyTriggers: 'Ya activa este botón',
    groupsAria: 'Tubo, labio o joystick',
    cancel: 'Cancelar',
  },

  /** The rows of a profile the editor doesn't change, under the drawing. */
  fixedRows: {
    title: 'Filas que esta versión no cambia',
    help: 'Filas del perfil que aquí no se editan, como zonas del joystick, ratón, teclado o secuencias. Se conservan tal cual, y las que el mando no ejecuta dicen por qué. La hoja CSV también las edita.',
    editInSheet: 'Editar en la hoja',
    editInSheetAria: (row: number) => `Editar en la hoja: fila ${row}`,
  },

  sheet: {
    surface: {
      label: 'Cómo se ve el perfil',
      visual: 'Visual',
      sheet: 'Hoja CSV',
    },
    help: 'Todas las filas del perfil tal como las guarda el fichero CSV. Un cambio aquí cambia el mismo perfil que la vista visual, y deshacer lo devuelve (Ctrl+Z).',
    tabsLabel: 'Hojas del perfil',
    preferences: 'Preferencias',
    otherSheet: 'El mando no ejecuta esta hoja: se conserva tal cual.',
    readOnly: 'En la maqueta, la hoja solo se puede mirar.',
    rowsMoving: {
      notDone: 'No se ha hecho: las filas aún estaban cambiando. Vuelve a intentarlo.',
      confirmAgain: 'Las filas aún están cambiando: vuelve a confirmar la celda.',
      rowGone: (cell: string, text: string) =>
        text === '' ? `La fila de ${cell} ya no está.` : `La fila de ${cell} ya no está: no se ha escrito «${text}».`,
      notWritten: (cell: string, text: string) =>
        text === '' ? `No se ha vaciado ${cell}: las filas aún estaban cambiando.` : `No se ha escrito «${text}» en ${cell}: las filas aún estaban cambiando.`,
    },
    grid: {
      label: (sheet: string) => `Filas de ${sheet}`,
      help: 'Las flechas pasan de una celda a otra. Para editar una celda: Intro, F2 o «Editar celda». Intro confirma y baja; Tab confirma y pasa a la derecha; Esc deja la celda como estaba. Un número de fila selecciona su fila (con Ctrl o Mayús, más de una). Ctrl+C copia las filas seleccionadas o la celda; Ctrl+V pega desde la celda con el foco.',
      rowColumn: 'Fila',
      column: (letter: string) => `Columna ${letter}`,
      rowHeader: (row: number) => `Fila ${row}`,
      cell: (letter: string, row: number, value: string) => (value === '' ? `${letter}${row}, vacía` : `${letter}${row}: ${value}`),
      readOnlyCell: (letter: string, row: number, value: string) => `${letter}${row}: ${value}, de solo lectura`,
      fileName: 'El nombre del fichero lo pone la app: el nombre del perfil se cambia en «Datos del perfil».',
      editLabel: (letter: string, row: number) => `Editar ${letter}${row}`,
      suggestions: (letter: string) => `Sugerencias para la columna ${letter}`,
      noRows: 'Esta hoja no tiene filas.',
      selection: (count: number) => f.plural(count, { one: `${count} fila seleccionada`, other: `${count} filas seleccionadas` }),
    },
    columns: {
      output: 'Salida',
      function: 'Función',
      inputs: 'Entradas',
      notes: 'Notas',
      action: 'Acción',
    },
    toolbar: {
      label: 'Celda y filas',
      editCell: 'Editar celda',
      insertRow: 'Insertar fila',
      deleteRows: 'Borrar filas',
      moveUp: 'Subir',
      moveDown: 'Bajar',
    },
    marks: {
      notRun: (why: string) => `El mando no ejecuta esta fila: ${why}`,
      legendNotRun: 'Filas que el mando no ejecuta',
      live: 'Se está enviando ahora',
      notRunWord: 'el mando no lo ejecuta',
      finding: (severity: string, what: string, why: string) => `${severity}. ${what} ${why}`,
    },
  },

  modeSettings: {
    title: 'Solo en este modo',
    help: 'Ajustes que cambian cuando este modo está activo. Los demás modos usan el valor del perfil.',
    elsewhere: (value: string) => `en el resto del perfil: ${value}`,
    remove: 'Quitar',
    inModeAria: (setting: string, mode: number) => `${setting} en el modo ${mode}`,
    removeAria: (setting: string, mode: number) => `Quitar «${setting}» del modo ${mode}`,
    add: 'Añadir ajuste',
    addAria: (mode: number) => `Añadir ajuste solo para el modo ${mode}`,
    setting: 'Ajuste',
    confirmAdd: 'Añadir',
    settingAria: (mode: number) => `Ajuste para el modo ${mode}`,
    confirmAddAria: (mode: number) => `Añadir al modo ${mode}`,
    cancel: 'Cancelar',
    written: (text: string) => `En el fichero pone «${text}».`,
    zeroUsesShared: 'Con 0, el modo toma el valor común a sorbo y soplo.',
  },

  /** The button with what a gesture does, in the panel of a mouthpiece part. */
  gestureOutput: {
    /**
     * What screen readers announce after what is seen in a cell («LB (cambiar de arma)»):
     * the output's long name if the visible one is short, and what the button does.
     */
    wideCell: (long: string | null, gesture: string) =>
      long ? `— ${long}. Cambiar lo que hace «${gesture}»` : `— Cambiar lo que hace «${gesture}»`,
  },

  /** The pressure bars and the live sticks. */
  live: {
    /** The tube with the short name, for where the context already says «tubo» (the map legend and its labels): «Izquierdo», «Central»… */
    tube: (n: number) => ['Izquierdo', 'Central', 'Derecho', 'Lateral'][n - 1] ?? '',
    /** The name of a bar's tube, without the word «tubo»: «Izquierda (PS1)». */
    barName: (n: number) => ['Izquierda', 'Central', 'Derecha', 'Lateral'][n - 1] ?? '',
    /** A tube's board sensor, after its name: «(PS1)». */
    board: (n: number) => `(PS${n})`,
    /** The full name of a tube with its sensor, for the screen reader: «Tubo izquierdo (PS1)». */
    sensorTube: (n: number, tube: string) => `${tube} (PS${n})`,
    sipScale: 'sorbo −100 %',
    puffScale: 'soplo +100 %',
    soft: 'suave',
    hard: 'fuerte',
    notMounted: 'No montado en este mando',
    noSignal: 'Sin señal: no hay mando conectado.',
    joystick: 'Analógico izquierdo',
    rightStick: 'Analógico derecho',
  },

  outputSelector: {
    title: (input: string) => `¿Qué hace «${input}»?`,
    addTitle: (input: string) => `¿Qué más hace «${input}»?`,
    description: 'Elige el tipo de salida y después la salida. No hace falta escribir nada.',
    categoriesAria: 'Tipo de salida',
    outputsAria: 'Salida',
    categories: {
      buttons: 'Botones',
      triggers: 'Gatillos',
      leftStick: 'Stick izquierdo',
      rightStick: 'Stick derecho',
      dpad: 'Cruceta',
      mode: 'Modo',
    },
    nothing: 'Nada',
    remove: 'No hacer nada',
    removeHelp: 'Este gesto no hará nada en el perfil.',
    current: 'Ahora',
    inGame: (action: string) => `En el juego: ${action}`,
    cancel: 'Cancelar',
  },

  sensitivity: {
    live: 'Presión en vivo',
    sameInAllModes: 'La misma en todos los modos.',
    exceptInModes: 'La misma en todos los modos, salvo lo que un modo cambie en «Solo en este modo».',
    sip: 'Sorbo',
    puff: 'Soplo',
    levels: {
      soft: 'Suave',
      hard: 'Fuerte',
      maximum: 'Máximo',
    },
    // The name of a threshold's slider: it contains what is seen in its row («Sorbo suave»).
    controlAria: (column: string, level: string) => `umbral del ${column.toLowerCase()} ${level.toLowerCase()}`,
    lower: (what: string) => `Bajar ${what}`,
    raise: (what: string) => `Subir ${what}`,
    // The name of the field for typing the value: it contains what is seen in its row («Sorbo suave»).
    valueAria: (what: string) => `${what}: valor`,
    /**
     * The Editor's sensitivity block. Sensitivity is per game: each value comes from this game,
     * from the controller (`prefs.csv`) or from the factory, and the controller's sensitivity is edited in the same place.
     */
    block: {
      // Link of the joystick's four gains: moving one makes the linked ones take the same value.
      // Lights, sound and outputs: the settings that depend on board parts.
      lip: 'Labio',
      lightsAndSound: 'Luces y sonido',
      // Settings the board cannot honour (without the part): shown switched off with their reason. Today none.
      missingPart: {} as Record<string, string | undefined>,
      link: 'Enlazar el recorrido por dirección',
      links: { none: 'Ninguna', horizontal: 'Izquierda y derecha', vertical: 'Arriba y abajo', all: 'Las cuatro' },
      options: {
        mouse_response_curve: ['Lineal', 'Mixta', 'Progresiva'],
        joystick_dead_zone_shape: ['Cuadrada', 'Redonda'],
        enable_swap_inputs: ['Apagado', 'Encendido'],
        digital_out_1: ['Apagada', 'Encendida'],
        digital_out_2: ['Apagada', 'Encendida'],
      } as Record<string, string[] | undefined>,
      title: 'Sensibilidad',
      controllerTitle: 'Sensibilidad del mando',
      controllerHelp:
        'Es el valor que usan todos los juegos que no definen el suyo. Los valores que ya tiene fijados cada juego no cambian. Se guarda en el mando, no en el perfil: el perfil exportado no lo lleva.',
      // Where each value comes from, in text (colour is not enough).
      origin: { game: FROM_THIS_GAME, controller: FROM_CONTROLLER, factory: FACTORY },
      shared: 'Común a sorbo y soplo',
      // What «Común a sorbo y soplo» means (a 0 in sip or puff): said once, with the block's help. It is not the
      // controller's value: it is the value that sip and puff share.
      sharedHelp: '«Común a sorbo y soplo»: sorbo y soplo comparten este valor hasta que se cambia el de uno de los dos.',
      reset: 'Restablecer',
      useFactory: 'Volver a fábrica',
      resetAria: (what: string) => `Restablecer ${f.lowercase(what)}`,
      useFactoryAria: (what: string) => `Volver a fábrica ${f.lowercase(what)}`,
      // The controller does not store its sensitivity yet (there is no `prefs.csv`): the factory values are shown.
      controllerAtFactory: 'El mando aún no tiene valores guardados: se enseñan los de fábrica hasta que se cambie alguno.',
      // With no controller connected it is not known what it stores: the factory values are shown, and whatever is changed waits for a controller.
      controllerNotConnected:
        'Sin mando conectado no se conocen sus valores: se enseñan los de fábrica hasta que se conecte. Lo que se cambie aquí se queda en la app y solo se guarda en el mando al guardar con el mando conectado.',
      // In the controller scope: this game has its own, so it does not use the one being edited.
      overridden: (value: string) => `Este juego usa el suyo (${value}), no el del mando.`,
      inMode: (mode: number, value: string) => `En el modo ${mode} vale ${value}.`,
      // What the controller cannot honour (`PrefView.problem`): a profile row that is not valid, or a threshold chain
      // that does not fit (which value clashes with which and where each comes from). The mark, short; the text, the core's.
      cannotBeUsed: 'No se cumple',
      problem: (text: string) => `${text}.`,
      problemsWithoutRowTitle: 'Lo que el mando no puede cumplir de esta sensibilidad',
      // «Restablecer» on a row that does not meet what it should but for which this game has no row: the clash comes
      // from the controller's values or other settings, and the button cannot fix it. It says what happened and where it is fixed.
      noRowToRemove: (what: string) =>
        `Este juego no tiene ninguna fila de «${what}» que quitar, así que no ha cambiado nada. Se arregla cambiando alguno de los valores que chocan: aquí (queda como valor de este juego) o en «${FROM_CONTROLLER}».`,
      // The same without having to press anything: the core says the problem is not a row's (`problem_is_row_level`) and the value is not
      // this game's, so there is no button and it says where it is fixed.
      noGameRow: (what: string) =>
        `Este juego no tiene ninguna fila de «${what}» que quitar. Se arregla cambiando alguno de los valores que chocan: aquí (queda como valor de este juego) o en «${FROM_CONTROLLER}».`,
    },
    // The one name of each preference (see `en.ts`): the one seen in Advanced.
    prefs: {
      sip_puff_threshold_soft: { name: 'Umbral suave (sorbo y soplo)' },
      sip_puff_threshold: { name: 'Umbral fuerte (sorbo y soplo)' },
      sip_puff_maximum: { name: 'Máximo (sorbo y soplo)' },
      sip_threshold_soft: { name: 'Umbral suave del sorbo' },
      sip_threshold: { name: 'Umbral fuerte del sorbo' },
      sip_maximum: { name: 'Máximo del sorbo' },
      puff_threshold_soft: { name: 'Umbral suave del soplo' },
      puff_threshold: { name: 'Umbral fuerte del soplo' },
      puff_maximum: { name: 'Máximo del soplo' },
      sip_puff_delay_soft: {
        name: 'Espera del gesto suave',
        help: 'Lo que dura un gesto suave antes de contar. Más largo evita gestos sin querer.',
      },
      joystick_deflection_minimum: {
        name: 'Recorrido mínimo del joystick',
        help: 'Lo que hay que moverlo para que cuente. Más alto evita movimientos sin querer.',
      },
      joystick_deflection_maximum: {
        name: 'Recorrido del joystick',
        help: 'Lo que hay que moverlo para llegar al tope. Más bajo, más sensible.',
      },
      deflection_multiplier_up: {
        name: 'Ganancia hacia arriba',
        help: 'Multiplica el recorrido del joystick hacia arriba. 100 es el valor neutro.',
      },
      deflection_multiplier_down: {
        name: 'Ganancia hacia abajo',
        help: 'Multiplica el recorrido del joystick hacia abajo. 100 es el valor neutro.',
      },
      deflection_multiplier_left: {
        name: 'Ganancia hacia la izquierda',
        help: 'Multiplica el recorrido del joystick hacia la izquierda. 100 es el valor neutro.',
      },
      deflection_multiplier_right: {
        name: 'Ganancia hacia la derecha',
        help: 'Multiplica el recorrido del joystick hacia la derecha. 100 es el valor neutro.',
      },
      joystick_D_Pad_inner: {
        name: 'Anillo interior de la cruceta',
        help: 'Hasta dónde se mueve el joystick sin pulsar la cruceta. Más bajo, más sensible.',
      },
      joystick_D_Pad_outer: {
        name: 'Anillo exterior de la cruceta',
        help: 'Desde dónde se pulsa la cruceta con fuerza. Más bajo, más sensible.',
      },
      mouse_speed: {
        name: 'Velocidad del ratón',
        help: 'Lo rápido que se mueve el puntero con el joystick. 100 es el valor neutro.',
      },
      mouse_response_curve: {
        name: 'Curva del ratón',
        help: 'Cómo crece la velocidad del puntero con el recorrido del joystick.',
      },
      brightness: {
        name: 'Brillo de los LED',
        help: 'Lo fuerte que lucen los LED del mando. En 0 quedan apagados; un aviso nunca baja del 10 %.',
      },
      volume: {
        name: 'Volumen del zumbador',
        help: 'Lo fuerte que suenan los pitidos del zumbador. En 0 no suena.',
      },
      digital_out_1: {
        name: 'Salida digital 1',
        help: 'Cierra el contacto del jack OUT 1 mientras el mando está en marcha.',
      },
      digital_out_2: {
        name: 'Salida digital 2',
        help: 'Cierra el contacto del jack OUT 2 mientras el mando está en marcha.',
      },
      lip_position_minimum: {
        name: 'Labio: recorrido mínimo',
        help: 'Cuánto tiene que moverse la pieza del labio para que cuente. Subirlo evita que se active al apoyar el labio en reposo. Hace falta el sensor de labio.',
      },
      enable_swap_inputs: {
        name: 'Cambiar el labio por otra entrada',
        help:
          'Con el tubo lateral, un gesto largo en el sentido contrario al del cambio de perfil activa el cambio: la siguiente entrada de la boquilla o del joystick que se active se intercambia con el labio. El mismo gesto lo deshace. Hace falta el sensor de labio.',
      },
      lip_position_maximum: {
        name: 'Labio: recorrido máximo',
        help: 'Cuánto se mueve la pieza del labio para dar la señal completa. Bajarlo ayuda si cuesta llegar a fondo. Debe quedar al menos 5 puntos por encima del mínimo.',
      },
      joystick_dead_zone_shape: {
        name: 'Forma de la zona muerta',
        help: 'La redonda se nota igual en cualquier sentido; la cuadrada, eje a eje.',
      },
    },
    units: {
      percent: ' %',
      milliseconds: ' ms',
    } as Record<string, string | undefined>,
    // What is wrong with a preference (`PrefProblem`): the same sentences the core used to write.
    problems: {
      origins: { game: 'de este juego', controller: 'del mando', factory: 'de fábrica' },
      value: (label: string, value: number, origin: string) => `«${label}» (${value} %, ${origin})`,
      invalidRow: (text: string, min: number, max: number) =>
        `la fila de este perfil dice «${text}», que no vale (tiene que ser un número entero de ${min} a ${max}): el mando la ignora`,
      softBelowMinimum: (who: string, minimum: number) =>
        `${who} tiene que valer ${minimum} % o más (la suelta es la mitad del suave y necesita un punto de margen)`,
      notBelow: (lower: string, greater: string, gap: number) =>
        `${lower} tiene que quedar por debajo de ${greater} (al menos ${gap} ${isOne(gap) ? 'punto' : 'puntos'} de diferencia)`,
      over100: (who: string) => `${who} no puede pasar de 100 %`,
      chain: (detail: string) => `${detail}; con eso el mando descarta los umbrales de esta sensibilidad y usa los de fábrica`,
    },
  },

  advanced: {
    title: 'Avanzado',
    outputJack: 'Minijack',
    /** The title when a profile is open: it says whose settings they are. */
    titleFor: (name: string) => `Ajustes avanzados de «${name}»`,
    // With no open profile there are no advanced settings to see: the screen says so and leads to «Juegos».
    noProfileTitle: NO_PROFILE_TITLE,
    noProfile: NO_PROFILE_HINT,
    noProfileNote: 'Cada juego tiene los suyos y se guardan dentro de su perfil, así que primero hay que elegir uno.',
    goToGames: 'Ir a Juegos',
    loading: 'Cargando los ajustes avanzados…',
    loadError: 'No se han podido cargar los ajustes avanzados',
    retry: 'Reintentar',
    noController:
      'Sin el mando conectado se ven y se cambian igual, y «Guardar» ofrece dejarlos en el PC, en el perfil. Con el mando conectado, «Guardar» los deja fijos en él.',
    warningsTitle: 'Umbrales fuera de orden',
    warningsText: 'No se podrán guardar hasta que estén en orden: suelta, suave, fuerte y máximo, cada uno al menos un punto por encima del anterior.',
    problemsTitle: (n: number) => (isOne(n) ? '1 ajuste de este perfil no vale' : `${n} ajustes de este perfil no valen`),
    problemsText:
      'No valen, así que ni un mando que lea estos ajustes los aplicaría: usaría en su lugar el de la sensibilidad o el de fábrica. Restablecerlos los quita del perfil.',
    // The controller we have today reads none of these settings (`ParamView.controller_applies`): they are stored in the profile
    // but the v1 firmware keeps using the sensitivity (this game's or, if it defines none, the controller's) or the factory ones.
    notAppliedTitle: 'El mando conectado todavía no aplica estos ajustes',
    notApplied:
      'Se guardan en el perfil, pero el mando que hay hoy no los lee: sigue usando la sensibilidad (la de este juego o, si no la define, la del mando) o los valores de fábrica. Aquí se ve el valor del perfil y, en los ajustes que se cambian en este juego, el que usa el mando.',
    notAppliedRow: (value: string, origin: string) => `El mando todavía no lo aplica: usa ${value} (${origin.toLowerCase()}).`,
    problem: (name: string, reason: string) => `${name}: ${reason}`,
    notValid: 'No vale',
    fullName: (label: string, direction: Direction | null, sensor: number | null) =>
      sensor === null
        ? label
        : direction === null
          ? `${label} del ${tubeOf(sensor)}`
          : `${label} del ${DIRECTION[direction] ?? direction} del ${tubeOf(sensor)}`,
    fieldAria: (name: string) => `${name}: valor`,
    group: {
      fromThisGame: (n: number) => (n === 0 ? 'Todo de fábrica' : isOne(n) ? '1 valor de este juego' : `${n} valores de este juego`),
      unsaved: 'Sin guardar',
      reset: 'Restablecer este grupo',
      resetAria: (group: string) => `Restablecer este grupo: ${group}`,
      /** The tube's board sensor, after the group title (which is the tube name and is given by the core): «Tubo izquierdo (PS1)». */
      tube: (n: number) => `(PS${n})`,
    },
    sections: {
      general: 'Del tubo',
      puff: 'Soplo',
      sip: 'Sorbo',
    },
    // The keys are the core's (`own`, `general`, `factory`); what is seen follows the glossary. «general» is given by the core for
    // everything that comes from the sensitivity: the profile's row or, if there is none, `prefs.csv`. It cannot be called «Del mando» (sometimes it is
    // this game's) nor «De este juego» (sometimes it is the controller's): it is called for what it is.
    origin: {
      own: FROM_THIS_GAME,
      general: 'De la sensibilidad',
      factory: FACTORY,
    },
    unsavedField: 'Sin guardar',
    reset: 'Restablecer',
    resetAria: (name: string) => `Restablecer ${name}`,
    resetAll: 'Restablecer todo',
    kpa: (value: string) => `≈ ${value} kPa`,
    yes: 'Sí',
    no: 'No',
    preset: {
      button: 'Tubo izquierdo como gatillo proporcional',
      text:
        'Es un preajuste: pone el tubo izquierdo como gatillo proporcional (suelta 3, suave 6, fuerte 12 y máximo 60 %), en soplo y sorbo. De fábrica el mando usa 8/40/70 en los cuatro tubos.',
    },
  },

  params: {
    max_pressure: { label: 'Presión máxima', description: 'Presión que se toma como el 100 %' },
    gesture_margin: { label: 'Margen del gesto', description: 'Evita que el gesto parpadee al soltar' },
    release_threshold: { label: 'Umbral de suelta', description: 'Por debajo se sueltan las entradas' },
    soft_threshold: { label: 'Umbral suave', description: 'Desde aquí se activa la entrada suave' },
    hard_threshold: { label: 'Umbral fuerte', description: 'Desde aquí se activa la entrada fuerte' },
    maximum: { label: 'Máximo', description: 'Aquí llega al tope la salida proporcional' },
    soft_delay: { label: 'Retardo del suave', description: 'Espera antes de activar la entrada suave' },
    useful_travel: { label: 'Recorrido útil', description: 'Qué parte del recorrido del joystick se usa desde el centro hasta el tope' },
    dead_zone: { label: 'Zona muerta', description: 'Parte central del recorrido que no mueve el eje' },
    curve: { label: 'Curva', description: 'Forma de la curva (1 = recta)' },
    invert_x: { label: 'Invertir el eje X', description: 'Invierte el eje X (izquierda ↔ derecha)' },
    invert_y: { label: 'Invertir el eje Y', description: 'Invierte el eje Y (arriba ↔ abajo)' },
    startup_samples: { label: 'Muestras de arranque', description: 'Muestras con las que se calcula el cero al arrancar' },
    max_zero_distance: { label: 'Distancia máxima al cero guardado', description: 'Un cero nuevo más lejos que esto del guardado se rechaza' },
    flat_band: { label: 'Banda de lectura plana', description: 'Cuánto puede moverse la lectura para considerarla plana' },
    flat_time: { label: 'Tiempo de lectura plana', description: 'Tiempo de lectura plana antes de volver a calcular el cero' },
    max_rezero_step: { label: 'Salto máximo de re-cero', description: 'Lo más que puede cambiar el cero en un re-cero' },
  },
  paramUnits: {
    counts: 'cuentas',
    samples: 'muestras',
  },
  groups: {
    sensor: (n: number) => f.uppercase(tubeOf(n).charAt(0)) + tubeOf(n).slice(1),
    joystick: 'Joystick',
    auto_zero: 'Autocero',
  },
  modeStates: {
    not_usb: (channel: string) =>
      `${channel === '' ? 'No tiene canal' : `Su canal es «${channel}», no usb ni both`}: el mando entra en este modo cuando una fila cambia de modo, pero no ejecuta ninguna de sus filas, tampoco la que cambia de modo. Para salir, cambia de ranura o desenchufa el mando.`,
    ignored: (max: number) => `El mando solo carga ${max} modos: a este no llega nunca.`,
    misread:
      'Desde aquí el mando numera los modos de otra forma: lo que se ve no es lo que ejecuta. Hasta corregirlo no se puede guardar el perfil, y el error dice qué celda revisar.',
  },
  rowReasons: {
    unsupported_setting: 'ajuste del perfil no admitido en esta versión',
    invalid_setting_value: (min: number, max: number) => `valor no válido: el mando admite un número entero de ${min} a ${max}`,
    unsupported_sequence: 'secuencia de entradas no admitida en esta versión',
    unsupported_input: 'entrada no admitida en esta versión',
    unsupported_function: 'función no admitida en esta versión',
    unsupported_output: 'salida no admitida en esta versión',
    playstation_output: (xbox: string) => `salida de PlayStation; en este mando equivale a «${xbox}»`,
    sensor_not_fitted: (sensor: number) => `sensor ${sensor} no montado`,
    lip_not_fitted: 'labio no montado',
    joystick_not_fitted: 'joystick no montado',
    in_jack_not_fitted: 'esta placa no tiene jack IN',
    mode_not_usb: 'este modo no es de USB: el mando no ejecuta sus filas',
    mode_ignored: (max: number) => `el mando solo carga ${max} modos: este no lo ejecuta`,
    mode_misread: 'el mando numera los modos de otra forma desde aquí: hasta corregirlo no se puede guardar el perfil',
    mode_ends_early: (row: number) => `el mando acaba este modo en la fila ${row}: no lee esta fila como parte de él`,
    too_many_rows: (max: number) => `el mando carga como mucho ${max} filas por modo: esta pasa del límite`,
    row_too_long: (max: number) => `la fila pasa de ${max} bytes: el mando no la lee`,
  },
  advancedReasons: {
    unknown_setting: 'esta versión de la app no conoce este ajuste: se deja como está',
    repeated_key: 'esta clave aparece más de una vez: vale la última fila',
    looks_like_fraction: (value: string, percentage: string) => `parece una fracción (${value}) y no un porcentaje (${percentage})`,
    value_edge_space: (name: string, space: string, atStart: boolean) =>
      `el valor de «${name}» lleva ${space} ${atStart ? 'al principio' : 'al final'}, que el mando no quita y por eso no lo lee como un número; bórralo`,
    ambiguous_thousands: (text: string, name: string, digits: string) =>
      `«${text}» es ambiguo en «${name}»: no se sabe si son mil o uno con tres decimales; escríbelo sin separadores (${digits})`,
    not_a_number: (text: string, name: string) => `«${text}» no es un número (en «${name}»)`,
    not_finite: (name: string) => `«${name}» tiene que ser un número`,
    out_of_range: (value: string, name: string, min: string, max: string) => `${value} no vale para «${name}»: tiene que estar entre ${min} y ${max}`,
    not_integer: (name: string) => `«${name}» tiene que ser un número entero`,
    not_zero_or_one: (name: string) => `«${name}» tiene que ser 0 o 1`,
    repeated_rows: (times: number) => `la clave aparecía ${times} ${isOne(times) ? 'vez' : 'veces'}: se queda solo la última fila`,
    name_had_spaces: 'el nombre llevaba espacios de más',
    name_saved_as: (name: string, key: string) => `el nombre «${name}» se guarda como ${key}`,
    value_had_spaces: 'el valor llevaba espacios de más',
    value_saved_as: (value: string, saved: string) => `el valor «${value}» se guarda como ${saved}`,
    edge_space_not_sent: (field: string, space: string, atStart: boolean) =>
      `${field} llevaba ${space} ${atStart ? 'al principio' : 'al final'}, que el mando no quitaría, pero no le llega: se manda y se guarda sin él`,
    sent_as: (field: string, text: string) => `${field} se manda y se guarda como «${text}»`,
    fields: { name: 'el nombre', value: 'el valor' },
    space: (code: number) =>
      code === 0xa0 ? 'un espacio de no separación (U+00A0)' : `un carácter de espacio en blanco (U+${code.toString(16).toUpperCase().padStart(4, '0')})`,
    withUnit: (value: string, unit: string) => (unit === '' ? value : `${value} ${unit}`),
  },
  problems: {
    filename_missing: 'Falta el nombre del fichero en la celda A2 de la primera hoja.',
    filename_unsafe: 'El nombre del fichero de la celda A2 no vale: tiene que acabar en .csv y no puede llevar espacios ni los signos / \\ : * ? " < > |.',
    filename_reserved: 'El nombre del fichero de la celda A2 está reservado por Windows (CON, NUL, COM1…): hay que elegir otro.',
    filename_too_long: 'El nombre del fichero de la celda A2 pasa de 31 caracteres, que es lo más que admite el mando.',
    filename_is_prefs: 'prefs.csv es el fichero de los valores del mando (su sensibilidad): un perfil no puede llamarse así.',
    filename_is_default: 'default.csv es la configuración de reserva del QuadStick: mejor dar otro nombre al perfil.',
    too_many_modes: 'El perfil tiene más de 16 modos: a partir de este, no se ejecutan nunca.',
    too_many_rows: 'Este modo tiene más de 128 filas: a partir de esta, el mando no las lee.',
    channel_inexact: 'El canal del modo (celda C) no es exactamente usb, bluetooth, both ni none.',
    channel_both_needs_newer_firmware: 'El canal «both» solo funciona con un QuadStick de versión más reciente.',
    mouse_keyboard_usb_only: 'En un QuadStick, el ratón y el teclado solo funcionan por el canal USB: en este modo no harían nada.',
    setting_has_no_effect: 'El QuadStick guarda este ajuste, pero no hace nada con él.',
    value_meaning_changed: 'Este valor no significa lo mismo en las versiones antiguas del QuadStick que en las nuevas.',
    boot_usb_hides_drive: 'Con este modo USB al arrancar, el QuadStick deja de aparecer como unidad de disco.',
    mode_usb_hides_drive: 'Mientras este modo esté activo, el QuadStick deja de aparecer como unidad de disco.',
    row_without_output: 'Esta fila no tiene salida en la columna A: no hace nada.',
    legacy_output_name: 'Esta salida usa un nombre antiguo del QuadStick: su firmware aún lo admite, aunque no está en la lista del programa oficial.',
    unknown_output: 'Esta salida (columna A) no es ninguna de las que conoce el QuadStick.',
    reset_quadstick_bootloader: 'Esta salida reinicia el QuadStick y, si se mantiene apretado el pulsador, lo deja en modo de actualización.',
    legacy_input_name: 'Esta entrada usa un nombre antiguo del QuadStick: su firmware aún lo admite, aunque no está en la lista del programa oficial.',
    unknown_input: 'Esta entrada no es ninguna de las que conoce el QuadStick: hay que corregirla o dejarla en blanco.',
    empty_function: 'La función de la columna B está vacía: se toma como «normal».',
    inexact_function: 'La función de la columna B no es exactamente ninguna de las que conoce el QuadStick.',
    extra_function_numbers: 'La función de la columna B lleva más números de los que usa: los que sobran no cuentan.',
    function_number_not_integer: 'Un número de la función de la columna B no es un número entero.',
    function_number_negative: 'Un número de la función de la columna B es negativo, y la función no los admite.',
    function_number_too_large: 'El primer número de la función de la columna B pasa de 16383, que es lo más que cabe.',
    function_number_out_of_range: 'Un número de la función de la columna B se sale del rango que se sabe que funciona.',
    mode_setting_in_wrong_column: 'Este ajuste del modo lleva el valor en la columna B, y tiene que ir en la C.',
    mode_setting_without_value: 'Este ajuste del modo no tiene valor en la columna C.',
    mode_setting_not_integer: 'El valor de este ajuste del modo tiene que ser un número entero.',
    setting_too_large: 'El valor de este ajuste es un número demasiado grande para el mando.',
    unknown_setting: 'Este ajuste no es ninguno de los que conoce el QuadStick.',
    setting_in_wrong_column: 'En las preferencias el valor va en la columna B, y este está en la C.',
    setting_without_value: 'Este ajuste no tiene valor en la columna B.',
    setting_not_integer: 'El valor de este ajuste tiene que ser un número entero.',
    setting_out_of_range: 'El valor se sale del rango que admite el programa oficial del QuadStick.',
    toggle_not_zero_or_one: 'Este ajuste es de sí o no: su valor tiene que ser 0 o 1.',
    newer_choice: 'Este valor es más nuevo que los que conoce esta app: puede que el mando no lo entienda.',
    unknown_choice: 'Este valor no es ninguna de las opciones del ajuste.',
    paired_settings_too_close: 'Este valor tiene que quedar por encima del ajuste con el que va emparejado (por ejemplo, el umbral fuerte por encima del suave), con algo de margen.',
    thresholds_too_close: 'Los umbrales de sorbo o de soplo tienen que estar separados al menos 2 puntos: el suave por debajo del fuerte, y el fuerte por debajo del máximo.',
    no_device_sheet: 'No hay ninguna hoja del QuadStick: el fichero tiene que empezar por una hoja «Profile Name», «Preferences» o «Infrared».',
    rows_before_first_sheet: 'Las filas que hay antes de la primera hoja no se leen: se pueden quitar o mover.',
    inexact_sheet_keyword: 'La palabra que abre esta hoja en la columna A no es exactamente la que espera el QuadStick, que se saltaría la hoja entera.',
    row_after_mode_end: 'Esta fila está después de la línea en blanco que cierra el modo, así que no se lee: hay que subirla por encima de esa línea.',
    cell_line_break: 'Una celda tiene un salto de línea, que el mando leería como otra fila: el texto tiene que ir en una sola línea.',
    row_too_long_for_device: 'Esta fila pasa de 1023 bytes, lo más que lee el mando de una vez: hay que acortarla.',
    cell_too_long: 'Esta celda pasa de 63 caracteres y el mando solo lee los primeros: hay que acortarla.',
    unsupported_character: 'Esta celda tiene un carácter que el mando no lee, y deja de leer ahí: mejor usar solo letras sin acento, cifras y signos sencillos.',
    row_too_long: (row: number, max: number, length: number) =>
      `La fila ${row} pasa de ${max} bytes (${length}), lo más que lee el mando de una vez, y con ella el mando no usa este perfil y pone el de fábrica: acorta esa fila en el fichero del perfil (por ejemplo, la nota de la columna K).`,
    device_prefs_sheet_only: (row: number, cellText: string, seenAs: SeenAs) =>
      `El mando lee como preferencias la hoja de la fila ${row} (celda A${row}: «${cellText}»), ${SEEN_AS[seenAs] ?? seenAs}: aplica sus valores aunque no se vean en la sensibilidad de este juego. Si es la hoja de preferencias, pon «Preferences» en la celda A${row} del fichero del perfil; si no, cambia lo que dice para que no empiece por «Preferences».`,
    app_prefs_sheet_only: (row: number, cellText: string) =>
      `El mando no lee como preferencias la hoja de la fila ${row} (celda A${row}: «${cellText}»): sus valores se ven en la sensibilidad de este juego, pero el mando no los aplica. Solo la reconoce si la celda dice exactamente «Preferences», con esa mayúscula: corrígelo en el fichero del perfil.`,
    prefs_sheet_ends_early: (row: number, start: number, cellText: string, opens: OpenedSheet | null) =>
      `El mando acaba la hoja de preferencias de la fila ${start} en la fila ${row}, ${opens === null ? 'que lee como una línea en blanco' : `donde lee la celda A${row} («${cellText}») como el principio de ${SHEET[opens] ?? opens}`}: los valores de debajo no los aplica como se ven en la sensibilidad de este juego. Cambia lo que dice la celda A${row} en el fichero del perfil.`,
    mode1_channel: (row: number, channel: string) =>
      `El canal del modo 1 (celda C${row}) ${channel === '' ? 'está vacío' : `es «${channel}»`}, y el mando solo ejecuta el modo 1 por usb o both: con otro canal no usa este perfil y pone el de fábrica. Pon «usb» en esa celda del fichero del perfil.`,
    mode1_earlier_sheet: (row: number, cellText: string, seenRow: number) =>
      `El mando ejecuta como modo 1 la hoja de la fila ${row} (celda A${row}: «${cellText}»), y aquí el modo 1 se ve en la fila ${seenRow}: lo que se ve no es lo que ejecuta el mando. Cambia lo que dice la celda A${row} en el fichero del perfil, o quita esa hoja.`,
    mode1_read_as_other_sheet: (row: number, cellText: string, opens: OpenedSheet, otherRow: number | null) =>
      `El mando no lee la fila ${row} como el modo 1: lee la celda A${row} («${cellText}») como el principio de ${SHEET[opens] ?? opens}, no de un modo, y ${consequence(otherRow)}. Cambia esa celda en el fichero del perfil para que empiece por «Profile» (por ejemplo, «Profile Name»).`,
    mode1_misread: (row: number, otherRow: number | null) =>
      `El mando no lee la hoja del modo 1 en la fila ${row}, donde la ve la app: una fila anterior le hace leer el fichero de otra forma (por ejemplo, otra hoja sin la línea en blanco que la cierra), y ${consequence(otherRow)}. Revisa las filas de antes en el fichero del perfil.`,
    mode1_unrecognized: (row: number, cellText: string, otherRow: number | null) =>
      `El mando no reconoce la hoja del modo 1: la celda A${row} dice «${cellText}» y tiene que empezar exactamente por «Profile», con esa mayúscula (por ejemplo, «Profile Name»). Así, ${consequence(otherRow)}: corrígelo en el fichero del perfil.`,
    mode1_ends_early: (row: number, cellText: string, opens: OpenedSheet | null) =>
      opens === null
        ? `El mando acaba el modo 1 en la fila ${row}, que lee como una línea en blanco: esa fila y las de debajo no las ejecuta, aunque aquí se vean en el modo 1. Cambia lo que dice la celda A${row} en el fichero del perfil.`
        : `El mando acaba el modo 1 en la fila ${row}: lee la celda A${row} («${cellText}») como el principio de ${SHEET[opens] ?? opens}, así que esa fila y las de debajo no las ejecuta, aunque aquí se vean en el modo 1. Cambia lo que dice la celda A${row} en el fichero del perfil.`,
    mode_numbering: (row: number, appMode: number | null, controllerMode: number | null) =>
      appMode !== null
        ? `El mando no lee la fila ${row} como el principio del modo ${appMode}, que es donde se ve aquí: la celda A${row} tiene que empezar exactamente por «Profile», con esa mayúscula (por ejemplo, «Profile Name»), y las filas de encima no deben hacerle leerla de otra forma. Así, ${DIFFERENT_MODE}: corrígelo en el fichero del perfil.`
        : controllerMode !== null
          ? `El mando lee la hoja de la fila ${row} como el modo ${controllerMode}, y aquí no es un modo, así que ${DIFFERENT_MODE}. Cambia lo que dice la celda A${row} en el fichero del perfil para que no empiece por «Profile».`
          : `El mando numera los modos de otra forma desde la fila ${row}, así que ${DIFFERENT_MODE}. Revisa la celda A${row} y las palabras que abren las hojas de encima en el fichero del perfil.`,
    prefs_csv_unusable: (reason: string) => `El mando no usaría el prefs.csv que se mandaría como se ve aquí: ${reason}.`,
    advanced_row: (key: string, reason: string) => `${key}: ${reason}`,
    own_sensitivity: (count: number) =>
      `Este perfil trae su propia sensibilidad (${count} ${isOne(count) ? 'preferencia' : 'preferencias'}): se usa para este juego en lugar de la del mando.`,
    helper_tab_skipped: (tab: string) =>
      `La pestaña «${tab}» es de ayuda (Inputs, Outputs…) y no se ha importado. No hace falta hacer nada: no es un modo.`,
    tab_not_mode: (tab: string) =>
      `La pestaña «${tab}» parece tener asignaciones, pero su celda A1 no dice que sea un modo, y no se ha importado. Para importarla, escribe «Profile Name» en su celda A1.`,
    too_many_tabs: (max: number) => `El libro tiene más de ${max} pestañas: solo se han leído las primeras. ${SPLIT_HINT}`,
    tab_too_many_rows: (tab: string, max: number) => `La pestaña «${tab}» tiene más de ${max} filas: solo se han leído las primeras. ${SPLIT_HINT}`,
    book_too_many_rows: (max: number) => `El libro tiene más de ${max} filas en total: se han leído las pestañas hasta ahí. ${SPLIT_HINT}`,
    excel_columns_rejoined:
      'Excel había metido cada fila en una sola columna al abrir el fichero con doble clic: se han vuelto a separar las filas que llevaban comillas y no falta nada.',
  },
  findings: {
    mode_not_running: { what: 'El mando no ejecuta ninguna fila de este modo.' },
    row_not_runnable: {
      what: (gesture: string) => `El mando no ejecuta la fila de «${gesture}».`,
      whatRow: (row: number) => `El mando no ejecuta la fila ${row} del perfil.`,
      whatAny: 'El mando no ejecuta una de las filas de este modo.',
      why: (reason: string) => `Esa fila no hace nada en el mando: ${reason}.`,
    },
    validator: {
      why: (isError: boolean) =>
        isError
          ? 'Es un error del formato del QuadStick: así, el perfil no vale en un QuadStick.'
          : 'Es una advertencia del formato del QuadStick: conviene mirarla, aunque puede ser a propósito.',
    },
    mode_no_exit: {
      what: 'Ningún gesto de este modo cambia de modo en el mando.',
      why: 'Cuando el mando está en este modo, se queda en él: solo se sale cambiando de ranura o desenchufando el mando.',
      whyFirst: 'El mando empieza en este modo y no sale nunca de él: los demás modos del perfil no se pueden usar nunca.',
    },
    mode_unreachable: {
      what: 'El mando no llega nunca a este modo.',
      why: 'Desde el modo 1, los gestos que cambian de modo nunca llegan aquí: el mando no ejecuta nunca este modo.',
    },
    mode_change_differs: {
      what: 'Los gestos que cambian de modo aquí no son los del primer modo que los tiene.',
      why: 'Funciona, pero es fácil perderse: el mismo gesto no cambia de modo igual en todos los modos.',
    },
    force_off_nothing_latched: {
      what: (gesture: string, button: string) => `«${gesture}» apaga «${button}», pero nada en este modo lo deja encendido.`,
      whatAny: (button: string) => `Una fila apaga «${button}», pero nada en este modo lo deja encendido.`,
      why: 'El comportamiento «Forzar apagado» solo suelta un botón que otra fila de este modo dejó encendido («Conmutar», «Enganchar»…) o uno que pulsa una fila anterior de este modo. Aquí no hay ninguna de las dos cosas, así que la fila no hace nada.',
    },
    gesture_twice: {
      what: (gesture: string, buttons: readonly string[]) =>
        `«${gesture}» está en ${buttons.length} filas de este modo: ${listOf(buttons)}.`,
      whatAny: (buttons: readonly string[]) => `El mismo gesto está en ${buttons.length} filas de este modo: ${listOf(buttons)}.`,
      why: 'El mando lo hace todo a la vez. Puede ser a propósito, como una combinación de teclas; si no, quita las filas que sobran.',
    },
    mode_thresholds_ignored: {
      what: 'El mando no usa los umbrales que pone este modo: se queda con los del perfil.',
      whatRings: 'El mando no usa los anillos de la cruceta que pone este modo: se queda con los del perfil.',
      why: (detail: string) => `El mando no puede usarlos junto con los valores del perfil: ${detail}.`,
    },
  },
  review: {
    title: 'Revisión',
    count: (n: number) => (isOne(n) ? 'Revisión: 1 aviso' : `Revisión: ${n} avisos`),
    none: 'Revisión: sin avisos',
    more: (n: number) => `Y ${n} más`,
    goTo: 'Ir',
    remove: 'Quitar esta fila',
    close: 'Cerrar la revisión',
    serious: 'Grave',
    warning: 'Advertencia',
    note: 'Nota',
    inMode: (mode: number) => `Modo ${mode}`,
    inModeRow: (mode: number, row: number) => `Modo ${mode}, fila ${row}`,
    atRow: (row: number) => `Fila ${row}`,
    copySummary: 'Copiar qué hace este perfil',
    copied: 'Copiado al portapapeles.',
    copyFailed: 'No se pudo copiar al portapapeles.',
    summarySerious: (n: number) => (isOne(n) ? '1 grave' : `${n} graves`),
    summaryWarning: (n: number) => (isOne(n) ? '1 advertencia' : `${n} advertencias`),
    summaryNote: (n: number) => (isOne(n) ? '1 nota' : `${n} notas`),
    savedWithSerious: (n: number) =>
      isOne(n)
        ? 'La revisión aún tiene 1 aviso grave: el mando no hará todo lo que dice el perfil.'
        : `La revisión aún tiene ${n} avisos graves: el mando no hará todo lo que dice el perfil.`,
  },
  prefsReasons: {
    row_too_long: (row: number, max: number, length: number) =>
      `su fila ${row} pasa de ${max} bytes (${length}), lo más que lee el mando de una vez, y con ella el mando pone el perfil de fábrica`,
    no_recognised_sheet:
      'no tiene ninguna hoja que el mando reconozca, que empiece por «Preferences» con esa mayúscula, y con él el mando pone el perfil de fábrica',
    device_reads_sheet: (row: number, cellText: string) => `el mando lee como preferencias su hoja de la fila ${row} («${cellText}»), y la app no`,
    app_reads_sheet: (row: number, cellText: string) => `la app lee como preferencias su hoja de la fila ${row} («${cellText}»), y el mando no`,
    device_ends_sheet: (row: number, end: number, cellText: string) =>
      `el mando acaba su hoja de preferencias de la fila ${row} en la fila ${end} («${cellText}»), y la app no`,
  },

  importExport: {
    title: IMPORT_AND_EXPORT,
    importTitle: 'Importar un perfil',
    importText:
      'Abre un perfil del QuadStick (.csv o .xlsx). El mando lo prueba en vivo; no se guarda hasta pulsar «Guardar».',
    intoOpenProfile: (name: string) => `Se cargará en el perfil abierto, «${name}», en lugar de lo que tiene ahora.`,
    intoNewProfile: 'Se creará un perfil sin juego con el nombre del fichero.',
    choose: 'Elegir fichero…',
    importing: 'Importando…',
    reportTitle: 'Informe de la importación',
    summary: (does: number, total: number, modes: number) =>
      `Este mando ejecuta ${does} de ${total} ${isOne(total) ? 'fila' : 'filas'}, en ${modes} ${isOne(modes) ? 'modo' : 'modos'}.`,
    factorySummary: 'El mando no usaría este perfil: ejecutaría el de fábrica hasta que se corrijan los errores de abajo.',
    misreadSummary:
      'El mando no numera los modos como se ven aquí: ninguno se ejecutaría tal como se ve. Los errores de abajo dicen qué celda corregir.',
    modeCount: (does: number, total: number) => `${does} de ${total}`,
    supportedTitle: 'Lo que hace este mando',
    unsupportedTitle: 'Lo que no hace, y por qué',
    problemsTitle: 'Avisos del fichero',
    error: 'Error',
    warning: 'Aviso',
    cell: (c: string) => `Celda ${c}`,
    none: 'Ninguna.',
    convertedNote: 'El informe es de antes de convertir. El editor enseña cómo ha quedado.',
    convertedOnImport: (n: number) =>
      `${n} ${isOne(n) ? 'salida venía' : 'salidas venían'} con nombre de PlayStation y ya ${isOne(n) ? 'lleva' : 'llevan'} el de Xbox: el mando solo lee los de Xbox.`,
    advancedTitle: 'Ajustes avanzados del perfil',
    advancedRead: (n: number) =>
      n === 0
        ? 'El fichero no trae ajustes avanzados.'
        : isOne(n)
          ? 'Se ha leído 1 ajuste avanzado del fichero. Está sin guardar, como el resto del perfil.'
          : `Se han leído ${n} ajustes avanzados del fichero. Están sin guardar, como el resto del perfil.`,
    advancedDiscarded: (n: number) =>
      isOne(n)
        ? '1 fila no vale y el mando la ignora (no cuenta entre los ajustes leídos):'
        : `${n} filas no valen y el mando las ignora (no cuentan entre los ajustes leídos):`,
    goToEditor: 'Ver en el editor',
    exportTitle: 'Exportar el perfil abierto',
    exportText:
      'Guarda una copia en un fichero de texto (.csv), para cambiarla a mano o compartirla. Para abrirla en Excel, es mejor «Exportar para Excel (.xlsx)»: un .csv abierto con doble clic en Excel en español se deforma.',
    exportCsv: 'Exportar CSV',
    exportXlsx: 'Exportar para Excel (.xlsx)',
    exportNoProfile: 'Abre un perfil para poder exportarlo.',
    exported: (path: string) => `Perfil exportado en ${path}`,
  },

  // The folder where profiles are stored (section of «Importar y exportar»).
  profilesFolder: {
    title: 'Carpeta de perfiles',
    text:
      'Aquí se guardan los perfiles, un fichero .csv por juego. Se abren con un editor de texto; para Excel, mejor exportar un .xlsx.',
    // Where the folder in use comes from (the core's `FolderOrigin`).
    origin: {
      setting: 'Elegida en la app',
      // The argument and the environment variable are for whoever installs the app: the person playing does not need them. Both are worded the same
      // (the screen does not let it be changed in either) and the real names stay in the diagnostics report.
      argument: 'Fijada al abrir la app por quien la instaló',
      environment: 'Fijada al abrir la app por quien la instaló',
      default: 'Carpeta de fábrica',
    },
    change: 'Cambiar carpeta…',
    changing: 'Cambiando…',
    loading: 'Buscando la carpeta…',
    reasonLocked: 'No se puede cambiar desde aquí: la carpeta la fija la forma de abrir la app.',
    reasonChanges: 'Guarda o descarta los cambios del perfil abierto para poder cambiar la carpeta.',
    // No final full stop: next to a long path it would look like part of it.
    changed: (path: string) => `Los perfiles se guardarán en ${path}`,
    stayBehind: (previous: string) => `Los perfiles de la carpeta anterior se quedan donde estaban: ${previous}`,
    notice: {
      unreadable: (byDefault: boolean) =>
        `No se pudo leer la elección de carpeta guardada (fichero de ajustes dañado o de otra versión)${byDefault ? '; se usa la carpeta de fábrica' : ''}.`,
      invalid: (path: string, reason: string, byDefault: boolean) =>
        `La elección guardada (${path}) no sirve: ${reason}${byDefault ? '; se usa la carpeta de fábrica' : ''}.`,
      not_used: (path: string) =>
        `La elección guardada es ${path}; no se usa ahora porque quien instaló la app fijó otra carpeta.`,
    },
  },

  // ----------------------------------------------------------------------- dialogs

  dialogs: {
    // The system's open-file and save-file dialogs (api/tauri.ts).
    files: {
      importTitle: 'Importar un perfil',
      folderTitle: 'Elegir la carpeta de perfiles',
      importFilter: 'Perfiles del QuadStick (.csv, .xlsx)',
      imageTitle: 'Elegir una imagen de portada',
      imageFilter: 'Imágenes (.png, .jpg)',
      exportTitle: {
        csv: 'Exportar el perfil a CSV',
        xlsx: 'Exportar el perfil para Excel',
        txt: 'Guardar el informe de diagnóstico',
      },
      exportFilter: {
        csv: 'Perfil en CSV (.csv)',
        xlsx: 'Hoja de Excel (.xlsx)',
        txt: 'Informe de diagnóstico (.txt)',
      },
    },
    reset: {
      groupTitle: (group: string) => `¿Restablecer ${group}?`,
      allTitle: '¿Restablecer todos los ajustes avanzados?',
      groupText: (own: number) =>
        `${isOne(own) ? 'Se pierde 1 valor de este juego' : `Se pierden ${own} valores de este juego`} en este grupo. Los ajustes vuelven a la sensibilidad (la de este juego o, si no la define, la del mando) o a los de fábrica.`,
      allText: (own: number) =>
        own === 0
          ? 'Los ajustes vuelven a la sensibilidad (la de este juego o, si no la define, la del mando) o a los de fábrica.'
          : `${isOne(own) ? 'Se pierde 1 valor de este juego' : `Se pierden ${own} valores de este juego`}. Los ajustes vuelven a la sensibilidad (la de este juego o, si no la define, la del mando) o a los de fábrica.`,
      note: 'No se guarda hasta que se pulse «Guardar»; «Descartar» lo deshace.',
      reset: 'Restablecer',
      cancel: 'Cancelar',
    },
    /** The left tube's triggers preset when it would overwrite thresholds that had already been changed. */
    triggerPreset: {
      title: '¿Cambiar los umbrales del tubo izquierdo por el preajuste?',
      text:
        'El tubo izquierdo ya tiene otros umbrales fijados en este juego que no coinciden con el preajuste. Se cambian por suelta 3, suave 6, fuerte 12 y máximo 60 %, en soplo y sorbo.',
      note: 'No se guarda hasta que se pulse «Guardar»; «Descartar» lo deshace.',
      apply: 'Poner el preajuste',
      cancel: 'Cancelar',
    },
    // «Descartar» in the changes bar: throws away what is not stored and cannot be undone, so it asks first,
    // like «Restablecer». It says what is lost; the button that takes the focus is the safe one («Volver»).
    discard: {
      title: '¿Descartar los cambios sin guardar?',
      text: (name: string, fromProfile: boolean, withAdvanced: boolean, fromController: boolean) =>
        `Se pierden los cambios sin guardar de ${[fromProfile ? `«${name}»${withAdvanced ? ' (con sus ajustes avanzados)' : ''}` : null, fromController ? 'los valores del mando' : null].filter((x) => x !== null).join(' y de ')}.`,
      note: 'El perfil y el mando vuelven a lo último guardado. Esto no se puede deshacer.',
      discard: 'Descartar los cambios',
      goBack: 'Volver',
    },
    close: {
      title: '¿Cerrar sin guardar?',
      text: 'Hay cambios sin guardar. Si se cierra ahora, se pierden y el mando vuelve a lo último guardado.',
      discardAndClose: 'Descartar y cerrar',
      goBack: 'Volver',
      // No changes to lose, but the PC copy was left behind: the last thing stored is only on the controller.
      pcCopyTitle: '¿Cerrar con la copia del PC sin actualizar?',
      pcCopyText:
        'El mando guarda la última versión, pero no se ha podido copiar en la carpeta de perfiles de este PC (puede estar abierta en otro programa). Al cerrar se vuelve a intentar unos segundos; si no se consigue, el PC se queda con la versión anterior y la última solo queda en el mando.',
      // With unsaved changes besides the stale copy: it is added to `text`.
      pcCopyToo: 'También está sin actualizar la copia del PC: lo último que se guardó solo está en el mando.',
      closeAnyway: 'Cerrar igualmente',
      // No profile changes to lose, but the slot changes are unsaved.
      slotsTitle: '¿Cerrar sin guardar las ranuras?',
      slotsText:
        'Los cambios en las ranuras del mando no están guardados. Si se cierra ahora, se pierden y el mando se queda con las ranuras que tiene.',
      // With unsaved profile changes besides the slots: it is added to `text`.
      slotsToo: 'Tampoco están guardados los cambios en las ranuras del mando.',
    },
    replace: {
      title: '¿Sustituir el perfil del mando?',
      text: (replaces: string, name: string) =>
        `El mando ya tiene el perfil «${replaces}». Se sustituirá por «${name}».`,
      note: 'En esta versión el mando guarda un solo perfil.',
      replace: 'Sustituir',
      cancel: 'Cancelar',
    },
    // What would be replaced is another version of the SAME profile (`needs_confirmation` with `replaces` = the open profile).
    otherVersion: {
      title: '¿Sustituir la otra versión del perfil?',
      // The core's `name` = `controller`: the controller stores a version this PC does not have (it was stored on another PC, or here with the
      // PC copy stale).
      controller: (profile: string) =>
        `El mando guarda otra versión de «${profile}» que este PC no tiene. Se sustituirá por la de aquí.`,
      // `name` = `pc`: the file in the profiles folder changed outside the app (Excel, for example).
      pc: (profile: string) =>
        `El fichero de «${profile}» ha cambiado fuera de la app. Se sustituirá por la de aquí.`,
      note: 'La versión que se sustituye queda guardada aparte, como copia de seguridad.',
      replace: 'Sustituir',
      cancel: 'Cancelar',
    },
    // The controller has a different sensitivity (`prefs.csv`) than the values changed here.
    controllerPrefs: {
      title: '¿Usar los valores de aquí en el mando?',
      text: (changes: string) => `El mando tiene otros valores de la sensibilidad que los cambiados aquí: ${changes}.`,
      conflict: (pref: string, controller: number, here: number) => `«${pref}»: ${controller} en el mando, ${here} aquí`,
      note: 'Al usar los de aquí, el mando los guarda en lugar de los suyos y los demás juegos que los heredan pasan a usarlos. Al mantener los del mando, los valores de aquí se descartan y se guarda lo demás. Si se vuelve, no se guarda nada y los valores de aquí siguen sin guardar.',
      useHere: 'Usar los de aquí',
      keepController: 'Mantener los del mando',
      goBack: 'Volver',
    },
    // The controller's `prefs.csv` cannot be used as it is (the controller does not read it, or not as the app does): `needs_confirmation` with
    // `replaces` = `prefs.csv` and empty `name`. There are no controller values to keep: it is replaced entirely.
    unreadablePrefs: {
      title: '¿Sustituir los valores del mando?',
      text:
        'Los valores de la sensibilidad que guarda el mando no se pueden usar tal como están escritos. Al guardar, se sustituyen por los de aquí, bien escritos.',
      note: 'Los demás juegos que heredan los valores del mando pasan a usar estos. Si se vuelve, no se guarda nada.',
      replace: 'Sustituirlos',
      goBack: 'Volver',
    },
    noController: {
      title: '¿Guardar sin el mando?',
      text:
        'Para guardar en el mando, tiene que estar conectado. Sin él, el perfil se puede guardar en el PC, con sus ajustes avanzados, y en «Juegos» queda tal como está ahora. También se puede exportar a un fichero.',
      // Only if the controller's values have been changed (they live on the controller, not in the profile).
      controllerValues:
        'Los valores del mando que se han cambiado no van al PC ni al fichero: solo se guardan en el mando, con el mando conectado.',
      savePc: 'Guardar en el PC',
      export: 'Exportar CSV',
      goBack: 'Volver',
      onlyControllerTitle: 'No se puede guardar sin el mando',
      onlyControllerText: 'Solo se han cambiado valores del mando, y esos solo se guardan en el mando: hay que conectarlo y guardar.',
      ok: 'Entendido',
    },
    switchProfile: {
      title: 'Hay cambios sin guardar',
      // It says what is not stored: the profile, the controller's values (stored on the controller, not in the profile) or both.
      text: (name: string, fromProfile: boolean, fromController: boolean) =>
        `Antes de seguir, guarda o descarta los cambios de ${[fromProfile ? `«${name}»` : null, fromController ? 'los valores del mando' : null].filter((x) => x !== null).join(' y de ')}.`,
      saveAndContinue: 'Guardar y seguir',
      discardAndContinue: 'Descartar y seguir',
      goBack: 'Volver',
    },
  },

  // --------------------------------------------------------------- controller names

  /** The controller's inputs (column C of the profile). */
  inputs: {
    mp_left_sip: 'Sorbo fuerte · tubo izquierdo',
    mp_left_sip_soft: 'Sorbo suave · tubo izquierdo',
    mp_left_puff: 'Soplo fuerte · tubo izquierdo',
    mp_left_puff_soft: 'Soplo suave · tubo izquierdo',
    mp_center_sip: 'Sorbo fuerte · tubo central',
    mp_center_sip_soft: 'Sorbo suave · tubo central',
    mp_center_puff: 'Soplo fuerte · tubo central',
    mp_center_puff_soft: 'Soplo suave · tubo central',
    mp_right_sip: 'Sorbo fuerte · tubo derecho',
    mp_right_sip_soft: 'Sorbo suave · tubo derecho',
    mp_right_puff: 'Soplo fuerte · tubo derecho',
    mp_right_puff_soft: 'Soplo suave · tubo derecho',
    right_sip: 'Sorbo fuerte · tubo lateral',
    right_sip_soft: 'Sorbo suave · tubo lateral',
    right_puff: 'Soplo fuerte · tubo lateral',
    right_puff_soft: 'Soplo suave · tubo lateral',
    lip: 'Labio',
    left: 'Joystick a la izquierda',
    right: 'Joystick a la derecha',
    up: 'Joystick arriba',
    down: 'Joystick abajo',
    digital_in_1: 'Pulsador 1 · jack IN (punta)',
    digital_in_2: 'Pulsador 2 · jack IN (anillo)',
    // Tube combinations: several mouthpiece tubes at once.
    mp_left_center_sip: 'Sorbo fuerte · tubos izquierdo y central',
    mp_left_center_sip_soft: 'Sorbo suave · tubos izquierdo y central',
    mp_left_center_puff: 'Soplo fuerte · tubos izquierdo y central',
    mp_left_center_puff_soft: 'Soplo suave · tubos izquierdo y central',
    mp_right_center_sip: 'Sorbo fuerte · tubos central y derecho',
    mp_right_center_sip_soft: 'Sorbo suave · tubos central y derecho',
    mp_right_center_puff: 'Soplo fuerte · tubos central y derecho',
    mp_right_center_puff_soft: 'Soplo suave · tubos central y derecho',
    mp_left_right_sip: 'Sorbo fuerte · tubos izquierdo y derecho',
    mp_left_right_sip_soft: 'Sorbo suave · tubos izquierdo y derecho',
    mp_left_right_puff: 'Soplo fuerte · tubos izquierdo y derecho',
    mp_left_right_puff_soft: 'Soplo suave · tubos izquierdo y derecho',
    mp_triple_sip: 'Sorbo fuerte · los tres tubos',
    mp_triple_sip_soft: 'Sorbo suave · los tres tubos',
    mp_triple_puff: 'Soplo fuerte · los tres tubos',
    mp_triple_puff_soft: 'Soplo suave · los tres tubos',
    // The joystick zones (the D-pad rings): all the way to the outer ring, or part way to the inner one and held a
    // moment. And the inputs with no gesture of their own.
    N: 'Joystick a fondo · arriba',
    NE: 'Joystick a fondo · arriba a la derecha',
    E: 'Joystick a fondo · a la derecha',
    SE: 'Joystick a fondo · abajo a la derecha',
    S: 'Joystick a fondo · abajo',
    SW: 'Joystick a fondo · abajo a la izquierda',
    W: 'Joystick a fondo · a la izquierda',
    NW: 'Joystick a fondo · arriba a la izquierda',
    N_inner: 'Joystick a medias · arriba',
    NE_inner: 'Joystick a medias · arriba a la derecha',
    E_inner: 'Joystick a medias · a la derecha',
    SE_inner: 'Joystick a medias · abajo a la derecha',
    S_inner: 'Joystick a medias · abajo',
    SW_inner: 'Joystick a medias · abajo a la izquierda',
    W_inner: 'Joystick a medias · a la izquierda',
    NW_inner: 'Joystick a medias · arriba a la izquierda',
    any_direction: 'Joystick hacia cualquier lado',
    center: 'Joystick en el centro',
    constant: 'Siempre, sin gesto',
    lip_soft: 'Labio a medias',
  } as Record<string, string | undefined>,
  unknownInput: 'Entrada que este mando no tiene',
  /** The short gestures, for the labels of the controller drawing. */
  shortInputs: {
    mp_left_sip: 'Sorbo fuerte · izquierdo',
    mp_left_sip_soft: 'Sorbo suave · izquierdo',
    mp_left_puff: 'Soplo fuerte · izquierdo',
    mp_left_puff_soft: 'Soplo suave · izquierdo',
    mp_center_sip: 'Sorbo fuerte · central',
    mp_center_sip_soft: 'Sorbo suave · central',
    mp_center_puff: 'Soplo fuerte · central',
    mp_center_puff_soft: 'Soplo suave · central',
    mp_right_sip: 'Sorbo fuerte · derecho',
    mp_right_sip_soft: 'Sorbo suave · derecho',
    mp_right_puff: 'Soplo fuerte · derecho',
    mp_right_puff_soft: 'Soplo suave · derecho',
    right_sip: 'Sorbo fuerte · lateral',
    right_sip_soft: 'Sorbo suave · lateral',
    right_puff: 'Soplo fuerte · lateral',
    right_puff_soft: 'Soplo suave · lateral',
    lip: 'Labio',
    left: 'Joystick ←',
    right: 'Joystick →',
    up: 'Joystick ↑',
    down: 'Joystick ↓',
    digital_in_1: 'Pulsador 1 · IN',
    digital_in_2: 'Pulsador 2 · IN',
    mp_left_center_sip: 'Sorbo fuerte · izquierdo + central',
    mp_left_center_sip_soft: 'Sorbo suave · izquierdo + central',
    mp_left_center_puff: 'Soplo fuerte · izquierdo + central',
    mp_left_center_puff_soft: 'Soplo suave · izquierdo + central',
    mp_right_center_sip: 'Sorbo fuerte · central + derecho',
    mp_right_center_sip_soft: 'Sorbo suave · central + derecho',
    mp_right_center_puff: 'Soplo fuerte · central + derecho',
    mp_right_center_puff_soft: 'Soplo suave · central + derecho',
    mp_left_right_sip: 'Sorbo fuerte · izquierdo + derecho',
    mp_left_right_sip_soft: 'Sorbo suave · izquierdo + derecho',
    mp_left_right_puff: 'Soplo fuerte · izquierdo + derecho',
    mp_left_right_puff_soft: 'Soplo suave · izquierdo + derecho',
    mp_triple_sip: 'Sorbo fuerte · los tres',
    mp_triple_sip_soft: 'Sorbo suave · los tres',
    mp_triple_puff: 'Soplo fuerte · los tres',
    mp_triple_puff_soft: 'Soplo suave · los tres',
  } as Record<string, string | undefined>,
  /** Joins the steps of a sequence («a luego b»). */
  thenSeparator: ', luego ',

  /** The Xbox 360 controller's outputs, with their full name. */
  outputs: {
    A: 'A',
    B: 'B',
    X: 'X',
    Y: 'Y',
    left_bumper: 'LB (parachoques izquierdo)',
    right_bumper: 'RB (parachoques derecho)',
    left_trigger: 'LT (gatillo izquierdo)',
    right_trigger: 'RT (gatillo derecho)',
    left_stick: 'Pulsar stick izquierdo',
    right_stick: 'Pulsar stick derecho',
    back: 'Atrás',
    start: 'Inicio',
    guide: 'Botón Xbox',
    dpad_N: 'Cruceta arriba',
    dpad_E: 'Cruceta derecha',
    dpad_S: 'Cruceta abajo',
    dpad_W: 'Cruceta izquierda',
    left_joy_left: 'Stick izquierdo a la izquierda',
    left_joy_right: 'Stick izquierdo a la derecha',
    left_joy_up: 'Stick izquierdo arriba',
    left_joy_down: 'Stick izquierdo abajo',
    right_joy_left: 'Stick derecho a la izquierda',
    right_joy_right: 'Stick derecho a la derecha',
    right_joy_up: 'Stick derecho arriba',
    right_joy_down: 'Stick derecho abajo',
    // Outputs the controller runs and the editor does not assign (`EXTRA_OUTPUTS`): the diagonal D-pad, the mode change
    // and the mouse. The keys (`kb_…`) are in `keyboard`.
    dpad_NE: 'Cruceta arriba y derecha',
    dpad_SE: 'Cruceta abajo y derecha',
    dpad_SW: 'Cruceta abajo e izquierda',
    dpad_NW: 'Cruceta arriba e izquierda',
    increment_mode: 'Pasar al modo siguiente',
    decrement_mode: 'Volver al modo anterior',
    mouse_left: 'Ratón a la izquierda',
    mouse_right: 'Ratón a la derecha',
    mouse_up: 'Ratón arriba',
    mouse_down: 'Ratón abajo',
    mouse_wheel_up: 'Rueda del ratón arriba',
    mouse_wheel_down: 'Rueda del ratón abajo',
    mouse_pan_left: 'Rueda del ratón a la izquierda',
    mouse_pan_right: 'Rueda del ratón a la derecha',
    mouse_back: 'Botón atrás del ratón',
    mouse_forward: 'Botón adelante del ratón',
    mouse_left_button: 'Clic izquierdo',
    mouse_right_button: 'Clic derecho',
    mouse_middle_button: 'Clic de la rueda',
    // The PlayStation ones (case-sensitive: `x` is the cross, `X` the Xbox button).
    left_1: 'L1',
    left_2: 'L2',
    left_3: 'L3',
    right_1: 'R1',
    right_2: 'R2',
    right_3: 'R3',
    x: 'Cruz',
    circle: 'Círculo',
    square: 'Cuadrado',
    triangle: 'Triángulo',
    select: 'Select',
    ps3: 'Botón PS',
    touch: 'Panel táctil',
  } as Record<string, string | undefined>,
  unknownOutput: 'Salida que este mando no tiene',

  /** The keyboard keys the controller sends (see `en.ts`): «Tecla A», «Tecla Ctrl izquierda». */
  keyboard: {
    key: (name: string) => `Tecla ${name}`,
    keypad: (key: string) => `${key} del teclado numérico`,
    other: 'Otra tecla del teclado',
    names: {
      enter: 'Intro',
      escape: 'Esc',
      backspace: 'Retroceso',
      tab: 'Tab',
      space: 'Espacio',
      minus: 'Guion (-)',
      equal: 'Igual (=)',
      opening_bracket: 'Corchete de apertura ([)',
      closing_bracket: 'Corchete de cierre (])',
      backslash: 'Barra invertida (\\)',
      semicolon: 'Punto y coma (;)',
      apostrophe: 'Apóstrofo',
      grave_accent_and_tilde: 'Acento grave',
      comma: 'Coma (,)',
      dot: 'Punto (.)',
      slash: 'Barra (/)',
      non_us_backslash_and_pipe: 'Menor que (<)',
      caps_lock: 'Bloq Mayús',
      printscreen: 'Impr Pant',
      roll_lock: 'Bloq Despl',
      pause: 'Pausa',
      insert: 'Insert',
      home: 'Inicio',
      page_up: 'Re Pág',
      delete: 'Supr',
      end: 'Fin',
      page_down: 'Av Pág',
      right_arrow: 'Flecha derecha',
      left_arrow: 'Flecha izquierda',
      down_arrow: 'Flecha abajo',
      up_arrow: 'Flecha arriba',
      num_lock: 'Bloq Num',
      application: 'Menú',
      mute: 'Silenciar',
      volume_up: 'Subir volumen',
      volume_down: 'Bajar volumen',
      left_control: 'Ctrl izquierda',
      left_shift: 'Mayús izquierda',
      left_alt: 'Alt izquierda',
      left_gui: 'Windows izquierda',
      right_control: 'Ctrl derecha',
      right_shift: 'Mayús derecha',
      right_alt: 'Alt derecha (AltGr)',
      right_gui: 'Windows derecha',
    } as Record<string, string | undefined>,
  },

  modeSettingRow: (name: string, value: string) => `${name}: ${value} en este modo`,
  otherSetting: 'Ajuste del QuadStick',

  /** The outputs in very short form, for the editor table and the bars («LB», «Cruceta ↑»). */
  briefOutputs: {
    left_bumper: 'LB',
    right_bumper: 'RB',
    left_trigger: 'LT',
    right_trigger: 'RT',
    left_stick: 'Pulsar stick izquierdo',
    right_stick: 'Pulsar stick derecho',
    guide: 'Xbox',
    dpad_N: 'Cruceta ↑',
    dpad_E: 'Cruceta →',
    dpad_S: 'Cruceta ↓',
    dpad_W: 'Cruceta ←',
    left_joy_left: 'Stick izquierdo ←',
    left_joy_right: 'Stick izquierdo →',
    left_joy_up: 'Stick izquierdo ↑',
    left_joy_down: 'Stick izquierdo ↓',
    right_joy_left: 'Stick derecho ←',
    right_joy_right: 'Stick derecho →',
    right_joy_up: 'Stick derecho ↑',
    right_joy_down: 'Stick derecho ↓',
    increment_mode: 'Modo siguiente',
    decrement_mode: 'Modo anterior',
  } as Record<string, string | undefined>,

  /** The short name of the directions within their selector category (the others use the long one). */
  shortOutputs: {
    dpad_N: 'Arriba',
    dpad_E: 'Derecha',
    dpad_S: 'Abajo',
    dpad_W: 'Izquierda',
    left_joy_left: 'Izquierda',
    left_joy_right: 'Derecha',
    left_joy_up: 'Arriba',
    left_joy_down: 'Abajo',
    right_joy_left: 'Izquierda',
    right_joy_right: 'Derecha',
    right_joy_up: 'Arriba',
    right_joy_down: 'Abajo',
  } as Record<string, string | undefined>,

  /** A sensor's pressure, in the editor and Mando screen bar. */
  pressure: {
    atRest: 'reposo',
    softSip: 'sorbo suave',
    hardSip: 'sorbo fuerte',
    softPuff: 'soplo suave',
    hardPuff: 'soplo fuerte',
    kpa: (n: string) => `${n} kPa`,
  },

  // --------------------------------------------------------------------- the mock-up

  demo: {
    title: 'Panel de la maqueta',
    show: 'Demo',
    hide: 'Cerrar la demo',
    notice: 'Datos inventados: no hay ningún mando de verdad.',
    status: 'Estado del mando',
    statuses: {
      searching: 'Buscando',
      connected: 'Conectado',
      bench_firmware: 'Firmware de pruebas',
      incompatible: 'Incompatible',
      original_quadstick: 'QuadStick original',
      bootloader: 'Esperando en BOOTSEL',
      rescue: 'Modo rescate',
      updating: 'Actualizando',
      error: 'Error',
    },
    stores: 'El mando guarda',
    storesOptions: {
      other: 'Otro perfil',
      other_version: 'Otra versión de este',
      long: 'Otro, de nombre largo',
      none: 'Ninguno',
      this: 'Este mismo',
    },
    atFactory: 'Mando con el perfil de fábrica',
    pcCopyOutOfDate: 'Falta la copia del PC',
    fixDisk: 'Arreglar el disco del PC',
    badRow: 'Fila mala en el umbral fuerte del sorbo',
    thresholdsDontFit: 'Umbrales que no caben juntos',
    otherControllerValues: 'Otros valores en el mando',
    simulateClose: 'Simular cerrar la ventana',
    simulateExcel: 'Simular un cambio en Excel',
    cutSaveArrives: 'Cortar un guardado (sí llega)',
    cutSaveLost: 'Cortar un guardado (no llega)',
    withSteam: 'Con juegos de Steam',
    withoutSteam: 'Sin Steam',
    lockFolder: 'Fijar la carpeta de perfiles',
    unlockFolder: 'Soltar la carpeta de perfiles',
    damagedSettings: 'Simular ajustes dañados',
    fixSettings: 'Arreglar los ajustes',
    noRescueFirmware: 'Mando sin firmware de rescate',
    olderRescueFirmware: 'Firmware de rescate antiguo',
    closedTitle: 'La ventana se ha cerrado',
    closedText: 'En la app de verdad, aquí se cerraría. Esto es la maqueta.',
    reopen: 'Volver a abrir',
  },
} satisfies Texts
