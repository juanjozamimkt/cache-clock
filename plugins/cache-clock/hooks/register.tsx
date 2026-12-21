import type { EngineInterface, ModelForkResult, Register, RenderChildren } from 'claude-code'

import type { Clock, Warm } from '../types'
import { openGuide, registerGuide } from './guide'

const CLOCK = { plugin: 'cache-clock', key: 'clock' } as const
const WARM = { plugin: 'cache-clock', key: 'warm' } as const

const FIVE_MIN = 5 * 60_000
const ONE_HOUR = 60 * 60_000
const DEMO_MS = 60_000
// A chat this big gets the handoff button: every message re-reads all of it.
const BIG = 150_000
// The button asks this chat's Claude to do it, by the person's own HANDOFF rules, and to hand
// over the new chat's first prompt with the mod's tool: then the chat starts over clean.
const HANDOFF_MARK = 'Actualizá el HANDOFF y la checklist'
const handoffPrompt = (tool: string) =>
  `${HANDOFF_MARK} de seguimiento de este frente según mis reglas de CLAUDE.md: decisiones con su porqué, pendientes por responsable, cómo correr y publicar, y la prompt para la próxima sesión. No pises el handoff de otra línea de trabajo; si este frente no tiene HANDOFF, crealo en la carpeta del proyecto. ` +
  `Cuando esté todo guardado, llamá la herramienta ${tool} con la prompt para el chat nuevo: completa, sin partes para rellenar, que le pida leer el HANDOFF, la checklist y los archivos clave que nombran, y después decirme en pocas líneas dónde quedamos y qué me toca. Al terminar tu respuesta, este chat se limpia con /clear y arranca solo con esa prompt. Si antes necesitás preguntarme algo, no la llames: el chat queda como está. ` +
  'Cerrá diciéndome qué archivos tocaste y pasame la prompt lista para copiar, por si la limpieza falla.'
// The tool Claude hands the new chat's first prompt to; mcp__cache-clock__chat_limpio.
const FRESH_TOOL = 'chat_limpio'
// Pressed and the handoff turn never started: given up after this long.
const FRESH_WAIT = 10 * 60_000
// The countdown bar: cells on the terminal, pixels where the surface draws Svg.
const BAR = 20
const BAR_W = 140
const BAR_H = 10

