const reserved = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]|CONIN\$|CONOUT\$)(?:\.|$)/i

export function exportName(value: string, limit: number, fallback: string, stripLeadingDots = false) {
  let clean = value.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').trim().replace(/[. ]+$/g, '')
  if (stripLeadingDots) clean = clean.replace(/^\.+/, '').trimStart()
  let result = reserved.test(clean) ? '_' : ''
  for (const char of clean) {
    if (result.length + char.length > limit) break
    const code = char.charCodeAt(0)
    result += char.length === 1 && code >= 0xd800 && code <= 0xdfff ? '-' : char
  }
  return result.replace(/[. ]+$/g, '') || fallback
}
