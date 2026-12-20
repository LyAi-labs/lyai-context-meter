import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { scanUsage, getUsageTotals, Tok } from './usage';

type SourcePref = 'auto' | 'agy-cli' | 'agy-vscode' | 'claude';

interface MeterSnapshot {
  source: 'AGY CLI' | 'AGY VS Code' | 'Claude Code';
  sourceKey: Exclude<SourcePref, 'auto'>;
  timestampMs: number;
  model: string;
  curCtx: number;
  winSize: number;
  usedPct: number;
  totalIn: number;
  totalOut: number;
  cacheHitPct: number | null;
  quotaPct: number | null;
  costUsd: number | null;
  taskCount: number;
  runningSubagents: number;
  exceeds200k: boolean;
  sessionId?: string;
  transcriptPath?: string;
  project?: string;
  mine?: boolean;
}

const LIVE_AGY_FILE = '/tmp/lyai-agy-statusline-live.json';
/** claude-statusline writes one file per account (mode 0600) in a private dir:
 *  $XDG_RUNTIME_DIR/claude-statusline (or /run/user/<uid>/…, or ~/.cache/…)/ratelimits-<accountUuid>.json */
function claudeLimitsDirs(): string[] {
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
  const xs = [process.env.XDG_RUNTIME_DIR, uid >= 0 ? `/run/user/${uid}` : '']
    .filter(Boolean).map(d => path.join(d as string, 'claude-statusline'));
  xs.push(path.join(os.homedir(), '.cache', 'claude-statusline'));
  return [...new Set(xs)];
}

interface LimitWin { pct: number; resetsAt: number }
interface ClaudeLimits { email: string; fiveHour: LimitWin | null; sevenDay: LimitWin | null; ts: number }

function readClaudeLimits(): ClaudeLimits[] {
  const byAccount = new Map<string, ClaudeLimits>();
  const now = Date.now() / 1000;
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
  // A window whose reset time has passed is at 0 % until a session reports again: show 0, never drop it.
  const win = (w: any): LimitWin | null =>
    !w || typeof w.used_percentage !== 'number' ? null
      : typeof w.resets_at === 'number' && w.resets_at <= now ? { pct: 0, resetsAt: 0 }
      : { pct: w.used_percentage, resetsAt: Number(w.resets_at || 0) };
  // New private dirs first; then the legacy /tmp files that sessions started before the switch still write
  // (read only when owned by us and not a symlink).
  const sources: [string, RegExp, boolean][] = claudeLimitsDirs().map(d => [d, /^ratelimits-([A-Za-z0-9-]+)\.json$/, false] as [string, RegExp, boolean]);
  // Legacy /tmp files dropped (1.2.4): stale ones from before the switch mixed accounts.
  for (const [dir, re, legacy] of sources) {
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter((f: string) => re.test(f)); } catch { continue; }
    for (const f of files) {
      try {
        const fp = path.join(dir, f);
        if (legacy) { const st = fs.lstatSync(fp); if (!st.isFile() || (uid >= 0 && st.uid !== uid)) continue; }
        const d = JSON.parse(fs.readFileSync(fp, 'utf8'));
        const rl = d.rate_limits || {};
        const l = { email: String(d.email || '?'), fiveHour: win(rl.five_hour), sevenDay: win(rl.seven_day), ts: Number(d.ts || 0) * 1000 };
        const key = (re.exec(f) as RegExpExecArray)[1];
        const prev = byAccount.get(key);
        if ((l.fiveHour || l.sevenDay) && (!prev || prev.ts < l.ts)) byAccount.set(key, l);
      } catch { /* skip */ }
    }
  }
  const out = [...byAccount.values()];
  return out.sort((a, b) => a.email.localeCompare(b.email));
}

const shortName = (email: string) => email.split('@')[0].slice(0, 8);

