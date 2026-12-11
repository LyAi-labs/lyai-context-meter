# LyAi Token & Context Meter

Monitor en tiempo real de ventana de contexto, consumo de tokens, cache hit y cuotas en la barra de estado de VS Code / Antigravity para **Claude Code**, **Antigravity CLI** y **Antigravity VS Code**.

## Características

- **Barra de estado:** muestra fuente activa, uso de contexto, cache hit, cuota y aviso `/compact` a partir de 150k tokens.
- **Tooltip a color:**
  - Barras segmentadas por severidad (`<55%` cian, `55–80%` ámbar, `≥80%` rojo).
  - Sesiones Claude en naranja y sesiones AGY/Gemini en multicolor azul.
  - Cuotas **Claude Usage** y **AGY Usage** (incluyendo ventana de 5 h y semanal).
  - Tabla **Tokens consumidos** (Claude, AGY y Total) en ventanas deslizantes de `5 h`, `1 día` y `1 semana`.
- **Menú rápido:** clic en la barra de estado para cambiar de fuente, alternar modo compacto o abrir el transcript.

## Comandos

- `lyaiContextMeter.menu`: Abrir menú / cambiar fuente
- `lyaiContextMeter.refresh`: Actualizar ahora
- `lyaiContextMeter.toggleCompact`: Alternar modo compacto

## Configuración

- `lyaiContextMeter.source`: `auto` | `agy-cli` | `agy-vscode` | `claude`
- `lyaiContextMeter.compact`: `boolean` (por defecto `false`)
- `lyaiContextMeter.refreshMs`: intervalo en ms (por defecto `2000`)
- `lyaiContextMeter.barWidth`: ancho de barra en bloques (por defecto `12`)
- `lyaiContextMeter.activeMinutes`: minutos de inactividad para sesiones de Claude (por defecto `30`)

## Licencia

MIT
