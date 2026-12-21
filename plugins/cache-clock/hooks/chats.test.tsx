import { expect, mock, test } from 'claude-code/testing'

// Each chat leaves its cache in a file named by the app's id for the chat, so the sesiones panel can show it
// beside the chat: the app draws no band while a reply's question box is up.
const isChat = (k: string) => k.replace(/\\/g, '/').endsWith('/.claude/mods/cache-clock-chats/local_abc.json')

for (const surface of ['desktop', 'terminal'] as const) {
  test(`leaves this chat's cache for the sesiones panel (${surface})`, { timeoutMs: 30000 }, async ($, on) => {
    const files: Record<string, string> = {}
    const writes: string[] = []
    const asked: string[] = []
    on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
    on('turn.start', async ($, e) => ({ turnId: (e as { turnId?: string }).turnId ?? 't0' }) as never)
    on('command.register', async () => ({ value: undefined }) as never)
    on('tool.register', async () => ({ value: { tool: 'mcp__cache-clock__chat_limpio' } }) as never)
    const clock = mock.clock(on, { now: 1_000_000 })
    on('session.id', async () => ({ value: 'sid' }) as never)
    on('session.usage', async () => ({ value: { context: { tokens: 182_000, window: 1_000_000 } } }) as never)
    on('process.run', async () => ({ value: { exitCode: 0, stdout: '1h\n', stderr: '' } }) as never)
    on('fs.exists', async ($, e) => ({ value: (e as { path: string }).path in files }) as never)
    on('fs.read', async ($, e) => ({ value: files[(e as { path: string }).path] ?? '' }) as never)
    on('fs.write', async ($, e) => {
      const { path, text } = e as { path: string; text: string }
      files[path] = text
      if (isChat(path)) writes.push(text)
      return { value: undefined } as never
    })
    on('fs.list', async () => ({ value: [] }) as never)
    on('store.get', async () => ({ value: undefined }) as never)
    on('store.set', async () => ({ value: undefined }) as never)
    on('ui.toast', async () => ({ value: undefined }) as never)
    on('turn.complete', async () => ({ text: '' }) as never)
    on('mcp.call', async ($, e) => {
      asked.push((e as { tool: string }).tool)
      return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ sessionId: 'local_abc' }) }] } } as never
    })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    const saved = () => JSON.parse(files[Object.keys(files).find(isChat) ?? ''] ?? '{}') as Record<string, unknown>

    await clock.advance(2000)
    expect(saved().until, 'nothing to show before the first reply').toBe(0)

    await $.turn.start({ text: 'hola', turnId: 't1' } as never)
    await $.turn.complete({ answer: 'listo', reason: 'answer' } as never)
    await clock.settle()
    await clock.advance(2000)
    const after = saved()
    expect(after.ttlMs, 'a 1 hour cache').toBe(3_600_000)
    expect(after.tokens, 'the chat size').toBe(182_000)
    expect(Number(after.until) - Number(after.at), 'goes cold an hour after the reply').toBeGreaterThan(3_590_000)
    expect(after.warm, 'a big chat on a 1 hour cache is kept warm by auto').toBe('auto')
    expect(after.working, 'the reply ended').toBe(false)
    expect(asked.filter(t => t === 'get_session').length, "asks the app for this chat's id once").toBe(1)

    // Unchanged, it is not written again every second.
    const count = writes.length
    await clock.advance(10_000)
    expect(writes.length, 'no write while nothing changes').toBe(count)

    await $.turn.start({ text: 'seguí', turnId: 't2' } as never)
    await clock.advance(1500)
    expect(saved().working, 'a turn running is marked').toBe(true)
    await $.turn.complete({ answer: 'listo', reason: 'answer' } as never)
    await clock.settle()
    await clock.advance(2000)

    await $.command.run({ command: 'cacheclock', args: 'hide' } as never)
    await clock.advance(1500)
    // Hidden is the band alone: the panel still gets the cache, and knows to offer the way back.
    expect(saved().hidden, 'the panel is told the band is hidden').toBe(true)
    expect(Number(saved().until), 'hidden, the panel still shows the cache').toBeGreaterThan(0)
    expect(saved().warm, 'hidden, auto still keeps it warm').toBe('auto')
    await $.command.run({ command: 'cacheclock', args: 'show' } as never)
    await clock.advance(1500)
    expect(saved().hidden, 'shown again').toBe(false)
  })
}

test('outside the desktop app there is no id: it writes nothing and asks again a minute later', { timeoutMs: 30000 }, async ($, on) => {
  const files: Record<string, string> = {}
  let asks = 0
  on('session.start', async ($, e) => ({ cwd: e.cwd }) as never)
  on('turn.start', async ($, e) => ({ turnId: (e as { turnId?: string }).turnId ?? 't0' }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  on('tool.register', async () => ({ value: { tool: 'mcp__cache-clock__chat_limpio' } }) as never)
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.id', async () => ({ value: 'sid' }) as never)
  on('session.usage', async () => ({ value: { context: { tokens: 182_000, window: 1_000_000 } } }) as never)
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '1h\n', stderr: '' } }) as never)
  on('fs.exists', async ($, e) => ({ value: (e as { path: string }).path in files }) as never)
  on('fs.read', async ($, e) => ({ value: files[(e as { path: string }).path] ?? '' }) as never)
  on('fs.write', async ($, e) => {
    const { path, text } = e as { path: string; text: string }
    files[path] = text
    return { value: undefined } as never
  })
  on('fs.list', async () => ({ value: [] }) as never)
  on('store.get', async () => ({ value: undefined }) as never)
  on('store.set', async () => ({ value: undefined }) as never)
  on('turn.complete', async () => ({ text: '' }) as never)
  on('mcp.call', async () => {
    asks += 1
    return { value: { isError: true, content: [{ type: 'text', text: 'no desktop app' }] } } as never
  })
  await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface: 'terminal', isInteractive: true } as never)
  await $.turn.complete({ answer: 'listo', reason: 'answer' } as never)
  await clock.settle()
  await clock.advance(30_000)
  expect(asks, 'once in the first minute').toBe(1)
  await clock.advance(31_000)
  expect(asks, 'again a minute later').toBe(2)
  expect(Object.keys(files).some(k => k.includes('cache-clock-chats')), 'no file without an id').toBe(false)
})