interface AgyQuotaWin { name: string; pct: number; resetsAt: number; expired: boolean }
interface AgyQuota { email: string; plan: string; ts: number; wins: AgyQuotaWin[] }
const AGY_QUOTA_NAMES: Record<string, string> = {
  'gemini-5h': 'Gemini (5h)', 'gemini-weekly': 'Gemini semanal', '3p-5h': 'Terceros (5h)', '3p-weekly': 'Terceros semanal',
};
/** The AGY live file sits in shared /tmp: read it only if it is a regular file owned by us. */
function ownLiveFile(): fs.Stats | null {
  try {
    const st = fs.lstatSync(LIVE_AGY_FILE);
    const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
    return st.isFile() && (uid < 0 || st.uid === uid) ? st : null;
  } catch { return null; }
}
function readAgyQuota(): AgyQuota | null {
  try {
    const st = ownLiveFile(); if (!st) return null;
    const d = JSON.parse(fs.readFileSync(LIVE_AGY_FILE, 'utf8'));
    const q = d.quota || {};
    const now = Date.now();
    const wins: AgyQuotaWin[] = [];
    for (const key of Object.keys(AGY_QUOTA_NAMES)) {
      const v = q[key];
      if (!v || v.disabled || typeof v.remaining_fraction !== 'number') continue;
      const resetsAt = v.reset_time ? Date.parse(v.reset_time) / 1000 : 0;
      const expired = Boolean(resetsAt) && resetsAt * 1000 <= now; // ventana ya renovada: el dato guardado es de la anterior
      wins.push({ name: AGY_QUOTA_NAMES[key], pct: expired ? 0 : Math.max(0, Math.min(100, (1 - v.remaining_fraction) * 100)), resetsAt, expired });
    }
    if (!wins.length) return null;
    const ts = typeof d._lyai_ts === 'number' ? d._lyai_ts * 1000 : st.mtimeMs;
    return { email: String(d.email || '?'), plan: String(d.plan_tier || ''), ts, wins };
  } catch { return null; }
}

function fmtReset(epochS: number): string {
  if (!epochS) return '';
  const min = Math.max(0, Math.round((epochS * 1000 - Date.now()) / 60_000));
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h}h${String(min % 60).padStart(2, '0')}` : `${Math.floor(h / 24)}d${h % 24}h`;
}

function fmtBig(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}G`;
  return fmtK(n);
}

