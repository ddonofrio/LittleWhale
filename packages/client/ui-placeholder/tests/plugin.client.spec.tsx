// @vitest-environment jsdom
/** The plugin occupies the runtime's 'root' slot with localized copy and leaves it on unload. */
import { Context } from '@deepseek-ai/cordis'
import { cleanup, render } from '@testing-library/react'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { afterEach, expect, it } from 'vitest'
import { apply, inject } from '../src/client/index.ts'
import { en } from '../src/client/locales.ts'
import { Placeholder } from '../src/client/Placeholder.tsx'

afterEach(cleanup)

it('registers one root entry with the placeholder copy and removes it on unload', async () => {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry)
  const registered: string[] = []
  ctx.reflect.provide('locale', {
    register: (namespace: string) => {
      registered.push(namespace)
      return () => {}
    },
    bind: () => (key: keyof typeof en) => en[key],
  })
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber
  expect(registered).toEqual(['placeholder'])
  expect(ctx.slots.entries('root')).toHaveLength(1)
  await fiber.dispose()
  expect(ctx.slots.entries('root')).toHaveLength(0)
})

it('renders the title and body it receives', () => {
  const view = render(<Placeholder title={en.title} body={en.body} />)
  expect(view.getByTestId('ui-placeholder').textContent).toBe(en.title + en.body)
})
