/** Copy text in secure pages and on plain HTTP LAN origins. */
export async function copyText(value: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      return copyTextWithSelection(value)
    }
  }
  return copyTextWithSelection(value)
}

function inviteFieldFor(value: string): HTMLInputElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>(
      '.play-entry__panel input[readonly]',
    ),
  ).find((input) => input.value === value)
}

function copyTextWithSelection(value: string): boolean {
  const existing = inviteFieldFor(value)
  const field = existing ?? temporaryCopyField(value)
  field.focus()
  field.select()
  try {
    field.setSelectionRange(0, value.length)
  } catch {
    // Some browsers reject setSelectionRange on certain field types.
  }
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    if (!existing) field.remove()
  }
}

function temporaryCopyField(value: string): HTMLTextAreaElement {
  const field = document.createElement('textarea')
  field.value = value
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.top = '0'
  field.style.left = '0'
  field.style.opacity = '0'
  document.body.appendChild(field)
  return field
}
