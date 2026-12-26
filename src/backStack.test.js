import { afterEach, describe, expect, it, vi } from 'vitest'
import { pushBackHandler, consumeBack, resetBackHandlers } from './backStack'

afterEach(() => { resetBackHandlers(); vi.restoreAllMocks() })

describe('backStack', () => {
  it('leaves the press to the router when nothing is open', () => {
    expect(consumeBack()).toBe(false)
  })

  it('gives the press to the thing opened last, and only to it', () => {
    const screen = vi.fn()
    const sheet = vi.fn()
    pushBackHandler(screen)
    pushBackHandler(sheet)
    expect(consumeBack()).toBe(true)
    expect(sheet).toHaveBeenCalledTimes(1)
    expect(screen).not.toHaveBeenCalled()
  })

  it('peels one layer per press as each one closes', () => {
    const closed = []
    const remove = {}
    remove.step = pushBackHandler(() => { closed.push('step'); remove.step() })
    remove.sheet = pushBackHandler(() => { closed.push('sheet'); remove.sheet() })
    expect(consumeBack()).toBe(true)
    expect(consumeBack()).toBe(true)
    expect(closed).toEqual(['sheet', 'step'])
    expect(consumeBack()).toBe(false)
  })

  it('passes a declined press on to whatever is underneath', () => {
    const under = vi.fn()
    pushBackHandler(under)
    pushBackHandler(() => false)
    expect(consumeBack()).toBe(true)
    expect(under).toHaveBeenCalledTimes(1)
  })

  it('counts a handler that returns nothing as handled', () => {
    pushBackHandler(() => undefined)
    expect(consumeBack()).toBe(true)
  })

  it('never leaves Back dead because one handler threw', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const under = vi.fn()
    pushBackHandler(under)
    pushBackHandler(() => { throw new Error('boom') })
    expect(consumeBack()).toBe(true)
    expect(under).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalled()
  })

  it('removes only its own registration, and tolerates being called twice', () => {
    const a = vi.fn()
    const b = vi.fn()
    const removeA = pushBackHandler(a)
    pushBackHandler(b)
    removeA()
    removeA()
    expect(consumeBack()).toBe(true)
    expect(b).toHaveBeenCalledTimes(1)
    expect(a).not.toHaveBeenCalled()
  })

  it('treats the same function registered twice as two layers', () => {
    const fn = vi.fn()
    const first = pushBackHandler(fn)
    pushBackHandler(fn)
    first()
    expect(consumeBack()).toBe(true)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
