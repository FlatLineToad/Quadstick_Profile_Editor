// The interface texts in Catalan (central standard, with TERMCAT and Softcatalà terminology): a translation of the source
// catalog `en.ts`, with `satisfies Texts`. When a text of `en.ts` changes, `i18n/parity.test.ts` lists the entries here
// to review, and `npm run i18n:source` records them as reviewed.
//
// REVIEW STATUS: translated by a model on 2026-12-04, from `en.ts` and with `es.ts` as the guide for the Romance word
// order. NOT YET REVIEWED by a native speaker (README §3.3).
//
// Rules (README §3.4, checked by `i18n/rules/ca.test.ts`): plain Catalan, neutral address (instructions use the bare imperative of the second person
// singular without a pronoun: «Tria…», «Prem…», «Connecta el comandament»; never «tu», «et», «vostè» or «vós»). Buttons
// use the infinitive where the Spanish does («Desar», «Provar aquest perfil al comandament»). Errors say what happened
// and what to do. « » quotes, the ’ apostrophe, and a no-break space between a number and its unit. Texts that come
// from the core (reasons, the log, the game names) are not here: they are shown as they are.
//
// `tests/texts.test.ts` fails if a component writes text by hand in the JSX.

import { createFormatters } from '../format'
import type { PrefsChain } from '../../api/generated/PrefsChain'
import type { Direction } from '../../api/generated/Direction'
import type { Threshold } from '../../api/generated/Threshold'
import type { OpenedSheet } from '../../api/generated/OpenedSheet'
import type { SeenAs } from '../../api/generated/SeenAs'
import type { Texts } from './en'

/** The name of the section where the profiles folder is chosen: it appears in the menu, in its title and in the messages that point there. */
const IMPORT_AND_EXPORT = 'Importar i exportar'

/**
 * The «no open profile» state is worded the same in the header, the Editor and Advanced: a title and a hint, written
 * only once.
 */
const NO_PROFILE_TITLE = 'Cap perfil obert'
const NO_PROFILE_HINT = 'Tria un joc, crea un perfil sense joc o importa’n un.'

/**
 * GLOSSARY: one name per concept, the same on every screen (README §2, column `ca`). `i18n/rules/ca.test.ts` fails if
 * one of the replaced words comes back.
 *
 *   Concept                                                    Label                    Not said
 *   What the open profile fixes                                «D’aquest joc»           Propi, valor propi
 *   What the controller itself stores for all games            «Del comandament»        Per defecte, valor general
 *   What the device has before anything is touched             «De fàbrica»             Per defecte, per omissió
 *   Only in Advanced: the value comes from the sensitivity     «De la sensibilitat»     General
 *   The value that sip and puff share                          «Comú a xuclada i bufada»
 *   Each tube through which one puffs or sips                  «Tub esquerre (PS1)»     Sensor 1, PS1 alone
 *
 * The mouthpiece is «el broquet» (TERMCAT and the normative dictionary for the piece one blows through; «boquilla»
 * reads as a Castilianism). Sip and puff are feminine nouns, «la xuclada» and «la bufada»: «xuclada suau», «bufada
 * forta». PS1 is the left tube, PS2 the centre, PS3 the right and PS4 the side one; the PSn is only written where the
 * board is being looked at, always after the tube.
 */
const FROM_THIS_GAME = 'D’aquest joc'
const FROM_CONTROLLER = 'Del comandament'
const FACTORY = 'De fàbrica'
/** How the app sees a sheet that the controller reads as preferences (`problems.device_prefs_sheet_only`), by the core's `SeenAs`. */
const SEEN_AS: Record<SeenAs, string> = {
  mode: 'que aquí es veu com un mode',
  other_sheet: 'que aquí es veu com un altre full',
  not_a_sheet: 'que aquí no és un full',
}
/** The sheet that the controller opens on a row, by the core's `OpenedSheet`. */
const SHEET: Record<OpenedSheet, string> = { preferences: 'un full de preferències', infrared: 'un full d’infrarojos', other_mode: 'un altre mode' }
/** What the controller does when it doesn't find mode 1 where the app sees it: another sheet's row, or the factory profile. */
const consequence = (other: number | null): string =>
  other === null
    ? 'el comandament no fa servir aquest perfil i posa el de fàbrica'
    : `el comandament executa el full de la fila ${other}, que no és el que es veu aquí`
/** What happens when the controller numbers the modes differently from the app (`problems.mode_numbering`). */
const DIFFERENT_MODE = 'una fila que canvia de mode portaria el comandament a un mode diferent del que es veu'
/** What the import report adds after a workbook limit. */
const SPLIT_HINT = 'Es pot dividir el llibre en perfils més petits.'

/** Sip or puff in running text, by the core's `Direction`. Both nouns are feminine: «de la bufada», «de la xuclada». */
const DIRECTION: Record<Direction, string> = { puff: 'bufada', sip: 'xuclada' }

const tubeOf = (n: number): string => `tub ${['esquerre', 'central', 'dret', 'lateral'][n - 1] ?? ''}`.trim()

/** The thresholds of a chain, by the core's `Threshold`: as the subject of a sentence and after «per sota». The sensitivity
 * preferences use the short form («del fort»); the advanced settings, the long one («del llindar fort»). */
const PREFS_THRESHOLD: Record<Threshold, [string, string]> = {
  release: ['L’alliberament', 'de l’alliberament'],
  soft: ['El llindar suau', 'del suau'],
  hard: ['El llindar fort', 'del fort'],
  maximum: ['El màxim', 'del màxim'],
}
const ADVANCED_THRESHOLD: Record<Threshold, [string, string]> = {
  release: ['El llindar d’alliberament', 'del llindar d’alliberament'],
  soft: ['El llindar suau', 'del llindar suau'],
  hard: ['El llindar fort', 'del llindar fort'],
  maximum: ['El màxim', 'del màxim'],
}
/** Which chain of the sensitivity preferences, by the core's `PrefsChain`. */
const CHAIN: Record<PrefsChain, string> = { general: 'de xuclada i bufada', sip: 'de la xuclada', puff: 'de la bufada' }
/** Why the soft threshold can't go lower: what follows the colon. */
const HALF_OF_SOFT = 'l’alliberament és la meitat del suau i necessita un punt de marge per sota seu'

/** The formatters of this catalog's language (plurals and case): `Intl` only lives in `../format.ts`. */
const f = createFormatters('ca')
/** Whether `n` takes the singular form in Catalan. */
const isOne = (n: number): boolean => f.plural(n, { one: true, other: false })

/** A list, quoted: «A», «B» i «X» (Catalan always joins the last item with «i»). */
const listOf = (items: readonly string[]): string => {
  const q = items.map((x) => `«${x}»`)
  if (q.length < 2) return q.join('')
  return `${q.slice(0, -1).join(', ')} i ${q[q.length - 1]}`
}

