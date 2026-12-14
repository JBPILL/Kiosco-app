/** Conjunto exacto de code points > 255 codificados nativamente por jsPDF en `/WinAnsiEncoding` (0x80..0x9F). */
const WIN_ANSI_EXTENDED_CODEPOINTS = new Set<number>([
  0x20ac, // €
  0x201a, // ‚
  0x0192, // ƒ
  0x201e, // „
  0x2026, // …
  0x2020, // †
  0x2021, // ‡
  0x02c6, // ˆ
  0x2030, // ‰
  0x0160, // Š
  0x2039, // ‹
  0x0152, // Œ
  0x017d, // Ž
  0x2018, // ‘
  0x2019, // ’
  0x201c, // “
  0x201d, // ”
  0x2022, // •
  0x2013, // –
  0x2014, // —
  0x02dc, // ˜
  0x2122, // ™
  0x0161, // š
  0x203a, // ›
  0x0153, // œ
  0x017e, // ž
  0x0178, // Ÿ
])

/** Tabla determinística de normalización tipográfica y comercial hacia glifos WinAnsi exactos. */
const UNICODE_COMMERCIAL_MAP: Readonly<Record<string, string>> = Object.freeze({
  '\u00A0': ' ',
  '\u2007': ' ',
  '\u2009': ' ',
  '\u200A': ' ',
  '\u202F': ' ',
  '\u00AD': '',
  '\u200B': '',
  '\uFEFF': '',
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '\u2013',
  '\u2015': '\u2014',
  '\u2E3A': '\u2014',
  '\u2E3B': '\u2014',
  '\u2212': '-',
  '\u201B': '\u2018',
  '\u201F': '\u201C',
  '\u2032': "'",
  '\u2033': '"',
  '\u2116': 'N\u00B0',
  '\u1D43': '\u00AA',
  '\u1D52': '\u00BA',
  '\u03BC': '\u00B5',
  '\u2126': 'Ohm',
  '\u03A9': 'Ohm',
  '\u2103': '\u00B0C',
  '\u2109': '\u00B0F',
  '\u2113': 'l',
  '\u2215': '/',
  '\u2044': '/',
  '\u2219': '\u2022',
  '\u25AA': '\u2022',
  '\u25CF': '\u2022',
  '\u25E6': '\u2022',
  '\u2192': '->',
  '\u0141': 'L',
  '\u0142': 'l',
  '\u0110': 'D',
  '\u0111': 'd',
  '\u0126': 'H',
  '\u0127': 'h',
  '\u0131': 'i',
  '\u013F': 'L',
  '\u0140': 'l',
  '\u0166': 'T',
  '\u0167': 't',
})

const LATIN_SCRIPT_RE = /^\p{Script=Latin}$/u

function isNativeWinAnsiCodePoint(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true
  if (cp >= 0x20 && cp <= 0x7e) return true
  if (cp >= 0xa0 && cp <= 0xff) return true
  return WIN_ANSI_EXTENDED_CODEPOINTS.has(cp)
}

/**
 * Normaliza y valida en modo fail-closed textos Unicode/UTF-8 para renderizado limpio en jsPDF (`/WinAnsiEncoding`):
 * 1) Recompone secuencias combinantes NFD a NFC (`a\u0301` -> `á`, `n\u0303` -> `ñ`, `N\u0303` -> `Ñ`, `u\u0308` -> `ü`).
 * 2) Conserva intactos los 218 glifos nativos de WinAnsi (acentos españoles, `ñ/Ñ`, `°/ª/º`, `«/»`, `“/”`, `‘/’`, `–/—`, `€`, `•`, `…`, `™`, `®`, `©`, `µ`, `×`, etc.).
 * 3) Normaliza símbolos comerciales/tipográficos habituales (`№` -> `N°`, `−` -> `-`, `μ` -> `µ`, `Ω` -> `Ohm`, etc.) y letras Latin Extended (`č` -> `c`, `Ł` -> `L`).
 * 4) Rechaza con `FISCAL_PDF_FUENTE_NO_COMPATIBLE` escrituras no latinas o glifos sin representación (p. ej. CJK o controles inválidos).
 */
export function normalizePdfUnicodeText(raw: string): string {
  if (typeof raw !== 'string') {
    throw new Error('FISCAL_PDF_FUENTE_NO_COMPATIBLE')
  }
  const nfc = raw.normalize('NFC')
  let out = ''
  for (const ch of nfc) {
    const cp = ch.codePointAt(0)!
    if (
      (cp < 0x20 && cp !== 0x09 && cp !== 0x0a && cp !== 0x0d)
      || (cp >= 0x7f && cp <= 0x9f)
      || (cp >= 0xd800 && cp <= 0xdfff)
    ) {
      throw new Error('FISCAL_PDF_FUENTE_NO_COMPATIBLE')
    }
    if (Object.hasOwn(UNICODE_COMMERCIAL_MAP, ch)) {
      out += UNICODE_COMMERCIAL_MAP[ch]
      continue
    }
    if (isNativeWinAnsiCodePoint(cp)) {
      out += ch
      continue
    }
    if (LATIN_SCRIPT_RE.test(ch)) {
      const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
      if (stripped.length > 0 && [...stripped].every((c) => isNativeWinAnsiCodePoint(c.codePointAt(0)!))) {
        out += stripped
        continue
      }
    }
    throw new Error('FISCAL_PDF_FUENTE_NO_COMPATIBLE')
  }
  return out
}
