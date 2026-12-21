import { expect, mock, test } from 'claude-code/testing'

// Auto keep warm on a big chat with a 1 hour cache, and the Windows fixes.
// pingLogGate: while set, saving a ping's line in the log waits for it (null: saved at once).
// limit: while true, every ping comes back as the plan's usage limit does (rate_limit, 429).
// transcripts: what bin/models.py prints, each chat's model changes; modelRuns: the times it ran.
type Rig = {
  forks: number
  toasts: string[]
  files: Record<string, string>
  pingLogGate: Promise<void> | null
  limit: boolean
  transcripts: string
  modelRuns: string[][]
}
const MIN = 60_000
const PROPS = { isWorking: false, hasSurvey: false, maxRows: 10, bodyColumns: 160 } as never
const isLog = (k: string) => k.replace(/\\/g, '/').endsWith('/.claude/mods-logs/cache-clock.log')

// Times of day on this computer's clock, on 2 Jan 1970: auto makes no pings from 1:30 to 10.
const LOCAL = (h: number) => new Date(1970, 0, 2).getTime() + h * 60 * MIN

function setup(on: any, opts: { ttl: string; tokens: number; python3Missing?: boolean; now?: number; model?: string }) {
  const rig: Rig = { forks: 0, toasts: [], files: {}, pingLogGate: null, limit: false, transcripts: '', modelRuns: [] }
  on('session.start', async ($: any, e: any) => ({ cwd: e.cwd }) as never)
  on('turn.start', async () => ({}) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  // 10:30 in the morning: 12 hours from here never reach the night pause.
  const clock = mock.clock(on, { now: opts.now ?? LOCAL(10.5) })
  on('session.id', async () => ({ value: 'sid' }) as never)
  on('session.usage', async () => ({ value: { context: { tokens: opts.tokens, window: 1_000_000 } } }) as never)
  on('process.run', async ($: any, e: any) => {
    const argv = (e as { argv: string[] }).argv
    // Windows: "python3" is the empty Microsoft Store alias.
    if (opts.python3Missing && argv[0] === 'python3') return { value: { exitCode: 9009, stdout: '', stderr: 'Python was not found' } } as never
    if (argv.some(a => a.replace(/\\/g, '/').endsWith('/bin/models.py'))) {
      rig.modelRuns.push(argv)
      return { value: { exitCode: 0, stdout: rig.transcripts, stderr: '' } } as never
    }
    // ttl.py: the cache length, then the model of the last reply when the transcript names one.
    return { value: { exitCode: 0, stdout: `${opts.ttl}${opts.model ? ` ${opts.model}` : ''}\n`, stderr: '' } } as never
  })
  on('fs.exists', async ($: any, e: any) => ({ value: (e as { path: string }).path in rig.files }) as never)
  on('fs.read', async ($: any, e: any) => ({ value: rig.files[(e as { path: string }).path] ?? '' }) as never)
  on('fs.write', async ($: any, e: any) => {
    const { path, text } = e as { path: string; text: string }
    // The real log is a 2000 line file every chat rewrites: saving one line can outlast a tick.
    if (rig.pingLogGate && isLog(path) && /ping \d+: cache read/.test(text.trimEnd().split('\n').pop() ?? '')) await rig.pingLogGate
    rig.files[path] = text
    return { value: undefined } as never
  })
  // Lists the files the rig holds under a folder, so chats can count each other.
  on('fs.list', async ($: any, e: any) => {
    const dir = String((e as { path: string }).path).replace(/\\/g, '/').replace(/\/+$/, '')
    const value = Object.keys(rig.files)
      .map(k => k.replace(/\\/g, '/'))
      .filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/'))
      .map(k => ({ name: k.slice(dir.length + 1), kind: 'file', size: 1, mtimeMs: 1e15, isLink: false }))
    return { value } as never
  })
  on('store.get', async () => ({ value: undefined }) as never)
  on('store.set', async () => ({ value: undefined }) as never)
  on('ui.toast', async ($: any, e: any) => {
    rig.toasts.push((e as { text: string }).text)
    return { value: undefined } as never
  })
  on('model.fork', async () => {
    rig.forks += 1
    if (rig.limit) return { value: { isAnswered: false, reason: 'api-error', error: 'rate_limit', status: 429 } } as never
    return { value: { isAnswered: true, text: 'ok', usage: { input_tokens: 12, output_tokens: 1, cache_read_input_tokens: opts.tokens, cache_creation_input_tokens: 0 } } } as never
  })
  on('prompt.submit', async ($: any, e: any) => ({ text: (e as { text: string }).text }) as never)
  on('turn.complete', async () => ({ text: '' }) as never)
  on('ui.render', { component: 'AbovePrompt' }, async ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>REST</Text>
  })
  return { rig, clock }
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`auto: a big chat on a 1 hour cache stays warm by itself for 12 hours (${surface})`, { timeoutMs: 180000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000, python3Missing: true })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    let v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    // Auto starts only on a 1 hour cache, so this also proves it was found through "python" when "python3" is missing.
    expect(await v.find({ text: /Mantenida \(auto\)/ }), 'on by itself, no button pressed').toBeDefined()

    // One ping per hour, 45 s before the end.
    await clock.advance(58 * MIN)
    expect(rig.forks, 'no ping 2 min before the end').toBe(0)
    await clock.advance(2 * MIN)
    expect(rig.forks, 'one ping in the first hour').toBe(1)
    const log = Object.keys(rig.files).find(isLog) ?? ''
    expect(rig.files[log] ?? '', 'the ping is logged').toContain('ping 1: cache read 182000')

    // A message of theirs stops it quietly; the reply starts it again.
    await $.prompt.submit({ text: 'back again' } as never)
    await clock.settle()
    expect(rig.toasts.join(' '), 'no toast when auto stops').not.toContain('mandaste un mensaje')
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida \(auto\)/ }), 'on again after the reply').toBeDefined()

    // 12 hours after that reply it stops: 11 or 12 pings, then no more.
    const before = rig.forks
    for (let i = 0; i < 12 * 60 + 5; i++) await clock.advance(MIN)
    const inCap = rig.forks - before
    expect(inCap >= 11 && inCap <= 12, `11 or 12 pings in 12 hours, got ${inCap}`).toBe(true)
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida/ }), 'off after 12 hours').toBeUndefined()
    for (let i = 0; i < 120; i++) await clock.advance(MIN)
    expect(rig.forks - before, 'no pings after the 12 hours').toBe(inCap)
  })

  test(`auto stays off on a small chat (${surface})`, { timeoutMs: 60000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 30_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    const v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida/ }), 'a 30k chat is not kept warm by itself').toBeUndefined()
    for (let i = 0; i < 70; i++) await clock.advance(MIN)
    expect(rig.forks, 'no pings on a small chat').toBe(0)
  })

  test(`auto stays off on a 5 min cache (${surface})`, { timeoutMs: 60000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '5m', tokens: 182_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    for (let i = 0; i < 30; i++) await clock.advance(MIN)
    expect(rig.forks, 'a ping every 4 min would cost more than it saves').toBe(0)
  })

  test(`auto comes back when the clock is shown again, if the cache is still warm (${surface})`, { timeoutMs: 60000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    await $.command.run({ command: 'cacheclock', args: 'hide' } as never)
    await clock.advance(10 * MIN)
    // Another chat shows it again: it rewrites the shared switches file.
    const switches = Object.keys(rig.files).find(k => k.replace(/\\/g, '/').endsWith('/.claude/mods/switches.json')) ?? ''
    expect(rig.files[switches] ?? '', 'hidden in every chat').toContain('cache-clock:hidden')
    rig.files[switches] = '{}\n'
    await clock.advance(5000)
    const v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida \(auto\)/ }), 'on again by itself').toBeDefined()
    await clock.advance(50 * MIN)
    expect(rig.forks, 'it still pings before the hour').toBe(1)
  })

  test(`hiding the band does not stop keep warm: one press must not let every chat go cold (${surface})`, { timeoutMs: 60000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    let v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    await v.press({ key: 'hide' })
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Cache activa/ }), 'the band is hidden').toBeUndefined()
    for (let i = 0; i < 61; i++) await clock.advance(MIN)
    expect(rig.forks, 'the ping still goes out with the band hidden').toBe(1)
    // A reply while hidden: auto starts again without bringing the band back.
    await $.prompt.submit({ text: 'back again' } as never)
    await clock.settle()
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Cache activa/ }), 'still hidden after a reply').toBeUndefined()
    for (let i = 0; i < 61; i++) await clock.advance(MIN)
    expect(rig.forks, 'and it pings again').toBe(2)
    await $.command.run({ command: 'cacheclock', args: 'show' } as never)
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida \(auto\)/ }), 'shown again, still kept warm').toBeDefined()
  })

  test(`one ping per hour even when saving its line in the log outlasts a tick (${surface})`, { timeoutMs: 120000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000 })
    let open = () => {}
    rig.pingLogGate = new Promise<void>(done => {
      open = done
    })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    // Until 0.9.0 the ping counted as done before its line was saved and the clock moved on:
    // a tick in between saw a cache about to go cold and sent a second ping.
    for (let i = 0; i < 61 && rig.forks === 0; i++) await clock.advance(MIN)
    expect(rig.forks, 'the ping went out').toBe(1)
    await clock.advance(3000)
    expect(rig.forks, 'no second ping while the first one is still being noted').toBe(1)
    rig.pingLogGate = null
    open()
    await clock.settle()
    for (let i = 0; i < 60; i++) await clock.advance(MIN)
    expect(rig.forks, 'and one in the second hour').toBe(2)
    const log = Object.keys(rig.files).find(isLog) ?? ''
    expect(rig.files[log] ?? '', 'numbered one after the other').toContain('ping 2: cache read 182000')
    const v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida \(auto\)/ }), 'still kept warm').toBeDefined()
  })

  test(`pings the usage limit turns away: the log and the cold band say so, not that the PC slept (${surface})`, { timeoutMs: 120000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    // The account sits at its 5 hour limit and every ping in that window comes back 429.
    rig.limit = true
    for (let i = 0; i < 62; i++) await clock.advance(MIN)
    expect(rig.forks >= 2, `it tried more than once, got ${rig.forks}`).toBe(true)
    const tried = rig.forks
    const log = Object.keys(rig.files).find(isLog) ?? ''
    expect(rig.files[log] ?? '', 'the log names the limit').toContain('llegaste al límite de uso de Claude')
    expect(rig.files[log] ?? '', 'and does not blame a sleeping PC').not.toContain('la PC se durmió')
    expect(rig.toasts.join(' '), 'auto stops without a toast').not.toContain('límite de uso')
    let v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Cache inactiva/ }), 'the cache went cold').toBeDefined()
    expect(await v.find({ text: /Se enfrió: llegaste al límite de uso de Claude/ }), 'the band says why').toBeDefined()
    expect(await v.find({ text: /Mantenida/ }), 'keep warm is off').toBeUndefined()
    for (let i = 0; i < 65; i++) await clock.advance(MIN)
    expect(rig.forks, 'no pings on a cold cache').toBe(tried)
    // The limit is over and the person writes again: the reply clears the note and auto starts over.
    rig.limit = false
    await $.prompt.submit({ text: 'back again' } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Se enfrió/ }), 'the note is gone after a reply').toBeUndefined()
    expect(await v.find({ text: /Mantenida \(auto\)/ }), 'kept warm again').toBeDefined()
  })

  test(`auto makes no pings from 1:30 to 10 in the morning, local time (${surface})`, { timeoutMs: 120000 }, async ($, on) => {
    // The last reply at 23:00.
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000, now: LOCAL(23) })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    let v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida \(auto\)/ }), 'on at 23:00').toBeDefined()
    // Pings at 23:59 and 0:59; the one due at 1:58 does not go out.
    for (let i = 0; i < 125; i++) await clock.advance(MIN)
    expect(rig.forks, 'two pings before 1:30').toBe(2)
    for (let i = 0; i < 60; i++) await clock.advance(MIN)
    expect(rig.forks, 'none after 1:30').toBe(2)
    const log = Object.keys(rig.files).find(isLog) ?? ''
    expect(rig.files[log] ?? '', 'the log says why').toContain('de 1:30 a 10 de la mañana (hora de tu compu) el automático no hace pings')
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida/ }), 'off at night').toBeUndefined()
    // A reply at about 3:00: its first ping would be at night, so auto does not even start.
    await $.prompt.submit({ text: 'still up' } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida/ }), 'not promised at night').toBeUndefined()
    for (let i = 0; i < 65; i++) await clock.advance(MIN)
    expect(rig.forks, 'still no ping').toBe(2)
  })

  test(`auto keeps at most 20 chats warm at once, the newest (${surface})`, { timeoutMs: 120000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    const own = Object.keys(rig.files).find(k => k.replace(/\\/g, '/').endsWith('/.claude/mods/cache-clock-warm/sid.json')) ?? ''
    expect(JSON.parse(rig.files[own] ?? '{}').auto, 'this chat says it is kept warm by auto').toBe(true)
    // Same separators the plugin's own paths came with (\ on Windows).
    const at = (name: string) => own.slice(0, own.length - 'sid.json'.length) + name
    const newer = JSON.stringify({ auto: true, startedAt: 9e14, until: 1e15 })
    // 19 newer chats: this one still pings.
    for (let i = 0; i < 19; i++) rig.files[at(`other${i}.json`)] = newer
    // Older or stopped chats do not count.
    rig.files[at('old.json')] = JSON.stringify({ auto: true, startedAt: 1, until: 1e15 })
    rig.files[at('stopped.json')] = JSON.stringify({ auto: false, startedAt: 0, until: 0 })
    for (let i = 0; i < 61; i++) await clock.advance(MIN)
    expect(rig.forks, 'one ping with 19 newer chats').toBe(1)
    // A 20th newer chat: this one, the oldest, lets go before its next ping.
    rig.files[at('other19.json')] = newer
    for (let i = 0; i < 61; i++) await clock.advance(MIN)
    expect(rig.forks, 'no ping once 20 newer chats are warm').toBe(1)
    const log = Object.keys(rig.files).find(isLog) ?? ''
    expect(rig.files[log] ?? '', 'the log says why').toContain('ya hay 20 chats más nuevos calientes')
    expect(JSON.parse(rig.files[own] ?? '{}').until, 'its file says it stopped').toBe(0)
  })

  test(`Savings shows what the pings cost and what coming back warm saved (${surface})`, { timeoutMs: 120000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    for (let i = 0; i < 61; i++) await clock.advance(MIN)
    expect(rig.forks, 'one ping').toBe(1)
    // Back after 61 min: without the ping the cache would be cold.
    await $.prompt.submit({ text: 'back again' } as never)
    await clock.settle()
    const log = Object.keys(rig.files).find(isLog) ?? ''
    expect(rig.files[log] ?? '', 'the saving is logged').toContain('back warm after 1 pings: 182000 tokens, 1h cache')
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    // Another chat filmed the 60 s demo: an older log with unmarked pings, and a marked one. Savings leaves both out.
    const at = (rig.files[log] ?? '').trimEnd().split('\n').pop()?.split(' ')[0] ?? ''
    rig.files[log] += [
      `${at} demo0001 keep warm on (60 s cache, 133k tokens)`,
      `${at} demo0001 ping 1: cache read 133000, cache write 0, error none`,
      `${at} demo0001 ping 2: cache read 133000, cache write 0, error none`,
      `${at} demo0001 keep warm off after 2 pings: Mantener caliente quedó apagado.`,
      `${at} demo0002 ping 1 (demo): cache read 133000, cache write 0, error none`,
      '',
    ].join('\n')
    let v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    await v.press({ key: 'stats' })
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    // 182k read at 10% = 18k; writing it again cold at 2x instead of reading it = 346k saved.
    expect(await v.find({ text: /Últimas 24 h: ahorraste 328k tokens \(1 ping · 1 regreso\)/ }), 'the numbers').toBeDefined()
    await v.press({ key: 'stats' })
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Últimas 24 h/ }), 'pressed again, it closes').toBeUndefined()
  })

  test(`Savings prices the cache read by the chat's model, from the log or, for older lines, the transcript (${surface})`, { timeoutMs: 120000 }, async ($, on) => {
    const { rig, clock } = setup(on, { ttl: '1h', tokens: 182_000, model: 'claude-opus-5-5' })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    for (let i = 0; i < 61; i++) await clock.advance(MIN)
    expect(rig.forks, 'one ping').toBe(1)
    await $.prompt.submit({ text: 'back again' } as never)
    await clock.settle()
    const log = Object.keys(rig.files).find(isLog) ?? ''
    expect(rig.files[log] ?? '', 'the ping notes its model').toContain('ping 1: cache read 182000, cache write 0, model claude-opus-5-5, error none')
    expect(rig.files[log] ?? '', 'and so does coming back warm').toContain('back warm after 1 pings: 182000 tokens, 1h cache, model claude-opus-5-5')
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    // Opens Savings, reads its 24 h line and closes it again.
    const day = async () => {
      let v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
      await v.press({ key: 'stats' })
      v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
      const text = String((await v.find({ text: /^Últimas 24 h/ }))?.text ?? '')
      await v.press({ key: 'stats' })
      return text
    }
    // Opus 5.5 reads at 5%: the ping cost 9k, and coming back warm saved 2x minus 5% of 182k, 355k.
    expect(await day(), 'Opus 5.5 at 5%').toContain('ahorraste 346k tokens (1 ping · 1 regreso)')

    // One chat of 100k per model, lines as 0.9.3 writes them: the net is 2x minus twice the read.
    const at = (rig.files[log] ?? '').trimEnd().split('\n').pop()?.split(' ')[0] ?? ''
    const pair = (chat: string, tag: string, pingAt = at) =>
      `${pingAt} ${chat} ping 1: cache read 100000, cache write 0${tag}, error none\n${at} ${chat} back warm after 1 pings: 100000 tokens, 1h cache${tag}\n`
    for (const [id, net] of [
      ['claude-sonnet-5-5', '190k'],
      ['claude-opus-5-6', '190k'],
      ['claude-sonnet-5-6', '190k'],
      ['claude-fable-5-2', '195k'],
      ['claude-mythos-5-1', '195k'],
      ['claude-fable-5', '180k'],
      ['claude-opus-5', '180k'],
    ]) {
      rig.files[log] = pair('aaaa0001', `, model ${id}`)
      expect(await day(), `${id} from the log`).toContain(`ahorraste ${net} tokens`)
    }
    expect(rig.modelRuns.length, 'lines that name the model read no transcript').toBe(0)

    // Lines from before 0.9.3 name no model: the transcript does. This chat went from Opus 5 to
    // Opus 5.5 between the ping and the return: the ping reads at 10% (10k), the return saves 195k.
    const t = Date.parse(at)
    rig.transcripts = `bbbb0002 ${t - 2 * MIN} claude-opus-5\nbbbb0002 ${t - MIN} claude-opus-5-5\n`
    rig.files[log] = pair('bbbb0002', '', new Date(t - 90_000).toISOString())
    expect(await day(), 'each line priced by the model of its time').toContain('ahorraste 185k tokens')
    expect(rig.modelRuns.length, 'the transcript is read once').toBe(1)
    expect(rig.modelRuns[0], 'for that chat').toContain('bbbb0002')
    expect(await day(), 'the same again').toContain('ahorraste 185k tokens')
    expect(rig.modelRuns.length, 'and not read again').toBe(1)

    // No model in the log nor in a transcript: 10%, the dearest read, so it never shows too much.
    rig.files[log] = pair('cccc0003', '')
    expect(await day(), 'unknown at 10%').toContain('ahorraste 180k tokens')
    expect(rig.modelRuns.length, 'read once for the new chat').toBe(2)
  })

  test(`/keepwarm off keeps auto off in this chat until /keepwarm (${surface})`, { timeoutMs: 60000 }, async ($, on) => {
    const { clock } = setup(on, { ttl: '1h', tokens: 182_000 })
    await $.session.start({ source: 'startup', cwd: '/Users/test/vault', surface, isInteractive: true } as never)
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    const said = JSON.stringify(await $.command.run({ command: 'keepwarm', args: 'off' } as never))
    expect(said, 'off, auto included').toContain('el automático también')
    await $.turn.complete({ answer: '' } as never)
    await clock.settle()
    let v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida/ }), 'a new reply does not turn it back on').toBeUndefined()
    await $.command.run({ command: 'keepwarm', args: '' } as never)
    v = await $.ui.mount({ plugin: 'cache-clock', surface, component: 'AbovePrompt', props: PROPS })
    expect(await v.find({ text: /Mantenida/ }), 'back on after /keepwarm').toBeDefined()
  })
}