// Keep warm: one small background ping about 45 s before the cache would go cold.
// $.model.fork repeats the main thread's last request (same model, system prompt,
// tools, messages) with this one line after it, so the API reads the chat from its
// cache and the cache's timer starts again. The fork never writes the transcript.
const LEAD = 45_000
const MAX_PINGS = 30
const MAX_MS = 2 * 60 * 60_000
// Auto keep warm: starts by itself after each main reply, only on a 1 hour cache
// (on a 5 min one a ping every 4 min costs more than it saves) and only in a chat
// this big, then stops 12 hours after the last reply, enough to cover a workday.
const AUTO_MIN_TOKENS = 50_000
const AUTO_MS = 12 * 60 * 60_000
// At most this many chats kept warm by auto at once, the newest ones: a net for chats left open and forgotten.
// 20 since 0.8.0: 10 let go of chats the person was still coming back to.
const MAX_AUTO_CHATS = 20
// No auto pings at night, by this computer's clock and time zone. Chats left at
// night came back many hours later, cold anyway, and only about half came back at all, so night
// pings cost more than they saved.
const NIGHT_FROM = 1.5
const NIGHT_TO = 10
function isNight(ms: number): boolean {
  const d = new Date(ms)
  const h = d.getHours() + d.getMinutes() / 60
  return h >= NIGHT_FROM && h < NIGHT_TO
}
// Closer than this to going cold, or past it (the PC slept, the app was closed),
// a ping would write the whole chat again at full price: it stops instead.
const COLD_GUARD = 3_000
const MAX_FAILS = 3
const RETRY_MS = 20_000
const PING_PROMPT = 'Reply with the single word: ok'
// Turns that are not the person typing: they do not count as "they are back".
const BACKGROUND = new Set(['task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'channel', 'coordinator', 'observer', 'observer-activity', 'auto-continuation'])

const GOOD = '#16a34a'
const WARN = '#ca8a04'
const BAD = '#dc2626'
const COLD = '#2563eb'

// One line of the Savings rows.
type StatLine = { text: string; color?: string; dim?: boolean }

// Module variables reset on a reload; the clock itself lives in $.state.
let sid = ''
let home = ''
let demo = false
let detected: 'unknown' | '5m' | '1h' = 'unknown'
// The model of this chat's last main reply ('' until known): a ping repeats that reply's request,
// so it is the ping's model too. The log notes it with each ping and each "back warm", for Savings.
let model = ''
let working = false
let pinging = false
// The person stopped keep warm in this chat: auto does not start it again until they turn it on.
let autoOff = false
// The spend and savings lines under the band, [] while closed.
let stats: StatLine[] = []
// "Log & reset" pressed: the handoff turn runs, Claude hands over the next prompt,
// and once that reply ends the tick runs /clear and sends it. null when nothing waits.
type Fresh = { askedAt: number; started: boolean; prompt: string; ready: boolean }
let fresh: Fresh | null = null
let clearing = false
// /cacheclock reset ran: the handoff prompt goes out a moment later, from outside the command.
let resetQueued = false
let freshTool = `mcp__cache-clock__${FRESH_TOOL}`
// What the last band render did, and what the log last said about it: the app shows no
// error when it drops a band, so the tick logs each change (a render hook must not write).
let bandSeen = ''
let bandLogged = ''

// The /mods switchboard turns this mod off in every chat with switches.json.
// "cache-clock:hidden": true in the same file hides the band in every chat.
// Hidden is the band alone since 0.9.0: keep warm goes on and the sesiones panel still shows each
// chat's cache, with a button to bring the band back. Before, one press of «Ocultar» in one chat
// stopped keep warm everywhere and left nothing on screen to undo it.
const NAME = 'cache-clock'
const HIDE_KEY = `${NAME}:hidden`
let off = false
let hidden = false

const switchesPath = (_$: EngineInterface) => `${home}/.claude/mods/switches.json`

// On Windows the plugin can live outside ~/.claude and paths use backslashes,
// so the home folder comes from the environment, not from the plugin's path.
async function findHome($: EngineInterface): Promise<string> {
  const env = (await $.env.get('USERPROFILE').catch(() => undefined)) ?? (await $.env.get('HOME').catch(() => undefined))
  const root = $.plugin.root.replace(/\\/g, '/')
  return (env ? env.replace(/\\/g, '/') : root.split('/.claude/')[0] ?? '').replace(/\/+$/, '')
}

async function readSwitches($: EngineInterface): Promise<Record<string, unknown>> {
  const path = switchesPath($)
  if (!(await $.fs.exists(path))) return {}
  const json = JSON.parse(String(await $.fs.read(path))) as unknown
  return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {}
}

async function readSwitch($: EngineInterface) {
  let nowOff = off
  let nowHidden = hidden
  try {
    const json = await readSwitches($)
    nowOff = json[NAME] === false
    nowHidden = json[HIDE_KEY] === true
  } catch {
    // A broken or missing file changes nothing.
  }
  if (nowOff === off && nowHidden === hidden) return
  off = nowOff
  hidden = nowHidden
  if (off) await stopWarm($, 'Se cortó mantener caliente: Cache Clock quedó apagado en todos los chats.')
  await redraw($)
  // Switched on again from /mods: auto keep warm comes back if the cache is still warm.
  if (!off) await autoWarm($)
}

async function redraw($: EngineInterface) {
  try {
    const now = await $.clock.now()
    const { value: c, version } = await $.state.get(CLOCK)
    // Same as the tick: never over a clock written meanwhile.
    if (c) await $.state.set(CLOCK, { ...c, now }, { ifVersion: version })
    $.ui.invalidate('ui.render')
  } catch {
    // The next tick redraws anyway.
  }
}

// Read, change, write the whole file, so every chat sees the choice within 3 s.
async function setHidden($: EngineInterface, value: boolean, by: string) {
  // Who hid it or showed it: the band going missing is the first thing to look for in the log.
  if (value !== hidden) await log($, `band ${value ? 'hidden' : 'shown'} in every chat (${by})`)
  try {
    const json = await readSwitches($)
    if (value) json[HIDE_KEY] = true
    else delete json[HIDE_KEY]
    // $.fs.write makes the folder itself: no mkdir, which Windows does not have.
    await $.fs.write(switchesPath($), `${JSON.stringify(json, null, 2)}\n`)
  } catch (err) {
    await log($, `save hidden failed: ${String(err)}`)
  }
  hidden = value
  await redraw($)
}

const short = (tokens: number) => `${Math.round(tokens / 1000)}k`
const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const ago = (ms: number) => {
  const m = Math.floor(ms / 60_000)
  return m < 1 ? 'hace instantes' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h`
}

/** Where the cache length comes from: Anthropic's own reply, the demo, or a guess before the first reply. */
function lengthLabel(c: Clock) {
  if (c.ttlSource === 'demo') return 'caché de demo de 60 s, solo en este chat'
  if (c.ttlSource === 'detected') return `caché de ${c.ttlMs === ONE_HOUR ? '1 hora' : '5 min'}, según la última respuesta de Anthropic`
  return 'caché de 5 min, estimado hasta la primera respuesta'
}

// The thick countdown bar: a rounded track, the time left filled with a soft gradient and a sheen.
function barSvg(share: number, color: string) {
  const w = Math.max(BAR_H, Math.round(share * BAR_W))
  const r = BAR_H / 2
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${BAR_W}" height="${BAR_H}" viewBox="0 0 ${BAR_W} ${BAR_H}">` +
    `<defs><linearGradient id="f" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${color}" stop-opacity=".55"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>` +
    `<rect width="${BAR_W}" height="${BAR_H}" rx="${r}" fill="#8a8a8a" fill-opacity=".22"/>` +
    `<rect width="${w}" height="${BAR_H}" rx="${r}" fill="url(#f)"/>` +
    `<rect x="3" y="2" width="${Math.max(0, w - 6)}" height="2" rx="1" fill="#fff" fill-opacity=".3"/>` +
    `</svg>`
  )
}

function ttl(): { ttlMs: number; ttlSource: Clock['ttlSource'] } {
  if (demo) return { ttlMs: DEMO_MS, ttlSource: 'demo' }
  if (detected === '1h') return { ttlMs: ONE_HOUR, ttlSource: 'detected' }
  if (detected === '5m') return { ttlMs: FIVE_MIN, ttlSource: 'detected' }
  return { ttlMs: FIVE_MIN, ttlSource: 'default' }
}

async function getClock($: EngineInterface): Promise<Clock | null> {
  const { value } = await $.state.get(CLOCK)
  return value ?? null
}

async function setClock($: EngineInterface, c: Clock | null) {
  await $.state.set(CLOCK, c)
}

async function getWarm($: EngineInterface): Promise<Warm | null> {
  const { value } = await $.state.get(WARM)
  return value ?? null
}

async function setWarm($: EngineInterface, w: Warm | null) {
  await $.state.set(WARM, w)
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // The next tick redraws anyway.
  }
}

function toast($: EngineInterface, text: string) {
  try {
    $.ui.toast(text)
  } catch {
    // The toast is only a hint.
  }
}

// Turns keep warm on. 'none' when there is no reply yet whose cache could be kept.
async function startWarm($: EngineInterface, auto = false): Promise<'on' | 'none'> {
  const c = await getClock($)
  if (!c || !c.lastEnd) return 'none'
  // Asked for by hand with the band hidden: it shows the band again. Auto leaves it hidden,
  // the sesiones panel says «Mantenida».
  if (hidden && !auto) await setHidden($, false, 'keep warm by hand')
  const w: Warm = { startedAt: await $.clock.now(), auto, replyEnd: c.lastEnd, pings: 0, read: 0, write: 0, cold: false, error: '', sending: false, failures: 0, retryAt: 0 }
  await setWarm($, w)
  await markWarm($, w)
  await log($, `keep warm on${auto ? ' (auto)' : ''} (${c.ttlMs / 1000} s cache, ${short(c.tokens)} tokens)`)
  return 'on'
}

// Every chat kept warm writes its own file here, so chats never overwrite each other.
const warmDir = () => `${home}/.claude/mods/cache-clock-warm`

