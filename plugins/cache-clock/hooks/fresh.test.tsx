import { expect, mock, test } from 'claude-code/testing'

// "Log & reset" ends in a clean chat: Claude hands over the next prompt, the mod runs /clear and sends it.
const TOOL = 'mcp__cache-clock__chat_limpio'
const NEXT = 'Leé HANDOFF.md y la checklist, y decime en pocas líneas dónde quedamos y qué me toca.'
const PROPS = { isWorking: false, hasSurvey: false, maxRows: 10, bodyColumns: 160 } as never
const isLog = (k: string) => k.replace(/\\/g, '/').endsWith('/.claude/mods-logs/cache-clock.log')

function setup(on: any) {
  const rig = { sid: 'sid1', prompts: [] as string[], runs: [] as string[], toasts: [] as string[], files: {} as Record<string, string>, specs: [] as { name: string; isDeferred?: boolean }[] }
  on('session.start', async ($: any, e: any) => ({ cwd: e.cwd }) as never)
  on('turn.start', async ($: any, e: any) => ({ turnId: (e as { turnId?: string }).turnId ?? 't0' }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  on('tool.register', async ($: any, e: any) => {
    rig.specs.push(e as { name: string; isDeferred?: boolean })
    return { value: { tool: TOOL } } as never
  })
  on('tool.call', async () => ({ result: 'ok' }) as never)
  on('command.list', async () => ({ value: [{ name: 'clear', description: 'Clear conversation history', source: 'builtin' }] }) as never)
  // Beneath the plugins, /clear starts a new session id, as the engine does.
  on('command.run', async ($: any, e: any) => {
    const { command } = e as { command: string }
    rig.runs.push(command)
    if (command === 'clear') rig.sid = 'sid2'
    return { text: '' } as never
  })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.id', async () => ({ value: rig.sid }) as never)
  on('session.usage', async () => ({ value: { context: { tokens: 182_000, window: 1_000_000 } } }) as never)
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '1h\n', stderr: '' } }) as never)
  on('fs.exists', async ($: any, e: any) => ({ value: (e as { path: string }).path in rig.files }) as never)
  on('fs.read', async ($: any, e: any) => ({ value: rig.files[(e as { path: string }).path] ?? '' }) as never)
  on('fs.write', async ($: any, e: any) => {
    const { path, text } = e as { path: string; text: string }
    rig.files[path] = text
    return { value: undefined } as never
  })
  on('fs.list', async () => ({ value: [] }) as never)
  on('store.get', async () => ({ value: undefined }) as never)
  on('store.set', async () => ({ value: undefined }) as never)
  on('ui.toast', async ($: any, e: any) => {
    rig.toasts.push((e as { text: string }).text)
    return { value: undefined } as never
  })
  on('model.fork', async () => ({ value: { isAnswered: true, text: 'ok', usage: { input_tokens: 12, output_tokens: 1, cache_read_input_tokens: 182_000, cache_creation_input_tokens: 0 } } }) as never)
  on('prompt.submit', async ($: any, e: any) => {
    const { text } = e as { text: string }
    rig.prompts.push(text)
    return { text } as never
  })
  on('turn.complete', async () => ({ text: '' }) as never)
  on('ui.render', { component: 'AbovePrompt' }, async ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>REST</Text>
  })
  const log = () => rig.files[Object.keys(rig.files).find(isLog) ?? ''] ?? ''
  return { rig, clock, log }
}

const callTool = ($: any, input: Record<string, unknown>) =>
  ($.tool.call as (input: unknown) => Promise<{ result?: unknown }>)({ tool: TOOL, tool_use_id: 'c1', ...input }).then(r => String(r.result))

