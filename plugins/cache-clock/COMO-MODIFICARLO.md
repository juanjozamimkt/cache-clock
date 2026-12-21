# Cómo modificar Cache Clock de manera segura

Estas instrucciones son para Claude. La persona que te pide el cambio quizás no programa: explicale en llano qué vas a cambiar y qué efecto tiene, y mostrale el resultado de las pruebas antes de instalar nada.

## Reglas

1. **Trabajá sobre un clon del repo, nunca sobre la copia instalada** (`~/.claude/plugins/cache/...`). Esa copia se pisa con cada actualización.
2. Hacé solo el cambio pedido.
3. Corré las pruebas antes de cambiar nada y después del cambio. Si una falla antes de tu cambio, decilo y frená.
4. No borres ni aflojes una prueba para que pase. Si el pedido cambia un valor que la prueba comprueba, actualizá ese valor y contá cuál fue.
5. Antes de instalar, pedí el sí de la persona.

## Qué se puede cambiar

Las constantes están al principio de `hooks/register.tsx`.

| Constante | Hoy | Qué hace |
|---|---|---|
| `AUTO_MS` | 12 horas | Cuánto sigue el automático después de la última respuesta |
| `NIGHT_FROM`, `NIGHT_TO` | 1.5 y 10 | Pausa de noche del automático, en horas con decimales (1.5 es 1:30), con la hora de la compu |
| `MAX_AUTO_CHATS` | 20 | Máximo de chats que el automático cuida a la vez |
| `AUTO_MIN_TOKENS` | 50.000 | Desde qué tamaño de chat arranca el automático |
| `BIG` | 150.000 | Desde qué tamaño aparece «Log & reset» |

El mismo valor está escrito a mano en otros lugares. Si cambiás la constante y no el texto, el mod hace una cosa y dice otra:

| Si cambiás | Actualizá también |
|---|---|
| `AUTO_MS` | En `register.tsx`, el `12` del aviso «Se cortó mantener caliente a las … horas» (`warmTick`) y el comentario de arriba de la constante. En `guide.tsx`, «hasta 12 horas». Las descripciones de `plugin.json` y `marketplace.json`, el comentario de `types/index.d.ts` y el `README.md` |
| `NIGHT_FROM`, `NIGHT_TO` | En `register.tsx`, el aviso «de 1:30 a 10 de la mañana» (`warmTick`). En `guide.tsx`, el mismo texto. El `README.md` |
| `MAX_AUTO_CHATS` | En `guide.tsx`, «hasta 20 chats». La descripción de `plugin.json` y el `README.md` |
| `AUTO_MIN_TOKENS` | En `guide.tsx`, «50.000 tokens», dos veces. El `README.md` |
| `BIG` | En `guide.tsx`, «150.000 tokens». El `README.md` |

Buscá el valor viejo en toda la carpeta antes de dar el cambio por terminado.

## Trampas

- **`AUTO_MS` tiene un segundo techo.** `MAX_PINGS` (30) también corta el automático. Con el caché de una hora son unas 29 horas y media, así que un `AUTO_MS` más largo no alcanza solo.
- **La pausa de noche no puede cruzar la medianoche.** `isNight` compara `h >= NIGHT_FROM && h < NIGHT_TO`. Con 23 y 8 no se cumple nunca y la pausa desaparece sin avisar. Para una franja así hay que cambiar la comparación a `h >= NIGHT_FROM || h < NIGHT_TO` y sumar una prueba.
- **Para sacar la pausa**, poné `NIGHT_FROM` y `NIGHT_TO` en 0, y sacá la frase de la guía.
- **Más horas gastan más.** Cada ping relee el chat entero al precio del caché. Con Opus 5.5 cuesta un 5% del chat, y volver en frío un 200%. Hacé la cuenta con el modelo de la persona antes de subir `AUTO_MS` o `MAX_AUTO_CHATS`, y contásela.

## Qué no se toca

- **`PING_PROMPT`, `LEAD`, `COLD_GUARD`, `MAX_FAILS` y `RETRY_MS`.** Son los que evitan mandar un ping sobre un caché frío, que pagaría el chat entero.
- **`ping`, `sendPing`, `warmTick` y las escrituras con `ifVersion`.** El orden en que anotan el ping y mueven el reloj evita que salgan dos seguidos.
- **Lo que se escribe en el registro**: `ping N: cache read …`, `keep warm on …` y `back warm after …`. «Ahorro» lee esas frases exactas (`PING_LINE`, `BACK_LINE`). Si las cambiás o traducís, da cero.
- **Lo que imprimen `bin/ttl.py` y `bin/models.py`.** El mod espera ese formato.
- **Los nombres** `cache-clock` y `chat_limpio`, y las carpetas de `~/.claude/mods`. De ahí cuelgan el estado, los botones y los comandos.
- **Las condiciones de «Log & reset»** (`keepNextPrompt`, `cancelFresh`, `freshTick`). Ante la duda, el chat no se limpia. Tiene que seguir así.

Si el pedido necesita tocar algo de esta lista, explicá el riesgo y esperá el sí.

## Cómo comprobar el cambio

Desde la raíz del clon:

```
claude plugin validate plugins/cache-clock
```

```
claude plugin test plugins/cache-clock
```

Son 47 pruebas y pueden tardar varios minutos: correlas en segundo plano. `claude plugin test` no deja elegir un archivo. Para probar uno solo, copiá la carpeta del mod a una carpeta temporal y borrá ahí los otros `*.test.tsx`.

Estas pruebas comprueban los valores de fábrica y van a fallar si los cambiás. Están en `hooks/auto.test.tsx`:

| Constante | Prueba |
|---|---|
| `AUTO_MS` | `auto: a big chat on a 1 hour cache stays warm by itself for 12 hours` |
| `NIGHT_FROM`, `NIGHT_TO` | `auto makes no pings from 1:30 to 10 in the morning, local time` |
| `MAX_AUTO_CHATS` | `auto keeps at most 20 chats warm at once, the newest` |

Las demás pruebas de ese archivo arrancan a las 10:30 de la compu (`LOCAL(10.5)`). Si la pausa nueva cae en las horas que recorren, mové esa hora de arranque.

## Cómo instalar la versión modificada

1. Subí la versión en `plugins/cache-clock/.claude-plugin/plugin.json` y poné la misma en `.claude-plugin/marketplace.json`. Si no cambia, Claude Code no actualiza. Guardá los dos en UTF-8 sin BOM.
2. Sacá la versión que vino de GitHub y apuntá a la carpeta del clon. La primera línea da error si no estaba instalada, y no pasa nada:

```
claude plugin uninstall cache-clock@adsbroder-cache-clock
claude plugin marketplace remove adsbroder-cache-clock
claude plugin marketplace add <carpeta del clon>
claude plugin install cache-clock@adsbroder-cache-clock
```

3. Pedile a la persona que abra un chat nuevo y mande un mensaje. Tiene que aparecer `◷ Cache activa`. Si no aparece, mirá las últimas líneas de `~/.claude/mods-logs/cache-clock.log`: dicen si la banda se dibujó o por qué no.

Para los cambios siguientes, con el clon ya instalado, alcanza con subir la versión y correr:

```
claude plugin marketplace update adsbroder-cache-clock
claude plugin update cache-clock@adsbroder-cache-clock
```

La carpeta del clon tiene que quedar donde está: el marketplace apunta ahí.

Para volver a la versión original, repetí el paso 2 con `juanjozamimkt/cache-clock` en lugar de la carpeta.