async function markWarm($: EngineInterface, w: Warm | null) {
  try {
    const c = await getClock($)
    const until = w && c ? c.lastEnd + c.ttlMs : 0
    await $.fs.write(`${warmDir()}/${sid}.json`, `${JSON.stringify({ auto: w?.auto ?? false, startedAt: w?.startedAt ?? 0, until })}\n`)
  } catch {
    // Without the file this chat only drops out of the count.
  }
}

// The sesiones panel shows each chat's cache beside the chat: the app draws no band while a
// reply's question box is up. Each chat leaves its own file, named by the app's id for the chat
// (the one the panel knows), and writes it again only when what it says changes.
const chatsDir = () => `${home}/.claude/mods/cache-clock-chats`
let appId = ''
let appIdAt = 0
let published = ''

async function publish($: EngineInterface) {
  if (!home) return
  const now = await $.clock.now()
  if (!appId) {
    // Outside the desktop app there is no id to ask for: it tries again a minute later.
    if (now - appIdAt < 60_000) return
    appIdAt = now
    const r = (await $.mcp.call('ccd_session_mgmt', 'get_session', { session_id: 'self' })) as unknown as {
      content: { text?: string }[]
      isError: boolean
    }
    if (r.isError) return
    appId = (JSON.parse(r.content.map(b => b.text ?? '').join('')) as { sessionId?: string }).sessionId ?? ''
    if (!appId) return
  }
  const c = await getClock($)
  const w = await getWarm($)
  // until 0: nothing to show (no reply yet, or off in /mods). hidden: the band is hidden, so the
  // panel is the only place that shows the cache and offers the way back.
  const state =
    !off && c && c.lastEnd
      ? { until: c.lastEnd + c.ttlMs, ttlMs: c.ttlMs, tokens: c.tokens, warm: w ? (w.auto ? 'auto' : 'manual') : '', working, hidden }
      : { until: 0, hidden: !off && hidden }
  const said = JSON.stringify(state)
  if (said === published) return
  await $.fs.write(`${chatsDir()}/${appId}.json`, `${JSON.stringify({ ...state, at: now })}\n`)
  published = said
}

// Other chats kept warm by auto right now that started after this one.
async function newerAutoChats($: EngineInterface, w: Warm, now: number): Promise<number> {
  let n = 0
  // Not knowing the others never stops a ping.
  const files = await $.fs.list(warmDir()).catch(() => [])
  for (const f of files) {
    // A file untouched for 13 hours is a chat that stopped long ago.
    if (f.kind !== 'file' || !f.name.endsWith('.json') || f.name === `${sid}.json` || f.mtimeMs < now - AUTO_MS - ONE_HOUR) continue
    try {
      const o = JSON.parse(String(await $.fs.read(`${warmDir()}/${f.name}`))) as { auto?: boolean; startedAt?: number; until?: number }
      const newer = (o.startedAt ?? 0) > w.startedAt || ((o.startedAt ?? 0) === w.startedAt && f.name > `${sid}.json`)
      if (o.auto === true && (o.until ?? 0) > now && newer) n += 1
    } catch {
      // A file caught mid-write counts as nothing.
    }
  }
  return n
}

// After a main reply: starts keep warm by itself when the chat is worth it.
async function autoWarm($: EngineInterface) {
  if (off || demo || autoOff || detected !== '1h') return
  const c = await getClock($)
  if (!c || !c.lastEnd || c.tokens < AUTO_MIN_TOKENS) return
  // Already cold: a ping would pay for the whole chat again.
  if (c.lastEnd + c.ttlMs - (await $.clock.now()) <= COLD_GUARD) return
  // Its first ping would fall in the night pause: it never starts, so the band does not promise it.
  if (isNight(c.lastEnd + c.ttlMs - LEAD)) return
  if (await getWarm($)) return
  await startWarm($, true)
}

// A ping the API turned away with a 429 is the plan's usage limit (Claude answers nothing until it
// resets), not a broken ping. Before 0.9.2 the log blamed a sleeping PC for it.
const isLimit = (error: string) => /rate_limit|429/.test(error)

// Keep warm gives up on pings that failed: the log says why, and so does the cold band until the next reply.
async function stopFailed($: EngineInterface, error: string, failures: number) {
  const limit = isLimit(error)
  const c = await getClock($)
  if (c) await setClock($, { ...c, note: limit ? 'Se enfrió: llegaste al límite de uso de Claude y el ping no pudo salir.' : `Se enfrió: el ping falló (${error}).` })
  return stopWarm(
    $,
    limit
      ? `Se cortó mantener caliente: llegaste al límite de uso de Claude y los pings volvieron rechazados (${error}).`
      : `Se cortó mantener caliente: fallaron ${failures} pings seguidos (${error}).`,
  )
}

// Auto keep warm stops quietly: the person is often away, a toast would only pile up.
async function stopWarm($: EngineInterface, why: string, shout = true) {
  const w = await getWarm($)
  if (!w) return
  await setWarm($, null)
  await markWarm($, null)
  await log($, `keep warm off after ${w.pings} pings: ${why}`)
  if (shout && !w.auto) toast($, why)
}

// Once a second: sends the ping when the cache is 45 s from going cold, and keeps the caps.
async function warmTick($: EngineInterface) {
  const w = await getWarm($)
  if (!w || pinging || working) return
  if (off) return stopWarm($, 'Se cortó mantener caliente: Cache Clock quedó apagado en todos los chats.')
  const now = await $.clock.now()
  if (now - w.startedAt >= (w.auto ? AUTO_MS : MAX_MS)) return stopWarm($, `Se cortó mantener caliente a las ${w.auto ? 12 : 2} horas. Escribí /keepwarm para retomarlo.`)
  if (w.pings >= MAX_PINGS) return stopWarm($, `Se cortó mantener caliente a los ${MAX_PINGS} pings. Escribí /keepwarm para retomarlo.`)
  if (now < w.retryAt) return
  const c = await getClock($)
  if (!c || !c.lastEnd) return
  const left = c.lastEnd + c.ttlMs - now
  if (left > LEAD) return
  if (left <= COLD_GUARD) {
    // Pings went out and failed until the cache ran out: that is the reason, not a sleeping PC.
    if (w.failures > 0) return stopFailed($, w.error, w.failures)
    return stopWarm($, 'Se cortó mantener caliente: el caché ya se había enfriado (la PC se durmió o la app estaba cerrada) y un ping ahora pagaría todo el chat de nuevo.')
  }
  if (w.auto && isNight(now)) return stopWarm($, 'Se cortó mantener caliente: de 1:30 a 10 de la mañana (hora de tu compu) el automático no hace pings.')
  // Set first: the count below can take longer than the next tick.
  pinging = true
  if (w.auto && (await newerAutoChats($, w, now)) >= MAX_AUTO_CHATS) {
    pinging = false
    return stopWarm($, `Se cortó mantener caliente: ya hay ${MAX_AUTO_CHATS} chats más nuevos calientes.`)
  }
  void ping($, now).catch(async err => {
    pinging = false
    await log($, `ping failed: ${String(err)}`)
  })
}