test('the handoff button ends in a clean chat that starts with the prompt Claude handed over', { timeoutMs: 60000 }, async ($, on) => {
  const { rig, clock, log } = setup(on)
  await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface: 'desktop', isInteractive: true } as never)
  expect(rig.specs.find(s => s.name === 'chat_limpio')?.isDeferred, 'the tool is in front, not behind ToolSearch').toBe(false)
  await $.turn.complete({ answer: '', reason: 'answer' } as never)
  await clock.settle()

  let v = await $.ui.mount({ plugin: 'cache-clock', surface: 'desktop', component: 'AbovePrompt', props: PROPS })
  expect(await v.find({ text: /Mantenida \(auto\)/ }), 'auto keep warm is on before the press').toBeDefined()
  await v.press({ key: 'handoff' })
  await clock.settle()
  expect(rig.prompts[0], 'asks for the HANDOFF').toContain('Actualizá el HANDOFF y la checklist')
  expect(rig.prompts[0], 'names the tool to hand the prompt over').toContain(TOOL)

  // The handoff turn: Claude saves the docs and hands the next prompt over.
  await $.turn.start({ text: rig.prompts[0], turnId: 't1' } as never)
  expect(await callTool($, { prompt: NEXT }), 'the tool keeps it').toContain('Guardada')
  await $.turn.complete({ answer: 'Toqué el HANDOFF y la checklist.', reason: 'answer', turnId: 't1' } as never)
  await clock.advance(2000)
  await clock.settle()

  expect(rig.runs, '/clear ran once').toEqual(['clear'])
  expect(rig.prompts[rig.prompts.length - 1], 'the clean chat starts with the prompt Claude handed over').toBe(NEXT)
  expect(rig.toasts.join(' '), 'a toast says what happens').toContain('Handoff listo')
  expect(log(), 'keep warm stopped before the clear').toContain('keep warm off')
  expect(log(), 'the log follows the new session id').toContain('sid2 fresh chat: cleared')
  v = await $.ui.mount({ plugin: 'cache-clock', surface: 'desktop', component: 'AbovePrompt', props: PROPS })
  expect(await v.find({ key: 'hide' }), 'no old clock in the clean chat').toBeUndefined()

  // Its first reply brings the clock back, for the new chat.
  await $.turn.complete({ answer: '', reason: 'answer' } as never)
  await clock.settle()
  v = await $.ui.mount({ plugin: 'cache-clock', surface: 'desktop', component: 'AbovePrompt', props: PROPS })
  expect(await v.find({ text: /Cache activa/ }), 'the clock is back after the first reply').toBeDefined()
  await clock.advance(5000)
  expect(rig.runs, 'no second /clear').toEqual(['clear'])
})

test('a helper turn that starts after the reply does not hide the band, and the log says it drew', { timeoutMs: 60000 }, async ($, on) => {
  const { clock, log } = setup(on)
  await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface: 'desktop', isInteractive: true } as never)
  await $.turn.start({ text: 'hola', turnId: 't1' } as never)
  await $.turn.complete({ answer: '', reason: 'answer', turnId: 't1' } as never)
  // A background helper starts after the reply and is still running.
  await $.turn.start({ text: 'resumí', turnId: 'h1', agentId: 'helper1' } as never)
  await clock.settle()
  const v = await $.ui.mount({ plugin: 'cache-clock', surface: 'desktop', component: 'AbovePrompt', props: PROPS })
  expect(await v.find({ text: /Cache activa/ }), 'the band shows').toBeDefined()
  await clock.advance(2000)
  await clock.settle()
  expect(log(), 'the log says the band drew').toContain('band: drawn on desktop')
})

