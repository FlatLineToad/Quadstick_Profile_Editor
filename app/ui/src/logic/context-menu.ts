// The browser context menu in the delivered `.exe`. The page's one carries «Reload», and a
// reload leaves orphaned Tauri listeners that keep costing a script per telemetry sample: outside text fields it does not
// appear. In a field it does, because that is where you cut, copy and paste with the mouse. The browser keys (F5, Ctrl+R) are removed
// on the Rust side (`src-tauri/src/main.rs`, `quitar_teclas_del_navegador`).

/** The `input`s you type in: the others (checkboxes, sliders, buttons) have nothing to cut or paste. */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'number', 'email', 'tel', 'url', 'password'])

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const field = target.closest('input, textarea, [contenteditable]')
  if (field instanceof HTMLTextAreaElement) return true
  if (field instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(field.type)
  return field !== null && field.getAttribute('contenteditable') !== 'false'
}

/** Removes the browser context menu outside text fields. Returns how to undo it. */
export function installContextMenu(doc: Document): () => void {
  const onRequest = (e: MouseEvent) => {
    if (!isTextField(e.target)) e.preventDefault()
  }
  doc.addEventListener('contextmenu', onRequest)
  return () => doc.removeEventListener('contextmenu', onRequest)
}
