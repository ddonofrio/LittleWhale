import { describe, expect, it } from 'vitest'
import { DESKTOP_LOCALE, en, formatDesktopMessage } from '../src/locale.ts'

describe('desktop locale dictionary', () => {
  it('ships English as the only shell locale', () => {
    expect(DESKTOP_LOCALE).toEqual({ id: 'en', messages: en })
    expect(Object.isFrozen(DESKTOP_LOCALE)).toBe(true)
  })

  it('uses the same concise configuration error in the toast and details', () => {
    expect(en.updateConfigurationFormat).toBe(en.updateConfigurationRead)
    expect(en.updateConfigurationChannel).toBe(en.updateConfigurationRead)
  })

  it('has no empty or invisible-character messages', () => {
    // The tagline suffix is an intentionally empty slot after the brand name.
    const optional = new Set(['welcomeTaglineAfter'])
    for (const [key, text] of Object.entries(en)) {
      if (!optional.has(key)) expect(text.trim(), key).not.toBe('')
      expect(text, key).not.toMatch(/[​﻿]/u)
    }
  })

  it('formats named values without consuming unknown placeholders', () => {
    expect(formatDesktopMessage('{name}@{version} {missing}', { name: 'plugin', version: '1.2.3' }))
      .toBe('plugin@1.2.3 {missing}')
  })
})