// pinging stays set until the ping is noted and the clock has moved on. Until 0.9.0 it was cleared
// as soon as the fork answered, before the log line was saved (a 2000 line file every chat rewrites)
// and before lastEnd moved: a tick in that gap still saw a cache 45 s from going cold and sent a
// second ping.
async function ping($: EngineInterface, start: number) {
  try {
    await sendPing($, start)
  } finally {
    pinging = false
  }
}

async function sendPing($: EngineInterface, start: number) {
  const w0 = await getWarm($)
  if (w0) await setWarm($, { ...w0, sending: true })
  let r: ModelForkResult | null = null
  let thrown = ''
  try {
    r = await $.model.fork({ prompt: PING_PROMPT })
  } catch (err) {
    thrown = String(err)
  }
  const n = (w0?.pings ?? 0) + 1
  if (r && !r.isAnswered && r.reason === 'nothing-to-fork') {
    await log($, `ping ${n}: nothing to fork yet`)
    return stopWarm($, 'Se cortó mantener caliente: todavía no hay una respuesta para mantener.')
  }
  const usage = r && 'usage' in r ? r.usage : null
  const read = usage?.cache_read_input_tokens ?? 0
  const write = usage?.cache_creation_input_tokens ?? 0
  // An answer, or a reply with no words, still read the chat: the cache timer restarted.
  const ok = r !== null && (r.isAnswered || r.reason === 'empty-reply')
  const error = ok ? '' : thrown ? 'error' : r && !r.isAnswered && r.reason === 'api-error' ? `${r.error}${r.status ? ` ${r.status}` : ''}` : r && !r.isAnswered ? r.reason : 'error'
  // A demo ping is marked, so Savings leaves it out: it is filming, not use.
  await log($, `ping ${n}${demo ? ' (demo)' : ''}: cache read ${read}, cache write ${write}${model ? `, model ${model}` : ''}, error ${error || 'none'}${thrown ? ` (${thrown.slice(0, 200)})` : ''}`)
  const w = await getWarm($)
  // Stopped while the ping was out (a prompt, /keepwarm off): only the log keeps it.
  if (!w) return
  const now = await $.clock.now()
  if (ok) {
    await setWarm($, { ...w, pings: n, read, write, cold: write > read, error: '', sending: false, failures: 0, retryAt: 0 })
    const c = await getClock($)
    if (c) await setClock($, { ...c, lastEnd: Math.max(c.lastEnd, start), now })
    await markWarm($, await getWarm($))
  } else {
    const failures = w.failures + 1
    await setWarm($, { ...w, pings: n, error, sending: false, failures, retryAt: now + RETRY_MS })
    if (failures >= MAX_FAILS) return stopFailed($, error, failures)
  }
  if (n >= MAX_PINGS) await stopWarm($, `Se cortó mantener caliente a los ${MAX_PINGS} pings. Escribí /keepwarm para retomarlo.`)
}

// Short, so it fits on the band's line beside the clock: the band stays small.
function warmLine(w: Warm): string {
  const parts = [w.auto ? 'Mantenida (auto)' : 'Mantenida']
  // One timer only, the clock's: the ping goes 45 s before it ends anyway.
  if (w.error) parts.push(`falló un ping (${w.error}), reintento`)
  else if (w.pings > 0 && w.cold) parts.push(`se había enfriado: el ping reescribió ${short(w.write)}`)
  else if (w.sending) parts.push('mandando ping')
  return parts.join(' · ')
}

async function log($: EngineInterface, line: string) {
  try {
    const path = `${home}/.claude/mods-logs/cache-clock.log`
    const old = (await $.fs.exists(path)) ? String(await $.fs.read(path)) : ''
    // About a week of pings across chats, for the savings lines.
    const lines = old ? old.trimEnd().split('\n').slice(-2000) : []
    lines.push(`${new Date(await $.clock.now()).toISOString()} ${sid.slice(0, 8)} ${line}`)
    await $.fs.write(path, `${lines.join('\n')}\n`)
  } catch {
    // The log must never break the clock.
  }
}

// Runs one of the mod's scripts in bin/ and returns what it printed, or why it could not.
// On Windows "python3" is often the empty Microsoft Store alias: it tries the others too.
async function python($: EngineInterface, name: string, args: string[], ok: (out: string) => boolean): Promise<{ out: string } | { why: string }> {
  const script = `${$.plugin.root}/bin/${name}`
  let why = ''
  for (const argv of [['python3', '-I', script, ...args], ['python', '-I', script, ...args], ['py', '-3', '-I', script, ...args]]) {
    try {
      const r = await $.process.run(argv)
      if (r.exitCode === 0 && ok(r.stdout)) return { out: r.stdout }
      why = `${argv[0]} exit ${r.exitCode}: ${r.stderr.slice(0, 120)}`
    } catch (err) {
      why = `${argv[0]}: ${String(err).slice(0, 120)}`
    }
  }
  return { why }
}

// Reads which cache length this chat's replies were written with (5 min or 1 hour), and their model.
async function detect($: EngineInterface) {
  if (!sid) return
  // "1h claude-opus-5-5": the length first, the model after it when the transcript names one.
  const r = await python($, 'ttl.py', [sid], out => /^(5m|1h|unknown)(\s|$)/.test(out.trim()))
  if ('why' in r) return log($, `ttl check failed: ${r.why}`)
  const [len, id = ''] = r.out.trim().split(/\s+/)
  if (len === '5m' || len === '1h') detected = len
  if (id) model = id
}

