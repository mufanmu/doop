// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '../src/lib/i18n/en'
import { ptBR } from '../src/lib/i18n/pt-BR'
import { zhCN } from '../src/lib/i18n/zh-CN'
import type { Catalog, MessageKey } from '../src/lib/i18n'

/* the test runtime has no localStorage; the module only needs get and set */
const store = new Map<string, string>()
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
}

/* the module caches the language, so every test gets a fresh copy */
type I18nModule = typeof import('../src/lib/i18n')
let i18n: I18nModule

function serverSays(body: unknown, ok = true) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok, json: async () => body })),
  )
}

beforeEach(async () => {
  store.clear()
  vi.stubGlobal('localStorage', storage)
  document.documentElement.lang = ''
  vi.resetModules()
  i18n = await import('../src/lib/i18n')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Message = string | { one: string; other: string }

function entries(catalog: Catalog): [string, Message][] {
  return Object.entries(catalog).flatMap(([namespace, messages]) =>
    Object.entries(messages as Record<string, Message>).map(([key, message]): [string, Message] => [
      `${namespace}.${key}`,
      message,
    ]),
  )
}

function placeholders(message: Message): string[] {
  const text = typeof message === 'string' ? message : `${message.one} ${message.other}`
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? ''))].sort()
}

describe('catalogs', () => {
  /* the type already demands every key; this catches what it cannot see */
  it.each([
    ['pt-BR', ptBR],
    ['zh-CN', zhCN],
  ] as const)('gives %s the English keys, plurals and placeholders', (_locale, catalog) => {
    const translated = new Map(entries(catalog))
    for (const [key, source] of entries(en)) {
      const message = translated.get(key)
      expect(message, key).toBeDefined()
      expect(typeof message, key).toBe(typeof source)
      expect(placeholders(message!), key).toEqual(placeholders(source))
    }
    expect(translated.size).toBe(entries(en).length)
  })
})

describe('translateIn', () => {
  it('fills placeholders and picks the plural form for the count', () => {
    expect(i18n.translateIn('en', 'settings.meterLeft', { left: 2, count: 5 })).toBe('2 of 5 free tasks left.')
    expect(i18n.translateIn('en', 'settings.meterLeft', { left: 1, count: 1 })).toBe('1 of 1 free task left.')
    expect(i18n.translateIn('pt-BR', 'settings.meterLeft', { left: 1, count: 1 })).toBe(
      '1 de 1 tarefa gratuita restante.',
    )
  })

  it('falls back to English, then to the key, instead of rendering a blank', () => {
    const missing = 'settings.notThere' as MessageKey
    expect(i18n.translateIn('pt-BR', missing)).toBe('settings.notThere')
  })

  it('interpolates Simplified Chinese messages and leaves picker placeholders for Colorshot', () => {
    expect(i18n.translateIn('zh-CN', 'panels.activityCommentsOpen', { count: 3 })).toContain('3 条待处理')
    expect(i18n.translateIn('zh-CN', 'inspector.orderOf', { count: 5 })).toBe('同级共 5 项')
    expect(i18n.translateIn('zh-CN', 'gradient.centerValue')).toBe('距左侧 {x}%，距顶部 {y}%')
  })
})

describe('locale', () => {
  it('loads a saved Simplified Chinese choice ahead of the server default', async () => {
    serverSays({ defaultLocale: 'en' })
    store.set('doop-locale', 'zh-CN')
    await i18n.initLocale()
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(i18n.t('settings.languageTitle')).toBe('语言')
  })

  it("uses the server's default until this browser picks a language", async () => {
    serverSays({ defaultLocale: 'pt-BR' })
    await i18n.initLocale()
    expect(i18n.getLocale()).toBe('pt-BR')
    expect(document.documentElement.lang).toBe('pt-BR')
    expect(i18n.t('shell.logOut')).toBe('Sair')

    i18n.setLocale('en')
    expect(i18n.getLocale()).toBe('en')
    expect(store.get('doop-locale')).toBe('en')
    expect(document.documentElement.lang).toBe('en')
  })

  it('loads the workspace mode while keeping the existing browser language', async () => {
    store.set('doop-locale', 'pt-BR')
    serverSays({ defaultLocale: 'en', personalLocal: true })
    await i18n.initLocale()
    expect(fetch).toHaveBeenCalledOnce()
    expect((await import('../src/lib/personalLocal')).isPersonalLocal()).toBe(true)
    expect(i18n.getLocale()).toBe('pt-BR')
  })

  it('falls back to English when the server is unreachable or answers nonsense', async () => {
    serverSays({ defaultLocale: 'klingon' })
    await i18n.initLocale()
    expect(i18n.getLocale()).toBe('en')

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline'))),
    )
    await i18n.initLocale()
    expect(i18n.getLocale()).toBe('en')
  })
})
