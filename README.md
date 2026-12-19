# LyAi Token & Context Meter

Real-time status bar monitor for context window usage, token consumption, cache hit ratio, and rate limits in VS Code / Antigravity across **Claude Code**, **Antigravity CLI**, and **Antigravity VS Code**.

![LyAi Token & Context Meter Tooltip](https://raw.githubusercontent.com/LyAi-labs/lyai-context-meter/main/media/preview.png)

## Install

Download the latest `.vsix` from [Releases](https://github.com/LyAi-labs/lyai-context-meter/releases) and install it in VS Code:

```sh
code --install-extension lyai-context-meter.vsix
```

Or via **Extensions → `...` → Install from VSIX…**.

## Features

- **Status Bar Indicator:** displays the active source, context window usage, cache hit ratio, remaining quota, and a `/compact` warning above 150k tokens.
- **Colorized Tooltip:**
  - Segmented progress bars color-coded by severity (`<55%` cyan, `55–80%` amber, `≥80%` red).
  - Claude sessions highlighted in orange; AGY/Gemini sessions in blue-toned multicolor.
  - **Claude Usage** and **AGY Usage** rate-limit windows (including 5-hour and weekly windows).
  - **Tokens Consumed** summary table (Claude, AGY, and Total) across rolling `5h`, `1d`, and `1w` windows.
- **Quick Menu:** click the status bar item to switch telemetry source, toggle compact mode, or open the active transcript.

## Commands

- `lyaiContextMeter.menu`: Open menu / switch source
- `lyaiContextMeter.refresh`: Refresh now
- `lyaiContextMeter.toggleCompact`: Toggle compact mode

## Extension Settings

- `lyaiContextMeter.source`: `auto` | `agy-cli` | `agy-vscode` | `claude`
- `lyaiContextMeter.compact`: `boolean` (default `false`)
- `lyaiContextMeter.refreshMs`: refresh interval in ms (default `2000`)
- `lyaiContextMeter.barWidth`: width in blocks for the context bar (default `12`)
- `lyaiContextMeter.activeMinutes`: inactivity threshold in minutes for Claude sessions (default `30`)
- `lyaiContextMeter.projectPrefixes`: path prefixes stripped from project names in the session list (default `[]`; your home directory is always stripped)

## Privacy & Security

- **Local-only**: reads local session transcripts and rate-limit files already on your machine. Zero network calls, zero telemetry.
- **Hardened tooltip**: uses `MarkdownString.isTrusted = false` and escapes HTML/Markdown characters so untrusted session strings cannot inject clickable `command:` links.
- Report vulnerabilities privately via the **Security** tab.

## License

MIT. Independent community project, not affiliated with Anthropic, Google, or Microsoft.