// A main-chat reply just ended: the cache is warm again from now.
async function restart($: EngineInterface) {
  const now = await $.clock.now()
  const { context } = await $.session.usage()
  await detect($).catch(() => undefined)
  await setClock($, { lastEnd: now, ...ttl(), tokens: context.tokens ?? 0, now, note: '' })
  await autoWarm($)
}

// Once a second: moves the countdown while the band shows.
async function tick($: EngineInterface) {
  const { value: c, version } = await $.state.get(CLOCK)
  if (!c || off || hidden || !c.lastEnd) return
  const now = await $.clock.now()
  // A cold clock only needs a redraw once a minute, for its "went cold" line.
  const cold = now - c.lastEnd >= c.ttlMs
  if (cold && Math.floor((now - c.lastEnd) / 60_000) === Math.floor((c.now - c.lastEnd) / 60_000) && c.now - c.lastEnd >= c.ttlMs) return
  // Only if nobody wrote the clock since it was read: a reply or a ping that landed meanwhile
  // has a newer lastEnd, and writing this copy back would lose it. The next tick moves the time.
  await $.state.set(CLOCK, { ...c, now }, { ifVersion: version })
}

// Asks this chat's Claude, in a turn of its own, to update the project's HANDOFF and checklist,
// then to hand over the new chat's first prompt: the chat starts over clean once it answers.
async function handoff($: EngineInterface) {
  if (fresh || clearing) return toast($, 'Ya se está actualizando el handoff.')
  const c = await getClock($)
  fresh = { askedAt: await $.clock.now(), started: false, prompt: '', ready: false }
  await log($, `asked for a handoff update at ${short(c?.tokens ?? 0)}`)
  void $.prompt.submit({ text: handoffPrompt(freshTool) }).catch(async err => {
    fresh = null
    await log($, `handoff prompt failed: ${String(err)}`)
  })
}

// The chat_limpio tool: keeps the new chat's first prompt, only during the handoff turn.
async function keepNextPrompt($: EngineInterface, args: Record<string, unknown>): Promise<string> {
  if (off) return 'Cache Clock está apagado: el chat no se limpia. Seguí sin esta herramienta.'
  if (args.agentId !== undefined) return 'Solo el chat principal puede pedir el chat limpio.'
  if (!fresh?.started) return 'No se tocó «Log & reset» en Cache Clock, así que el chat no se limpia. Seguí sin esta herramienta.'
  const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : ''
  if (prompt.length < 20) return 'Falta la prompt: mandala completa en "prompt".'
  fresh = { ...fresh, prompt }
  await log($, `fresh chat: got the next prompt (${prompt.length} chars)`)
  return 'Guardada. Cuando termines esta respuesta, el chat se limpia con /clear y arranca con esa prompt. No hagas preguntas en lo que queda de la respuesta: nadie las va a ver.'
}

// Drops a fresh start that will not happen, saying why.
async function cancelFresh($: EngineInterface, why: string) {
  if (!fresh) return
  fresh = null
  await log($, `fresh chat canceled: ${why}`)
  toast($, `El chat no se limpió: ${why}.`)
}

// Once a second: runs the fresh start once the handoff reply ended, or gives up on a stale one.
async function freshTick($: EngineInterface) {
  if (!fresh || clearing) return
  if (!fresh.started && (await $.clock.now()) - fresh.askedAt > FRESH_WAIT) return cancelFresh($, 'el pedido de handoff nunca arrancó')
  if (!fresh.ready || working) return
  const next = fresh.prompt
  fresh = null
  clearing = true
  try {
    // /clear runs from here, not from a hook: inside a hook the turn waits on it is refused.
    if (!(await $.command.list()).some(cmd => cmd.name === 'clear')) throw new Error('/clear is not available here')
    toast($, 'Handoff listo: limpio el chat y arranco uno nuevo con el HANDOFF.')
    await stopWarm($, 'chat limpio después del handoff', false)
    await log($, 'fresh chat: running /clear')
    await $.command.run({ command: 'clear' })
    // The process goes on under a new session id, and no session.start fires for it.
    sid = await $.session.id()
    // The app's id may change with it: asked again on the next tick.
    appId = ''
    appIdAt = 0
    published = ''
    demo = false
    autoOff = false
    stats = []
    await setClock($, null)
    await log($, `fresh chat: cleared, sending the first prompt (${next.length} chars)`)
    await $.prompt.submit({ text: next })
  } catch (err) {
    await log($, `fresh chat failed: ${String(err)}`)
    toast($, 'No pude limpiar el chat. Abrí uno nuevo y pegá la prompt que te dejó Claude.')
  } finally {
    clearing = false
  }
}

// The person is back on a cache only the pings kept warm: the log keeps what that saved.
async function noteSaving($: EngineInterface) {
  const w = await getWarm($)
  const c = await getClock($)
  if (!w || !c || w.pings === 0 || demo) return
  const now = await $.clock.now()
  if (now <= w.replyEnd + c.ttlMs || now >= c.lastEnd + c.ttlMs) return
  await log($, `back warm after ${w.pings} pings: ${c.tokens} tokens, ${c.ttlMs === ONE_HOUR ? '1h' : '5m'} cache${model ? `, model ${model}` : ''}`)
}

// What a cache read costs, as a share of a fresh input token: it depends on the chat's model.
// Anthropic's prompt caching page, checked 21 Dec 2026: 0.05 on Opus and Sonnet 5.5 and 5.6, 0.025 on
// Fable and Mythos 5.1 and 5.2, 0.1 on the rest (Fable 5 and Opus 5 among them). Until 0.9.3 Savings
// used 0.1 for every chat, and showed a loss where the pings had saved tokens.
// A model it does not know, or none (Python missing), keeps 0.1: the dearest, so it never overstates.
function readPrice(id: string): number {
  if (/(fable|mythos)-5-[12](?!\d)/.test(id)) return 0.025
  if (/(opus|sonnet)-5-[56](?!\d)/.test(id)) return 0.05
  return 0.1
}
// Writing the chat again cold, the same share on every model.
const WRITE_PRICE = { '1h': 2, '5m': 1.25 }

