// Client-safe (no server imports): used by the checkout form and the server schema.

/** Valid Turkish identity number (TCKN): 11 digits, first ≠ 0, two check digits. */
export function isValidTckn(value: string): boolean {
  if (!/^[1-9]\d{10}$/.test(value)) return false
  const d = value.split('').map(Number)
  const odd = d[0] + d[2] + d[4] + d[6] + d[8]
  const even = d[1] + d[3] + d[5] + d[7]
  const d10 = (((odd * 7 - even) % 10) + 10) % 10
  if (d10 !== d[9]) return false
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10
  return d11 === d[10]
}
