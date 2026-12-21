import type { EngineInterface, Register } from 'claude-code'

// The user guide /cacheclock help opens, in a pane beside the chat.
// In Spanish for people who do not code: short lines, every term explained once.
const PANE = 'cache-clock-guide'
const TITLE = 'Guía de Cache Clock'

const GUIDE = [
  '# Cache Clock',
  '',
  'Cache Clock es la banda que aparece arriba del cuadro de texto. Te dice cuánto le falta al chat para enfriarse y, si querés, lo mantiene caliente.',
  '',
  '## Qué es el caché',
  '',
  'Cada vez que le escribís a Claude, Anthropic vuelve a leer el chat entero. Si lo leyó hace poco, lo tiene en el caché (una memoria de corto plazo) y esa lectura cuesta entre el 2,5 y el 10% de lo normal, según el modelo del chat. Si no le escribís en 5 minutos o en 1 hora, según tu caché, se enfría, y el próximo mensaje vuelve a escribir todo el chat a precio completo. Con el caché de 1 hora, al doble.',
  '',
  'Un ejemplo: tenés un chat de 200.000 tokens (un token es un pedazo de palabra) en Opus 5.5, con caché de 1 hora, y te vas a almorzar. Si volvés con el caché caliente, tu próximo mensaje cuesta como 10.000 tokens. Si se enfrió, como 400.000.',
  '',
  '## Cómo leer la banda',
  '',
  'Aparece después de la primera respuesta de Claude.',
  '',
  '- `◷ Cache activa`, con la cuenta regresiva y el tamaño del chat en tokens. La barra es verde mientras queda más de la mitad del tiempo, ámbar con menos y roja en el último minuto.',
  '- `❄ Cache inactiva · hace X min · N tokens`: ya se enfrió.',
  '',
  'Cache Clock sabe si tu caché es de 5 minutos o de 1 hora porque lo lee de la última respuesta de Anthropic.',
  '',
  '## Mantener caliente',
  '',
  'Cache Clock manda un ping, un mensaje chiquito en segundo plano, 45 segundos antes de que el caché se enfríe. El ping lee el chat al precio barato y la cuenta vuelve a empezar.',
  '',
  'Para prenderlo a mano, tocá «Mantener» o escribí `/keepwarm`. Se corta a las 2 horas, a los 30 pings o cuando mandás un mensaje. Para cortarlo antes, tocá «Pausar» o escribí `/keepwarm off`.',
  '',
  'El automático va solo: con caché de 1 hora y chats de 50.000 tokens o más, arranca después de cada respuesta y sigue hasta 12 horas después de la última. Cuida hasta 20 chats a la vez (los que usaste más recientemente), de 1:30 a 10 de la mañana, hora de tu compu, no hace pings (los chats que quedan abiertos de noche se suelen retomar tarde, con el caché vencido igual) y se corta si fallan 3 pings seguidos. `/keepwarm off` lo apaga en ese chat hasta que escribas `/keepwarm`.',
  '',
  '## Log & reset',
  '',
  'Este botón aparece en chats de 150.000 tokens o más. Le pide a Claude que actualice el HANDOFF y la checklist del proyecto, las notas de dónde quedaste y qué falta, y que deje lista la primera prompt del chat nuevo. Cuando Claude termina, Cache Clock limpia el chat con `/clear` y manda esa prompt: el chat nuevo arranca leyendo el HANDOFF y te dice dónde quedaron y qué te toca. No limpia nada si Claude te hace una pregunta, si cortás la respuesta o si escribís mientras trabaja. Con el caché frío se resalta: el próximo mensaje igual paga el chat entero, así que es buen momento para arrancar limpio.',
  '',
  '## Ahorro',
  '',
  '«Ahorro» muestra las últimas 24 horas y los últimos 7 días: cuántos pings hubo, cuántas veces volviste con el caché caliente y el ahorro neto, que es lo que te ahorraste al volver caliente menos lo que costaron los pings. Tocalo de nuevo para cerrarlo.',
  '',
  'La cuenta: un ping lee el chat al precio del caché, que depende del modelo del chat: el 5% del precio normal con Opus y Sonnet 5.5 y 5.6, el 2,5% con Fable 5.1 y 5.2 (y Mythos 5.1 y 5.2) y el 10% con los demás. Volver frío con caché de 1 hora escribe el chat de nuevo al 200%. Así, cada vuelta en caliente gracias a los pings ahorra casi 2 veces el chat: con Opus 5.5, 1,95 veces (el 200% menos el 5% de leerlo).',
  '',
  'Por ejemplo, en un chat de Opus 5.5 de 100.000 tokens, 6 pings cuestan 30.000 y volver caliente ahorra 195.000: el neto es 165.000. El mismo chat en Fable 5.2 da 182.500 de neto, y en un modelo al 10%, 130.000.',
  '',
  'Cache Clock anota el modelo con cada ping. Los pings de antes de la versión 0.9.3 no lo tienen: para esos lo busca en el historial del chat.',
  '',
  'Los números son estimados y van en tokens a precio completo, lo que costarían mandados sin caché.',
  '',
  '## Comandos',
  '',
  '- `/cacheclock`: muestra la banda si está oculta, y la oculta si está a la vista.',
  '- `/cacheclock show`: muestra la banda.',
  '- `/cacheclock hide`: la oculta.',
  '- `/cacheclock demo`: usa un caché de 60 segundos en este chat, para filmarlo. `/cacheclock auto` vuelve al normal.',
  '- `/cacheclock reset`: hace lo mismo que el botón «Log & reset».',
  '- `/cacheclock help`: abre esta guía.',
  '- `/keepwarm` y `/keepwarm off`: prenden y apagan los pings en este chat.',
  '',
  '## Ocultarlo o apagarlo',
  '',
  'El botón «Ocultar» o `/cacheclock hide` esconden la banda en todos los chats. Solo la banda: Cache Clock sigue manteniendo el caché. Para verla de nuevo, escribí `/cacheclock`. Para apagarlo del todo, con los pings incluidos, corré `claude plugin disable cache-clock@adsbroder-cache-clock` en una terminal y abrí un chat nuevo.',
  '',
  '## Preguntas frecuentes',
  '',
  '### ¿Por qué no veo la banda cuando Claude me hace una pregunta?',
  '',
  'Mientras está a la vista el cuadro de pregunta del final de una respuesta, la app usa ese lugar y no dibuja la banda. Los pings siguen saliendo igual, y la banda vuelve cuando el cuadro se cierra.',
  '',
  '### ¿Qué pasa si la compu se duerme?',
  '',
  'Con la compu dormida o la app cerrada no salen pings y el caché se enfría. Al volver, Cache Clock no manda ping, porque con el caché frío un ping pagaría el chat entero. Para que siga caliente mientras no estás, dejá la compu despierta y la app abierta.',
  '',
  '### ¿Por qué no se prende solo en un chat chico?',
  '',
  'Porque ahí enfriarse cuesta poco. El automático arranca a los 50.000 tokens. Igual podés prenderlo a mano con «Mantener».',
  '',
  '### ¿Y con caché de 5 minutos?',
  '',
  'El automático solo trabaja con el de 1 hora. Con el de 5 minutos, usá «Mantener».',
].join('\n')

const SIGNATURE = 'Esta versión de Cache Clock es de Juan (AdsBroder).'

/** Opens the guide; the text is the reply /cacheclock help shows in the chat. */
export async function openGuide($: EngineInterface): Promise<string> {
  const opened = await $.ui.open({ id: PANE, title: TITLE })
  // Asked by a command it is placed at any width; it waits only while no screen is attached.
  return opened.isPlaced ? 'Te abrí la guía de Cache Clock.' : 'La guía de Cache Clock aparece apenas la pantalla pueda mostrarla.'
}

/** The guide's own hooks, added by register.tsx. */
export function registerGuide(on: Parameters<Register>[0]) {
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Markdown } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" gap={1}>
        <Markdown text={GUIDE} />
        <Markdown text={SIGNATURE} dimColor />
      </Box>
    )
  })
}