// The log lines Savings counts. The model at the end came in 0.9.3: older lines go without it.
const PING_LINE = /^ping \d+: cache read (\d+), cache write (\d+)(?:, model ([^\s,]+))?/
const BACK_LINE = /^back warm after \d+ pings?: (\d+) tokens, (1h|5m) cache(?:, model ([^\s,]+))?/

// Each chat's model changes, [when, model] in order, read from its transcript for the lines from
// before 0.9.3. Empty when the transcript was not found. Once per chat, until the mod reloads: in a
// week those lines leave the 7 days Savings shows, and no chat is read any more.
const timelines = new Map<string, [number, string][]>()

function modelAt(chat: string, at: number): string {
  let id = ''
  for (const [when, m] of timelines.get(chat) ?? []) {
    if (when > at && id) break
    id = m
  }
  return id
}

// Reads the model of the chats whose lines in the window do not name it, the ones not read yet.
async function findModels($: EngineInterface, lines: string[], since: number) {
  const chats = new Set<string>()
  for (const line of lines) {
    const [at = '', chat = '', ...rest] = line.split(' ')
    const text = rest.join(' ')
    const m = PING_LINE.exec(text) ?? BACK_LINE.exec(text)
    // The log names each chat by the first 8 characters of its session id, the transcript's name.
    if (m && !m[3] && !timelines.has(chat) && /^[0-9a-f]{8}$/.test(chat) && Date.parse(at) >= since) chats.add(chat)
  }
  if (!chats.size) return
  for (const chat of chats) timelines.set(chat, [])
  const r = await python($, 'models.py', [...chats], () => true)
  if ('why' in r) return log($, `model check failed: ${r.why}`)
  for (const row of r.out.split('\n')) {
    const [chat = '', when = '', id = ''] = row.trim().split(' ')
    if (id && chats.has(chat)) timelines.get(chat)?.push([Number(when), id])
  }
}

