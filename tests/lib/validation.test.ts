import { describe, expect, it } from 'vitest'
import {
  isValidName,
  isValidPhone,
  isValidTaxNumber,
  isValidTckn,
  passwordProblem,
  sanitizeDigits,
  sanitizeName,
  sanitizePhone,
} from '@/lib/validation'

describe('passwordProblem', () => {
  it.each(['12345678', '123456789', 'abcdefgh', 'qwertyui', '11111111', 'aaaaaaaa', 'password', 'Parola123', 'qwerty123', 'abcd1234', 'Abc12'])(
    'rejects weak password %s',
    (pw) => expect(passwordProblem(pw)).not.toBeNull()
  )
  it.each(['Deri.Canta.1967', 'kahve42ceviz', 'Ulus2026Hisar'])('accepts %s', (pw) => expect(passwordProblem(pw)).toBeNull())
  it('rejects passwords containing the e-mail name', () => {
    expect(passwordProblem('ayseyilmaz99', 'ayseyilmaz@example.com')).not.toBeNull()
  })
})

describe('names', () => {
  it.each(['Ayşe', 'Çağrı Öz', "O'Neil", 'Ali-Selim'])('accepts %s', (n) => expect(isValidName(n)).toBe(true))
  it.each(['Ali1', '123', 'A', 'Ayşe!'])('rejects %s', (n) => expect(isValidName(n)).toBe(false))
  it('strips digits while typing', () => expect(sanitizeName('Ay5şe 2')).toBe('Ayşe '))
})

describe('phones', () => {
  it.each(['05551112233', '5551112233', '+90 555 111 22 33', '0312 311 55 11', '905551112233'])('accepts %s', (p) =>
    expect(isValidPhone(p)).toBe(true)
  )
  it.each(['0555abc2233', '12345', '0155511122', '05551112233444'])('rejects %s', (p) => expect(isValidPhone(p)).toBe(false))
  it('strips letters while typing', () => expect(sanitizePhone('+90 5a5b5')).toBe('+90 555'))
})

describe('invoice numbers', () => {
  it('accepts a TC kimlik no with valid check digits', () => {
    expect(isValidTckn('10000000146')).toBe(true)
  })
  it('rejects wrong check digits, leading 0 and wrong length', () => {
    expect(isValidTckn('10000000147')).toBe(false)
    expect(isValidTckn('11111111111')).toBe(false)
    expect(isValidTckn('01234567890')).toBe(false)
    expect(isValidTckn('1000000014')).toBe(false)
  })
  it('accepts a 10-digit VKN or a TCKN as tax number', () => {
    expect(isValidTaxNumber('1234567890')).toBe(true)
    expect(isValidTaxNumber('10000000146')).toBe(true)
    expect(isValidTaxNumber('123456789')).toBe(false)
  })
  it('keeps only digits up to the limit', () => {
    expect(sanitizeDigits('12a 34-567890123', 11)).toBe('12345678901')
  })
})