export const ca = {
  app: {
    name: 'Quadstick Profile Editor',
    windowTitle: (mode: 'real' | 'simulated' | 'silent') =>
      mode === 'simulated'
        ? 'Quadstick Profile Editor (comandament simulat)'
        : mode === 'silent'
          ? 'Quadstick Profile Editor (comandament de prova que no respon)'
          : 'Quadstick Profile Editor',
    languageSelector: {
      label: 'Language · Idioma',
      changed: (name: string) => `Idioma de l’aplicació: ${name}`,
      notSaved: 'L’idioma ha canviat, però no s’ha pogut desar per a la propera vegada.',
    },
  },

  nav: {
    title: 'Seccions',
    controller: 'Comandament',
    games: 'Jocs',
    editor: 'Editor',
    advanced: 'Avançat',
    skipToContent: 'Anar al contingut',
  },

  shortStatus: {
    searching: 'Sense comandament',
    connected: 'Comandament connectat',
    bench_firmware: 'Cal actualitzar el comandament',
    incompatible: 'Comandament no compatible',
    original_quadstick: 'QuadStick original',
    bootloader: 'Comandament esperant el seu firmware',
    rescue: 'Comandament en mode de rescat',
    updating: 'Actualitzant el firmware',
    error: 'Sense connexió amb el comandament',
  },

  controllerNotice: {
    searching: {
      title: 'No hi ha cap comandament connectat',
      text: 'Connecta’l per USB i l’aplicació el trobarà sola.',
    },
    bench_firmware: {
      title: 'Aquest comandament té el firmware de proves; cal actualitzar-lo',
      text: 'Fins aleshores l’aplicació no hi pot enviar ni desar res. Es poden continuar editant perfils i exportar-los.',
    },
    incompatible: {
      title: 'Aquest comandament i l’aplicació no s’entenen',
      text: 'Tenen versions diferents: cal actualitzar l’aplicació o el comandament. Mentrestant l’aplicació no hi envia res.',
    },
    original_quadstick: {
      title: 'És un QuadStick original',
      text: 'Aquesta aplicació no el configura: no hi envia ni hi desa res. Es poden continuar editant perfils i exportar-los.',
    },
    bootloader: {
      title: 'Hi ha un comandament esperant el seu firmware',
      text: 'Cal instal·lar-lo a «Comandament». Mentrestant l’aplicació no hi pot enviar ni desar res.',
    },
    rescue: {
      title: 'El comandament és en mode de rescat',
      text: 'Cal actualitzar-ne el firmware a «Comandament». Mentrestant l’aplicació no hi pot enviar ni desar res.',
    },
    updating: {
      title: 'Actualitzant el firmware del comandament',
      text: 'No s’ha de desconnectar el comandament fins que acabi. Triga més o menys un minut.',
    },
    error: {
      title: 'No es pot connectar amb el comandament',
      text: 'L’aplicació ho torna a provar sola. Si no s’arregla, desconnecta el comandament i torna’l a connectar.',
    },
    protocolDetails: (proto: number) => `Versió de protocol del comandament: ${proto}`,
    usbDetails: (id: string) => `Identificador USB: ${id}`,
    details: (text: string) => `Detall: ${text}`,
    causes: {
      search_failed_retrying: 'ha fallat la cerca del comandament; es tornarà a provar',
      port_busy: (port: string) =>
        `el comandament està connectat (${port}), però un altre programa en té el port obert: tanca la web de banc, el monitor sèrie o el programa que el faci servir`,
    },
  },

  technicalDetails: 'Detalls tècnics',

  changesBar: {
    region: 'Estat del perfil',
    noProfile: NO_PROFILE_TITLE,
    noProfileText: NO_PROFILE_HINT,
    includesAdvanced: 'inclou ajustos avançats',
    saved: 'Tot desat',
    savedOnPc: 'Desat al PC',
    controller: {
      noController: 'No hi ha cap comandament connectat.',
      none: 'El comandament no té cap perfil desat.',
      other: (name: string) => `El comandament té desat el perfil «${name}».`,
      otherVersion: 'El comandament té desada una altra versió d’aquest perfil.',
    },
    pcCopy: 'Desat al comandament, falta la còpia del PC',
    pending: 'Canvis sense desar',
    pendingWithController: 'Ja s’estan provant al comandament. «Desar» els deixa fixos; «Descartar» torna a l’últim que s’ha desat.',
    pendingWithoutController: 'Sense el comandament no es poden provar ni desar-hi. «Desar» ofereix deixar-los al PC.',
    pendingControllerValuesWithoutController: 'Són valors del comandament: només es desen al comandament, amb el comandament connectat.',
    save: 'Desar',
    saving: 'Desant…',
    discard: 'Descartar',
    discarding: 'Descartant…',
  },

  onController: {
    trying: 'Aquest perfil s’està provant al comandament (sense desar).',
    saved: 'Aquest perfil està desat al comandament.',
    otherVersion: (name: string) =>
      `El comandament té desada una altra versió de «${name}». El que s’encén al dibuix és aquella versió.`,
    other: (name: string) =>
      `El comandament fa servir el perfil «${name}» (el que té desat), no aquest. El que s’encén al dibuix és aquell perfil.`,
    none: 'El comandament no té cap perfil desat i fa servir el de fàbrica. El que s’encén al dibuix no és aquest perfil.',
    noSlot:
      'Aquest perfil no és a cap ranura del comandament. En desar-lo va a la primera ranura lliure; el que s’encén al dibuix és el perfil de la ranura activa.',
    try: 'Provar aquest perfil al comandament',
    tryInProgress: 'Provant…',
  },

  slots: {
    saved: 'Ranures desades al comandament.',
    savedExceptNotOnController: (names: string[]): string => {
      const list = listOf(names)
      if (names.length === 0)
        return 'Algunes ranures queden sense desar: els perfils d’aquestes ranures encara no són al comandament. Obre’ls un per un i desa’ls.'
      return isOne(names.length)
        ? `${list} encara no és al comandament, així que la seva ranura queda sense desar. Obre aquest perfil i desa’l.`
        : `${list} encara no són al comandament, així que les seves ranures queden sense desar. Obre cada perfil i desa’l.`
    },
    optionWithFile: (name: string, file: string) => `«${name}» (${file})`,
    noSlot: 'Sense ranura',
    emptyChip: '—',
    pending: 'Hi ha canvis a les ranures del comandament sense desar.',
    save: 'Desar les ranures al comandament',
    saving: 'Desant…',
    discard: 'Descartar els canvis de les ranures',
    discarding: 'Descartant…',
    changedOnController: {
      title: 'Les ranures del comandament han canviat',
      text: 'Des d’un altre PC s’ha canviat el que el comandament desa a les seves ranures. En desar les d’aquí, se substitueixen les del comandament.',
      goBack: 'Tornar',
      replace: 'Desar i substituir',
    },
    needsSlot: {
      title: 'Les 5 ranures del comandament estan ocupades',
      text: (name: string) =>
        `Per desar «${name}» al comandament, el seu perfil ha d’anar en lloc d’un altre. El perfil que surt del comandament continua al PC.`,
      replace: (n: number, name: string) => `Substituir la ranura ${n}: ${name}`,
      goBack: 'Tornar sense desar',
    },
    controller: {
      title: 'Al comandament',
      text: 'El comandament desa fins a 5 perfils, un a cada ranura. En passar a una ranura, el LED amb el seu número s’encén de color groc.',
      slot: (n: number) => `Ranura ${n}`,
      free: 'Lliure',
      slotProfile: (n: number) => `Perfil de la ranura ${n}`,
      nowIn: (n: number) => `ara a la ${n}`,
      unsaved: 'Sense desar',
      active: 'En ús',
      try: 'Provar al comandament',
      offline: 'Connecta el comandament per triar quin perfil va a cada ranura.',
      noSlots: 'El firmware d’aquest comandament desa un sol perfil, sense ranures.',
      notReady: 'Les ranures es trien quan el comandament estigui a punt.',
    },
    editor: {
      choose: 'Canviar de ranura a Jocs',
    },
    bar: {
      region: 'Ranura activa del comandament',
      active: (n: number) => `Ranura activa del comandament: ${n}`,
    },
    gesture: {
      title: 'Canvi de perfil amb el tub lateral',
      explanation: (direction: 'puff' | 'sip') =>
        `Per canviar de perfil sense el PC: ${direction === 'puff' ? 'una bufada forta' : 'una xuclada forta'} pel tub lateral (PS4), mantinguda el temps que s’indica aquí, passa a la ranura següent amb perfil. El LED amb el número de la ranura s’encén de color groc. Només avança: de la ranura 5 torna a la 1, i les buides se salten.`,
      time: 'Temps que s’ha de mantenir',
      timeShort: 'Temps',
      timeCompactName: 'Temps: quant s’ha de mantenir',
      timeHelp: 'Ha de ser més llarg que el que s’ha de mantenir una bufada o una xuclada, suau o forta, als perfils.',
      unit: 'ms',
      tooShort: (ms: number) => `${ms}\u00a0ms és massa poc: el mínim són 500\u00a0ms.`,
      tooLong: (ms: number) => `${ms}\u00a0ms és massa: el màxim són 5000\u00a0ms.`,
      direction: 'Gest',
      puff: 'Bufada forta',
      sip: 'Xuclada forta',
    },
  },

  field: {
    empty: 'Escriu un nombre.',
    notANumber: (text: string) => `«${text}» no és un nombre: fes servir xifres, amb coma o amb punt decimal.`,
    notAWholeNumber: (text: string) => `«${text}» no és un nombre enter: aquí no es fan servir decimals.`,
    range: (min: string, max: string, unit: string) => (unit === '' ? `De ${min} a ${max}` : `De ${min} a ${max}\u00a0${unit}`),
    outOfRange: (min: string, max: string, unit: string) =>
      unit === '' ? `Ha d’estar entre ${min} i ${max}.` : `Ha d’estar entre ${min} i ${max} ${unit}.`,
    lower: (what: string) => `Baixar ${what}`,
    raise: (what: string) => `Pujar ${what}`,
  },

  pcCopy: {
    title: 'Desat al comandament, falta la còpia del PC',
    text: 'L’últim que s’ha desat és al comandament, però no s’ha pogut copiar a la carpeta de perfils d’aquest PC. Es torna a provar en desar, en tornar a connectar el comandament i en tancar l’aplicació.',
    reason: (reason: string) => `Motiu: ${reason}`,
    retry: 'Tornar a fer la còpia',
    retrying: 'Tornant-ho a provar…',
    withChanges:
      'En desar els canvis d’ara també es torna a provar; si són d’un altre perfil, abans cal posar la còpia al dia.',
    upToDate: 'La còpia del PC torna a estar al dia amb el comandament.',
    stillOutOfDate: 'Continua sense poder-se copiar al PC. El motiu és a l’avís de dalt.',
  },

  factory: {
    title: 'El comandament fa servir el perfil de fàbrica',
    text: 'No és el de cap joc: en editar el perfil d’un joc, la prova en directe no mostra els canvis, perquè el comandament no executa aquell perfil. El comandament deixa el perfil de fàbrica tan bon punt s’hi prova o s’hi desa un perfil.',
  },

  log: {
    title: 'Registre',
    show: 'Veure el registre',
    hide: 'Amagar el registre',
    empty: 'Encara no ha passat res.',
    level: {
      info: 'Informació',
      warn: 'Avís',
      error: 'Error',
    } as Record<string, string>,
  },

  diagnostics: {
    button: 'Informe de diagnòstic',
    help: 'Desa en un fitxer el que cal per demanar ajuda. No s’envia enlloc.',
    done: (path: string) => `Informe de diagnòstic desat a ${path}`,
    fileName: 'diagnostic',
  },

  credits: {
    button: 'Crèdits i llicències',
    title: 'Crèdits i llicències',
    statement: 'Tot el codi de l’aplicació és GPL-3.0-or-later; les biblioteques que fa servir i algunes imatges conserven la seva llicència i el seu autor.',
    app: 'L’aplicació és programari lliure amb la Llicència Pública General de GNU, versió 3 o qualsevol de posterior, que permet compartir-la i modificar-la en els seus termes. Aquest n’és l’avís, en anglès, i a sota la llicència:',
    close: 'Tancar',
    iconsTitle: 'Icones',
    icons: 'Les icones de la creueta de «Comandament» són de Mustofa Bayu, de Noun Project, que demana aquesta atribució, en anglès:',
    firmwareTitle: 'Firmware del comandament',
    firmware:
      'L’aplicació porta el firmware del comandament, per instal·lar-lo quan s’actualitza el firmware. És un programa a part, programari lliure amb la Llicència Pública General de GNU, versió 3 o qualsevol de posterior, que permet compartir-lo i modificar-lo en els seus termes. Aquest n’és l’avís, en anglès, i a sota la llicència:',
    firmwareOthers: (count: number) =>
      `El firmware porta al seu torn ${count} biblioteques de codi obert, cadascuna amb la seva llicència. Aquests en són els textos, en anglès:`,
    othersTitle: 'Altres biblioteques',
    others: (count: number) =>
      `L’aplicació porta també ${count} biblioteques de codi obert, cadascuna amb la seva llicència. Aquests en són els textos, en anglès:`,
    source: (place: string) => `Codi font: ${place}`,
  },

  notices: {
    close: 'Tancar l’avís',
    saved: (name: string) => `«${name}» està desat al comandament.`,
    savedWithAdvanced: (name: string) => `«${name}» i els ajustos avançats estan desats al comandament.`,
    savedOnPc: (name: string) => `«${name}» està desat al PC.`,
    savedOnPcWithAdvanced: (name: string) => `«${name}» i els ajustos avançats estan desats al PC.`,
    controllerValuesPending: 'Els valors del comandament que s’han canviat continuen sense desar: es desen al comandament, amb el comandament connectat.',
    discarded: 'Canvis descartats: el comandament torna a l’últim que s’ha desat.',
    reloaded: 'El perfil ha canviat fora de l’aplicació i s’ha tornat a llegir.',
    didSave: 'El desament que es va interrompre sí que es va completar: el perfil està desat.',
    didNotSave: 'El desament que es va interrompre no va arribar al comandament. Els canvis continuen sense desar.',
    saveRefused: (reason: string) => `No s’ha desat res. ${reason}. Canvia algun dels valors que xoquen i torna a desar.`,
    zeroDone: 'Fet: el comandament pren la pressió d’ara com a zero.',
    calibrateDone: 'Fet: el comandament pren la posició d’ara com a centre del joystick.',
    converted: 'Fet: les sortides de PlayStation ja tenen el seu nom d’Xbox.',
    removed: (gesture: string, output: string) => `S’ha tret «${gesture}» de ${output}.`,
    removedSetting: (setting: string, mode: number) => `S’ha tret «${setting}» del mode ${mode}.`,
    deletedRows: (count: number) => f.plural(count, { one: 'S’ha esborrat 1 fila.', other: `S’han esborrat ${count} files.` }),
    undo: 'Desfer',
    redo: 'Refer',
    undone: 'S’ha desfet l’últim canvi.',
    redone: 'S’ha refet el canvi desfet.',
    nothingToUndo: 'No hi ha cap canvi per desfer.',
    nothingToRedo: 'No hi ha cap canvi per refer.',
  },

  errors: {
    screenTitle: 'Alguna cosa ha fallat en aquesta pantalla',
    screenText: 'L’aplicació ha tingut un error i no la pot mostrar. El que hi ha desat al comandament i al PC no es perd.',
    startupTitle: 'L’aplicació no s’ha pogut iniciar',
    reload: 'Tornar a carregar',
    details: (text: string) => `Detall: ${text}`,
    noDemo: 'Aquesta versió només funciona dins de l’aplicació Quadstick Profile Editor.',
    listenFailed:
      'L’aplicació no rep els avisos del comandament, així que la pantalla no s’actualitzarà sola. Tanca l’aplicació i torna-la a obrir.',
    unknown:
      'Alguna cosa ha fallat i l’aplicació no sap què. Torna-ho a provar; si continua passant, desa un informe de diagnòstic.',
    cause: {
      ioAlreadyExists: (file: string | null) =>
        file === null
          ? `No es pot fer servir la carpeta de perfils: en aquest camí hi ha un fitxer en lloc d’una carpeta. Tria una altra carpeta a «${IMPORT_AND_EXPORT}», al final de «Jocs».`
          : `No es pot fer servir «${file}»: ja hi ha un altre fitxer o carpeta amb aquest nom. Tria un altre nom o una altra carpeta.`,
      ioNotFound: (file: string | null) =>
        file === null
          ? `No es troba la carpeta de perfils. Potser s’ha mogut o esborrat: tria’n una altra a «${IMPORT_AND_EXPORT}», al final de «Jocs».`
          : `No es troba «${file}». Potser s’ha mogut o esborrat: torna a Jocs per veure què hi ha.`,
      ioNoPermission: (file: string | null) =>
        file === null
          ? `El sistema no deixa fer servir la carpeta de perfils: no hi ha permís. Tria una altra carpeta a «${IMPORT_AND_EXPORT}», al final de «Jocs».`
          : `El sistema no deixa fer servir «${file}»: no hi ha permís. Tria una altra carpeta o canvia’n els permisos.`,
      ioOther: (file: string | null) =>
        file === null
          ? `No s’ha pogut llegir o escriure a la carpeta de perfils. Comprova que existeix i que hi ha espai al disc, o tria’n una altra a «${IMPORT_AND_EXPORT}», al final de «Jocs». El detall queda al registre.`
          : `No s’ha pogut llegir o escriure «${file}». Comprova que existeix, que no està protegit i que hi ha espai al disc. El detall queda al registre.`,
      pc_copy_outdated: (file: string) =>
        `El PC no té l’última versió de ${file} que el comandament ja desa: cal arreglar-ho abans de desar un altre perfil. Cal prémer «Tornar a fer la còpia» a l’avís de dalt i, si continua fallant, tancar el que tingui obert aquest fitxer.`,
      notAProfile: (file: string) =>
        `«${file}» no es pot obrir: el perfil, o els ajustos que desa el comandament, no es poden fer servir. Potser el fitxer és buit, està malmès o ve d’un altre programa. Torna a importar l’original o tria un altre perfil; el detall queda al registre.`,
      notText: (file: string | null) =>
        `${file === null ? 'El fitxer' : `«${file}»`} no és un text, així que no serveix com a perfil. Pot estar malmès: torna a importar l’original.`,
      tooLarge: (file: string | null, maxKib: number) =>
        `${file === null ? 'El fitxer' : `«${file}»`} és massa gran per ser un perfil (més de ${maxKib}\u00a0KiB). Comprova que és el fitxer que es volia obrir.`,
      xlsx: (file: string | null) =>
        `No s’ha pogut fer servir el llibre d’Excel${file === null ? '' : ` «${file}»`}. Obre’l amb Excel, desa’l com a .csv i torna-ho a provar.`,
      outOfRange: (value: number, label: string | null, min: number, max: number, unit: string) =>
        `${value} no és vàlid${label === null ? '' : ` per a «${label}»`}: ha d’estar entre ${min} i ${max}${unit}.`,
      gameNotFound: (appid: number) => `no es troba el joc ${appid} entre els instal·lats a Steam`,
      folder: {
        bad_chars: 'el camí té caràcters que l’aplicació no pot desar',
        none_chosen: 'no s’ha triat cap carpeta',
        network_path: 'les carpetes de xarxa (\\\\servidor\\carpeta) encara no s’admeten: tria una carpeta d’un disc del PC',
        not_absolute: 'el camí ha de ser complet, des de la lletra del disc (per exemple, C:\\Perfils)',
        colon_misplaced: 'el camí té «:» on no hi pot anar (només es fa servir just després de la lletra del disc)',
        not_a_folder: (path: string) => `${path} no és una carpeta`,
        inside_backups: 'aquesta carpeta no pot ser dins de la de les còpies de seguretat de l’aplicació',
        not_writable: 'no es pot escriure en aquesta carpeta; el detall queda al registre',
        fixed_by_installer: 'la carpeta de perfils la va fixar qui va instal·lar l’aplicació: des d’aquí no es pot canviar',
        pending_save_unknown:
          'un desament es va interrompre a mitges i encara no se sap si el comandament el va arribar a fer. Per poder canviar la carpeta, connecta el comandament (així es comprova) o tanca i torna a obrir l’aplicació (que no recorda aquest desament interromput); si no, el perfil podria acabar a la carpeta nova',
        pc_copy_outdated: (file: string | null) =>
          `la còpia del PC de ${file ?? 'l’últim que es va desar'} està desfasada: el comandament el desa però no s’ha pogut escriure a la carpeta de perfils d’ara. Arregla aquesta carpeta i torna-ho a provar, o tanca i torna a obrir l’aplicació (el que desa el comandament es conserva, però l’aplicació oblida aquesta còpia); si es canviés ara, la còpia acabaria a la carpeta nova`,
      },
      slots: {
        file_not_slot_name: (file: string, max: number) =>
          `«${file}» no pot anar en una ranura: el nom ha de ser vàlid per al comandament (fins a ${max} caràcters: lletres sense accents, xifres, «_», «.» o «-», acabat en .csv, i que no sigui cap dels noms que el comandament reserva per als seus fitxers)`,
        slot_out_of_range: (n: number, max: number) => `la ranura ${n} no existeix: el comandament té les ranures de la 1 a la ${max}`,
        hold_out_of_range: (value: number, min: number, max: number) =>
          `${value}\u00a0ms no és vàlid per al gest: ha d’estar entre ${min} i ${max}\u00a0ms`,
        unknown_on_controller: (file: string) =>
          `no se sap què desa el comandament de ${file}: no es treu del comandament. Cal desconnectar i tornar a connectar el comandament perquè l’aplicació el llegeixi`,
      },
      unreadable: {
        not_quadstick_profile: 'no és un perfil de QuadStick: no té cap full «Profile»',
        profile_without_profile_sheet: 'el perfil no té cap full «Profile»',
        file_without_profile_sheet: 'el fitxer no té cap full «Profile» de QuadStick',
        no_preferences_sheet: 'falta el full «Preferences»',
        preferences_sheet_not_added: 'no s’ha pogut afegir el full «Preferences» al perfil',
        prefs_not_quadstick: 'les preferències del comandament no són un fitxer de sensibilitat de QuadStick: falta el full «Preferences»',
        prefs_unusable: (reasons: string) => reasons,
      },
      unsupportedFormat: (extension: string) =>
        extension === '' ? 'el fitxer no té extensió; cal .csv o .xlsx' : `no es poden importar fitxers .${extension}; cal .csv o .xlsx`,
      invalidProfileName: (name: string) =>
        `«${name}» no és vàlid com a nom de perfil per al comandament (fins a 31 caràcters: lletres sense accent, xifres, «_», «.» o «-», i acabat en .csv)`,
      invalidInput: (input: string) => `«${input}» no és una entrada d’aquest comandament`,
      invalidOutput: (output: string) => `«${output}» no és una sortida d’aquest comandament`,
      unknownSetting: (name: string) => `«${name}» no és un ajust que es pugui canviar des d’aquí`,
      action: {
        invalid_name: (name: string) =>
          `«${name}» no és vàlid com a nom d’acció (fins a 40 caràcters, i no pot ser el nom d’una sortida)`,
        name_taken: (name: string) => `ja hi ha una altra acció que es diu «${name}» amb una sortida diferent`,
        could_not_set: (name: string) => `no s’ha pogut posar «${name}» com a nom de l’acció`,
        no_gesture: (name: string) => `no es pot posar «${name}»: cap gest d’aquest mode activa aquest botó`,
      },
      note: {
        no_row: 'aquest gest no té fila en aquest mode: tria primer què fa i després escriu-ne la nota',
        line_break: 'una nota ha de cabre en una línia: treu els salts de línia',
        too_long: (fits: number) =>
          `la nota és massa llarga per al comandament: en aquesta fila hi caben ${fits} bytes (una lletra amb accent n’ocupa 2, i les comes i les cometes n’ocupen més)`,
      },
      function: {
        invalid_function: (cell: string) =>
          `«${cell}» no és vàlid com a funció: el nom no és d’aquest comandament o algun paràmetre no és un enter dins del seu interval`,
        no_output: 'aquesta entrada no té sortida: tria primer què fa',
      },
      mode: {
        not_found: (mode: number) => `El perfil no té mode ${mode}.`,
        too_many: (max: number) => `Un perfil admet com a màxim ${max} modes.`,
        only_one: 'Un perfil necessita com a mínim un mode.',
        invalid_name: 'El nom d’un mode admet fins a 40 caràcters, sense salts de línia.',
        could_not_change: (mode: number) => `No s’ha pogut canviar el mode ${mode}.`,
      },
      mode_order: (mode: number, detail: string) =>
        `Amb això els llindars del mode ${mode} no es podrien fer servir juntament amb els del perfil: ${detail}. No ha canviat res: cal canviar abans els valors d’aquest mode.`,
      grid: {
        no_such_row: (row: number) =>
          `La fila ${row} ja no és al perfil, així que no ha canviat res. Revisa el full i torna-ho a provar.`,
        row_moved: (row: number) =>
          `La fila ${row} ja no és la d’aquest gest, així que no ha canviat res. Revisa el full i torna-ho a provar.`,
        no_such_column: (column: string) => `La columna ${column} no es pot editar: el full va de la A a la L. No ha canviat res.`,
        protected_cell: (cell: string) =>
          `La cel·la ${cell} conté el nom de fitxer del perfil, que gestiona l’aplicació: no es pot canviar, ni esborrar o moure’n la fila. No ha canviat res.`,
        already_there: (row: number) => `Aquest gest ja activa el mateix, a la fila ${row}, així que no ha canviat res.`,
        would_not_open:
          'Amb aquest canvi l’aplicació no podria tornar a obrir el perfil (per exemple, si no quedés cap mode). No ha canviat res.',
        stale:
          'No ha canviat res: mentre aquest canvi arribava es van moure files o modes, i podia acabar en un altre lloc. Revisa el perfil i torna-ho a provar.',
      },
      profile_data: {
        empty_name: 'El nom no pot quedar buit: escriu-ne un.',
        name_too_long: (max: number) => `El nom admet fins a ${max} caràcters: escurça’l.`,
        cover_not_image: 'La portada ha de ser una imatge JPEG o PNG: tria un altre fitxer.',
        cover_too_large: (mib: number) => `La portada admet imatges de fins a ${mib}\u00a0MiB: tria’n una de més petita.`,
        platform_removed: 'Un perfil que ja té plataforma no es pot quedar sense: tria’n una.',
      },
      setting: {
        sensor_out_of_range: (n: number, max: number) => `el tub ${n} no existeix: els tubs van de l’1 al ${max}`,
        no_threshold_value: (sensor: number, direction: Direction) =>
          `no s’ha indicat cap valor per als llindars de la ${DIRECTION[direction] ?? direction} del ${tubeOf(sensor)}`,
        reset_all_needs_true: '«tot» només és vàlid amb true: per restablir-ho tot cal demanar-ho així',
      },
      settingOutOfRange: (value: string, name: string, min: string, max: string) =>
        `${value} no és vàlid per a «${name}»: ha d’estar entre ${min} i ${max}`,
      order: {
        soft_below_minimum: (chain: PrefsChain, value: number, minimum: number) =>
          `El llindar suau ${CHAIN[chain] ?? chain} (${value}\u00a0%) ha de ser ${minimum}\u00a0% o més: ${HALF_OF_SOFT}`,
        not_below: (lower: Threshold, chain: PrefsChain, a: number, gap: number, greater: Threshold, b: number) =>
          `${PREFS_THRESHOLD[lower]?.[0] ?? lower} ${CHAIN[chain] ?? chain} (${a}) ha de quedar com a mínim ${gap} ${isOne(gap) ? 'punt' : 'punts'} per sota ${PREFS_THRESHOLD[greater]?.[1] ?? greater} (${b})`,
        advanced_soft_below_minimum: (direction: Direction, sensor: number, value: string, minimum: number) =>
          `El llindar suau de la ${DIRECTION[direction] ?? direction} del ${tubeOf(sensor)} (${value}\u00a0%) ha de ser ${minimum}\u00a0% o més: ${HALF_OF_SOFT}`,
        advanced_not_below: (lower: Threshold, direction: Direction, sensor: number, a: string, greater: Threshold, b: string) =>
          `${ADVANCED_THRESHOLD[lower]?.[0] ?? lower} de la ${DIRECTION[direction] ?? direction} del ${tubeOf(sensor)} (${a}\u00a0%) ha de quedar com a mínim 1 punt per sota ${ADVANCED_THRESHOLD[greater]?.[1] ?? greater} (${b}\u00a0%)`,
      },
      internal: {
        slots_not_read: 'error intern de l’aplicació: no s’han llegit les ranures del comandament',
        thread_failed:
          'error intern de l’aplicació: un fil de l’aplicació ha fallat mentre treballava amb el comandament i els perfils, i el que hi ha a la memòria pot estar a mitges. Tanca l’aplicació i torna-la a obrir (el que hi ha desat al comandament i al PC no es perd)',
        command_failed: 'error intern de l’aplicació: una ordre de l’aplicació ha fallat de manera inesperada. Tanca l’aplicació i torna-la a obrir',
      },
      link: {
        firmware_bank_too_old: 'el comandament té el firmware de proves antic: cal actualitzar-lo abans de configurar-lo',
        not_a_controller_protocol: 'el que hi ha connectat no parla el protocol del comandament',
        protocol_version_mismatch: (device: number, app: number) =>
          `el comandament parla la versió ${device} del protocol i aquesta aplicació només coneix la ${app}`,
        no_reply_in_time: 'el comandament no ha respost a temps',
        disconnected: 'el comandament s’ha desconnectat',
        device_no_room:
          'el comandament no té lloc per a això o ja desa un altre perfil (o tots els que admet): el perfil i les preferències junts han de cabre en els 64\u00a0KiB que desa, i hi caben com a màxim 5 perfils (només un amb el firmware anterior a les ranures). Treu assignacions o ajustos avançats del perfil, o fes servir un perfil més petit, i torna-ho a provar',
        device_rejected: (err: string) => `el comandament ha rebutjat l’ordre: ${err}`,
      },
      firmware: {
        not_available: 'aquesta connexió no pot actualitzar el firmware',
        no_controller: 'no hi ha cap comandament per actualitzar: cal connectar-lo i tornar-ho a provar',
        update_in_progress: 'ja hi ha una actualització del firmware en curs: cal esperar que acabi',
        search_in_progress: 'l’aplicació està buscant el comandament en aquest moment: es pot tornar a provar de seguida',
        board_unknown: 'el comandament no diu quina placa és: cal triar-la (està impresa a la placa) i tornar-ho a provar',
        no_image: (board: string) => `l’aplicació no té firmware per a la ${board}: se’n pot instal·lar un des d’un fitxer`,
        no_table: (board: string) =>
          `a l’aplicació li falta una part del que aquesta ${board} necessita per actualitzar-se: cal actualitzar l’aplicació`,
        not_an_image: 'el fitxer no és una imatge de firmware per a aquest comandament: cal triar un fitxer .uf2 fet per a ell',
        wrong_board: (board: string, imageBoard: string | null) =>
          imageBoard === null
            ? `el fitxer no és una imatge de firmware per a la ${board}: cal triar-ne una de feta per a ella`
            : `el fitxer és el firmware de la ${imageBoard} i aquest comandament és una ${board}: cal triar el de la ${board}`,
        file_unreadable: 'no s’ha pogut llegir el fitxer: cal comprovar que encara hi és i tornar-ho a provar',
        old_layout_image:
          'el fitxer és un firmware anterior a la 0.3.0, que aquesta aplicació ja no sap instal·lar: cal triar un firmware 0.3.0 o posterior',
        loader_image: 'el fitxer és el firmware de rescat del comandament, i d’instal·lar-lo se n’encarrega l’aplicació: cal triar el firmware',
        loader_not_newer: 'l’aplicació no té un firmware de rescat més nou per a aquest comandament',
        loader_needs_healthy_b: 'el firmware de rescat només es pot actualitzar amb el comandament funcionant amb normalitat',
      },
      controller_log: {
        not_supported: 'el firmware d’aquest comandament no té registre: cal actualitzar-lo abans',
        unavailable: 'el comandament no ha pogut llegir el seu registre: cal desconnectar-lo, tornar-lo a connectar i tornar-ho a provar',
      },
      unreadableReply: (text: string) => `resposta del comandament il·legible: ${text}`,
      frame: {
        line_too_long: (max: number) => `la línia passa de ${max} bytes`,
        empty_line: 'línia buida',
        not_json: 'no és un missatge que l’aplicació pugui llegir',
        malformed: 'missatge mal format',
        unknown_event: (ev: string) => `esdeveniment desconegut: ${ev}`,
        crc_bad_format: 'missatge mal format: el CRC ha de tenir 8 dígits hexadecimals en minúscules',
        crc_invalid: 'missatge mal format: el CRC no es pot llegir',
        not_object: 'missatge mal format: la línia no és un missatge',
        ev_not_string: 'missatge mal format: «ev» no és una cadena',
        ok_not_0_or_1: 'missatge mal format: «ok» no és 0 ni 1',
        ok_not_bool: 'missatge mal format: «ok» no és un booleà',
        no_ev_no_ok: 'missatge mal format: ni «ev» ni «ok»',
        id_not_u32: 'missatge mal format: «id» no és un u32',
        error_without_err: 'missatge mal format: resposta d’error sense «err»',
        chunk_too_big: 'missatge mal format: el comandament ha retornat un tros de més de 512 bytes',
        file_too_big_device: 'missatge mal format: el comandament ha retornat un fitxer de més de 64\u00a0KiB',
        empty_chunk: 'missatge mal format: el comandament ha retornat un tros buit sense arribar al final',
        file_too_big_local: 'missatge mal format: el fitxer és massa gran',
      },
    },
    kind: {
      pending_changes: 'hi ha canvis sense desar: cal desar-los o descartar-los abans de continuar',
      no_open_profile: 'no hi ha cap perfil obert',
      no_controller: 'no hi ha cap comandament connectat que es pugui configurar',
      game_not_found: 'no es troba el joc entre els instal·lats a Steam',
      not_confirmed: 'el comandament diu que ha desat, però el que té no és el que se li ha enviat: no s’ha desat al PC',
      profile: 'No s’ha pogut fer servir el perfil. El detall queda al registre.',
      link: 'Alguna cosa ha fallat en parlar amb el comandament. Desconnecta’l i torna’l a connectar; el detall queda al registre.',
      folder: `No s’ha pogut fer servir la carpeta de perfils. Tria’n una altra a «${IMPORT_AND_EXPORT}», al final de «Jocs»; el detall queda al registre.`,
      io: 'No s’ha pogut llegir o escriure un fitxer. Comprova que hi ha espai al disc i torna-ho a provar; el detall queda al registre.',
      no_slots: 'el comandament connectat no té ranures de perfil: el seu firmware desa un sol perfil',
      no_free_slot: 'les 5 ranures del comandament estan ocupades per altres perfils: cal triar quin se substitueix',
      slots: 'No s’han pogut canviar les ranures del comandament. Torna-ho a provar; el detall queda al registre.',
      internal:
        'Ha fallat alguna cosa dins de l’aplicació. Tanca l’aplicació i torna-la a obrir (el que hi ha desat al comandament i al PC no es perd).',
      firmware: 'No s’ha pogut actualitzar el firmware. El detall queda al registre.',
      controller_log: 'No s’ha pogut llegir el registre del comandament. El detall queda al registre de l’aplicació.',
      under_test:
        'Hi ha alguna cosa a prova al comandament sense desar (un perfil, o una ranura canviada des de l’aplicació): desa-la o descarta-la, o desconnecta el comandament, per canviar la brillantor.',
    },
  },

  // ---------------------------------------------------------------------- screens

  controller: {
    title: 'Comandament',
    noController: 'Cal tenir el comandament connectat.',
    rescueNoCalibration: 'En el mode de rescat no es pot calibrar ni canviar la brillantor: primer cal actualitzar el firmware.',
    description: 'Comprova que el comandament està connectat i que els tubs responen.',
    statusTitle: 'Estat',
    board: 'Placa',
    chipId: 'Id del xip',
    firmwareInUse: 'Firmware en ús',
    inUseFirmware: (fw: string) => `B · ${fw}`,
    inUseRescue: (loader: string) => `A (rescat) · ${loader}`,
    updateDate: {
      label: 'Data d’actualització',
      reading: 'Llegint…',
      unknown: 'No se sap',
    },
    rescueFirmware: 'Firmware de rescat',
    noRescueFirmware: 'Encara cap: s’afegeix en actualitzar el firmware',
    log: {
      button: 'Desar el registre del comandament',
      saving: 'Llegint el registre del comandament…',
      help: 'Desa en un fitxer de text el que el comandament anota en arrencar, en actualitzar-se i en fallar. La primera vegada triga uns segons. No s’envia enlloc.',
      done: (entries: number, path: string) =>
        isOne(entries)
          ? `Registre del comandament desat a ${path} (${entries} esdeveniment)`
          : `Registre del comandament desat a ${path} (${entries} esdeveniments)`,
      fileName: 'registre-del-comandament',
      fileTitle: 'Desar el registre del comandament',
      fileFilter: 'Registre del comandament (.txt)',
    },
    testBenchTitle: 'Banc de proves',
    testBench: {
      mouthpiece: 'Broquet vist des de dalt',
      puffing: 'Bufant',
      sipping: 'Xuclant',
      pressed: 'Premut',
      lip: 'Llavi',
      externalSwitch: (n: number) => `Polsador ${n}`,
      inJackContact: (n: number) => (n === 1 ? 'jack IN, punta' : 'jack IN, anella'),
      noSignal: 'Sense senyal',
      unplugged: 'Sense connectar',
      lipUnplugged: 'Sense connectar o sense massa',
      monoPlug: 'Clavilla mono: no es llegeix',
      leftStick: 'Palanca esquerra',
      rightStick: 'Palanca dreta',
      dpad: 'Creueta',
      dpadUp: 'amunt',
      dpadDown: 'avall',
      dpadLeft: 'esquerra',
      dpadRight: 'dreta',
      dpadAtRest: 'Creueta sense prémer',
      profile: 'Perfil',
      mode: 'Mode',
      modeGesturePending:
        'Encara no disponible: de moment el mode només canvia amb les files «Passar al mode següent» i «Tornar al mode anterior» del perfil.',
      activeProfile: (n: number) => `Perfil ${n} en ús`,
      activeMode: (n: number) => `Mode ${n} en ús`,
      maximumRange: 'Abast màxim',
      maximumRangeText: 'Recorregut complet del joystick.',
      activeRange: 'Abast actiu',
      activeRangeText: 'Zona on es detecta l’entrada.',
      deadZone: 'Zona morta',
      deadZoneText: 'Petita zona central que s’ignora per evitar entrades involuntàries.',
      position: 'Posició del joystick',
      ofTravel: (n: number) => `${n}\u00a0% del recorregut`,
    },
    sensor: (n: number) => `PS${n}`,
    mounted: 'Muntat',
    notMounted: 'No muntat',
    pressureTitle: 'Pressió en directe',
    pressureHelp: 'Bufa o xucla per cada tub per comprovar que respon.',
    calibrationTitle: 'Calibrar',
    zero: 'Sensors de pressió',
    zeroHelp: 'Amb el broquet en repòs, sense bufar ni xuclar: el comandament pren aquesta pressió com a zero.',
    calibrate: 'Joystick',
    calibrateHelp: 'Deixa anar el joystick perquè quedi al centre i prem el botó.',
    cancelCountdown: (seconds: number) => `Cancel·lar (${seconds})`,
    zeroCountdown: (seconds: number) => `El zero es pren d’aquí a ${seconds} s: broquet en repòs, sense bufar ni xuclar.`,
    calibrateCountdown: (seconds: number) => `El centre del joystick es pren d’aquí a ${seconds} s: deixa anar el joystick.`,
    countdownCanceled: 'Cancel·lat: no ha canviat res.',
    ledBrightness: 'Brillantor dels LED',
    ledBrightnessHelp: 'Es desa al comandament per a tots els jocs. Un avís mai no baixa del 10\u00a0%.',
    ledBrightnessUnderTest:
      'Hi ha alguna cosa a prova al comandament sense desar (un perfil, o una ranura canviada des de l’aplicació): desa-la o descarta-la, o desconnecta el comandament, per canviar la brillantor.',
    ledBrightnessOwn: (pct: string) =>
      `Aquest joc fa servir la seva brillantor (${pct}\u00a0%), no la del comandament: canvia-la a «Sensibilitat».`,
    ledBrightnessBusy:
      'No s’ha desat: el comandament no estava en repòs. Mostra aquesta brillantor fins que es tanqui l’aplicació o es desconnecti el comandament. Per desar-la, torna-la a canviar.',
    noData: 'Sense dades del comandament.',
  },

  firmware: {
    title: 'Firmware',
    available: (version: string) => `Hi ha un firmware ${version} per a aquest comandament.`,
    upToDate: 'El firmware està al dia.',
    update: (version: string) => `Actualitzar el firmware a ${version}`,
    updateHelp:
      'El comandament es reinicia i l’actualització triga més o menys un minut. No s’ha de desconnectar fins que acabi.',
    migrateHelp:
      'L’actualització també afegeix el firmware de rescat. Abans, l’aplicació copia els perfils del comandament al PC i, si el comandament torna sense ells, ofereix tornar-los-hi.',
    profilesKept: 'Els perfils del comandament es conserven.',
    profilesCopied:
      'Potser els perfils ja no són al comandament: l’aplicació en té una còpia i ofereix tornar-la-hi quan n’arrenqui el firmware.',
    manualHelp:
      'El firmware d’aquest comandament no es reinicia sol per actualitzar-se: en aquest pas cal desconnectar-lo i tornar-lo a connectar amb el botó BOOTSEL premut, només aquesta vegada.',
    fromFile: 'Instal·lar des d’un fitxer…',
    fileTitle: 'Instal·lar una imatge de firmware',
    fileFilter: 'Imatge de firmware (.uf2)',
    unknownBoard: 'El comandament no diu quina placa és. Cal triar la que porta impresa.',
    board: 'Placa',
    install: (version: string) => `Instal·lar el firmware ${version}`,
    confirmTitle: (version: string) => `Actualitzar el firmware a ${version}?`,
    confirmInstallTitle: (version: string, board: string) => `Instal·lar el firmware ${version} a la placa ${board}?`,
    whileUpdating: 'Mentre s’actualitza, el comandament no funciona als jocs.',
    goBack: 'Tornar',
    stepsTitle: 'Actualitzant el firmware',
    doNotUnplug: 'No s’ha de desconnectar el comandament fins que acabi.',
    steps: {
      backing_up: 'Copiant al PC els fitxers del comandament',
      restarting: 'Reiniciant el comandament',
      waiting_for_bootsel: 'Esperant el comandament en BOOTSEL',
      writing_table: 'Preparant la memòria del comandament',
      writing_loader: 'Copiant el firmware de rescat',
      writing_image: 'Copiant el firmware',
      verifying: 'Comprovant que el firmware nou arrenca',
    },
    holdBootsel:
      'Desconnecta el comandament, mantén premut el botó BOOTSEL i torna’l a connectar sense deixar-lo anar. L’actualització continua sola.',
    cancel: 'Cancel·lar',
    rescueMode: {
      title: 'El comandament és en mode de rescat',
      reasons: {
        b_invalid: 'El comandament no té un firmware que pugui arrencar: falta o està malmès.',
        b_failed: 'El seu firmware no ha arrencat en tres intents seguits.',
        requested: 'Se li va demanar que es quedés en mode de rescat.',
        unknown: 'El firmware de rescat no diu per què.',
      },
      update: 'Actualitzar el firmware',
      updateHelp: (version: string) => `L’aplicació grava el firmware ${version} i el comandament es reinicia amb ell.`,
    },
    loader: {
      available: (version: string) => `Hi ha un firmware de rescat ${version}. Gairebé mai no cal.`,
      update: (version: string) => `Actualitzar el firmware de rescat a ${version}`,
      confirmTitle: (version: string) => `Actualitzar el firmware de rescat a ${version}?`,
      confirmText:
        'El firmware de rescat arrenca el comandament i el repara quan el seu firmware no arrenca. El comandament es reinicia i l’actualització triga més o menys un minut. Si s’interromp a mitges, el comandament continua arrencant el seu firmware i es pot tornar a provar. Els perfils del comandament es conserven.',
      confirm: 'Actualitzar el firmware de rescat',
      goBack: 'Tornar',
    },
    restore: {
      title: 'Tornar els perfils al comandament?',
      text: 'La memòria del comandament és buida i l’aplicació té una còpia dels seus fitxers d’abans d’actualitzar el firmware.',
      made: (date: string) => `Còpia feta el ${date}`,
      folder: (name: string) => `Còpia: ${name}`,
      files: (n: number) => (isOne(n) ? `Té ${n} fitxer:` : `Té ${n} fitxers:`),
      check: 'És la còpia de l’últim comandament d’aquesta placa que ha actualitzat l’aplicació: només s’ha de tornar si és aquest.',
      send: 'Tornar els perfils',
      sending: 'Tornant els perfils…',
      notNow: 'Ara no',
      done: (n: number) => (isOne(n) ? 'El comandament torna a tenir el seu fitxer.' : `El comandament torna a tenir els seus ${n} fitxers.`),
      nothing: 'Aquesta còpia ja no s’ofereix: no s’ha enviat res.',
    },
    outcome: {
      stayed: {
        title: 'Firmware actualitzat',
        text: (fw: string) => `El comandament té ara el firmware ${fw}.`,
      },
      migrated: { text: (fw: string) => `El comandament té ara el firmware ${fw} i el de rescat.` },
      loaderStayed: {
        title: 'Firmware de rescat actualitzat',
        text: (version: string) => `El comandament té ara el firmware de rescat ${version}. Els perfils del comandament es conserven.`,
      },
      rescue: {
        title: 'El firmware nou no arrenca',
        text: 'El comandament és en mode de rescat. Es pot actualitzar el firmware, o instal·lar-lo des d’un fitxer.',
      },
      no_image_boots: {
        title: 'El comandament no té cap firmware que arrenqui',
        text: 'Espera el seu firmware en BOOTSEL: cal tornar-lo a instal·lar.',
      },
      failed: { title: 'No s’ha actualitzat el firmware' },
      loaderFailed: { title: 'No s’ha actualitzat el firmware de rescat' },
      cancelled: { title: 'Actualització cancel·lada', text: 'No s’ha copiat res al comandament.' },
    },
    failures: {
      backup_failed:
        'No s’han pogut copiar abans al PC els fitxers del comandament, així que no s’ha tocat res. Cal comprovar que queda espai al disc i tornar-ho a provar.',
      no_drive:
        'El comandament no s’ha reiniciat per a l’actualització. Desconnecta’l, torna’l a connectar amb el botó BOOTSEL premut i torna-ho a provar.',
      table_not_taken:
        'El comandament no ha acceptat la preparació de la seva memòria. Desconnecta’l, torna’l a connectar i torna-ho a provar.',
      image_refused:
        'El comandament no ha acceptat el firmware: potser és d’una altra placa. Cal comprovar la placa i tornar-ho a provar.',
      drive_did_not_return:
        'El comandament no s’ha reiniciat per rebre la part següent de l’actualització. Desconnecta’l, torna’l a connectar amb el botó BOOTSEL premut i torna-ho a provar.',
      loader_did_not_start: 'El firmware de rescat nou no arrenca. El comandament continua funcionant: es pot tornar a provar.',
      copy_failed: 'No s’ha pogut copiar el firmware al comandament. Desconnecta’l, torna’l a connectar i torna-ho a provar.',
      controller_did_not_return: 'El comandament no ha tornat després de l’actualització. Desconnecta’l i torna’l a connectar.',
      internal: 'Alguna cosa ha fallat dins de l’aplicació. Tanca l’aplicació i torna-la a obrir.',
    },
    close: 'Tancar',
  },

  games: {
    title: 'Jocs',
    noGameName: (n: number) => `Perfil ${n}`,
    hasProfile: 'Té perfil',
    open: 'Obert ara',
    opening: 'Obrint…',
    loading: 'Buscant els jocs de Steam…',
    emptyTitle: 'No hi ha jocs de Steam en aquest PC',
    emptyText: 'L’aplicació busca els jocs instal·lats amb Steam. Sense Steam, crea un perfil sense joc o importa’n un.',
    gameList: 'Jocs i perfils',
    search: 'Buscar un joc o un perfil',
    noMatch: 'Cap joc ni perfil amb aquest nom.',
    noGame: 'Sense joc',
    inSlot: (n: number) => `A la ranura ${n}`,
    newProfile: 'Perfil nou',
  },

  // The platform of a profile (`GamePlatform`): written under the card's name in Games. The same in every language.
  platforms: {
    pc: 'PC',
    ps5: 'PS5',
    switch: 'Switch',
    xbox: 'Xbox',
  },

  profileDetails: {
    title: 'Dades del perfil',
    name: 'Nom',
    nameHelp: (max: number) => `Fins a ${max} caràcters.`,
    platform: 'Plataforma',
    cover: 'Portada',
    coverHelp: (mib: number) => `Una imatge JPEG o PNG, de fins a ${mib}\u00a0MiB.`,
    chooseImage: 'Triar una imatge…',
    removeCover: 'Treure la portada',
    coverStatus: {
      none: (game: boolean) => (game ? 'Sense imatge: es fa servir la portada del joc a Steam.' : 'Sense imatge.'),
      own: 'Té una imatge.',
      chosen: (file: string) => `Imatge triada: ${file}.`,
      removed: 'En desar, es treu la imatge.',
      searchOnCreate: 'Sense imatge: en crear-lo, es busca la portada del joc a Steam.',
      searching: 'Buscant la portada del joc a Steam…',
    },
    inGames: 'Així queda a Jocs',
    create: 'Crear el perfil',
    import: 'Importar',
    save: 'Desar',
    cancel: 'Cancel·lar',
    editAria: (name: string) => `Editar les dades de «${name}»`,
    delete: 'Esborrar el perfil',
    deleteTitle: (name: string) => `Esborrar «${name}»?`,
    deleteText: 'El seu fitxer surt de la carpeta de perfils, i en queda una còpia a la carpeta de còpies de seguretat de l’aplicació.',
    deleteGame: 'El joc continua a la llista, sense perfil.',
    deleteChanges: 'Es perden els canvis sense desar.',
    deleteSlot: (slot: number) => `El comandament conserva la seva còpia, a la ranura ${slot}.`,
    deleted: (name: string, copy: string | null) =>
      copy === null ? `S’ha esborrat «${name}».` : `S’ha esborrat «${name}». N’hi ha una còpia a ${copy}`,
  },

  editor: {
    title: 'Editor',
    noProfileTitle: NO_PROFILE_TITLE,
    noProfileText: NO_PROFILE_HINT,
    goToGames: 'Anar a Jocs',
    details: 'Dades del perfil',
    groups: {
      left: 'Tub esquerre',
      center: 'Tub central',
      right: 'Tub dret',
      side: 'Tub lateral',
      leftCenter: 'Tubs esquerre + central',
      centerRight: 'Tubs central + dret',
      leftRight: 'Tubs esquerre + dret',
      triple: 'Els tres tubs',
      lip: 'Llavi',
      inJack: 'Jack IN',
      joystick: 'Joystick',
      other: 'Files que aquesta versió no canvia',
    },
    arrow: '→',
    nothing: 'Res',
    changed: 'Canviat',
    inputDetail: (x: string) => `Entrada: ${x}`,
    outputDetail: (x: string) => `Sortida: ${x}`,
    playstationTitle: 'Aquest perfil fa servir noms de PlayStation',
    playstationText: 'El comandament no executa aquestes files fins que es passen als seus equivalents de l’Xbox.',
    convert: 'Convertir a noms de l’Xbox',
    file: (name: string) => `Fitxer: ${name}`,
    mode: (n: number) => `Mode ${n}`,
    factoryProfile:
      'El comandament no faria servir aquest perfil: executaria el de fàbrica. Fins que no es corregeixi no es pot desar el perfil, i l’error diu quina cel·la cal revisar.',
    modes: {
      tabsLabel: 'Modes',
      onController: 'Al comandament',
      add: 'Afegir un mode',
      addLimit: (max: number) => `Un perfil admet com a màxim ${max} modes.`,
      rename: 'Canviar el nom',
      duplicate: 'Duplicar',
      remove: 'Treure',
      nameTitleAdd: 'Mode nou',
      nameTitleRename: (mode: string) => `Canviar el nom de ${mode}`,
      nameTitleDuplicate: (mode: string) => `Duplicar ${mode}`,
      nameLabel: 'Nom (opcional)',
      nameHelp: 'Fins a 40 caràcters.',
      copyOf: (name: string) => `${name} (còpia)`,
      accept: 'Acceptar',
      cancel: 'Cancel·lar',
      removeTitle: (mode: string) => `Treure ${mode}?`,
      removeText: (rows: number) =>
        `${rows} ${isOne(rows) ? 'fila d’aquest mode surt' : 'files d’aquest mode surten'} del perfil. «Descartar» ho recupera mentre no es desi.`,
      lightsElsewhere: (n: number) => `El comandament és al mode ${n}: les llums del mapa s’encenen en aquella pestanya.`,
      warning: 'Avís',
      flaws: {
        mode_unreachable: 'Avís: no s’hi arriba mai',
        mode_no_exit: 'Avís: sense sortida',
      },
    },
  },

  xboxController: {
    title: 'El comandament de l’Xbox que veu el joc',
    help:
      'Al costat de cada botó hi diu quin gest l’activa; s’il·lumina de color verd mentre s’envia. Prem un botó per canviar-lo. Amb el teclat: Tab entra al mapa, les fletxes passen d’un botó a un altre (Inici i Fi, al primer i a l’últim) i Retorn o Espai trien el botó.',
    leftStick: 'Palanca esquerra',
    rightStick: 'Palanca dreta',
    dpad: 'Creueta',
    unassigned: 'Sense assignar',
    nameWithAction: (name: string, action: string) => `${name} - ${action}`,
    actionBelow: (action: string, note: string | null) => (note ? `${action} · ${note}` : action),
    /** A pressure gesture in its label on the map: the tube, the direction arrow and the words («Central ▲ Bufada forta»). */
    gesture: (tube: number, direction: 'sip' | 'puff', level: 'soft' | 'hard') =>
      [['Esquerre', 'Central', 'Dret', 'Lateral'][tube - 1], direction === 'sip' ? '▼ Xuclada' : '▲ Bufada', level === 'soft' ? 'suau' : 'forta']
        .filter(Boolean)
        .join(' '),
    proportional: 'proporcional',
    notMounted: 'no muntat',
    doesNotRun: 'no s’executa',
    doesNotRunAria: (reason: string | null) => (reason ? `no s’executa: ${reason}` : 'no s’executa'),
    moreGestures: (n: number) => `i ${n} més`,
    parts: {
      left_stick: 'Clic',
      right_stick: 'Clic',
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
    buttonAria: (output: string, gestures: string | null) => (gestures ? `${output}: l’activa ${gestures}` : `${output}: sense assignar`),
    legend: {
      tube: 'Tub:',
      level: 'Força:',
      directions: '▼ xuclada · ▲ bufada',
    },
  },

  deviceView: {
    drawing: 'Dibuix',
    xbox: 'Comandament de l’Xbox',
    mouthpiece: 'Broquet',
    title: 'Assignació de botons',
    photoAlt: 'El comandament de broquet vist de cara: quatre tubs en fila, la placa del llavi a sota i el joystick al fons.',
    free: 'lliure',
    notFitted: 'no muntat',
    empty: 'Tria una part del comandament per veure i canviar què fa.',
    combinations: 'Combinacions de tubs',
    noCombinations: 'Cap en ús',
  },

  gameControllers: {
    dualsense: {
      name: 'Comandament de la PS5',
      title: 'El comandament de la PS5 que veu el joc',
      note: null,
      outputs: {
        A: 'Creu (✕)',
        B: 'Cercle (○)',
        X: 'Quadrat (□)',
        Y: 'Triangle (△)',
        left_bumper: 'L1',
        right_bumper: 'R1',
        left_trigger: 'L2',
        right_trigger: 'R2',
        left_stick: 'L3 (clic de la palanca esquerra)',
        right_stick: 'R3 (clic de la palanca dreta)',
        back: 'Botó Crear',
        start: 'Botó Options',
        guide: 'Botó PS',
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
      name: 'Comandament de la Switch',
      title: 'El comandament de la Switch que veu el joc',
      note: 'Els botons van per posició, com els veu la consola: el de baix és B, el que el perfil anomena A.',
      outputs: {
        A: 'B',
        B: 'A',
        X: 'Y',
        Y: 'X',
        left_bumper: 'L',
        right_bumper: 'R',
        left_trigger: 'ZL',
        right_trigger: 'ZR',
        back: 'Botó −',
        start: 'Botó +',
        guide: 'Botó HOME',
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
    triggeredBy: 'Aquest botó l’activa:',
    noGesture: 'Encara no hi ha cap gest que activi aquest botó.',
    chooseGesture: 'Triar un gest',
    anotherGesture: 'Afegir un altre gest',
    anotherOutput: 'Una altra sortida',
    anotherOutputAria: (gesture: string) => `Una altra sortida per a «${gesture}»`,
    withOutput: (gesture: string, output: string) => `${gesture} (${output})`,
    gestureAria: (gesture: string) => `Gest «${gesture}»`,
    tube: 'Tub o una altra entrada',
    direction: 'Xuclada o bufada',
    strength: 'Força',
    which: 'Direcció o polsador',
    sip: 'Xuclada',
    puff: 'Bufada',
    hard: 'Forta',
    soft: 'Suau',
    takenBy: (output: string) => `Aquest gest ja activa ${output}, i ho continuarà fent.`,
    takenHere: 'Aquest gest ja activa aquest botó.',
    combinationNote: (tubes: 2 | 3): string =>
      tubes === 3
        ? 'Mentre es fan servir els tres tubs alhora, els gestos de cada tub sol no compten.'
        : 'Mentre es fan servir dos tubs alhora, els gestos de cada tub sol no compten.',
    take: 'Fer-lo servir aquí també',
    keep: 'Deixar-lo com estava',
    remove: 'Treure',
    removeAria: (gesture: string, output: string) => `Treure «${gesture}» de ${output}`,
    close: 'Tancar',
    action: 'Què fa en el joc',
    actionOf: (output: string) => `Què fa ${output} en el joc`,
    actionPlaceholder: 'Per exemple, saltar',
    actionHelp: 'Opcional. Es veu als dos dibuixos, al costat del nom del botó.',
    actionNoGesture: 'Primer assigna-li un gest: el nom es desa amb el seu gest.',
    note: 'Nota',
    noteOf: (gesture: string) => `Nota de «${gesture}»`,
    noteHelp: 'Opcional. Es desa al perfil amb aquest gest; el comandament no la fa servir.',
    empty: 'Tria un botó del comandament per veure i canviar què l’activa.',
  },

  functions: {
    label: 'Comportament',
    labelAria: (gesture: string) => `Comportament de «${gesture}»`,
    controllerValue: (v: number) => `Valor del comandament: ${v}`,
    outOfRange: (min: number, max: number) => `Un nombre enter de ${min} a ${max}.`,
    names: {
      normal: 'Normal (mentre duri el gest)',
      toggle: 'Commutar (un gest encén i un altre apaga)',
      pulse: 'Impuls',
      repeat: 'Repetir (mentre duri el gest)',
      force_off: 'Forçar l’apagada en mantenir el gest',
      delay_on: 'Retard en activar',
      tap: 'Toc ràpid',
      delay_off: 'Retard en deixar anar',
      delayed_latch: 'Enganxar en mantenir el gest',
      greater_than: 'Per sobre d’un percentatge',
      less_than: 'Per sota d’un percentatge',
      duty: 'Cicle de treball (segons la pressió)',
    },
    help: {
      normal: 'La sortida està activa mentre duri el gest.',
      toggle: 'Cada vegada que es fa el gest, la sortida canvia entre activa i apagada.',
      pulse: 'En fer el gest, la sortida fa el nombre d’impulsos indicat, cadascun de la durada indicada, encara que el gest acabi abans.',
      repeat: 'Mentre duri el gest, la sortida s’encén i s’apaga el nombre de vegades per segon indicat, amb una espera inicial.',
      force_off: 'Si el gest es manté el temps indicat, apaga la sortida a la força, també si estava commutada.',
      delay_on: 'La sortida només s’activa si el gest dura més que el retard; deixar-lo anar abans anul·la l’activació.',
      tap: 'Un gest més breu que el temps indicat compta com a toc i activa la sortida una estona; un de llarg no fa res.',
      delay_off: 'La sortida continua activa el temps indicat després de deixar anar el gest.',
      delayed_latch: 'Mantenir el gest el temps indicat deixa la sortida enganxada; un altre gest la deixa anar.',
      greater_than: 'La sortida s’activa quan la pressió passa del percentatge indicat i s’apaga en baixar del segon.',
      less_than: 'La sortida s’activa mentre la pressió sigui més baixa que el percentatge indicat.',
      duty: 'La sortida s’encén i s’apaga amb el període indicat, i com més pressió, més temps encesa.',
    },
    toggleTwice: 'Si el joc ja commuta aquesta acció, activa la commutació només en un dels dos llocs: amb tots dos, cada canvi demana dos gestos.',
    short: {
      toggle: 'Commutar',
      pulse: 'Impuls',
      repeat: 'Repetir',
      force_off: 'Forçar l’apagada',
      delay_on: 'Retard',
      tap: 'Toc',
      delay_off: 'Retard en deixar anar',
      delayed_latch: 'Enganxar',
      greater_than: 'Per sobre',
      less_than: 'Per sota',
      duty: 'Cicle',
    },
    params: {
      pulse: ['Durada de cada impuls (ms)', 'Nombre d’impulsos'],
      repeat: ['Vegades per segon', 'Espera inicial (ms)'],
      force_off: ['Temps que es manté el gest (ms)'],
      delay_on: ['Retard (ms)', 'Després del retard (buit = mentre duri el gest, 1 = commutar, un altre valor = durada de l’impuls en ms)'],
      tap: ['Durada màxima del toc (ms)', 'Sortida (ms; 1 = commutar)'],
      delay_off: ['Temps que continua activa (ms)'],
      delayed_latch: ['Temps que es manté el gest (ms)'],
      greater_than: ['S’activa per sobre de (%)', 'S’apaga per sota de (%; 0 = el mateix valor)'],
      less_than: ['S’activa per sota de (%)'],
      duty: ['Període (ms)'],
    } as Record<string, string[]>,
    guide: {
      normal: {
        what: 'La sortida està activa mentre dura el gest i s’apaga tan bon punt acaba, com un botó que es manté premut.',
        when: 'Per a gairebé tot: el joc veu el botó premut just el temps que dura el gest.',
        example: 'Apuntar amb el visor mentre dura una xuclada.',
        drawing: 'En tots els casos, la sortida s’encén quan comença el gest i s’apaga quan acaba.',
        params: [],
      },
      toggle: {
        what: 'Cada gest canvia la sortida: el primer l’encén i el següent l’apaga. Entre un gest i un altre, la sortida es queda com està, així que no cal mantenir res.',
        when: 'Per a una acció que dura molta estona, sense haver de mantenir el gest tot aquell temps.',
        example: 'Ajupir-se amb una bufada i tornar-se a aixecar amb la següent.',
        drawing: 'Un gest curt i un de llarg encenen la sortida, i es queda encesa. Amb dos gestos curts, el primer l’encén i el segon l’apaga.',
        params: [],
      },
      pulse: {
        what: 'Cada gest fa el nombre d’impulsos indicat, cadascun de la durada indicada, amb una pausa igual de llarga entre ells. Comencen amb el gest i continuen encara que acabi abans; mantenir-lo més estona no n’afegeix cap.',
        when: 'Per a jocs que demanen un toc ràpid i no un botó mantingut, o un doble toc que costa fer a temps.',
        example: 'Una bufada que fa dos impulsos ràpids, per a un doble salt.',
        drawing: 'Cada gest, curt o llarg, fa un impuls de 0,1 s en començar.',
        params: ['Quant dura cada impuls, i també la pausa entre dos impulsos.', 'Quants impulsos fa cada gest.'],
      },
      repeat: {
        what: 'Mentre dura el gest, la sortida s’encén i s’apaga una vegada i una altra, el nombre de vegades per segon indicat, i s’atura quan acaba el gest. Amb una espera inicial, la sortida es queda primer encesa aquest temps, com un botó mantingut, i després comença a repetir.',
        when: 'Per a una acció que demana prémer moltes vegades seguides.',
        example: 'Disparar una vegada i una altra una arma de tret a tret mentre dura una bufada.',
        drawing: 'El gest curt fa dos impulsos. El gest llarg fa un impuls cada 0,1 s fins que acaba.',
        params: ['El nombre d’impulsos en cada segon.', 'Quant de temps es queda encesa la sortida abans de començar a repetir; amb 0, repeteix des del principi.'],
      },
      force_off: {
        what: 'Quan el gest s’ha mantingut el temps indicat, la sortida queda apagada mentre duri, facin el que facin els altres gestos d’aquesta sortida, i s’anul·la una commutació que l’hagués deixat encesa. Només actua sobre els gestos que van abans en el perfil, i mai no encén la sortida. El seu dibuix porta una fila més, «Altres gestos», que manté la sortida encesa tota l’estona perquè se’n vegi l’efecte.',
        when: 'Per assegurar-se que una acció està apagada, per exemple per anul·lar una commutació sense haver de recordar si estava encesa.',
        example: 'Deixar de córrer amb una xuclada, encara que córrer s’hagués commutat amb un altre gest.',
        drawing: 'Una fila més, «Altres gestos», manté la sortida encesa tota l’estona. La sortida s’apaga mentre dura cada gest i torna a encendre’s quan acaba.',
        params: ['Quant de temps cal mantenir el gest perquè la sortida s’apagui a la força; amb 0, s’apaga de seguida.'],
      },
      delay_on: {
        what: 'La sortida només s’activa si el gest dura més que el retard; deixar-lo anar abans l’anul·la, així que un gest curt no fa res. Passat el retard, la sortida pot continuar activa mentre duri el gest, commutar o fer un impuls de la durada indicada.',
        when: 'Per a una acció que no ha de passar sense voler: un gest curt o casual no fa res.',
        example: 'Llançar una granada només si s’ha mantingut una bufada un segon.',
        drawing: 'Els gestos curts no fan res. El gest llarg encén la sortida 1 s després de començar, fins que acaba.',
        params: [
          'Quant ha de durar el gest perquè s’activi la sortida.',
          'Què fa la sortida passat el retard: amb 0, continua activa mentre duri el gest; amb 1, commuta; amb un altre valor, fa un impuls d’aquella durada en mil·lisegons.',
        ],
      },
      tap: {
        what: 'Un gest més breu que el temps indicat compta com a toc: en acabar, la sortida fa un impuls de la durada indicada. Un gest més llarg no fa res, així que el mateix gest mantingut pot servir per a una altra cosa.',
        when: 'Perquè un gest serveixi per a dues coses: un toc ràpid per a una, i el mateix gest mantingut, amb «Retard en activar», per a l’altra.',
        example: 'Una xuclada ràpida recarrega, i una de llarga obre el mapa.',
        drawing: 'Cada gest curt fa un impuls de 0,1 s just en acabar. El gest llarg no fa res.',
        params: ['El màxim que pot durar un gest perquè compti com a toc.', 'Quant dura l’impuls després del toc; amb 1, commuta la sortida en lloc d’això.'],
      },
      delay_off: {
        what: 'La sortida s’encén amb el gest i continua encesa el temps indicat després que acabi. Un gest nou dins d’aquest temps la manté encesa.',
        when: 'Per a una acció que ha de durar una mica més que el gest, o per unir gestos ràpids en un sol toc llarg.',
        example: 'Continuar corrent un segon després d’acabar una bufada.',
        drawing: 'La sortida continua encesa 1 s més que cada gest. Amb dos gestos curts seguits, continua encesa des del primer gest fins a 1 s després del segon.',
        params: ['Quant de temps continua encesa la sortida després d’acabar el gest.'],
      },
      delayed_latch: {
        what: 'La sortida està activa mentre dura el gest. Si el gest es manté el temps indicat, la sortida s’enganxa i continua encesa després que acabi. El gest següent la deixa anar: la sortida s’apaga quan acaba aquest gest.',
        when: 'Perquè un mateix gest faci dues coses: curt, funciona com un botó mantingut; llarg, deixa l’acció encesa.',
        example: 'Una bufada curta avança mentre dura, i una de llarga continua avançant fins a la bufada següent.',
        drawing: 'Els gestos curts funcionen com sempre. El gest llarg enganxa la sortida, que continua encesa fins al final del dibuix.',
        params: ['Quant de temps cal mantenir el gest perquè la sortida s’enganxi.'],
      },
      greater_than: {
        what: 'La sortida s’activa quan el gest passa del percentatge indicat i s’apaga quan torna a baixar. Amb un segon percentatge més baix, només s’apaga per sota d’aquest, i així una pressió que oscil·la al voltant del primer no l’encén i l’apaga sense parar. En un tub, 0 % és el llindar fort i 100 % el màxim; en el joystick, quant s’empeny.',
        when: 'Per donar una segona acció a un gest fort, o al final del recorregut del joystick.',
        example: 'Córrer només quan el joystick passa del 90 %.',
        drawing: 'La pressió puja de 0 a 100 % i torna a baixar. La sortida està activa mentre la pressió passa del 50 %.',
        params: ['El percentatge a partir del qual s’activa la sortida.', 'El percentatge per sota del qual es torna a apagar; amb 0, val el primer.'],
      },
      less_than: {
        what: 'La sortida està activa mentre el gest es queda per sota del percentatge indicat, i s’apaga quan l’assoleix. També està activa en repòs, sense cap gest. En un tub, 0 % és el llindar fort i 100 % el màxim; en el joystick, quant s’empeny.',
        when: 'Per a una acció que ha d’estar activa tret que el gest sigui fort o el joystick s’empenyi molt.',
        example: 'Mantenir premuda la tecla de caminar mentre el joystick s’empeny menys de la meitat, de manera que una empenta petita camina i una de gran corre.',
        drawing: 'La pressió puja de 0 a 100 % i torna a baixar. La sortida està activa en repòs, s’apaga quan la pressió arriba al 50 % i es torna a encendre quan baixa d’aquí.',
        params: ['El percentatge per sota del qual la sortida està activa.'],
      },
      duty: {
        what: 'Mentre dura el gest, la sortida s’encén una vegada a cada període i es queda encesa una part del període: com més fort el gest, més estona, des de 0,1 s fins al període sencer. Així, una tecla de tot o res fa un efecte gradual, com un gallet.',
        when: 'Per treure un efecte gradual d’un botó o una tecla de tot o res.',
        example: 'Prémer la tecla d’avançar més estona a cada període com més forta és la bufada, de manera que una bufada fluixa avança a poc a poc i una de forta, més de pressa.',
        drawing: 'La pressió puja de 0 a 100 % i torna a baixar. Amb un període d’1 s, només hi caben tres períodes: la sortida està encesa 0,1 s en el primer, gairebé tot el segon i menys de la meitat del tercer.',
        params: ['Quant dura cada període.'],
      },
    } as Record<string, { what: string; when: string; example: string; drawing: string; params: string[] }>,
    guideTitle: 'Com funciona cada comportament',
    guideIntro: 'El comportament d’un gest diu què fa la seva sortida amb el temps. Cada dibuix mostra un gest a dalt i el que fa la sortida a sota.',
    guideReadOnly: 'Només explica: res del que hi ha aquí no canvia el perfil.',
    guideOpen: 'Explicar els comportaments',
    guideList: 'Comportaments',
    guideWhat: 'Què fa',
    guideWhen: 'Quan serveix',
    guideExample: 'Exemple',
    guideSettings: 'Ajustos',
    guideNoSettings: 'No té ajustos.',
    guideDefault: (value: string, unit: string) => `Si es deixa buit, el comandament fa servir ${value}${unit}.`,
    guideGesture: 'Gest',
    guideOutput: 'Sortida',
    guideOthers: 'Altres gestos',
    guideScenarios: {
      short: 'Gest curt (0,2 s)',
      long: 'Gest llarg (1,5 s)',
      double: 'Dos gestos curts',
      ramp: 'Pressió de 0 a 100 % i tornada',
    } as Record<string, string>,
    guideSeconds: (seconds: number) => `${seconds} s`,
    guideTimeline: (name: string, drawing: string) => `Dibuix de «${name}» durant 3 segons, amb el gest a dalt i la sortida a sota. ${drawing}`,
    guideClose: 'Tancar',
  },

  gestureSelector: {
    title: (output: string) => `Quin gest activa ${output}?`,
    description: 'Tria un gest. Si ja fa una altra cosa, la continuarà fent també.',
    free: 'Lliure',
    current: (output: string) => `Ara: ${output}`,
    alreadyTriggers: 'Ja activa aquest botó',
    groupsAria: 'Tub, llavi o joystick',
    cancel: 'Cancel·lar',
  },

  fixedRows: {
    title: 'Files que aquesta versió no canvia',
    help: 'Files del perfil que aquí no s’editen, com ara zones del joystick, ratolí, teclat o seqüències. Es conserven tal com són, i les que el comandament no executa diuen per què. El full CSV també les edita.',
    editInSheet: 'Editar al full',
    editInSheetAria: (row: number) => `Editar al full: fila ${row}`,
  },

  sheet: {
    surface: {
      label: 'Com es veu el perfil',
      visual: 'Visual',
      sheet: 'Full CSV',
    },
    help: 'Totes les files del perfil tal com les desa el fitxer CSV. Un canvi aquí canvia el mateix perfil que la vista visual, i desfer el torna enrere (Ctrl+Z).',
    tabsLabel: 'Fulls del perfil',
    preferences: 'Preferències',
    otherSheet: 'El comandament no executa aquest full: es conserva tal com és.',
    readOnly: 'A la maqueta, el full només es pot mirar.',
    rowsMoving: {
      notDone: 'No s’ha fet: les files encara estaven canviant. Torna-ho a provar.',
      confirmAgain: 'Les files encara estan canviant: torna a confirmar la cel·la.',
      rowGone: (cell: string, text: string) =>
        text === '' ? `La fila de ${cell} ja no hi és.` : `La fila de ${cell} ja no hi és: no s’ha escrit «${text}».`,
      notWritten: (cell: string, text: string) =>
        text === '' ? `No s’ha buidat ${cell}: les files encara estaven canviant.` : `No s’ha escrit «${text}» a ${cell}: les files encara estaven canviant.`,
    },
    grid: {
      label: (sheet: string) => `Files de ${sheet}`,
      help: 'Les fletxes passen d’una cel·la a una altra. Per editar una cel·la: Retorn, F2 o «Editar la cel·la». Retorn confirma i baixa; Tab confirma i passa a la dreta; Esc cancel·la. Un número de fila en selecciona la fila (amb Ctrl o Maj, diverses). Ctrl+C copia les files seleccionades o la cel·la; Ctrl+V enganxa des de la cel·la que té el focus.',
      rowColumn: 'Fila',
      column: (letter: string) => `Columna ${letter}`,
      rowHeader: (row: number) => `Fila ${row}`,
      cell: (letter: string, row: number, value: string) => (value === '' ? `${letter}${row}, buida` : `${letter}${row}: ${value}`),
      readOnlyCell: (letter: string, row: number, value: string) => `${letter}${row}: ${value}, només de lectura`,
      fileName: 'El nom del fitxer el posa l’aplicació: el nom del perfil es canvia a «Dades del perfil».',
      editLabel: (letter: string, row: number) => `Editar ${letter}${row}`,
      suggestions: (letter: string) => `Suggeriments per a la columna ${letter}`,
      noRows: 'Aquest full no té files.',
      selection: (count: number) => f.plural(count, { one: `${count} fila seleccionada`, other: `${count} files seleccionades` }),
    },
    columns: {
      output: 'Sortida',
      function: 'Funció',
      inputs: 'Entrades',
      notes: 'Notes',
      action: 'Acció',
    },
    toolbar: {
      label: 'Cel·la i files',
      editCell: 'Editar la cel·la',
      insertRow: 'Inserir una fila',
      deleteRows: 'Esborrar files',
      moveUp: 'Pujar',
      moveDown: 'Baixar',
    },
    marks: {
      notRun: (why: string) => `El comandament no executa aquesta fila: ${why}`,
      legendNotRun: 'Files que el comandament no executa',
      live: 'S’està enviant ara',
      notRunWord: 'el comandament no l’executa',
      finding: (severity: string, what: string, why: string) => `${severity}. ${what} ${why}`,
    },
  },

  modeSettings: {
    title: 'Només en aquest mode',
    help: 'Ajustos que canvien quan aquest mode està actiu. Els altres modes fan servir el valor del perfil.',
    elsewhere: (value: string) => `a la resta del perfil: ${value}`,
    remove: 'Treure',
    inModeAria: (setting: string, mode: number) => `${setting} al mode ${mode}`,
    removeAria: (setting: string, mode: number) => `Treure «${setting}» del mode ${mode}`,
    add: 'Afegir un ajust',
    addAria: (mode: number) => `Afegir un ajust només per al mode ${mode}`,
    setting: 'Ajust',
    confirmAdd: 'Afegir',
    settingAria: (mode: number) => `Ajust per al mode ${mode}`,
    confirmAddAria: (mode: number) => `Afegir al mode ${mode}`,
    cancel: 'Cancel·lar',
    written: (text: string) => `Al fitxer hi diu «${text}».`,
    zeroUsesShared: 'Amb 0, el mode pren el valor comú a xuclada i bufada.',
  },

  gestureOutput: {
    wideCell: (long: string | null, gesture: string) =>
      long ? `— ${long}. Canviar el que fa «${gesture}»` : `— Canviar el que fa «${gesture}»`,
  },

  live: {
    tube: (n: number) => ['Esquerre', 'Central', 'Dret', 'Lateral'][n - 1] ?? '',
    /** The name of a bar's tube: «barra» is feminine, «Esquerra (PS1)». */
    barName: (n: number) => ['Esquerra', 'Central', 'Dreta', 'Lateral'][n - 1] ?? '',
    board: (n: number) => `(PS${n})`,
    sensorTube: (n: number, tube: string) => `${tube} (PS${n})`,
    sipScale: 'xuclada −100 %',
    puffScale: 'bufada +100 %',
    soft: 'suau',
    hard: 'forta',
    notMounted: 'No muntat en aquest comandament',
    noSignal: 'Sense senyal: no hi ha cap comandament connectat.',
    joystick: 'Palanca analògica esquerra',
    rightStick: 'Palanca analògica dreta',
  },

  outputSelector: {
    title: (input: string) => `Què fa «${input}»?`,
    addTitle: (input: string) => `Què més fa «${input}»?`,
    description: 'Tria el tipus de sortida i després la sortida. No cal escriure res.',
    categoriesAria: 'Tipus de sortida',
    outputsAria: 'Sortida',
    categories: {
      buttons: 'Botons',
      triggers: 'Gallets',
      leftStick: 'Palanca esquerra',
      rightStick: 'Palanca dreta',
      dpad: 'Creueta',
      mode: 'Mode',
    },
    nothing: 'Res',
    remove: 'No fer res',
    removeHelp: 'Aquest gest no farà res al perfil.',
    current: 'Ara',
    inGame: (action: string) => `Al joc: ${action}`,
    cancel: 'Cancel·lar',
  },

  sensitivity: {
    live: 'Pressió en directe',
    sameInAllModes: 'La mateixa en tots els modes.',
    exceptInModes: 'La mateixa en tots els modes, excepte el que un mode canviï a «Només en aquest mode».',
    sip: 'Xuclada',
    puff: 'Bufada',
    // The levels agree with «xuclada» and «bufada», which are feminine: «Xuclada forta».
    levels: {
      soft: 'Suau',
      hard: 'Forta',
      maximum: 'Màxima',
    },
    // The name of a threshold's slider: it contains what is seen in its row («Xuclada suau»).
    controlAria: (column: string, level: string) => `llindar de la ${f.lowercase(column)} ${f.lowercase(level)}`,
    lower: (what: string) => `Baixar ${what}`,
    raise: (what: string) => `Pujar ${what}`,
    valueAria: (what: string) => `${what}: valor`,
    block: {
      lip: 'Llavi',
      lightsAndSound: 'Llums i so',
      missingPart: {} as Record<string, string | undefined>,
      link: 'Enllaçar el recorregut per direcció',
      links: { none: 'Cap', horizontal: 'Esquerra i dreta', vertical: 'Amunt i avall', all: 'Les quatre' },
      options: {
        mouse_response_curve: ['Lineal', 'Mixta', 'Progressiva'],
        joystick_dead_zone_shape: ['Quadrada', 'Rodona'],
        enable_swap_inputs: ['Desactivat', 'Activat'],
        digital_out_1: ['Apagada', 'Encesa'],
        digital_out_2: ['Apagada', 'Encesa'],
      } as Record<string, string[] | undefined>,
      title: 'Sensibilitat',
      controllerTitle: 'Sensibilitat del comandament',
      controllerHelp:
        'És el valor que fan servir tots els jocs que no defineixen el seu. Els valors que ja té fixats cada joc no canvien. Es desa al comandament, no al perfil: el perfil exportat no el porta.',
      origin: { game: FROM_THIS_GAME, controller: FROM_CONTROLLER, factory: FACTORY },
      shared: 'Comú a xuclada i bufada',
      sharedHelp: '«Comú a xuclada i bufada»: la xuclada i la bufada comparteixen aquest valor fins que es canvia el d’una de les dues.',
      reset: 'Restablir',
      useFactory: 'Tornar al valor de fàbrica',
      resetAria: (what: string) => `Restablir: ${f.lowercase(what)}`,
      useFactoryAria: (what: string) => `Tornar al valor de fàbrica: ${f.lowercase(what)}`,
      controllerAtFactory: 'El comandament encara no té valors desats: es mostren els de fàbrica fins que se’n canviï algun.',
      controllerNotConnected:
        'Sense comandament connectat no se’n coneixen els valors: es mostren els de fàbrica fins que es connecti. El que es canviï aquí es queda a l’aplicació i només es desa al comandament en desar amb el comandament connectat.',
      overridden: (value: string) => `Aquest joc fa servir el seu (${value}), no el del comandament.`,
      inMode: (mode: number, value: string) => `En el mode ${mode} val ${value}.`,
      cannotBeUsed: 'No es compleix',
      problem: (text: string) => `${text}.`,
      problemsWithoutRowTitle: 'El que el comandament no pot complir d’aquesta sensibilitat',
      noRowToRemove: (what: string) =>
        `Aquest joc no té cap fila de «${what}» per treure, així que no ha canviat res. S’arregla canviant algun dels valors que xoquen: aquí (queda com a valor d’aquest joc) o a «${FROM_CONTROLLER}».`,
      noGameRow: (what: string) =>
        `Aquest joc no té cap fila de «${what}» per treure. S’arregla canviant algun dels valors que xoquen: aquí (queda com a valor d’aquest joc) o a «${FROM_CONTROLLER}».`,
    },
    prefs: {
      sip_puff_threshold_soft: { name: 'Llindar suau (xuclada i bufada)' },
      sip_puff_threshold: { name: 'Llindar fort (xuclada i bufada)' },
      sip_puff_maximum: { name: 'Màxim (xuclada i bufada)' },
      sip_threshold_soft: { name: 'Llindar suau de la xuclada' },
      sip_threshold: { name: 'Llindar fort de la xuclada' },
      sip_maximum: { name: 'Màxim de la xuclada' },
      puff_threshold_soft: { name: 'Llindar suau de la bufada' },
      puff_threshold: { name: 'Llindar fort de la bufada' },
      puff_maximum: { name: 'Màxim de la bufada' },
      sip_puff_delay_soft: {
        name: 'Espera del gest suau',
        help: 'El que dura un gest suau abans de comptar. Més llarg evita gestos involuntaris.',
      },
      joystick_deflection_minimum: {
        name: 'Recorregut mínim del joystick',
        help: 'El que s’ha de moure perquè compti. Més alt evita moviments involuntaris.',
      },
      joystick_deflection_maximum: {
        name: 'Recorregut del joystick',
        help: 'El que s’ha de moure per arribar al topall. Més baix, més sensible.',
      },
      deflection_multiplier_up: {
        name: 'Guany cap amunt',
        help: 'Multiplica el recorregut del joystick cap amunt. 100 és el valor neutre.',
      },
      deflection_multiplier_down: {
        name: 'Guany cap avall',
        help: 'Multiplica el recorregut del joystick cap avall. 100 és el valor neutre.',
      },
      deflection_multiplier_left: {
        name: 'Guany cap a l’esquerra',
        help: 'Multiplica el recorregut del joystick cap a l’esquerra. 100 és el valor neutre.',
      },
      deflection_multiplier_right: {
        name: 'Guany cap a la dreta',
        help: 'Multiplica el recorregut del joystick cap a la dreta. 100 és el valor neutre.',
      },
      joystick_D_Pad_inner: {
        name: 'Anell interior de la creueta',
        help: 'Fins on es mou el joystick sense prémer la creueta. Més baix, més sensible.',
      },
      joystick_D_Pad_outer: {
        name: 'Anell exterior de la creueta',
        help: 'Des d’on es prem la creueta amb força. Més baix, més sensible.',
      },
      mouse_speed: {
        name: 'Velocitat del ratolí',
        help: 'Com de ràpid es mou el punter amb el joystick. 100 és el valor neutre.',
      },
      mouse_response_curve: {
        name: 'Corba del ratolí',
        help: 'Com creix la velocitat del punter amb el recorregut del joystick.',
      },
      brightness: {
        name: 'Brillantor dels LED',
        help: 'Com de brillants són els LED del comandament. A 0 queden apagats; un avís mai no baixa del 10 %.',
      },
      volume: {
        name: 'Volum del brunzidor',
        help: 'Com de fort sonen els bips del brunzidor. A 0 no sona.',
      },
      digital_out_1: {
        name: 'Sortida digital 1',
        help: 'Tanca el contacte del jack OUT 1 mentre el comandament està en marxa.',
      },
      digital_out_2: {
        name: 'Sortida digital 2',
        help: 'Tanca el contacte del jack OUT 2 mentre el comandament està en marxa.',
      },
      lip_position_minimum: {
        name: 'Llavi: recorregut mínim',
        help: 'Quant s’ha de moure la peça del llavi perquè compti. Pujar-lo evita que s’activi en recolzar el llavi en repòs. Cal el sensor de llavi.',
      },
      enable_swap_inputs: {
        name: 'Canviar el llavi per una altra entrada',
        help:
          'Amb el tub lateral, un gest llarg en el sentit contrari al del canvi de perfil activa el canvi: la següent entrada del broquet o del joystick que s’activi s’intercanvia amb el llavi. El mateix gest el desfà. Cal el sensor de llavi.',
      },
      lip_position_maximum: {
        name: 'Llavi: recorregut màxim',
        help: 'Quant es mou la peça del llavi per donar el senyal complet. Baixar-lo ajuda si costa arribar a fons. Ha de quedar com a mínim 5 punts per sobre del mínim.',
      },
      joystick_dead_zone_shape: {
        name: 'Forma de la zona morta',
        help: 'La rodona es nota igual en qualsevol direcció; la quadrada, eix per eix.',
      },
    },
    units: {
      percent: ' %',
      milliseconds: ' ms',
    } as Record<string, string | undefined>,
    problems: {
      origins: { game: 'd’aquest joc', controller: 'del comandament', factory: 'de fàbrica' },
      value: (label: string, value: number, origin: string) => `«${label}» (${value} %, ${origin})`,
      invalidRow: (text: string, min: number, max: number) =>
        `la fila d’aquest perfil diu «${text}», que no és vàlid (ha de ser un nombre enter de ${min} a ${max}): el comandament la ignora`,
      softBelowMinimum: (who: string, minimum: number) =>
        `${who} ha de ser ${minimum} % o més (l’alliberament és la meitat del suau i necessita un punt de marge)`,
      notBelow: (lower: string, greater: string, gap: number) =>
        `${lower} ha de quedar per sota de ${greater} (com a mínim ${gap} ${isOne(gap) ? 'punt' : 'punts'} de diferència)`,
      over100: (who: string) => `${who} no pot passar del 100 %`,
      chain: (detail: string) =>
        `${detail}; per això el comandament descarta els llindars d’aquesta sensibilitat i fa servir els de fàbrica`,
    },
  },

  advanced: {
    title: 'Avançat',
    outputJack: 'Jack de sortida',
    titleFor: (name: string) => `Ajustos avançats de «${name}»`,
    noProfileTitle: NO_PROFILE_TITLE,
    noProfile: NO_PROFILE_HINT,
    noProfileNote: 'Cada joc té els seus i es desen dins del seu perfil, així que primer cal triar-ne un.',
    goToGames: 'Anar a Jocs',
    loading: 'Carregant els ajustos avançats…',
    loadError: 'No s’han pogut carregar els ajustos avançats',
    retry: 'Tornar-ho a provar',
    noController:
      'Sense el comandament connectat es veuen i es canvien igual, i «Desar» ofereix deixar-los al PC, al perfil. Amb el comandament connectat, «Desar» els hi deixa fixos.',
    warningsTitle: 'Llindars fora d’ordre',
    warningsText:
      'No es podran desar fins que estiguin en ordre: alliberament, suau, fort i màxim, cadascun com a mínim un punt per sobre de l’anterior.',
    problemsTitle: (n: number) => (isOne(n) ? `${n} ajust d’aquest perfil no és vàlid` : `${n} ajustos d’aquest perfil no són vàlids`),
    problemsText:
      'No són vàlids, així que ni un comandament que llegís aquests ajustos no els aplicaria: faria servir en lloc seu el de la sensibilitat o el de fàbrica. Restablir-los els treu del perfil.',
    notAppliedTitle: 'El comandament connectat encara no aplica aquests ajustos',
    notApplied:
      'Es desen al perfil, però el comandament d’avui no els llegeix: continua fent servir la sensibilitat (la d’aquest joc o, si no la defineix, la del comandament) o els valors de fàbrica. Aquí es veu el valor del perfil i, en els ajustos que es canvien en aquest joc, el que fa servir el comandament.',
    notAppliedRow: (value: string, origin: string) => `El comandament encara no l’aplica: fa servir ${value} (${f.lowercase(origin)}).`,
    problem: (name: string, reason: string) => `${name}: ${reason}`,
    notValid: 'No és vàlid',
    fullName: (label: string, direction: Direction | null, sensor: number | null) =>
      sensor === null
        ? label
        : direction === null
          ? `${label} del ${tubeOf(sensor)}`
          : `${label} de la ${DIRECTION[direction] ?? direction} del ${tubeOf(sensor)}`,
    fieldAria: (name: string) => `${name}: valor`,
    group: {
      fromThisGame: (n: number) => (n === 0 ? 'Tot de fàbrica' : isOne(n) ? `${n} valor d’aquest joc` : `${n} valors d’aquest joc`),
      unsaved: 'Sense desar',
      reset: 'Restablir aquest grup',
      resetAria: (group: string) => `Restablir aquest grup: ${group}`,
      tube: (n: number) => `(PS${n})`,
    },
    sections: {
      general: 'Del tub',
      puff: 'Bufada',
      sip: 'Xuclada',
    },
    origin: {
      own: FROM_THIS_GAME,
      general: 'De la sensibilitat',
      factory: FACTORY,
    },
    unsavedField: 'Sense desar',
    reset: 'Restablir',
    resetAria: (name: string) => `Restablir: ${name}`,
    resetAll: 'Restablir-ho tot',
    kpa: (value: string) => `≈ ${value} kPa`,
    yes: 'Sí',
    no: 'No',
    preset: {
      button: 'Tub esquerre com a gallet proporcional',
      text:
        'És un preajust: posa el tub esquerre com a gallet proporcional (alliberament 3, suau 6, fort 12 i màxim 60 %), tant en xuclada com en bufada. De fàbrica, el comandament fa servir 8/40/70 als quatre tubs.',
    },
  },

  params: {
    max_pressure: { label: 'Pressió màxima', description: 'Pressió que es pren com a 100 %' },
    gesture_margin: { label: 'Marge del gest', description: 'Evita que el gest parpellegi en deixar-lo anar' },
    release_threshold: { label: 'Llindar d’alliberament', description: 'Per sota d’aquest llindar es deixen anar les entrades' },
    soft_threshold: { label: 'Llindar suau', description: 'A partir d’aquí s’activa l’entrada suau' },
    hard_threshold: { label: 'Llindar fort', description: 'A partir d’aquí s’activa l’entrada forta' },
    maximum: { label: 'Màxim', description: 'Aquí la sortida proporcional arriba al topall' },
    soft_delay: { label: 'Retard del suau', description: 'Espera abans d’activar l’entrada suau' },
    useful_travel: { label: 'Recorregut útil', description: 'Quina part del recorregut del joystick es fa servir del centre fins al topall' },
    dead_zone: { label: 'Zona morta', description: 'Part central del recorregut que no mou l’eix' },
    curve: { label: 'Corba', description: 'Forma de la corba (1 = recta)' },
    invert_x: { label: 'Invertir l’eix X', description: 'Inverteix l’eix X (esquerra ↔ dreta)' },
    invert_y: { label: 'Invertir l’eix Y', description: 'Inverteix l’eix Y (amunt ↔ avall)' },
    startup_samples: { label: 'Mostres d’arrencada', description: 'Mostres amb què es calcula el zero en arrencar' },
    max_zero_distance: { label: 'Distància màxima al zero desat', description: 'Un zero nou més allunyat que això del desat es rebutja' },
    flat_band: { label: 'Banda de lectura plana', description: 'Quant es pot moure la lectura perquè es consideri plana' },
    flat_time: { label: 'Temps de lectura plana', description: 'Temps de lectura plana abans de tornar a calcular el zero' },
    max_rezero_step: { label: 'Salt màxim en recalcular el zero', description: 'El màxim que pot canviar el zero cada vegada que es recalcula' },
  },
  paramUnits: {
    counts: 'comptes',
    samples: 'mostres',
  },
  groups: {
    sensor: (n: number) => f.uppercase(tubeOf(n).charAt(0)) + tubeOf(n).slice(1),
    joystick: 'Joystick',
    auto_zero: 'Zero automàtic',
  },
  modeStates: {
    not_usb: (channel: string) =>
      `${channel === '' ? 'No té canal' : `El seu canal és «${channel}», no usb ni both`}: el comandament entra en aquest mode quan una fila canvia de mode, però no n’executa cap fila, ni tan sols la que canvia de mode. Per sortir-ne, canvia de ranura o desconnecta el comandament.`,
    ignored: (max: number) => `El comandament només carrega ${max} modes: a aquest no hi arriba mai.`,
    misread:
      'A partir d’aquí el comandament numera els modes d’una altra manera: el que es veu no és el que executa. Fins que no es corregeixi no es pot desar el perfil, i l’error diu quina cel·la cal revisar.',
  },
  rowReasons: {
    unsupported_setting: 'ajust del perfil no admès en aquesta versió',
    invalid_setting_value: (min: number, max: number) => `valor no vàlid: el comandament admet un nombre enter de ${min} a ${max}`,
    unsupported_sequence: 'seqüència d’entrades no admesa en aquesta versió',
    unsupported_input: 'entrada no admesa en aquesta versió',
    unsupported_function: 'funció no admesa en aquesta versió',
    unsupported_output: 'sortida no admesa en aquesta versió',
    playstation_output: (xbox: string) => `sortida de PlayStation; en aquest comandament equival a «${xbox}»`,
    sensor_not_fitted: (sensor: number) => `${tubeOf(sensor)} (PS${sensor}) no muntat`,
    lip_not_fitted: 'sensor de llavi no muntat',
    joystick_not_fitted: 'joystick no muntat',
    in_jack_not_fitted: 'aquesta placa no té jack IN',
    mode_not_usb: 'aquest mode no és d’USB: el comandament no n’executa les files',
    mode_ignored: (max: number) => `el comandament només carrega ${max} modes: aquest no l’executa`,
    mode_misread: 'el comandament numera els modes d’una altra manera a partir d’aquí: fins que no es corregeixi no es pot desar el perfil',
    mode_ends_early: (row: number) => `el comandament acaba aquest mode a la fila ${row}: no llegeix aquesta fila com a part del mode`,
    too_many_rows: (max: number) => `el comandament carrega com a màxim ${max} files per mode: aquesta passa del límit`,
    row_too_long: (max: number) => `la fila passa de ${max} bytes: el comandament no la llegeix`,
  },
  advancedReasons: {
    unknown_setting: 'aquesta versió de l’aplicació no coneix aquest ajust: es deixa tal com està',
    repeated_key: 'aquesta clau apareix més d’una vegada: val l’última fila',
    looks_like_fraction: (value: string, percentage: string) => `sembla una fracció (${value}) i no un percentatge (${percentage})`,
    value_edge_space: (name: string, space: string, atStart: boolean) =>
      `el valor de «${name}» porta ${space} ${atStart ? 'al principi' : 'al final'}, que el comandament no treu i per això no el llegeix com a nombre; esborra aquest espai`,
    ambiguous_thousands: (text: string, name: string, digits: string) =>
      `«${text}» és ambigu a «${name}»: no se sap si són mil o un amb tres decimals; escriu-lo sense separadors (${digits})`,
    not_a_number: (text: string, name: string) => `«${text}» no és un nombre (a «${name}»)`,
    not_finite: (name: string) => `«${name}» ha de ser un nombre`,
    out_of_range: (value: string, name: string, min: string, max: string) =>
      `${value} no és vàlid per a «${name}»: ha d’estar entre ${min} i ${max}`,
    not_integer: (name: string) => `«${name}» ha de ser un nombre enter`,
    not_zero_or_one: (name: string) => `«${name}» ha de ser 0 o 1`,
    repeated_rows: (times: number) => `la clau apareixia ${times} ${isOne(times) ? 'vegada' : 'vegades'}: només es queda l’última fila`,
    name_had_spaces: 'el nom portava espais de més',
    name_saved_as: (name: string, key: string) => `el nom «${name}» es desa com a ${key}`,
    value_had_spaces: 'el valor portava espais de més',
    value_saved_as: (value: string, saved: string) => `el valor «${value}» es desa com a ${saved}`,
    edge_space_not_sent: (field: string, space: string, atStart: boolean) =>
      `${field} portava ${space} ${atStart ? 'al principi' : 'al final'}, que el comandament no trauria, però no li arriba: s’envia i es desa sense aquest espai`,
    sent_as: (field: string, text: string) => `${field} s’envia i es desa com a «${text}»`,
    fields: { name: 'el nom', value: 'el valor' },
    space: (code: number) =>
      code === 0xa0 ? 'un espai indivisible (U+00A0)' : `un caràcter d’espai en blanc (U+${code.toString(16).toUpperCase().padStart(4, '0')})`,
    withUnit: (value: string, unit: string) => (unit === '' ? value : `${value} ${unit}`),
  },
  problems: {
    filename_missing: 'Falta el nom del fitxer a la cel·la A2 del primer full.',
    filename_unsafe:
      'El nom del fitxer de la cel·la A2 no és vàlid: ha d’acabar en .csv i no pot tenir espais, cometes dobles, barres, barres inverses, dos punts, asteriscs, signes d’interrogació, angles ni barres verticals.',
    filename_reserved: 'El nom del fitxer de la cel·la A2 està reservat per Windows (CON, NUL, COM1…): cal triar-ne un altre.',
    filename_too_long: 'El nom del fitxer de la cel·la A2 passa de 31 caràcters, que és el màxim que admet el comandament.',
    filename_is_prefs:
      'El nom del fitxer de la cel·la A2 és el del fitxer on el comandament desa la seva sensibilitat: un perfil no pot tenir aquest nom.',
    filename_is_default:
      'El nom del fitxer de la cel·la A2 és el del perfil de reserva del QuadStick: és millor donar un altre nom a aquest perfil.',
    too_many_modes: 'El perfil té més de 16 modes: a partir d’aquest, no s’executen mai.',
    too_many_rows: 'Aquest mode té més de 128 files: a partir d’aquesta, el comandament no les llegeix.',
    channel_inexact: 'El canal del mode (cel·la C) no és exactament usb, bluetooth, both ni none.',
    channel_both_needs_newer_firmware: 'El canal «both» només funciona amb una versió més recent del QuadStick.',
    mouse_keyboard_usb_only: 'En un QuadStick, el ratolí i el teclat només funcionen pel canal USB: en aquest mode no farien res.',
    setting_has_no_effect: 'El QuadStick desa aquest ajust, però no en fa res.',
    value_meaning_changed: 'Aquest valor no significa el mateix en les versions antigues del QuadStick que en les noves.',
    boot_usb_hides_drive: 'Amb aquest mode USB en arrencar, el QuadStick deixa d’aparèixer com a unitat de disc.',
    mode_usb_hides_drive: 'Mentre aquest mode estigui actiu, el QuadStick deixa d’aparèixer com a unitat de disc.',
    row_without_output: 'Aquesta fila no té sortida a la columna A: no fa res.',
    legacy_output_name: 'Aquesta sortida fa servir un nom antic del QuadStick: el seu firmware encara l’admet, tot i que no és a la llista del programa oficial.',
    unknown_output: 'Aquesta sortida (columna A) no és cap de les que coneix el QuadStick.',
    reset_quadstick_bootloader:
      'Aquesta sortida reinicia el QuadStick i, si es manté premut el polsador, el deixa en mode d’actualització.',
    legacy_input_name: 'Aquesta entrada fa servir un nom antic del QuadStick: el seu firmware encara l’admet, tot i que no és a la llista del programa oficial.',
    unknown_input: 'Aquesta entrada no és cap de les que coneix el QuadStick: cal corregir-la o deixar-la en blanc.',
    empty_function: 'La funció de la columna B és buida: es pren com a «normal».',
    inexact_function: 'La funció de la columna B no és exactament cap de les que coneix el QuadStick.',
    extra_function_numbers: 'La funció de la columna B porta més nombres dels que fa servir: els que sobren no compten.',
    function_number_not_integer: 'Un nombre de la funció de la columna B no és un nombre enter.',
    function_number_negative: 'Un nombre de la funció de la columna B és negatiu, i la funció no els admet.',
    function_number_too_large: 'El primer nombre de la funció de la columna B passa de 16383, que és el màxim que hi cap.',
    function_number_out_of_range: 'Un nombre de la funció de la columna B surt de l’interval que se sap que funciona.',
    mode_setting_in_wrong_column: 'Aquest ajust del mode porta el valor a la columna B, i ha d’anar a la C.',
    mode_setting_without_value: 'Aquest ajust del mode no té valor a la columna C.',
    mode_setting_not_integer: 'El valor d’aquest ajust del mode ha de ser un nombre enter.',
    setting_too_large: 'El valor d’aquest ajust és un nombre massa gran per al comandament.',
    unknown_setting: 'Aquest ajust no és cap dels que coneix el QuadStick.',
    setting_in_wrong_column: 'A les preferències el valor va a la columna B, i aquest és a la C.',
    setting_without_value: 'Aquest ajust no té valor a la columna B.',
    setting_not_integer: 'El valor d’aquest ajust ha de ser un nombre enter.',
    setting_out_of_range: 'El valor surt de l’interval que admet el programa oficial del QuadStick.',
    toggle_not_zero_or_one: 'Aquest ajust és de sí o no: el seu valor ha de ser 0 o 1.',
    newer_choice: 'Aquest valor és més nou que els que coneix aquesta aplicació: potser el comandament no l’entén.',
    unknown_choice: 'Aquest valor no és cap de les opcions de l’ajust.',
    paired_settings_too_close:
      'Aquest valor ha de quedar per sobre de l’ajust amb què va aparellat (per exemple, el llindar fort per sobre del suau), amb una mica de marge.',
    thresholds_too_close:
      'Els llindars de xuclada o de bufada han d’estar separats com a mínim 2 punts: el suau per sota del fort, i el fort per sota del màxim.',
    no_device_sheet:
      'No hi ha cap full del QuadStick: el fitxer ha de començar per un full «Profile Name», «Preferences» o «Infrared».',
    rows_before_first_sheet: 'Les files que hi ha abans del primer full no es llegeixen: es poden treure o moure.',
    inexact_sheet_keyword:
      'La paraula que obre aquest full a la columna A no és exactament la que espera el QuadStick, que se saltaria el full sencer.',
    row_after_mode_end:
      'Aquesta fila és després de la línia en blanc que tanca el mode, així que no es llegeix: cal pujar-la per sobre d’aquesta línia.',
    cell_line_break:
      'Una cel·la té un salt de línia, que el comandament llegiria com una altra fila: el text ha d’anar en una sola línia.',
    row_too_long_for_device: 'Aquesta fila passa de 1023 bytes, el màxim que llegeix el comandament d’un sol cop: cal escurçar-la.',
    cell_too_long: 'Aquesta cel·la passa de 63 caràcters i el comandament només llegeix els primers: cal escurçar-la.',
    unsupported_character:
      'Aquesta cel·la té un caràcter que el comandament no llegeix, i deixa de llegir allà: és millor fer servir només lletres sense accent, xifres i signes senzills.',
    row_too_long: (row: number, max: number, length: number) =>
      `La fila ${row} passa de ${max} bytes (${length}), el màxim que llegeix el comandament d’un sol cop, i amb aquesta fila el comandament no fa servir aquest perfil i posa el de fàbrica: escurça aquesta fila al fitxer del perfil (per exemple, la nota de la columna K).`,
    device_prefs_sheet_only: (row: number, cellText: string, seenAs: SeenAs) =>
      `El comandament llegeix com a preferències el full de la fila ${row} (cel·la A${row}: «${cellText}»), ${SEEN_AS[seenAs] ?? seenAs}: n’aplica els valors encara que no es vegin a la sensibilitat d’aquest joc. Si és el full de preferències, posa «Preferences» a la cel·la A${row} del fitxer del perfil; si no, canvia el que diu perquè no comenci per «Preferences».`,
    app_prefs_sheet_only: (row: number, cellText: string) =>
      `El comandament no llegeix com a preferències el full de la fila ${row} (cel·la A${row}: «${cellText}»): els seus valors es veuen a la sensibilitat d’aquest joc, però el comandament no els aplica. Només el reconeix si la cel·la diu exactament «Preferences», amb aquesta majúscula: corregeix-ho al fitxer del perfil.`,
    prefs_sheet_ends_early: (row: number, start: number, cellText: string, opens: OpenedSheet | null) =>
      `El comandament acaba el full de preferències de la fila ${start} a la fila ${row}, ${opens === null ? 'que llegeix com una línia en blanc' : `on llegeix la cel·la A${row} («${cellText}») com el principi d’${SHEET[opens] ?? opens}`}: els valors de sota no els aplica com es veuen a la sensibilitat d’aquest joc. Canvia el que diu la cel·la A${row} al fitxer del perfil.`,
    mode1_channel: (row: number, channel: string) =>
      `El canal del mode 1 (cel·la C${row}) ${channel === '' ? 'és buit' : `és «${channel}»`}, i el comandament només executa el mode 1 per usb o both: amb un altre canal no fa servir aquest perfil i posa el de fàbrica. Posa «usb» en aquesta cel·la del fitxer del perfil.`,
    mode1_earlier_sheet: (row: number, cellText: string, seenRow: number) =>
      `El comandament executa com a mode 1 el full de la fila ${row} (cel·la A${row}: «${cellText}»), i aquí el mode 1 es veu a la fila ${seenRow}: el que es veu no és el que executa el comandament. Canvia el que diu la cel·la A${row} al fitxer del perfil, o treu aquest full.`,
    mode1_read_as_other_sheet: (row: number, cellText: string, opens: OpenedSheet, otherRow: number | null) =>
      `El comandament no llegeix la fila ${row} com el mode 1: llegeix la cel·la A${row} («${cellText}») com el principi d’${SHEET[opens] ?? opens}, no d’un mode, i ${consequence(otherRow)}. Canvia aquesta cel·la al fitxer del perfil perquè comenci per «Profile» (per exemple, «Profile Name»).`,
    mode1_misread: (row: number, otherRow: number | null) =>
      `El comandament no llegeix el full del mode 1 a la fila ${row}, on el veu l’aplicació: una fila anterior li fa llegir el fitxer d’una altra manera (per exemple, un altre full sense la línia en blanc que el tanca), i ${consequence(otherRow)}. Revisa les files d’abans al fitxer del perfil.`,
    mode1_unrecognized: (row: number, cellText: string, otherRow: number | null) =>
      `El comandament no reconeix el full del mode 1: la cel·la A${row} diu «${cellText}» i ha de començar exactament per «Profile», amb aquesta majúscula (per exemple, «Profile Name»). Així, ${consequence(otherRow)}: corregeix-ho al fitxer del perfil.`,
    mode1_ends_early: (row: number, cellText: string, opens: OpenedSheet | null) =>
      opens === null
        ? `El comandament acaba el mode 1 a la fila ${row}, que llegeix com una línia en blanc: aquesta fila i les de sota no les executa, encara que aquí es vegin al mode 1. Canvia el que diu la cel·la A${row} al fitxer del perfil.`
        : `El comandament acaba el mode 1 a la fila ${row}: llegeix la cel·la A${row} («${cellText}») com el principi d’${SHEET[opens] ?? opens}, així que aquesta fila i les de sota no les executa, encara que aquí es vegin al mode 1. Canvia el que diu la cel·la A${row} al fitxer del perfil.`,
    mode_numbering: (row: number, appMode: number | null, controllerMode: number | null) =>
      appMode !== null
        ? `El comandament no llegeix la fila ${row} com el principi del mode ${appMode}, que és on es veu aquí: la cel·la A${row} ha de començar exactament per «Profile», amb aquesta majúscula (per exemple, «Profile Name»), i les files de sobre no l’han de fer llegir d’una altra manera. Així, ${DIFFERENT_MODE}: corregeix-ho al fitxer del perfil.`
        : controllerMode !== null
          ? `El comandament llegeix el full de la fila ${row} com el mode ${controllerMode}, i aquí no és un mode, així que ${DIFFERENT_MODE}. Canvia el que diu la cel·la A${row} al fitxer del perfil perquè no comenci per «Profile».`
          : `El comandament numera els modes d’una altra manera a partir de la fila ${row}, així que ${DIFFERENT_MODE}. Revisa la cel·la A${row} i les paraules que obren els fulls de sobre al fitxer del perfil.`,
    prefs_csv_unusable: (reason: string) =>
      `El comandament no faria servir el fitxer de sensibilitat que s’enviaria tal com es veu aquí: ${reason}.`,
    advanced_row: (key: string, reason: string) => `${key}: ${reason}`,
    own_sensitivity: (count: number) =>
      `Aquest perfil fixa la sensibilitat d’aquest joc (${count} ${isOne(count) ? 'preferència' : 'preferències'}): es fa servir en lloc de la del comandament.`,
    helper_tab_skipped: (tab: string) =>
      `La pestanya «${tab}» és d’ajuda («Inputs», «Outputs»…) i no s’ha importat. No cal fer res: no és un mode.`,
    tab_not_mode: (tab: string) =>
      `Sembla que la pestanya «${tab}» té assignacions, però la seva cel·la A1 no diu que sigui un mode, així que no s’ha importat. Per importar-la, escriu «Profile Name» a la seva cel·la A1.`,
    too_many_tabs: (max: number) => `El llibre té més de ${max} pestanyes: només s’han llegit les primeres. ${SPLIT_HINT}`,
    tab_too_many_rows: (tab: string, max: number) =>
      `La pestanya «${tab}» té més de ${max} files: només s’han llegit les primeres. ${SPLIT_HINT}`,
    book_too_many_rows: (max: number) => `El llibre té més de ${max} files en total: s’han llegit les pestanyes fins aquí. ${SPLIT_HINT}`,
    excel_columns_rejoined:
      'L’Excel havia posat cada fila en una sola columna en obrir el fitxer amb doble clic: s’han tornat a separar les files que portaven cometes i no falta res.',
  },
  findings: {
    mode_not_running: { what: 'El comandament no executa cap fila d’aquest mode.' },
    row_not_runnable: {
      what: (gesture: string) => `El comandament no executa la fila de «${gesture}».`,
      whatRow: (row: number) => `El comandament no executa la fila ${row} del perfil.`,
      whatAny: 'El comandament no executa una de les files d’aquest mode.',
      why: (reason: string) => `Aquesta fila no fa res al comandament: ${reason}.`,
    },
    validator: {
      why: (isError: boolean) =>
        isError
          ? 'És un error del format del QuadStick: així, el perfil no és vàlid en un QuadStick.'
          : 'És una advertència del format del QuadStick: convé mirar-la, encara que pot ser intencionada.',
    },
    mode_no_exit: {
      what: 'Cap gest d’aquest mode no canvia de mode al comandament.',
      why: 'Quan el comandament és en aquest mode, s’hi queda: només se’n surt canviant de ranura o desconnectant el comandament.',
      whyFirst: 'El comandament comença en aquest mode i no en surt mai: els altres modes del perfil no es poden fer servir mai.',
    },
    mode_unreachable: {
      what: 'El comandament no arriba mai a aquest mode.',
      why: 'Des del mode 1, els gestos que canvien de mode no arriben mai aquí: el comandament no executa mai aquest mode.',
    },
    mode_change_differs: {
      what: 'Els gestos que canvien de mode aquí no són els del primer mode que els té.',
      why: 'Funciona, però és fàcil perdre’s: el mateix gest no canvia de mode igual en tots els modes.',
    },
    force_off_nothing_latched: {
      what: (gesture: string, button: string) => `«${gesture}» apaga «${button}», però res d’aquest mode no el deixa encès.`,
      whatAny: (button: string) => `Una fila apaga «${button}», però res d’aquest mode no el deixa encès.`,
      why: 'El comportament «Forçar l’apagada» només deixa anar un botó que una altra fila d’aquest mode ha deixat encès («Commutar», «Enganxar»…) o un que prem una fila anterior d’aquest mode. Aquí no hi ha cap de les dues coses, així que la fila no fa res.',
    },
    gesture_twice: {
      what: (gesture: string, buttons: readonly string[]) =>
        `«${gesture}» és en ${buttons.length} files d’aquest mode: ${listOf(buttons)}.`,
      whatAny: (buttons: readonly string[]) => `El mateix gest és en ${buttons.length} files d’aquest mode: ${listOf(buttons)}.`,
      why: 'El comandament ho fa tot alhora. Pot ser intencionat, com una combinació de tecles; si no, treu les files que sobren.',
    },
    mode_thresholds_ignored: {
      what: 'El comandament no fa servir els llindars que posa aquest mode: es queda amb els del perfil.',
      whatRings: 'El comandament no fa servir els anells de la creueta que posa aquest mode: es queda amb els del perfil.',
      why: (detail: string) => `El comandament no els pot fer servir juntament amb els valors del perfil: ${detail}.`,
    },
  },
  review: {
    title: 'Revisió',
    count: (n: number) => (isOne(n) ? `Revisió: ${n} avís` : `Revisió: ${n} avisos`),
    none: 'Revisió: cap avís',
    more: (n: number) => `I ${n} més`,
    goTo: 'Anar-hi',
    remove: 'Treure aquesta fila',
    close: 'Tancar la revisió',
    serious: 'Greu',
    warning: 'Advertència',
    note: 'Nota',
    inMode: (mode: number) => `Mode ${mode}`,
    inModeRow: (mode: number, row: number) => `Mode ${mode}, fila ${row}`,
    atRow: (row: number) => `Fila ${row}`,
    copySummary: 'Copiar què fa aquest perfil',
    copied: 'Copiat al porta-retalls.',
    copyFailed: 'No s’ha pogut copiar al porta-retalls.',
    summarySerious: (n: number) => (isOne(n) ? `${n} greu` : `${n} greus`),
    summaryWarning: (n: number) => (isOne(n) ? `${n} advertència` : `${n} advertències`),
    summaryNote: (n: number) => (isOne(n) ? `${n} nota` : `${n} notes`),
    savedWithSerious: (n: number) =>
      isOne(n)
        ? `La revisió encara té ${n} avís greu: el comandament no farà tot el que diu el perfil.`
        : `La revisió encara té ${n} avisos greus: el comandament no farà tot el que diu el perfil.`,
  },
  prefsReasons: {
    row_too_long: (row: number, max: number, length: number) =>
      `la seva fila ${row} passa de ${max} bytes (${length}), el màxim que llegeix el comandament d’un sol cop, i amb aquesta fila el comandament posa el perfil de fàbrica`,
    no_recognised_sheet:
      'no té cap full que el comandament reconegui, que comenci per «Preferences» amb aquesta majúscula, i amb aquest fitxer el comandament posa el perfil de fàbrica',
    device_reads_sheet: (row: number, cellText: string) =>
      `el comandament llegeix com a preferències el seu full de la fila ${row} («${cellText}»), i l’aplicació no`,
    app_reads_sheet: (row: number, cellText: string) =>
      `l’aplicació llegeix com a preferències el seu full de la fila ${row} («${cellText}»), i el comandament no`,
    device_ends_sheet: (row: number, end: number, cellText: string) =>
      `el comandament acaba el seu full de preferències de la fila ${row} a la fila ${end} («${cellText}»), i l’aplicació no`,
  },

  importExport: {
    title: IMPORT_AND_EXPORT,
    importTitle: 'Importar un perfil',
    importText:
      'Obre un perfil del QuadStick (.csv o .xlsx). El comandament el prova en directe; no es desa fins que es prem «Desar».',
    intoOpenProfile: (name: string) => `Es carregarà al perfil obert, «${name}», en lloc del que té ara.`,
    intoNewProfile: 'Es crearà un perfil sense joc amb el nom del fitxer.',
    choose: 'Triar un fitxer…',
    importing: 'Important…',
    reportTitle: 'Informe de la importació',
    summary: (does: number, total: number, modes: number) =>
      `Aquest comandament executa ${does} de ${total} ${isOne(total) ? 'fila' : 'files'}, en ${modes} ${isOne(modes) ? 'mode' : 'modes'}.`,
    factorySummary: 'El comandament no faria servir aquest perfil: executaria el de fàbrica fins que es corregeixin els errors de sota.',
    misreadSummary:
      'El comandament no numera els modes com es veuen aquí: cap no s’executaria tal com es veu. Els errors de sota diuen quina cel·la cal corregir.',
    modeCount: (does: number, total: number) => `${does} de ${total}`,
    supportedTitle: 'El que fa aquest comandament',
    unsupportedTitle: 'El que no fa, i per què',
    problemsTitle: 'Avisos del fitxer',
    error: 'Error',
    warning: 'Avís',
    cell: (c: string) => `Cel·la ${c}`,
    none: 'Cap.',
    convertedNote: 'L’informe és d’abans de convertir. L’editor mostra com ha quedat.',
    convertedOnImport: (n: number) =>
      `${n} ${isOne(n) ? 'sortida venia' : 'sortides venien'} amb nom de PlayStation i ja ${isOne(n) ? 'porta' : 'porten'} el de l’Xbox: el comandament només llegeix els de l’Xbox.`,
    advancedTitle: 'Ajustos avançats del perfil',
    advancedRead: (n: number) =>
      n === 0
        ? 'El fitxer no porta ajustos avançats.'
        : isOne(n)
          ? `S’ha llegit ${n} ajust avançat del fitxer. Està sense desar, com la resta del perfil.`
          : `S’han llegit ${n} ajustos avançats del fitxer. Estan sense desar, com la resta del perfil.`,
    advancedDiscarded: (n: number) =>
      isOne(n)
        ? `${n} fila no és vàlida i el comandament la ignora (no compta entre els ajustos llegits):`
        : `${n} files no són vàlides i el comandament les ignora (no compten entre els ajustos llegits):`,
    goToEditor: 'Veure a l’editor',
    exportTitle: 'Exportar el perfil obert',
    exportText:
      'Desa una còpia en un fitxer de text (.csv), per canviar-la a mà o compartir-la. Per obrir-la amb l’Excel, és millor «Exportar per a Excel (.xlsx)»: segons la configuració regional de Windows, un .csv obert amb doble clic es deforma.',
    exportCsv: 'Exportar CSV',
    exportXlsx: 'Exportar per a Excel (.xlsx)',
    exportNoProfile: 'Obre un perfil per poder-lo exportar.',
    exported: (path: string) => `Perfil exportat a ${path}`,
  },

  profilesFolder: {
    title: 'Carpeta de perfils',
    text: 'Aquí es desen els perfils, un fitxer .csv per joc. S’obren amb un editor de text; per a l’Excel, és millor exportar un .xlsx.',
    origin: {
      setting: 'Triada a l’aplicació',
      argument: 'Fixada en obrir l’aplicació per qui la va instal·lar',
      environment: 'Fixada en obrir l’aplicació per qui la va instal·lar',
      default: 'Carpeta de fàbrica',
    },
    change: 'Canviar la carpeta…',
    changing: 'Canviant…',
    loading: 'Buscant la carpeta…',
    reasonLocked: 'No es pot canviar des d’aquí: la carpeta la fixa la manera d’obrir l’aplicació.',
    reasonChanges: 'Desa o descarta els canvis del perfil obert per poder canviar la carpeta.',
    // No final full stop: next to a long path it would look like part of it.
    changed: (path: string) => `Els perfils es desaran a ${path}`,
    stayBehind: (previous: string) => `Els perfils de la carpeta anterior es queden on eren: ${previous}`,
    notice: {
      unreadable: (byDefault: boolean) =>
        `No s’ha pogut llegir la carpeta triada que s’havia desat (fitxer de configuració malmès o d’una altra versió)${byDefault ? '; es fa servir la carpeta de fàbrica' : ''}.`,
      invalid: (path: string, reason: string, byDefault: boolean) =>
        `La carpeta triada que s’havia desat (${path}) no serveix: ${reason}${byDefault ? '; es fa servir la carpeta de fàbrica' : ''}.`,
      not_used: (path: string) =>
        `La carpeta triada que s’havia desat és ${path}; ara no es fa servir perquè qui va instal·lar l’aplicació va fixar una altra carpeta.`,
    },
  },

  // ----------------------------------------------------------------------- dialogs

  dialogs: {
    files: {
      importTitle: 'Importar un perfil',
      folderTitle: 'Triar la carpeta de perfils',
      importFilter: 'Perfils del QuadStick (.csv, .xlsx)',
      imageTitle: 'Triar una imatge de portada',
      imageFilter: 'Imatges (.png, .jpg)',
      exportTitle: {
        csv: 'Exportar el perfil a CSV',
        xlsx: 'Exportar el perfil per a Excel',
        txt: 'Desar l’informe de diagnòstic',
      },
      exportFilter: {
        csv: 'Perfil en CSV (.csv)',
        xlsx: 'Full de càlcul d’Excel (.xlsx)',
        txt: 'Informe de diagnòstic (.txt)',
      },
    },
    reset: {
      groupTitle: (group: string) => `Restablir ${group}?`,
      allTitle: 'Restablir tots els ajustos avançats?',
      groupText: (own: number) =>
        `${isOne(own) ? `Es perd ${own} valor d’aquest joc` : `Es perden ${own} valors d’aquest joc`} en aquest grup. Els ajustos tornen a la sensibilitat (la d’aquest joc o, si no la defineix, la del comandament) o als de fàbrica.`,
      allText: (own: number) =>
        own === 0
          ? 'Els ajustos tornen a la sensibilitat (la d’aquest joc o, si no la defineix, la del comandament) o als de fàbrica.'
          : `${isOne(own) ? `Es perd ${own} valor d’aquest joc` : `Es perden ${own} valors d’aquest joc`}. Els ajustos tornen a la sensibilitat (la d’aquest joc o, si no la defineix, la del comandament) o als de fàbrica.`,
      note: 'No es desa fins que es prem «Desar»; «Descartar» ho desfà.',
      reset: 'Restablir',
      cancel: 'Cancel·lar',
    },
    triggerPreset: {
      title: 'Canviar els llindars del tub esquerre pel preajust?',
      text:
        'El tub esquerre ja té altres llindars fixats en aquest joc que no coincideixen amb el preajust. Es canvien per alliberament 3, suau 6, fort 12 i màxim 60 %, tant en xuclada com en bufada.',
      note: 'No es desa fins que es prem «Desar»; «Descartar» ho desfà.',
      apply: 'Aplicar el preajust',
      cancel: 'Cancel·lar',
    },
    discard: {
      title: 'Descartar els canvis sense desar?',
      text: (name: string, fromProfile: boolean, withAdvanced: boolean, fromController: boolean) =>
        `Es perden els canvis sense desar ${[fromProfile ? `de «${name}»${withAdvanced ? ' (amb els seus ajustos avançats)' : ''}` : null, fromController ? 'dels valors del comandament' : null].filter((x) => x !== null).join(' i ')}.`,
      note: 'El perfil i el comandament tornen a l’últim que s’ha desat. Això no es pot desfer.',
      discard: 'Descartar els canvis',
      goBack: 'Tornar',
    },
    close: {
      title: 'Tancar sense desar?',
      text: 'Hi ha canvis sense desar. Si es tanca ara, es perden i el comandament torna a l’últim que s’ha desat.',
      discardAndClose: 'Descartar i tancar',
      goBack: 'Tornar',
      pcCopyTitle: 'Tancar amb la còpia del PC sense actualitzar?',
      pcCopyText:
        'El comandament desa l’última versió, però no s’ha pogut copiar a la carpeta de perfils d’aquest PC (potser està oberta en un altre programa). En tancar es torna a provar uns segons; si no s’aconsegueix, el PC es queda amb la versió anterior i l’última només queda al comandament.',
      pcCopyToo: 'També està sense actualitzar la còpia del PC: l’últim que s’ha desat només és al comandament.',
      closeAnyway: 'Tancar igualment',
      slotsTitle: 'Tancar sense desar les ranures?',
      slotsText:
        'Els canvis a les ranures del comandament no estan desats. Si es tanca ara, es perden i el comandament es queda amb les ranures que té.',
      slotsToo: 'Tampoc no estan desats els canvis a les ranures del comandament.',
    },
    replace: {
      title: 'Substituir el perfil del comandament?',
      text: (replaces: string, name: string) => `El comandament ja té el perfil «${replaces}». Se substituirà per «${name}».`,
      note: 'En aquesta versió el comandament desa un sol perfil.',
      replace: 'Substituir',
      cancel: 'Cancel·lar',
    },
    otherVersion: {
      title: 'Substituir l’altra versió del perfil?',
      controller: (profile: string) =>
        `El comandament desa una altra versió de «${profile}» que aquest PC no té. Se substituirà per la d’aquí.`,
      pc: (profile: string) => `El fitxer de «${profile}» ha canviat fora de l’aplicació. Se substituirà per la versió d’aquí.`,
      note: 'La versió que se substitueix queda desada a part, com a còpia de seguretat.',
      replace: 'Substituir',
      cancel: 'Cancel·lar',
    },
    controllerPrefs: {
      title: 'Fer servir els valors d’aquí al comandament?',
      text: (changes: string) => `El comandament té uns altres valors de la sensibilitat que els canviats aquí: ${changes}.`,
      conflict: (pref: string, controller: number, here: number) => `«${pref}»: ${controller} al comandament, ${here} aquí`,
      note: 'Si es fan servir els d’aquí, el comandament els desa en lloc dels seus i els altres jocs que els hereten passen a fer-los servir. Si es mantenen els del comandament, els valors d’aquí es descarten i es desa la resta. Si es torna enrere, no es desa res i els valors d’aquí continuen sense desar.',
      useHere: 'Fer servir els d’aquí',
      keepController: 'Mantenir els del comandament',
      goBack: 'Tornar',
    },
    unreadablePrefs: {
      title: 'Substituir els valors del comandament?',
      text:
        'Els valors de la sensibilitat que desa el comandament no es poden fer servir tal com estan escrits. En desar, se substitueixen pels d’aquí, ben escrits.',
      note: 'Els altres jocs que hereten els valors del comandament passen a fer servir aquests. Si es torna enrere, no es desa res.',
      replace: 'Substituir-los',
      goBack: 'Tornar',
    },
    noController: {
      title: 'Desar sense el comandament?',
      text:
        'Per desar al comandament, ha d’estar connectat. Sense el comandament, el perfil es pot desar al PC, amb els ajustos avançats, i a «Jocs» queda tal com està ara. També es pot exportar a un fitxer.',
      controllerValues:
        'Els valors del comandament que s’han canviat no van al PC ni al fitxer: només es desen al comandament, amb el comandament connectat.',
      savePc: 'Desar al PC',
      export: 'Exportar CSV',
      goBack: 'Tornar',
      onlyControllerTitle: 'No es pot desar sense el comandament',
      onlyControllerText: 'Només s’han canviat valors del comandament, i només es desen al comandament: cal connectar-lo i desar.',
      ok: 'D’acord',
    },
    switchProfile: {
      title: 'Hi ha canvis sense desar',
      text: (name: string, fromProfile: boolean, fromController: boolean) =>
        `Abans de continuar, desa o descarta els canvis ${[fromProfile ? `de «${name}»` : null, fromController ? 'dels valors del comandament' : null].filter((x) => x !== null).join(' i ')}.`,
      saveAndContinue: 'Desar i continuar',
      discardAndContinue: 'Descartar i continuar',
      goBack: 'Tornar',
    },
  },

  // --------------------------------------------------------------- controller names

  inputs: {
    mp_left_sip: 'Xuclada forta · tub esquerre',
    mp_left_sip_soft: 'Xuclada suau · tub esquerre',
    mp_left_puff: 'Bufada forta · tub esquerre',
    mp_left_puff_soft: 'Bufada suau · tub esquerre',
    mp_center_sip: 'Xuclada forta · tub central',
    mp_center_sip_soft: 'Xuclada suau · tub central',
    mp_center_puff: 'Bufada forta · tub central',
    mp_center_puff_soft: 'Bufada suau · tub central',
    mp_right_sip: 'Xuclada forta · tub dret',
    mp_right_sip_soft: 'Xuclada suau · tub dret',
    mp_right_puff: 'Bufada forta · tub dret',
    mp_right_puff_soft: 'Bufada suau · tub dret',
    right_sip: 'Xuclada forta · tub lateral',
    right_sip_soft: 'Xuclada suau · tub lateral',
    right_puff: 'Bufada forta · tub lateral',
    right_puff_soft: 'Bufada suau · tub lateral',
    lip: 'Llavi',
    left: 'Joystick cap a l’esquerra',
    right: 'Joystick cap a la dreta',
    up: 'Joystick amunt',
    down: 'Joystick avall',
    digital_in_1: 'Polsador 1 · jack IN (punta)',
    digital_in_2: 'Polsador 2 · jack IN (anella)',
    mp_left_center_sip: 'Xuclada forta · tubs esquerre i central',
    mp_left_center_sip_soft: 'Xuclada suau · tubs esquerre i central',
    mp_left_center_puff: 'Bufada forta · tubs esquerre i central',
    mp_left_center_puff_soft: 'Bufada suau · tubs esquerre i central',
    mp_right_center_sip: 'Xuclada forta · tubs central i dret',
    mp_right_center_sip_soft: 'Xuclada suau · tubs central i dret',
    mp_right_center_puff: 'Bufada forta · tubs central i dret',
    mp_right_center_puff_soft: 'Bufada suau · tubs central i dret',
    mp_left_right_sip: 'Xuclada forta · tubs esquerre i dret',
    mp_left_right_sip_soft: 'Xuclada suau · tubs esquerre i dret',
    mp_left_right_puff: 'Bufada forta · tubs esquerre i dret',
    mp_left_right_puff_soft: 'Bufada suau · tubs esquerre i dret',
    mp_triple_sip: 'Xuclada forta · els tres tubs',
    mp_triple_sip_soft: 'Xuclada suau · els tres tubs',
    mp_triple_puff: 'Bufada forta · els tres tubs',
    mp_triple_puff_soft: 'Bufada suau · els tres tubs',
    // The joystick zones (the D-pad rings): all the way to the outer ring, or part way to the inner one and held a
    // moment. And the inputs with no gesture of their own.
    N: 'Joystick a fons · amunt',
    NE: 'Joystick a fons · amunt a la dreta',
    E: 'Joystick a fons · cap a la dreta',
    SE: 'Joystick a fons · avall a la dreta',
    S: 'Joystick a fons · avall',
    SW: 'Joystick a fons · avall a l’esquerra',
    W: 'Joystick a fons · cap a l’esquerra',
    NW: 'Joystick a fons · amunt a l’esquerra',
    N_inner: 'Joystick a mitges · amunt',
    NE_inner: 'Joystick a mitges · amunt a la dreta',
    E_inner: 'Joystick a mitges · cap a la dreta',
    SE_inner: 'Joystick a mitges · avall a la dreta',
    S_inner: 'Joystick a mitges · avall',
    SW_inner: 'Joystick a mitges · avall a l’esquerra',
    W_inner: 'Joystick a mitges · cap a l’esquerra',
    NW_inner: 'Joystick a mitges · amunt a l’esquerra',
    any_direction: 'Joystick cap a qualsevol costat',
    center: 'Joystick al centre',
    constant: 'Sempre, sense gest',
    lip_soft: 'Llavi a mitges',
  } as Record<string, string | undefined>,
  unknownInput: 'Entrada que aquest comandament no té',
  shortInputs: {
    mp_left_sip: 'Xuclada forta · esquerre',
    mp_left_sip_soft: 'Xuclada suau · esquerre',
    mp_left_puff: 'Bufada forta · esquerre',
    mp_left_puff_soft: 'Bufada suau · esquerre',
    mp_center_sip: 'Xuclada forta · central',
    mp_center_sip_soft: 'Xuclada suau · central',
    mp_center_puff: 'Bufada forta · central',
    mp_center_puff_soft: 'Bufada suau · central',
    mp_right_sip: 'Xuclada forta · dret',
    mp_right_sip_soft: 'Xuclada suau · dret',
    mp_right_puff: 'Bufada forta · dret',
    mp_right_puff_soft: 'Bufada suau · dret',
    right_sip: 'Xuclada forta · lateral',
    right_sip_soft: 'Xuclada suau · lateral',
    right_puff: 'Bufada forta · lateral',
    right_puff_soft: 'Bufada suau · lateral',
    lip: 'Llavi',
    left: 'Joystick ←',
    right: 'Joystick →',
    up: 'Joystick ↑',
    down: 'Joystick ↓',
    digital_in_1: 'Polsador 1 · IN',
    digital_in_2: 'Polsador 2 · IN',
    mp_left_center_sip: 'Xuclada forta · esquerre + central',
    mp_left_center_sip_soft: 'Xuclada suau · esquerre + central',
    mp_left_center_puff: 'Bufada forta · esquerre + central',
    mp_left_center_puff_soft: 'Bufada suau · esquerre + central',
    mp_right_center_sip: 'Xuclada forta · central + dret',
    mp_right_center_sip_soft: 'Xuclada suau · central + dret',
    mp_right_center_puff: 'Bufada forta · central + dret',
    mp_right_center_puff_soft: 'Bufada suau · central + dret',
    mp_left_right_sip: 'Xuclada forta · esquerre + dret',
    mp_left_right_sip_soft: 'Xuclada suau · esquerre + dret',
    mp_left_right_puff: 'Bufada forta · esquerre + dret',
    mp_left_right_puff_soft: 'Bufada suau · esquerre + dret',
    mp_triple_sip: 'Xuclada forta · els tres',
    mp_triple_sip_soft: 'Xuclada suau · els tres',
    mp_triple_puff: 'Bufada forta · els tres',
    mp_triple_puff_soft: 'Bufada suau · els tres',
  } as Record<string, string | undefined>,
  /** Joins the steps of a sequence («a, després b»). */
  thenSeparator: ', després ',

  /** The Xbox 360 controller's outputs, with their full name. */
  outputs: {
    A: 'A',
    B: 'B',
    X: 'X',
    Y: 'Y',
    left_bumper: 'LB (botó superior esquerre)',
    right_bumper: 'RB (botó superior dret)',
    left_trigger: 'LT (gallet esquerre)',
    right_trigger: 'RT (gallet dret)',
    left_stick: 'Clic de la palanca esquerra',
    right_stick: 'Clic de la palanca dreta',
    back: 'Enrere',
    start: 'Inici',
    guide: 'Botó Xbox',
    dpad_N: 'Creueta amunt',
    dpad_E: 'Creueta dreta',
    dpad_S: 'Creueta avall',
    dpad_W: 'Creueta esquerra',
    left_joy_left: 'Palanca esquerra cap a l’esquerra',
    left_joy_right: 'Palanca esquerra cap a la dreta',
    left_joy_up: 'Palanca esquerra amunt',
    left_joy_down: 'Palanca esquerra avall',
    right_joy_left: 'Palanca dreta cap a l’esquerra',
    right_joy_right: 'Palanca dreta cap a la dreta',
    right_joy_up: 'Palanca dreta amunt',
    right_joy_down: 'Palanca dreta avall',
    dpad_NE: 'Creueta amunt i a la dreta',
    dpad_SE: 'Creueta avall i a la dreta',
    dpad_SW: 'Creueta avall i a l’esquerra',
    dpad_NW: 'Creueta amunt i a l’esquerra',
    increment_mode: 'Passar al mode següent',
    decrement_mode: 'Tornar al mode anterior',
    mouse_left: 'Ratolí cap a l’esquerra',
    mouse_right: 'Ratolí cap a la dreta',
    mouse_up: 'Ratolí amunt',
    mouse_down: 'Ratolí avall',
    mouse_wheel_up: 'Roda del ratolí amunt',
    mouse_wheel_down: 'Roda del ratolí avall',
    mouse_pan_left: 'Roda del ratolí cap a l’esquerra',
    mouse_pan_right: 'Roda del ratolí cap a la dreta',
    mouse_back: 'Botó enrere del ratolí',
    mouse_forward: 'Botó endavant del ratolí',
    mouse_left_button: 'Clic esquerre',
    mouse_right_button: 'Clic dret',
    mouse_middle_button: 'Clic de la roda',
    // The PlayStation ones (case-sensitive: `x` is the cross, `X` the Xbox button).
    left_1: 'L1',
    left_2: 'L2',
    left_3: 'L3',
    right_1: 'R1',
    right_2: 'R2',
    right_3: 'R3',
    x: 'Creu',
    circle: 'Cercle',
    square: 'Quadrat',
    triangle: 'Triangle',
    select: 'Select',
    ps3: 'Botó PS',
    touch: 'Plafó tàctil',
  } as Record<string, string | undefined>,
  unknownOutput: 'Sortida que aquest comandament no té',

  keyboard: {
    key: (name: string) => `Tecla ${name}`,
    keypad: (key: string) => `${key} del teclat numèric`,
    other: 'Una altra tecla del teclat',
    names: {
      enter: 'Retorn',
      escape: 'Esc',
      backspace: 'Retrocés',
      tab: 'Tab',
      space: 'Espai',
      minus: 'Guionet (-)',
      equal: 'Igual (=)',
      opening_bracket: 'Claudàtor d’obertura ([)',
      closing_bracket: 'Claudàtor de tancament (])',
      backslash: 'Barra inversa (\\)',
      semicolon: 'Punt i coma (;)',
      apostrophe: 'Apòstrof',
      grave_accent_and_tilde: 'Accent greu',
      comma: 'Coma (,)',
      dot: 'Punt (.)',
      slash: 'Barra (/)',
      non_us_backslash_and_pipe: 'Menor que (<)',
      caps_lock: 'Bloq Maj',
      printscreen: 'Impr Pant',
      roll_lock: 'Bloq Despl',
      pause: 'Pausa',
      insert: 'Insert',
      home: 'Inici',
      page_up: 'Re Pàg',
      delete: 'Supr',
      end: 'Fi',
      page_down: 'Av Pàg',
      right_arrow: 'Fletxa dreta',
      left_arrow: 'Fletxa esquerra',
      down_arrow: 'Fletxa avall',
      up_arrow: 'Fletxa amunt',
      num_lock: 'Bloq Núm',
      application: 'Menú',
      mute: 'Silenciar',
      volume_up: 'Apujar el volum',
      volume_down: 'Abaixar el volum',
      left_control: 'Ctrl esquerra',
      left_shift: 'Maj esquerra',
      left_alt: 'Alt esquerra',
      left_gui: 'Windows esquerra',
      right_control: 'Ctrl dreta',
      right_shift: 'Maj dreta',
      right_alt: 'Alt dreta (AltGr)',
      right_gui: 'Windows dreta',
    } as Record<string, string | undefined>,
  },

  modeSettingRow: (name: string, value: string) => `${name}: ${value} en aquest mode`,
  otherSetting: 'Ajust del QuadStick',

  briefOutputs: {
    left_bumper: 'LB',
    right_bumper: 'RB',
    left_trigger: 'LT',
    right_trigger: 'RT',
    left_stick: 'Clic de la palanca esquerra',
    right_stick: 'Clic de la palanca dreta',
    guide: 'Xbox',
    dpad_N: 'Creueta ↑',
    dpad_E: 'Creueta →',
    dpad_S: 'Creueta ↓',
    dpad_W: 'Creueta ←',
    left_joy_left: 'Palanca esquerra ←',
    left_joy_right: 'Palanca esquerra →',
    left_joy_up: 'Palanca esquerra ↑',
    left_joy_down: 'Palanca esquerra ↓',
    right_joy_left: 'Palanca dreta ←',
    right_joy_right: 'Palanca dreta →',
    right_joy_up: 'Palanca dreta ↑',
    right_joy_down: 'Palanca dreta ↓',
    increment_mode: 'Mode següent',
    decrement_mode: 'Mode anterior',
  } as Record<string, string | undefined>,

  shortOutputs: {
    dpad_N: 'Amunt',
    dpad_E: 'Dreta',
    dpad_S: 'Avall',
    dpad_W: 'Esquerra',
    left_joy_left: 'Esquerra',
    left_joy_right: 'Dreta',
    left_joy_up: 'Amunt',
    left_joy_down: 'Avall',
    right_joy_left: 'Esquerra',
    right_joy_right: 'Dreta',
    right_joy_up: 'Amunt',
    right_joy_down: 'Avall',
  } as Record<string, string | undefined>,

  pressure: {
    atRest: 'repòs',
    softSip: 'xuclada suau',
    hardSip: 'xuclada forta',
    softPuff: 'bufada suau',
    hardPuff: 'bufada forta',
    kpa: (n: string) => `${n} kPa`,
  },

  // --------------------------------------------------------------------- the mock-up

  demo: {
    title: 'Tauler de la maqueta',
    show: 'Demo',
    hide: 'Tancar la demo',
    notice: 'Dades inventades: no hi ha cap comandament de veritat.',
    status: 'Estat del comandament',
    statuses: {
      searching: 'Cercant',
      connected: 'Connectat',
      bench_firmware: 'Firmware de proves',
      incompatible: 'Incompatible',
      original_quadstick: 'QuadStick original',
      bootloader: 'Esperant en BOOTSEL',
      rescue: 'Mode de rescat',
      updating: 'Actualitzant',
      error: 'Error',
    },
    stores: 'El comandament desa',
    storesOptions: {
      other: 'Un altre perfil',
      other_version: 'Una altra versió d’aquest',
      long: 'Un altre, de nom llarg',
      none: 'Cap',
      this: 'Aquest mateix',
    },
    atFactory: 'Comandament amb el perfil de fàbrica',
    pcCopyOutOfDate: 'Falta la còpia del PC',
    fixDisk: 'Arreglar el disc del PC',
    badRow: 'Fila incorrecta al llindar fort de la xuclada',
    thresholdsDontFit: 'Llindars que no hi caben junts',
    otherControllerValues: 'Altres valors al comandament',
    simulateClose: 'Simular que es tanca la finestra',
    simulateExcel: 'Simular un canvi a l’Excel',
    cutSaveArrives: 'Interrompre un desament (sí que arriba)',
    cutSaveLost: 'Interrompre un desament (no arriba)',
    withSteam: 'Amb jocs de Steam',
    withoutSteam: 'Sense Steam',
    lockFolder: 'Fixar la carpeta de perfils',
    unlockFolder: 'Deixar lliure la carpeta de perfils',
    damagedSettings: 'Simular una configuració malmesa',
    fixSettings: 'Arreglar la configuració',
    noRescueFirmware: 'Comandament sense firmware de rescat',
    olderRescueFirmware: 'Firmware de rescat antic',
    closedTitle: 'La finestra s’ha tancat',
    closedText: 'A l’aplicació de veritat, aquí es tancaria. Això és la maqueta.',
    reopen: 'Tornar a obrir',
  },
} satisfies Texts