function fmtK(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return n < 100_000 ? `${(n / 1_000).toFixed(1)}k` : `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

function fmtBar(pct: number, width: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.min(width, Math.round((clamped / 100) * width));
  return '█'.repeat(filled) + '·'.repeat(Math.max(0, width - filled));
}

const C_LABEL = '#03B6E3';
const C_VALUE = '#DDF4FF';
const C_MUTED = '#52708D';
const C_OK = '#09D0F3';
const C_WARN = '#F5A524';
const C_BAD = '#F0524F';
const C_GOOD = '#3DDC84';
const esc = (t: string): string => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/[\\`*_{}\[\]()#+!|~]/g, (c) => '&#' + c.charCodeAt(0) + ';');
const col = (c: string, t: string): string => `<span style="color:${c};">${t}</span>`;
const lbl = (t: string): string => `**${col(C_LABEL, esc(t))}**`;
const val = (t: string): string => col(C_VALUE, esc(t));
const C_CLAUDE = '#F08A3C';
const GEMINI_RAMP = ['#1A73E8', '#4285F4', '#03B6E3', '#09D0F3', '#4285F4', '#9B72CB', '#03B6E3', '#1A73E8', '#D96570', '#4285F4'];
function nameColored(text: string, source: string): string {
  if (/claude/i.test(source)) return col(C_CLAUDE, esc(text));
  if (!/agy|gemini|antigravity/i.test(source)) return val(text);
  let i = 0;
  return [...text].map((ch) => (ch === ' ' ? ' ' : col(GEMINI_RAMP[i++ % GEMINI_RAMP.length], esc(ch)))).join('');
}
const C_GMAIL_RED = '#EA4335';
function emailColored(email: string): string {
  const m = /^(.*)(@gmail\.com)$/i.exec(email);
  if (!m) return col(C_OK, esc(email));
  return col(C_GMAIL_RED, '$(mail) ') + col('#FFFFFF', esc(m[1])) + col(C_GMAIL_RED, esc(m[2]));
}
const sevColor = (pct: number): string => (pct >= 80 ? C_BAD : pct >= 55 ? C_WARN : C_OK);
const C_EMPTY = '#3E4C5E';
function cBar(pct: number, width: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.min(width, Math.round((clamped / 100) * width));
  const quarter = width % 4 === 0 ? width / 4 : 0;
  let out = col(C_MUTED, '[');
  for (let i = 0; i < width; i++) {
    if (i > 0) out += quarter && i % quarter === 0 ? ' \u200A' : '\u200A';
    out += col(i < filled ? sevColor(pct) : C_EMPTY, '█');
  }
  return out + col(C_MUTED, ']');
}
const cPct = (pct: number, digits: number): string => `**${col(sevColor(pct), pct.toFixed(digits) + '%')}**`;

function inferWindowSize(model: string): number {
  const m = (model || '').toLowerCase();
  if (m.includes('haiku')) return 200_000;
  if (m.includes('gemini') || m.includes('opus') || m.includes('sonnet') || m.includes('fable')) {
    return 1_000_000;
  }
  return 200_000;
}

function fmtAge(tsMs: number): string {
  const sec = Math.max(0, Math.round((Date.now() - tsMs) / 1000));
  if (sec < 60) return `hace ${sec}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `hace ${min}m`;
  return `hace ${Math.round(min / 60)}h`;
}

function readAgyLiveSnapshot(): MeterSnapshot | null {
  try {
    const st = ownLiveFile(); if (!st) return null;
    const raw = fs.readFileSync(LIVE_AGY_FILE, 'utf8');
    const data = JSON.parse(raw);
    const cw = data.context_window || {};
    const cur = cw.current_usage || {};
    const curIn = Number(cur.input_tokens || 0);
    const cacheRead = Number(cur.cache_read_input_tokens || 0);
    const cacheCreate = Number(cur.cache_creation_input_tokens || 0);
    const curCtx = curIn + cacheRead + cacheCreate;
    const winSize = Number(cw.context_window_size || 0) || inferWindowSize(String(data.model?.id || data.model?.display_name || 'gemini'));
    let usedPct = typeof cw.used_percentage === 'number' ? cw.used_percentage : (winSize > 0 ? (curCtx / winSize) * 100 : 0);
    if (!Number.isFinite(usedPct)) usedPct = 0;

    const totalIn = Number(cw.total_input_tokens || 0);
    const totalOut = Number(cw.total_output_tokens || 0);
    const denom = curIn + cacheRead + cacheCreate;
    const cacheHitPct = denom > 0 && cacheRead > 0 ? (cacheRead / denom) * 100 : null;

    let quotaPct: number | null = null;
    const quota = data.quota || {};
    const fracs: number[] = [];
    for (const v of Object.values(quota)) {
      if (v && typeof v === 'object' && !(v as Record<string, unknown>).disabled) {
        const rf = (v as Record<string, unknown>).remaining_fraction;
        if (typeof rf === 'number') fracs.push(rf);
      }
    }
    if (fracs.length > 0) quotaPct = Math.min(...fracs) * 100;

    const costUsd = typeof data.cost?.total_usd === 'number' && data.cost.total_usd > 0 ? data.cost.total_usd : null;
    const taskCount = Number(data.task_count || 0);
    const runningSubagents = Array.isArray(data.subagents)
      ? data.subagents.filter((s: Record<string, unknown>) => s && s.status === 'running').length
      : 0;
    const tsMs = typeof data._lyai_ts === 'number' ? data._lyai_ts * 1000 : st.mtimeMs;
    const model = String(data.model?.display_name || data.model?.id || data.model || 'Antigravity');

    return {
      source: 'AGY CLI',
      sourceKey: 'agy-cli',
      timestampMs: tsMs,
      model,
      curCtx,
      winSize,
      usedPct,
      totalIn,
      totalOut,
      cacheHitPct,
      quotaPct,
      costUsd,
      taskCount,
      runningSubagents,
      exceeds200k: Boolean(data.exceeds_200k_tokens) || curCtx >= 200_000,
      sessionId: typeof data.session_id === 'string' ? data.session_id : undefined,
      transcriptPath: typeof data.transcript_path === 'string' ? data.transcript_path : undefined,
    };
  } catch {
    return null;
  }
}

function findNewestAntigravityTranscript(brainRoot: string): { filePath: string; mtimeMs: number; convId: string } | null {
  try {
    if (!fs.existsSync(brainRoot)) return null;
    const entries = fs.readdirSync(brainRoot, { withFileTypes: true });
    let best: { filePath: string; mtimeMs: number; convId: string } | null = null;
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const p = path.join(brainRoot, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        const st = fs.statSync(p);
        if (!best || st.mtimeMs > best.mtimeMs) {
          best = { filePath: p, mtimeMs: st.mtimeMs, convId: ent.name };
        }
      } catch {
        // ignore missing transcript
      }
    }
    return best;
  } catch {
    return null;
  }
}

function readAntigravityTranscript(
  brainRoot: string,
  sourceLabel: 'AGY CLI' | 'AGY VS Code',
  sourceKey: 'agy-cli' | 'agy-vscode'
): MeterSnapshot | null {
  const newest = findNewestAntigravityTranscript(brainRoot);
  if (!newest) return null;
  try {
    const raw = fs.readFileSync(newest.filePath, 'utf8');
    const lines = raw.split('\n');
    let totalIn = 0;
    let totalOut = 0;
    let lastIn = 0;
    let lastCache = 0;
    let model = '';
    for (const line of lines) {
      if (!line || !line.includes('"input_tokens"')) continue;
      try {
        const d = JSON.parse(line);
        const inp = Number(d.input_tokens || 0);
        const cache = Number(d.cache_read_tokens || 0);
        const out = Number(d.output_tokens || 0);
        if (inp > 0 || cache > 0 || out > 0) {
          totalIn += inp + cache;
          totalOut += out;
          lastIn = inp;
          lastCache = cache;
          if (typeof d.model === 'string' && d.model) model = d.model;
        }
      } catch {
        // skip malformed line
      }
    }
    const curCtx = lastIn + lastCache;
    if (curCtx === 0 && totalIn === 0 && totalOut === 0) return null;
    const winSize = inferWindowSize(model || 'gemini');
    const usedPct = winSize > 0 ? (curCtx / winSize) * 100 : 0;
    const cacheHitPct = curCtx > 0 && lastCache > 0 ? (lastCache / curCtx) * 100 : null;
    return {
      source: sourceLabel,
      sourceKey,
      timestampMs: newest.mtimeMs,
      model: model || sourceLabel,
      curCtx,
      winSize,
      usedPct,
      totalIn,
      totalOut,
      cacheHitPct,
      quotaPct: null,
      costUsd: null,
      taskCount: 0,
      runningSubagents: 0,
      exceeds200k: curCtx >= 200_000,
      sessionId: newest.convId,
      transcriptPath: newest.filePath,
    };
  } catch {
    return null;
  }
}

const claudeCache = new Map<string, { mtimeMs: number; snap: MeterSnapshot | null }>();

function parseClaudeFile(filePath: string, mtimeMs: number, project: string): MeterSnapshot | null {
  const lines = fs.readFileSync(filePath, 'utf8').split('\n');
  let totalIn = 0, totalOut = 0, lastIn = 0, lastCacheCreate = 0, lastCacheRead = 0;
  let model = '';
  for (const line of lines) {
    if (!line || !line.includes('"usage"')) continue;
    try {
      const d = JSON.parse(line);
      if (d.isSidechain) continue;
      const msg = d.message || {};
      const u = msg.usage;
      if (!u) continue;
      const inp = Number(u.input_tokens || 0);
      const cc = Number(u.cache_creation_input_tokens || 0);
      const cr = Number(u.cache_read_input_tokens || 0);
      totalIn += inp + cc + cr;
      totalOut += Number(u.output_tokens || 0);
      lastIn = inp; lastCacheCreate = cc; lastCacheRead = cr;
      if (typeof msg.model === 'string' && msg.model && !msg.model.startsWith('<')) model = msg.model;
    } catch {
      // skip
    }
  }
  const curCtx = lastIn + lastCacheCreate + lastCacheRead;
  if (curCtx === 0 && totalIn === 0) return null;
  const winSize = inferWindowSize(model);
  return {
    source: 'Claude Code',
    sourceKey: 'claude',
    timestampMs: mtimeMs,
    model: model || 'Claude',
    curCtx,
    winSize,
    usedPct: winSize > 0 ? (curCtx / winSize) * 100 : 0,
    totalIn,
    totalOut,
    cacheHitPct: curCtx > 0 && lastCacheRead > 0 ? (lastCacheRead / curCtx) * 100 : null,
    quotaPct: null,
    costUsd: null,
    taskCount: 0,
    runningSubagents: 0,
    exceeds200k: curCtx >= 200_000,
    sessionId: path.basename(filePath, '.jsonl'),
    transcriptPath: filePath,
    project,
  };
}

/** Session folders are the project path with every non-alphanumeric char turned into '-'.
 *  Strip the prefixes from `lyaiContextMeter.projectPrefixes` (paths) and the home dir to get a short name. */
function projectLabel(slug: string): string {
  const toSlug = (p: string) => p.replace(/[^A-Za-z0-9]/g, '-');
  const home = toSlug(os.homedir());
  if (slug === home) return '~';
  const prefixes = vscode.workspace.getConfiguration('lyaiContextMeter').get<string[]>('projectPrefixes', []) ?? [];
  for (const p of [...prefixes.map(toSlug), home].sort((a, b) => b.length - a.length)) {
    if (slug.startsWith(p + '-')) return slug.slice(p.length + 1) || slug;
  }
  return slug.replace(/^-/, '') || slug;
}

/** Todas las sesiones de Claude Code con actividad en los últimos N minutos, de cualquier proyecto. */
function readClaudeTranscripts(activeMinutes: number): MeterSnapshot[] {
  const out: MeterSnapshot[] = [];
  try {
    const projectsRoot = path.join(os.homedir(), '.claude', 'projects');
    if (!fs.existsSync(projectsRoot)) return out;
    const wsPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const mySlug = wsPath ? wsPath.replace(/[^A-Za-z0-9]/g, '-') : '';
    const cutoff = Date.now() - activeMinutes * 60_000;
    const seen = new Set<string>();
    for (const dirEnt of fs.readdirSync(projectsRoot, { withFileTypes: true })) {
      if (!dirEnt.isDirectory()) continue;
      const dir = path.join(projectsRoot, dirEnt.name);
      let ents: fs.Dirent[];
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const ent of ents) {
        if (!ent.isFile() || !ent.name.endsWith('.jsonl')) continue;
        const p = path.join(dir, ent.name);
        let st: fs.Stats;
        try { st = fs.statSync(p); } catch { continue; }
        if (st.mtimeMs < cutoff) continue;
        seen.add(p);
        let c = claudeCache.get(p);
        if (!c || c.mtimeMs !== st.mtimeMs) {
          let snap: MeterSnapshot | null = null;
          try { snap = parseClaudeFile(p, st.mtimeMs, projectLabel(dirEnt.name)); } catch { snap = null; }
          c = { mtimeMs: st.mtimeMs, snap };
          claudeCache.set(p, c);
        }
        if (c.snap) {
          c.snap.mine = dirEnt.name === mySlug;
          out.push(c.snap);
        }
      }
    }
    for (const k of claudeCache.keys()) if (!seen.has(k)) claudeCache.delete(k);
  } catch {
    // skip
  }
  return out;
}

function collectSnapshots(activeMinutes: number): MeterSnapshot[] {
  const home = os.homedir();
  const list: MeterSnapshot[] = [];
  const agyLive = readAgyLiveSnapshot();
  const agyCliTx = readAntigravityTranscript(path.join(home, '.gemini', 'antigravity-cli', 'brain'), 'AGY CLI', 'agy-cli');
  // Merge live statusline quota/cost/tasks with transcript if live is fresher, or use whichever is newer
  if (agyLive && agyCliTx) {
    if (agyLive.timestampMs >= agyCliTx.timestampMs - 5000) {
      if (!agyLive.transcriptPath) agyLive.transcriptPath = agyCliTx.transcriptPath;
      list.push(agyLive);
    } else {
      agyCliTx.quotaPct = agyLive.quotaPct;
      list.push(agyCliTx);
    }
  } else if (agyLive) {
    list.push(agyLive);
  } else if (agyCliTx) {
    list.push(agyCliTx);
  }

  const agyIde = readAntigravityTranscript(path.join(home, '.gemini', 'antigravity', 'brain'), 'AGY VS Code', 'agy-vscode');
  if (agyIde) list.push(agyIde);

  list.push(...readClaudeTranscripts(activeMinutes));

  return list.sort((a, b) => b.timestampMs - a.timestampMs);
}

export function activate(context: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1000);
  item.command = 'lyaiContextMeter.menu';
  item.name = 'LyAi Usage & Quota Monitor';
  item.show();
  context.subscriptions.push(item);

  let lastSelected: MeterSnapshot | null = null;
  let allSnapshots: MeterSnapshot[] = [];
  let pinnedPath: string | null = null;
  const label = (s: MeterSnapshot) => s.project ? `${s.source} · ${s.project}` : s.source;

  const render = () => {
    const cfg = vscode.workspace.getConfiguration('lyaiContextMeter');
    const pref = cfg.get<SourcePref>('source', 'auto');
    const compact = cfg.get<boolean>('compact', false);
    const barWidth = Math.max(6, Math.min(20, cfg.get<number>('barWidth', 12)));

    allSnapshots = collectSnapshots(Math.max(1, cfg.get<number>('activeMinutes', 30)));
    const pinned = pinnedPath ? allSnapshots.find((s) => s.transcriptPath === pinnedPath) : undefined;
    const snap = pinned
      || (pref === 'auto'
        ? allSnapshots.find((s) => s.mine) || allSnapshots[0] || null
        : allSnapshots.find((s) => s.sourceKey === pref && (pref !== 'claude' || s.mine))
          || allSnapshots.find((s) => s.sourceKey === pref) || allSnapshots[0] || null);
    const worst = allSnapshots.reduce<MeterSnapshot | null>((w, s) => (!w || s.curCtx > w.curCtx ? s : w), null);
    lastSelected = snap;
    const limits = readClaudeLimits();

    if (!snap) {
      item.text = '$(lyai-logo) ctx: esperando sesión...';
      item.tooltip = 'LyAi Usage & Quota Monitor — Sin sesiones activas detectadas aún.';
      item.backgroundColor = undefined;
      item.color = undefined;
      return;
    }

    const barStr = fmtBar(snap.usedPct, barWidth);
    const parts: string[] = [
      `[${barStr}] ${snap.usedPct.toFixed(1)}% (${fmtK(snap.curCtx)}/${fmtK(snap.winSize)})`,
    ];

    if (!compact) {
      if (snap.totalIn > 0 || snap.totalOut > 0) {
        parts.push(`tok ↑${fmtK(snap.totalIn)} ↓${fmtK(snap.totalOut)}`);
      }
      if (snap.cacheHitPct !== null) {
        parts.push(`cache ${Math.round(snap.cacheHitPct)}%`);
      }
      if (snap.quotaPct !== null) {
        parts.push(`cuota ${Math.round(snap.quotaPct)}%`);
      }
      if (snap.costUsd !== null) {
        parts.push(`$${snap.costUsd.toFixed(2)}`);
      }
      for (const lim of limits) {
        const l: string[] = [];
        if (lim.fiveHour) l.push(`5h ${Math.round(lim.fiveHour.pct)}%`);
        if (lim.sevenDay) l.push(`sem ${Math.round(lim.sevenDay.pct)}%`);
        parts.push(limits.length > 1 ? `${shortName(lim.email)} ${l.join(' ')}` : l.join(' '));
      }
      if (snap.taskCount > 0) parts.push(`bg:${snap.taskCount}`);
      if (snap.runningSubagents > 0) parts.push(`sub:${snap.runningSubagents}`);
    }

    const needsCompact = snap.curCtx >= 150_000 || snap.exceeds200k;
    if (needsCompact) {
      parts.push('/compact');
    }
    if (allSnapshots.length > 1) {
      const others = allSnapshots.length - 1;
      parts.push(compact ? `+${others}` : `+${others} ${others === 1 ? 'sesión' : 'sesiones'}`);
    }
    // Alarma por la cuenta con MÁS margen: si una se agota, la otra sirve de respaldo.
    const limitMax = limits.length ? Math.min(...limits.map((l) => Math.max(l.fiveHour?.pct ?? 0, l.sevenDay?.pct ?? 0))) : 0;
    const alarm = worst && worst !== snap && worst.curCtx > snap.curCtx ? worst : snap;
    const alarmCompact = alarm.curCtx >= 150_000 || alarm.exceeds200k;

    item.text = `$(lyai-logo) ${parts.join(' · ')}`;

    if (alarm.usedPct >= 80 || limitMax >= 95) {
      item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
      item.color = new vscode.ThemeColor('statusBarItem.errorForeground');
    } else if (alarm.usedPct >= 55 || alarmCompact || limitMax >= 80) {
      item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
      item.color = new vscode.ThemeColor('statusBarItem.warningForeground');
    } else {
      item.backgroundColor = undefined;
      item.color = '#09D0F3';
    }

    const freeTokens = Math.max(0, snap.winSize - snap.curCtx);
    const md = new vscode.MarkdownString('', true);
    md.isTrusted = false; // no command: links; text comes from files on disk
    md.supportHtml = true;
    md.appendMarkdown(`### ${col(C_OK, 'LyAi')} Usage & Quota Monitor\n\n`);
    md.appendMarkdown(`${lbl('Fuente:')} ${nameColored(label(snap), snap.source)} ${col(C_MUTED, '(' + fmtAge(snap.timestampMs) + ')')}  \n`);
    md.appendMarkdown(`${lbl('Modelo:')} ${val(snap.model)}  \n`);
    md.appendMarkdown(`${lbl('Contexto:')} ${cBar(snap.usedPct, 20)} ${cPct(snap.usedPct, 1)} ${col(C_MUTED, `(${fmtK(snap.curCtx)} / ${fmtK(snap.winSize)} · ${fmtK(freeTokens)} libres)`)}  \n`);
    md.appendMarkdown(`${lbl('Sesión acumulada:')} ${col(C_OK, '↑')} ${val(fmtK(snap.totalIn))} ${col(C_MUTED, 'in')} · ${col(C_GOOD, '↓')} ${val(fmtK(snap.totalOut))} ${col(C_MUTED, 'out')}  \n`);
    if (snap.cacheHitPct !== null) md.appendMarkdown(`${lbl('Cache hit último turno:')} ${col(snap.cacheHitPct >= 80 ? C_GOOD : snap.cacheHitPct >= 50 ? C_WARN : C_BAD, snap.cacheHitPct.toFixed(0) + '%')}  \n`);
    if (snap.quotaPct !== null) md.appendMarkdown(`${lbl('Cuota restante:')} ${col(snap.quotaPct <= 20 ? C_BAD : snap.quotaPct <= 45 ? C_WARN : C_GOOD, snap.quotaPct.toFixed(0) + '%')}  \n`);
    if (snap.costUsd !== null) md.appendMarkdown(`${lbl('Coste estimado:')} ${val('$' + snap.costUsd.toFixed(2))}  \n`);
    for (const lim of limits) {
      md.appendMarkdown(`\n${lbl('Claude Usage ·')} **${emailColored(lim.email)}** ${col(C_MUTED, '(' + fmtAge(lim.ts) + '):')}  \n`);
      if (lim.fiveHour) md.appendMarkdown(`${col(C_LABEL, 'Sesión (5h):')} ${cBar(lim.fiveHour.pct, 20)} ${cPct(lim.fiveHour.pct, 0)} ${col(C_MUTED, '· reinicia en')} ${val(fmtReset(lim.fiveHour.resetsAt))}  \n`);
      if (lim.sevenDay) md.appendMarkdown(`${col(C_LABEL, 'Semanal:')} ${cBar(lim.sevenDay.pct, 20)} ${cPct(lim.sevenDay.pct, 0)} ${col(C_MUTED, '· reinicia en')} ${val(fmtReset(lim.sevenDay.resetsAt))}  \n`);
    }
    const agyQ = readAgyQuota();
    if (agyQ) {
      md.appendMarkdown(`\n${nameColored('AGY Usage', 'AGY')} **·** **${emailColored(agyQ.email)}** ${col(C_MUTED, '(' + fmtAge(agyQ.ts) + (agyQ.plan ? ' · ' + esc(agyQ.plan) : '') + '):')}  \n`);
      for (const w of agyQ.wins) md.appendMarkdown(`${col(C_LABEL, esc(w.name) + ':')} ${cBar(w.pct, 20)} ${cPct(w.pct, 0)} ${w.expired ? col(C_MUTED, '· renovada (sin dato nuevo)') : w.resetsAt ? col(C_MUTED, '· reinicia en') + ' ' + val(fmtReset(w.resetsAt)) : ''}  \n`);
    }
    {
      const ut = getUsageTotals();
      md.appendMarkdown(`\n---\n${lbl('Tokens consumidos')} ${col(C_MUTED, '(' + col(C_OK, '↑') + ' entrada con caché · ' + col(C_GOOD, '↓') + ' salida)' + (ut.ready ? '' : ' calculando…'))}\n\n`);
      const cell = (t: Tok): string => `${col(C_OK, '↑')} ${val(fmtBig(t.inT))} ${col(C_GOOD, '↓')} ${val(fmtBig(t.outT))}`;
      md.appendMarkdown(`| | ${col(C_LABEL, '**5 h**')} | ${col(C_LABEL, '**1 día**')} | ${col(C_LABEL, '**1 semana**')} |\n|:--|:--|:--|:--|\n`);
      md.appendMarkdown(`| ${nameColored('Claude', 'Claude')} | ${cell(ut.h5.claude)} | ${cell(ut.d1.claude)} | ${cell(ut.w1.claude)} |\n`);
      md.appendMarkdown(`| ${nameColored('AGY', 'AGY')} | ${cell(ut.h5.agy)} | ${cell(ut.d1.agy)} | ${cell(ut.w1.agy)} |\n`);
      md.appendMarkdown(`| **${col('#FFFFFF', 'Total')}** | ${cell(ut.h5.total)} | ${cell(ut.d1.total)} | ${cell(ut.w1.total)} |\n`);
    }
    if (needsCompact) {
      md.appendMarkdown(`\n> ${col(C_WARN, '**Aviso LyAi:** contexto ≥ 150k tokens — recomienda <b>/compact</b> antes de cambiar de modelo.')}\n`);
    }
    if (allSnapshots.length > 1) {
      md.appendMarkdown(`\n---\n${lbl(allSnapshots.length + ' sesiones activas')} ${col(C_MUTED, '(de mayor a menor contexto):')}\n\n`);
      for (const s of [...allSnapshots].sort((x, y) => y.curCtx - x.curCtx)) {
        const warn = s.curCtx >= 150_000 ? ' ' + col(C_WARN, '⚠ /compact') : '';
        md.appendMarkdown(`- ${s === snap ? col(C_OK, '▶ ') : ''}${nameColored(label(s), s.source)} ${cBar(s.usedPct, 10)} ${cPct(s.usedPct, 1)} ${col(C_MUTED, `(${fmtK(s.curCtx)}) · ${fmtAge(s.timestampMs)}`)}${warn}\n`);
      }
    }
    md.appendMarkdown(`\n${col(C_MUTED, '*Clic para cambiar fuente, alternar compacto o abrir transcript.*')}`);
    item.tooltip = md;
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('lyaiContextMeter.refresh', render),
    vscode.commands.registerCommand('lyaiContextMeter.toggleCompact', async () => {
      const cfg = vscode.workspace.getConfiguration('lyaiContextMeter');
      const cur = cfg.get<boolean>('compact', false);
      await cfg.update('compact', !cur, vscode.ConfigurationTarget.Global);
      render();
    }),
    vscode.commands.registerCommand('lyaiContextMeter.menu', async () => {
      const cfg = vscode.workspace.getConfiguration('lyaiContextMeter');
      const pref = cfg.get<SourcePref>('source', 'auto');
      const compact = cfg.get<boolean>('compact', false);

      const picks: Array<vscode.QuickPickItem & { action: string }> = [
        { label: `$(sync) Actualizar ahora`, description: lastSelected ? `${lastSelected.source} · ${lastSelected.usedPct.toFixed(1)}%` : '', action: 'refresh' },
        { label: `$(arrow-both) Modo ${compact ? 'completo (tokens + cache + cuota)' : 'compacto (solo barra + %)'}`, action: 'compact' },
        { label: `$(sparkle) Fuente: Auto (sesión de esta ventana)`, description: pref === 'auto' && !pinnedPath ? 'activo' : '', action: 'src:auto' },
        { label: `$(terminal) Fuente: Antigravity CLI (agy)`, description: pref === 'agy-cli' ? 'activo' : '', action: 'src:agy-cli' },
        { label: `$(hubot) Fuente: Antigravity VS Code`, description: pref === 'agy-vscode' ? 'activo' : '', action: 'src:agy-vscode' },
        { label: `$(comment-discussion) Fuente: Claude Code`, description: pref === 'claude' ? 'activo' : '', action: 'src:claude' },
      ];
      for (const s of [...allSnapshots].sort((x, y) => y.curCtx - x.curCtx)) {
        if (!s.transcriptPath) continue;
        picks.push({ label: `$(lyai-logo) Ver: ${label(s)}`, description: `${s.usedPct.toFixed(1)}% (${fmtK(s.curCtx)}) · ${fmtAge(s.timestampMs)}${s.transcriptPath === pinnedPath ? ' · fijada' : ''}`, action: `pin:${s.transcriptPath}` });
      }
      if (lastSelected?.transcriptPath && fs.existsSync(lastSelected.transcriptPath)) {
        picks.push({ label: `$(file-code) Abrir transcript activo`, description: path.basename(lastSelected.transcriptPath), action: 'open' });
      }

      const chosen = await vscode.window.showQuickPick(picks, {
        title: 'LyAi Usage & Quota Monitor',
        placeHolder: 'Elige fuente de telemetría o vista',
      });
      if (!chosen) return;
      if (chosen.action === 'refresh') {
        render();
      } else if (chosen.action === 'compact') {
        await cfg.update('compact', !compact, vscode.ConfigurationTarget.Global);
        render();
      } else if (chosen.action.startsWith('pin:')) {
        pinnedPath = chosen.action.slice(4);
        render();
      } else if (chosen.action.startsWith('src:')) {
        pinnedPath = null;
        await cfg.update('source', chosen.action.slice(4), vscode.ConfigurationTarget.Global);
        render();
      } else if (chosen.action === 'open' && lastSelected?.transcriptPath) {
        const doc = await vscode.workspace.openTextDocument(lastSelected.transcriptPath);
        await vscode.window.showTextDocument(doc);
      }
    })
  );

  render();
  const refreshMs = Math.max(1000, vscode.workspace.getConfiguration('lyaiContextMeter').get<number>('refreshMs', 2000));
  const rescan = (): void => { scanUsage().then(render).catch(() => undefined); };
  rescan();
  const usageTimer = setInterval(rescan, 60_000);
  context.subscriptions.push({ dispose: () => clearInterval(usageTimer) });

  const timer = setInterval(render, refreshMs);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
}

export function deactivate(): void {
  // no-op
}
