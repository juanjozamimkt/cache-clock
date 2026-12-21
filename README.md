# Cache Clock

Un mod para Claude Code, o sea un agregado, que te muestra cuánto falta para que se enfríe la memoria caché de tu chat y la mantiene caliente solo.

## Para qué sirve

Cada vez que le escribís a Claude, relee el chat entero. Lo que leyó hace poco lo guarda en la memoria caché, y releer de ahí cuesta entre el 2,5% y el 10% de lo normal, según el modelo. Con una suscripción de Claude, esa memoria dura una hora. Si pasa la hora y no escribiste, se enfría, y tu próximo mensaje vuelve a cargar todo el chat al doble del precio normal.

Un ejemplo: tenés un chat de 200.000 tokens (un token es un pedazo de palabra) en Opus 5.5 y te vas a almorzar. Si volvés con el caché caliente, releer el chat cuesta como 10.000 tokens. Si se enfrió, como 400.000. Eso sale de tu límite de uso o de tu factura, según cómo pagues.

## Qué hace

- Dibuja una banda arriba del cuadro de texto, con la cuenta regresiva y el tamaño del chat.
- Manda un ping, un mensajito en segundo plano, 45 segundos antes de que el caché se enfríe. La hora arranca de nuevo. Sigue así hasta 12 horas después de la última respuesta de Claude en ese chat.
- En chats de 150.000 tokens o más suma el botón «Log & reset»: Claude actualiza el HANDOFF y la checklist, el chat se limpia con `/clear` y arranca uno nuevo que ya leyó esas notas. Si no sabés qué son, están explicadas en [handoff-checklist](https://github.com/juanjozamimkt/handoff-checklist).
- El botón «Ahorro» muestra cuántos tokens te ahorraste en las últimas 24 horas y en los últimos 7 días, ya descontado lo que costaron los pings.

Los pings también gastan. Cada uno relee el chat al precio del caché, así que conviene en los chats a los que vas a volver.

## Qué necesitás

1. **Claude Code 2.1.299 o más nuevo.** Es lo que pide la documentación de Claude Code para funciones que usa este mod. Se probó con la 2.1.327 en la terminal y con la 2.1.354 en la app de escritorio.
   - En la terminal, mirá tu versión con `claude --version` y actualizá con `claude update`.
   - En la app de escritorio, escribí `/status` en la pestaña Code y mirá la fila «Claude Code».
2. **Python 3.** El mod lo usa para saber si tu caché dura 5 minutos o una hora. Sin Python, la banda supone 5 minutos y el modo automático no arranca. Para ver si lo tenés, escribí `python --version` (en Mac o Linux, `python3 --version`). Si no está, se baja de [python.org](https://www.python.org/downloads/).
3. **Un caché de una hora, para el automático.** Es el que viene con la suscripción de Claude mientras estés dentro del límite de tu plan. Si pagás por uso con una clave de API, el caché dura 5 minutos y el automático no trabaja, salvo que pongas `"promptCacheTtl": "1h"` en tu `settings.json`.

Se usa y se probó solo en Windows. En Mac y Linux debería andar, porque busca la carpeta del usuario y Python también ahí, pero nadie lo probó todavía.

Los mods funcionan en la terminal, en la pestaña Code de la app de escritorio y en la extensión de VS Code (2.1.299 o más nueva). No funcionan en el chat común de Claude, en claude.ai ni en ChatGPT.

## Cómo se instala

Un mod corre código en tu compu con tus permisos. Antes de instalar este o cualquier otro, podés pedirle a Claude que lea el repo y te diga qué hace.

### Desde una terminal

En PowerShell, o en la terminal de Mac o Linux:

```
claude plugin install cache-clock --marketplace juanjozamimkt/cache-clock
```

Después abrí un chat nuevo de Claude Code. En uno que ya estaba abierto en la terminal, escribí `/reload-plugins`. Queda instalado también para la app de escritorio de esa compu.

### Desde la app de escritorio

1. En la pestaña Code, tocá el **+** que está al lado del cuadro de texto y entrá a **Plugins**.
2. Elegí **Add marketplace** y pegá `juanjozamimkt/cache-clock`.
3. Buscá **cache-clock**, instalalo para tu usuario y abrí un chat nuevo.

Los nombres del menú cambian un poco según la versión de la app. Si no encontrás alguno, usá la terminal.

### Cómo sé que quedó

Mandale un mensaje a Claude. Cuando termina de contestar, arriba del cuadro de texto aparece `◷ Cache activa` con la cuenta regresiva.

Si ya tenías otro mod llamado `cache-clock`, apagalo primero: los dos usan el mismo nombre y los mismos comandos.

## Cómo se usa

No hay que hacer nada. En chats de 50.000 tokens o más, el automático arranca después de cada respuesta y la banda dice «Mantenida (auto)». En chats más chicos lo podés prender a mano con «Mantener»; así dura hasta 2 horas.

Los pings salen solo con la compu despierta y la app abierta.

| Comando | Qué hace |
|---|---|
| `/cacheclock help` | Abre la guía completa al costado del chat |
| `/cacheclock` | Oculta la banda, o la vuelve a mostrar |
| `/cacheclock reset` | Lo mismo que el botón «Log & reset» |
| `/cacheclock demo` | Simula un caché de 60 segundos, para verlo funcionar sin esperar. `/cacheclock auto` vuelve al normal |
| `/keepwarm` | Prende los pings en ese chat |
| `/keepwarm off` | Los apaga en ese chat, también los automáticos |

## Cómo se apaga

El botón «Ocultar» esconde la banda, pero los pings siguen. Para que no gaste nada:

- En un solo chat: `/keepwarm off`.
- En todos: apagá el plugin desde una terminal y abrí un chat nuevo.

```
claude plugin disable cache-clock@adsbroder-cache-clock
```

Con `enable` en lugar de `disable` lo prendés de nuevo, y con `uninstall` lo sacás. En la app de escritorio está en **+**, **Plugins**, **Manage plugins**.

Para actualizarlo cuando salga una versión nueva, corré estos dos comandos, uno por vez:

```
claude plugin marketplace update adsbroder-cache-clock
```

```
claude plugin update cache-clock@adsbroder-cache-clock
```

## Lo que conviene saber antes

**Hay una pausa de noche.** De 1:30 a 10 de la mañana, hora de tu compu, el automático no manda pings: los chats que quedan abiertos de noche se retoman tarde o nunca. Tampoco arranca si a su primer ping le tocaría caer en esa franja. Si trabajás a esa hora, abajo está cómo cambiarla. El botón «Mantener» no tiene pausa.

**Cuida hasta 20 chats a la vez**, los más nuevos. Se corta si llegás al límite de uso de Claude, porque los pings vuelven rechazados.

**Claude Code puede resumir solo un chat largo que dejaste quieto.** Se llama compactación por inactividad y viene prendida para chats de 200.000 tokens o más. Si ves el aviso `Compacted while idle` y preferís conservar el chat entero, poné `"idleCompaction": false` en tu `settings.json`.

**Qué lee y qué guarda.** Lee el historial de tus chats en tu compu para saber la duración del caché y el modelo. Guarda archivos propios en la carpeta `.claude` de tu usuario: `mods/switches.json`, `mods/cache-clock-warm/`, `mods/cache-clock-chats/` y `mods-logs/cache-clock.log`. Los pings van a Claude por la misma conexión que tus mensajes. El mod no manda datos a ningún otro lado. Si lo desinstalás, podés borrar esos archivos.

## Cómo cambiarlo a tu gusto

Se lo pedís a Claude. El mod trae instrucciones en [`plugins/cache-clock/COMO-MODIFICARLO.md`](plugins/cache-clock/COMO-MODIFICARLO.md): qué se puede cambiar, qué no se toca y cómo comprobarlo. Abrí Claude Code en la carpeta donde guardás tus proyectos y pegale esto, con el cambio que quieras:

```
Cloná https://github.com/juanjozamimkt/cache-clock, leé plugins/cache-clock/COMO-MODIFICARLO.md
y seguí esas instrucciones para hacer este cambio: que mantenga el chat caliente
6 horas en vez de 12, y que la pausa de noche sea de 0 a 8.
```

Esta versión de Cache Clock es de Juan (AdsBroder).

[adsbroder.com](https://adsbroder.com) y [@adsbroder](https://www.instagram.com/adsbroder) en Instagram.
