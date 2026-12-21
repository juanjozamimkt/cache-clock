import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'cache-clock',
  component: 'Pane',
  requestId: 'cache-clock-guide',
  props: {
    title: 'Guía de Cache Clock',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

for (const surface of ['desktop', 'terminal'] as const) {
  test(`/cacheclock help opens the guide and the pane draws it (${surface})`, async ($, on) => {
    const opened: unknown[] = []
    on('ui.open', async ($, e) => {
      opened.push(e)
      return { value: { isPlaced: true } } as never
    })

    const said = JSON.stringify(await $.command.run({ command: 'cacheclock', args: 'help' } as never))
    expect(opened, 'opens the guide pane').toEqual([expect.objectContaining({ id: 'cache-clock-guide', title: 'Guía de Cache Clock' })])
    expect(said, 'says so in the chat').toContain('Te abrí la guía de Cache Clock')

    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Markdown', text: /^# Cache Clock\n/ }), 'the title').toBeDefined()
    for (const section of ['Qué es el caché', 'Cómo leer la banda', 'Mantener caliente', 'Log & reset', 'Ahorro', 'Comandos', 'Ocultarlo o apagarlo', 'Preguntas frecuentes']) {
      expect(await ui.find({ type: 'Markdown', text: `\n## ${section}\n` }), section).toBeDefined()
    }
    expect(await ui.find({ type: 'Markdown', text: /AdsBroder/ }), 'the signature').toBeDefined()
    await ui.unmount()
  })
}

test('/cacheclock help says when the pane waits for a screen', async ($, on) => {
  on('ui.open', async () => ({ value: { isPlaced: false, reason: 'no surface attached' } }) as never)

  const said = JSON.stringify(await $.command.run({ command: 'cacheclock', args: 'help' } as never))
  expect(said).toContain('apenas la pantalla pueda mostrarla')
})

test('the guide is written for the reader: no long dashes', async ($, on) => {
  on('ui.open', async () => ({ value: { isPlaced: true } }) as never)
  await $.command.run({ command: 'cacheclock', args: 'help' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const md of await ui.findAll({ type: 'Markdown' })) {
    expect(md.text, 'no — or –').not.toMatch(/[—–]/)
  }
  await ui.unmount()
})
