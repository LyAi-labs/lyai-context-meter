# LyAi Usage & Quota Monitor

### Know your limits before you hit them.

Monitor your AI coding sessions, token consumption and account quotas directly from the VS Code status bar.
**Multiple accounts. Multiple agents. One view.**

[Download VSIX](https://github.com/LyAi-labs/lyai-context-meter/releases) · [Report an issue](https://github.com/LyAi-labs/lyai-context-meter/issues) · [Source code](https://github.com/LyAi-labs/lyai-context-meter)

![LyAi Usage & Quota Monitor demo](https://raw.githubusercontent.com/LyAi-labs/lyai-context-meter/main/media/demo.gif)

https://github.com/user-attachments/assets/14f64c31-1394-41c5-a40d-6885f76f97ef

## Why

You're running several AI coding sessions. One account is close to its weekly limit, another still has room, and your current conversation is running out of context. Which one do you use next?

LyAi Usage & Quota Monitor puts that answer in your editor.

## Features

| Feature | What you get |
|---|---|
| **Multi-account monitoring** | 5-hour and weekly quota per Claude account, side by side. |
| **Reset countdowns** | When each quota window refreshes. |
| **Context window** | How much context each active session has used, with a `/compact` warning above 150k tokens. |
| **Token tracking** | Input and output tokens for Claude, Antigravity and total over rolling 5h, 1d and 1w windows. |
| **Cache efficiency** | Cache hit ratio of the active session. |
| **Active sessions** | Every recent session, colour-coded by how close it is to its context limit. |
| **Compact mode** | A smaller status bar item. |

## Supported agents

- Claude Code
- Antigravity CLI
- Antigravity VS Code

## Install

Download the latest `.vsix` from [Releases](https://github.com/LyAi-labs/lyai-context-meter/releases):

```sh
code --install-extension lyai-context-meter.vsix
```

Or **Extensions → `...` → Install from VSIX…**.

## Claude quotas: data source

Claude Code only exposes `rate_limits` (5-hour and weekly windows, Pro/Max plans) to its [status line command](https://code.claude.com/docs/en/statusline). The extension reads one file per account written by your status line script:

```
$XDG_RUNTIME_DIR/claude-statusline/ratelimits-<accountUuid>.json   (or ~/.cache/claude-statusline/)
{"rate_limits": {...}, "ts": <unix seconds>, "email": "<account email>"}
```

Take `accountUuid` and `email` from `oauthAccount` in `$CLAUDE_CONFIG_DIR/.claude.json` (default `~/.claude.json`) **on every refresh**, so each account set up with its own [`CLAUDE_CONFIG_DIR`](https://code.claude.com/docs/en/env-vars) lands in its own file. Context and token data need no setup: they come from local session transcripts.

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