test('no prompt handed over, a message of theirs, or no press: the chat stays as it is', { timeoutMs: 60000 }, async ($, on) => {
  const { rig, clock } = setup(on)
  await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface: 'desktop', isInteractive: true } as never)
  await $.turn.complete({ answer: '', reason: 'answer' } as never)
  await clock.settle()

  // The tool alone does nothing: only the button starts it.
  expect(await callTool($, { prompt: NEXT }), 'refused without the press').toContain('No se tocó')

  // Claude asked something instead of handing the prompt over.
  let v = await $.ui.mount({ plugin: 'cache-clock', surface: 'desktop', component: 'AbovePrompt', props: PROPS })
  await v.press({ key: 'handoff' })
  await clock.settle()
  await $.turn.start({ text: rig.prompts[0], turnId: 't1' } as never)
  await $.turn.complete({ answer: '¿Cuál de los dos frentes actualizo?', reason: 'answer', turnId: 't1' } as never)
  await clock.advance(2000)
  await clock.settle()
  expect(rig.runs, 'no /clear without the prompt').toEqual([])
  expect(rig.toasts.join(' '), 'the toast says why').toContain('Claude no dejó la prompt')

  // They write while the handoff runs: still working in this chat.
  v = await $.ui.mount({ plugin: 'cache-clock', surface: 'desktop', component: 'AbovePrompt', props: PROPS })
  await v.press({ key: 'handoff' })
  await clock.settle()
  await $.turn.start({ text: rig.prompts[1], turnId: 't2' } as never)
  await $.prompt.submit({ text: 'esperá, agregá también lo de la guía' } as never)
  await clock.settle()
  expect(await callTool($, { prompt: NEXT }), 'canceled by their message').toContain('No se tocó')
  await $.turn.complete({ answer: 'Listo.', reason: 'answer', turnId: 't2' } as never)
  await clock.advance(2000)
  await clock.settle()
  expect(rig.runs, 'no /clear after their message').toEqual([])
  expect(rig.toasts.join(' '), 'the toast says why').toContain('mandaste un mensaje mientras se actualizaba el handoff')

  // An interrupted handoff reply does not clear either.
  v = await $.ui.mount({ plugin: 'cache-clock', surface: 'desktop', component: 'AbovePrompt', props: PROPS })
  await v.press({ key: 'handoff' })
  await clock.settle()
  await $.turn.start({ text: rig.prompts[rig.prompts.length - 1], turnId: 't3' } as never)
  expect(await callTool($, { prompt: NEXT }), 'kept').toContain('Guardada')
  await $.turn.complete({ answer: '', reason: 'aborted', isAborted: true, turnId: 't3' } as never)
  await clock.advance(2000)
  await clock.settle()
  expect(rig.runs, 'no /clear after an interrupted reply').toEqual([])
  expect(rig.toasts.join(' '), 'the toast says why').toContain('se cortó')
})

test('/cacheclock reset does what «Log & reset» does: the sesiones panel runs it while the band is hidden', { timeoutMs: 60000 }, async ($, on) => {
  const { rig, clock } = setup(on)
  await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface: 'desktop', isInteractive: true } as never)
  await $.turn.complete({ answer: '', reason: 'answer' } as never)
  await clock.settle()

  const said = JSON.stringify(await $.command.run({ command: 'cacheclock', args: 'reset' } as never))
  // A second run before the prompt goes out does not ask twice either.
  const early = JSON.stringify(await $.command.run({ command: 'cacheclock', args: 'reset' } as never))
  expect(early, 'a second run right away does not ask twice').toContain('Ya se está actualizando')
  // The prompt goes out from outside the command: the engine refuses it from a command.run hook.
  await clock.advance(1000)
  await clock.settle()
  expect(said, 'says what happens').toContain('Log & reset')
  expect(rig.prompts[0], 'asks for the HANDOFF').toContain('Actualizá el HANDOFF y la checklist')
  const again = JSON.stringify(await $.command.run({ command: 'cacheclock', args: 'reset' } as never))
  expect(again, 'a second run while it goes does not ask twice').toContain('Ya se está actualizando')
  expect(rig.prompts.filter(p => p.includes('Actualizá el HANDOFF')).length, 'one handoff prompt').toBe(1)
  const v = await $.ui.mount({ plugin: 'cache-clock', surface: 'desktop', component: 'AbovePrompt', props: PROPS })
  expect(await v.find({ text: /Cache activa/ }), 'reset does not hide the clock').toBeDefined()

  await $.turn.start({ text: rig.prompts[0], turnId: 't1' } as never)
  expect(await callTool($, { prompt: NEXT }), 'the tool keeps it').toContain('Guardada')
  await $.turn.complete({ answer: 'Toqué el HANDOFF y la checklist.', reason: 'answer', turnId: 't1' } as never)
  await clock.advance(2000)
  await clock.settle()
  expect(rig.runs.filter(r => r === 'clear'), '/clear ran once').toEqual(['clear'])
  expect(rig.prompts[rig.prompts.length - 1], 'the clean chat starts with the prompt Claude handed over').toBe(NEXT)
})