const big = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',')}M` : `${Math.round(n / 1000)}k`)

function tally(lines: string[], since: number) {
  let pings = 0
  let cost = 0
  let backs = 0
  let saved = 0
  const chats = new Set<string>()
  // Chats whose keep warm runs on the 60 s demo: their pings are filming, not use. Older
  // logs do not mark demo pings, so this follows each chat's last "keep warm on" line.
  const demoChats = new Set<string>()
  for (const line of lines) {
    const [at = '', chat = '', ...rest] = line.split(' ')
    const text = rest.join(' ')
    if (text.startsWith('keep warm on')) {
      if (text.includes('(60 s cache')) demoChats.add(chat)
      else demoChats.delete(chat)
      continue
    }
    const when = Date.parse(at)
    if (!(when >= since)) continue
    const p = PING_LINE.exec(text)
    if (p && demoChats.has(chat)) continue
    if (p) {
      pings += 1
      chats.add(chat)
      cost += Number(p[1]) * readPrice(p[3] ?? modelAt(chat, when)) + Number(p[2]) * WRITE_PRICE['1h']
      continue
    }
    const b = BACK_LINE.exec(text)
    if (b) {
      backs += 1
      saved += Number(b[1]) * (WRITE_PRICE[b[2] as '1h' | '5m'] - readPrice(b[3] ?? modelAt(chat, when)))
    }
  }
  return { pings, chats: chats.size, cost, backs, saved }
}

// One line per period: the net first, the counts after it.
function tallyLine(label: string, t: ReturnType<typeof tally>): StatLine {
  if (t.pings === 0 && t.backs === 0) return { text: `${label}: sin pings todavía`, dim: true }
  const net = t.saved - t.cost
  const counts = `${t.pings} ${t.pings === 1 ? 'ping' : 'pings'} · ${t.backs} ${t.backs === 1 ? 'regreso' : 'regresos'}`
  return net >= 0
    ? { text: `${label}: ahorraste ${big(net)} tokens (${counts})`, color: GOOD }
    : { text: `${label}: ${big(-net)} tokens en contra por ahora (${counts})`, color: WARN }
}

// Spend and savings across every chat, from the shared log.
async function savings($: EngineInterface): Promise<StatLine[]> {
  const path = `${home}/.claude/mods-logs/cache-clock.log`
  const lines = (await $.fs.exists(path)) ? String(await $.fs.read(path)).trimEnd().split('\n') : []
  const now = await $.clock.now()
  const first = Date.parse(lines[0]?.split(' ')[0] ?? '')
  const week = now - 7 * 24 * 60 * 60_000
  await findModels($, lines, week)
  const d = new Date(first)
  const weekLabel = first > week ? `Desde el ${d.getUTCDate()}/${d.getUTCMonth() + 1}` : 'Últimos 7 días'
  return [
    tallyLine('Últimas 24 h', tally(lines, now - 24 * 60 * 60_000)),
    tallyLine(weekLabel, tally(lines, week)),
    { text: 'Estimado en tokens a precio completo. Cómo se calcula: /cacheclock help', dim: true },
  ]
}

export const register: Register = on => {
  registerGuide(on)

  on('session.start', async ($, e, next) => {
    sid = await $.session.id()
    home = await findHome($)
    // The 60 s demo is for one chat only. Older versions saved it for every chat, so clear that.
    demo = false
    if ((await $.store.get('demo').catch(() => undefined)) === true) {
      await $.store.set('demo', false).catch(() => undefined)
      await log($, 'cleared a demo setting saved by an older version')
    }
    await readSwitch($).catch(() => undefined)
    $.clock.every(3000, () => {
      void readSwitch($).catch(() => undefined)
    })
    await $.command.register({
      name: 'cacheclock',
      description: 'Cache Clock: mostrar u ocultar la banda. "/cacheclock show" la muestra, "/cacheclock hide" la oculta (sigue manteniendo el caché), "/cacheclock demo" usa un caché de 60 s para filmar, "/cacheclock auto" vuelve al normal, "/cacheclock reset" hace lo de «Log & reset», "/cacheclock help" abre la guía',
      argumentHint: '[show|hide|demo|auto|reset|help]',
      immediate: true,
    })
    await $.command.register({
      name: 'keepwarm',
      description: 'Cache Clock: mantiene caliente el caché con un ping chiquito en segundo plano 45 s antes de que se enfríe. "/keepwarm off" lo corta',
      argumentHint: '[off]',
      immediate: true,
    })
    // In front, not behind ToolSearch: the handoff prompt names it and it must be there.
    await $.tool
      .register({
        name: FRESH_TOOL,
        description:
          'Cache Clock: guarda la prompt con la que arranca el chat nuevo después de «Log & reset». Al terminar la respuesta, el chat se limpia con /clear y arranca con esa prompt. Solo funciona cuando se tocó ese botón.',
        inputSchema: {
          type: 'object',
          properties: { prompt: { type: 'string', description: 'La primera prompt del chat nuevo, completa y sin partes para rellenar.' } },
          required: ['prompt'],
        },
        isDeferred: false,
      })
      .then(r => {
        freshTool = r.tool
      })
      .catch(err => log($, `register ${FRESH_TOOL} tool failed: ${String(err)}`))
    $.clock.every(1000, () => {
      void tick($).catch(() => undefined)
      void warmTick($).catch(err => log($, `keep warm tick failed: ${String(err)}`))
      void freshTick($).catch(err => log($, `fresh chat tick failed: ${String(err)}`))
      void publish($).catch(() => undefined)
      if (bandSeen !== bandLogged) {
        bandLogged = bandSeen
        void log($, `band: ${bandSeen}`)
      }
    })
    void detect($).catch(() => undefined)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (off) return next(e)
    // Should the engine ever raise a turn for the ping's own fork, it is not the person's turn.
    // Only the main loop: a helper's turn that starts after the reply would never clear it,
    // since turn.complete clears it for the main loop alone, and the band would stay hidden.
    if (e.agentId === undefined && !(pinging && e.text === PING_PROMPT)) working = true
    // The first main turn after the press is the handoff's own.
    if (fresh && e.agentId === undefined) fresh = { ...fresh, started: true }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (off) return next(e)
    const result = await next(e)
    // A helper's turn does not touch the main chat's cache.
    if (e.agentId === undefined) {
      working = false
      // The handoff reply ended: clean start only if it answered and handed over the prompt.
      if (fresh?.started) {
        if (!fresh.prompt) await cancelFresh($, 'Claude no dejó la prompt para el chat nuevo')
        else if (e.reason !== 'answer') await cancelFresh($, 'la respuesta del handoff se cortó')
        else fresh = { ...fresh, ready: true }
      }
      void restart($).catch(err => log($, `restart failed: ${String(err)}`))
    }
    return result
  })

  // The handoff turn hands the new chat's first prompt over here. One unfiltered hook:
  // a typed tool matcher makes tsc recurse through the connector types.
  on('tool.call', async ($, e, next) => {
    if ((e.tool as string) !== freshTool) return next(e)
    const said = await keepNextPrompt($, e as unknown as Record<string, unknown>).catch(() => 'No pude guardar la prompt: el chat no se limpia. Seguí sin esta herramienta.')
    return { result: said } as never
  })

  // The person is back: a prompt of theirs ends keep warm. Its own commands do not.
  on('prompt.submit', async ($, e, next) => {
    if (off) return next(e)
    const text = e.text.trim().toLowerCase()
    const own = text.startsWith('/keepwarm') || text.startsWith('/cacheclock') || text === PING_PROMPT.toLowerCase()
    if (!own && !BACKGROUND.has(e.origin?.kind ?? '')) {
      // A message of theirs while the handoff runs: they are still working in this chat.
      // The handoff prompt itself passes here too: this plugin's other hooks see its own submit.
      if (fresh && !e.text.includes(HANDOFF_MARK)) void cancelFresh($, 'mandaste un mensaje mientras se actualizaba el handoff').catch(() => undefined)
      void noteSaving($)
        .catch(() => undefined)
        .then(() => stopWarm($, 'Se cortó mantener caliente: mandaste un mensaje.'))
        .catch(() => undefined)
    }
    return next(e)
  })

  on('command.run', { command: 'keepwarm' }, async ($, e) => {
    if (off) return { text: 'Cache Clock está apagado en todos los chats. Para prenderlo, abrí .claude/mods/switches.json en la carpeta de tu usuario y sacá "cache-clock": false.' }
    const arg = e.args.trim().toLowerCase()
    const w = await getWarm($)
    if (arg === 'off' || (arg !== 'on' && w)) {
      autoOff = true
      await stopWarm($, 'Mantener caliente quedó apagado.', false)
      return { text: 'Mantener caliente quedó apagado en este chat, el automático también. Escribí /keepwarm para retomarlo.' }
    }
    autoOff = false
    if (w) return { text: 'Ya lo estás manteniendo caliente. Escribí /keepwarm off para cortarlo.' }
    if ((await startWarm($)) === 'none') return { text: 'Todavía no hay nada para mantener caliente. Funciona después de la primera respuesta de Claude.' }
    return { text: 'Mantener caliente está prendido: un ping chiquito en segundo plano unos 45 s antes de que se enfríe el caché. Se corta a las 2 horas, a los 30 pings o cuando mandás un mensaje. Escribí /keepwarm off para cortarlo.' }
  })

  on('ui.press', { plugin: 'cache-clock', element: 'keepwarm' }, async ($, e) => {
    if (off) return { element: e.element }
    if (await getWarm($)) {
      autoOff = true
      await stopWarm($, 'Mantener caliente quedó apagado.', false)
      toast($, 'Mantener caliente quedó apagado en este chat, el automático también. Escribí /keepwarm para retomarlo.')
    } else {
      autoOff = false
      if ((await startWarm($)) === 'on') toast($, 'Mantener caliente está prendido. Escribí /keepwarm off para cortarlo.')
    }
    return { element: e.element }
  })

  on('command.run', { command: 'cacheclock' }, async ($, e) => {
    if (off) return { text: 'Cache Clock está apagado en todos los chats. Para prenderlo, abrí .claude/mods/switches.json en la carpeta de tu usuario y sacá "cache-clock": false.' }
    const arg = e.args.trim().toLowerCase()
    if (arg === 'help') return { text: await openGuide($) }
    // «Log & reset» without the band: the sesiones panel runs it while the question box hides the band.
    if (arg === 'reset') {
      if (fresh || clearing || resetQueued) return { text: 'Ya se está actualizando el handoff.' }
      // Not from here: the engine refuses a prompt submitted from a command.run hook,
      // since the turn would wait on the hook that holds it.
      resetQueued = true
      $.clock.after(500, () => {
        resetQueued = false
        void handoff($).catch(err => log($, `handoff failed: ${String(err)}`))
      })
      return { text: 'Log & reset: le pido a Claude que actualice el HANDOFF y la checklist. Cuando termine, el chat se limpia y arranca uno nuevo.' }
    }
    const hide = arg === 'hide' || (arg !== 'demo' && arg !== 'auto' && arg !== 'show' && !hidden)
    if (arg === 'demo' || arg === 'auto') {
      // This chat only: a new chat starts with the real cache length again.
      demo = arg === 'demo'
    }
    await setHidden($, hide, `/cacheclock ${arg}`.trim())
    const at = await $.clock.now()
    const c = await getClock($)
    if (c) await setClock($, { ...c, ...ttl(), now: at })
    if (hide) return { text: 'Cache Clock oculto en todos los chats: la banda no se ve, pero sigue manteniendo el caché. Para verla de nuevo, escribí /cacheclock.' }
    const t = ttl()
    const how = lengthLabel({ ttlMs: t.ttlMs, ttlSource: t.ttlSource } as Clock)
    return { text: `Cache Clock está prendido: ${how}. Escribí /cacheclock hide para ocultar la banda.` }
  })

  on('ui.press', { plugin: 'cache-clock', element: 'handoff' }, async ($, e) => {
    if (off) return { element: e.element }
    await handoff($)
    return { element: e.element }
  })
  on('ui.press', { plugin: 'cache-clock', element: 'stats' }, async ($, e) => {
    if (off) return { element: e.element }
    stats = stats.length ? [] : await savings($).catch(() => [{ text: 'No pude leer el registro.', dim: true }])
    $.ui.invalidate('ui.render')
    return { element: e.element }
  })
  on('ui.press', { plugin: 'cache-clock', element: 'hide' }, async ($, e) => {
    await setHidden($, true, 'button')
    toast($, 'Banda oculta en todos los chats. Sigue manteniendo el caché. Para verla de nuevo, escribí /cacheclock.')
    return { element: e.element }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (off) return next(e)
    const c = await getClock($)
    const skip = hidden ? 'hidden' : !c || !c.lastEnd ? 'no reply yet' : working ? 'turn running' : e.props.isWorking ? 'engine working' : e.props.hasSurvey ? 'survey' : ''
    bandSeen = skip ? `passed (${skip})` : `drawn on ${e.surface}`
    if (skip || !c) return next(e)
    const rest = await next(e)
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    // The terminal has no Svg: it draws the bar with block cells.
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
    const noop = () => undefined
    const left = c.lastEnd + c.ttlMs - c.now
    const cost = `${short(c.tokens)} tokens`
    const w = await getWarm($)
    // Short labels: the band must fit on one or two lines, even in a narrow window.
    const warmButton = w ? <Button key="keepwarm" label="Pausar" onPress={noop} /> : <Button key="keepwarm" label="Mantener" onPress={noop} />
    // In a Box that does not shrink, or the words of the note split onto lines of their own.
    const warmNote = w ? (
      <Box flexDirection="row" flexShrink={0}>
        <Text color={w.cold || w.error ? BAD : COLD}>{warmLine(w)}</Text>
      </Box>
    ) : null
    // The 60 s demo always shows the handoff button, so it can be filmed in a small chat.
    const isBig = c.tokens >= BIG || c.ttlSource === 'demo'
    // Cold, it is the button to press: the next message pays for the whole chat anyway.
    const handoffButton = !isBig ? null : left > 0 ? <Button key="handoff" label="Log & reset" onPress={noop} /> : <Button key="handoff" label="Log & reset" variant="primary" onPress={noop} />
    const statsButton = <Button key="stats" label="Ahorro" onPress={noop} />
    const statsRows = stats.map((s, i) => (
      <Text key={`stats${i}`} {...(s.color ? { color: s.color } : {})} dimColor={s.dim === true}>
        {s.text}
      </Text>
    ))

    // No explaining lines in the band: they live in the guide, /cacheclock help.
    const hideButton = <Button key="hide" label="Ocultar" role="dismiss" onPress={noop} />

    // The clock with the keep warm note right under it, on the left; the buttons on the right,
    // wrapping among themselves. The note goes under "Cache activa": less height.
    // Only props the app drew in 0.7.1: the 0.7.3 band, with width, columnGap and rowGap
    // added, never showed in the app.
    const band = (status: RenderChildren, buttons: RenderChildren[], extra: RenderChildren[]) => (
      <Box flexDirection="column">
        {rest}
        <Box flexDirection="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
          <Box flexDirection="column" flexShrink={0}>
            {status}
            {warmNote}
          </Box>
          <Box flexDirection="row" alignItems="center" justifyContent="flex-end" flexWrap="wrap" flexGrow={1} gap={1}>
            {buttons}
          </Box>
        </Box>
        {extra}
      </Box>
    )

    if (left > 0) {
      const share = left / c.ttlMs
      const filled = Math.max(1, Math.round(share * BAR))
      const color = left <= 60_000 ? BAD : share < 0.5 ? WARN : GOOD
      const bar = Svg ? (
        <Svg source={barSvg(share, color)} alt={`Quedan ${mmss(left)} de caché`} width={BAR_W} height={BAR_H} />
      ) : (
        <Text>
          <Text color={color}>{'█'.repeat(filled)}</Text>
          <Text dimColor>{'░'.repeat(BAR - filled)}</Text>
        </Text>
      )
      return band(
        <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
          <Text color={color} weight="semibold">
            ◷ Cache activa
          </Text>
          <Text color={color} weight="bold" tabular>
            {mmss(left)}
          </Text>
          {bar}
          <Text dimColor>{cost}</Text>
        </Box>,
        [warmButton, handoffButton, statsButton, hideButton],
        statsRows,
      )
    }

    return band(
      <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
        <Text color={COLD} weight="semibold">
          ❄ Cache inactiva
        </Text>
        <Text dimColor>{`· ${ago(-left)} · ${cost}`}</Text>
      </Box>,
      [handoffButton, warmButton, statsButton, hideButton],
      [...statsRows, c.note ? <Text key="note" dimColor>{c.note}</Text> : null],
    )
  })
}
