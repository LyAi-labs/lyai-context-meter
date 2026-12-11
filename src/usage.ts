import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Sumatoria de tokens (Claude y AGY) en ventanas 5h / 1d / 1 semana, leyendo los transcripts de forma incremental. */
export type Kind = 'claude' | 'agy';
export interface Tok { inT: number; outT: number }
export interface WindowTotals { claude: Tok; agy: Tok; total: Tok }
export interface UsageTotals { h5: WindowTotals; d1: WindowTotals; w1: WindowTotals; ready: boolean }

const WEEK_MS = 7 * 24 * 3600_000;
const KEEP_MS = 8 * 24 * 3600_000;
const CHUNK = 8 * 1024 * 1024;

interface FileState { offset: number; ids: Set<string> }
const files = new Map<string, FileState>();
const buckets: Record<Kind, Map<number, [number, number]>> = { claude: new Map(), agy: new Map() };
let firstScanDone = false;
let scanning = false;

function add(kind: Kind, tsMs: number, inT: number, outT: number): void {
  if (!Number.isFinite(tsMs) || (inT <= 0 && outT <= 0)) return;
  const k = Math.floor(tsMs / 60_000);
  const m = buckets[kind];
  const cur = m.get(k);
  if (cur) { cur[0] += inT; cur[1] += outT; } else m.set(k, [inT, outT]);
}

function listClaudeFiles(root: string, cutoff: number, out: string[]): void {
  let ents: fs.Dirent[];
  try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) listClaudeFiles(p, cutoff, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) {
      try { if (fs.statSync(p).mtimeMs >= cutoff) out.push(p); } catch { /* skip */ }
    }
  }
}

function listAgyFiles(brain: string, cutoff: number, out: string[]): void {
  let ents: fs.Dirent[];
  try { ents = fs.readdirSync(brain, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (!e.isDirectory()) continue;
    const p = path.join(brain, e.name, '.system_generated', 'logs', 'transcript.jsonl');
    try { if (fs.statSync(p).mtimeMs >= cutoff) out.push(p); } catch { /* skip */ }
  }
}

function parseLine(kind: Kind, line: string, st: FileState): void {
  try {
    if (kind === 'claude') {
      if (!line.includes('"usage"')) return;
      const d = JSON.parse(line);
      const msg = d.message || {};
      const u = msg.usage;
      if (!u) return;
      const id = typeof msg.id === 'string' ? msg.id : '';
      if (id) { if (st.ids.has(id)) return; st.ids.add(id); } // un mensaje sale en varias líneas con el mismo usage
      add('claude', Date.parse(d.timestamp),
        Number(u.input_tokens || 0) + Number(u.cache_creation_input_tokens || 0) + Number(u.cache_read_input_tokens || 0),
        Number(u.output_tokens || 0));
    } else {
      if (!line.includes('"input_tokens"')) return;
      const d = JSON.parse(line);
      add('agy', Date.parse(d.created_at),
        Number(d.input_tokens || 0) + Number(d.cache_read_tokens || 0), Number(d.output_tokens || 0));
    }
  } catch { /* línea corrupta */ }
}

async function readNew(kind: Kind, file: string): Promise<void> {
  let st = files.get(file);
  if (!st) { st = { offset: 0, ids: new Set() }; files.set(file, st); }
  const size = (await fs.promises.stat(file)).size;
  if (size < st.offset) { st.offset = 0; st.ids.clear(); } // fichero reescrito: relee (los buckets ya sumados se mantienen; caso raro)
  if (size === st.offset) return;
  const fh = await fs.promises.open(file, 'r');
  try {
    let want = CHUNK;
    while (st.offset < size) {
      const len = Math.min(want, size - st.offset);
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, st.offset);
      if (bytesRead <= 0) break;
      const nl = buf.lastIndexOf(0x0a, bytesRead - 1);
      if (nl === -1) {
        if (st.offset + bytesRead >= size) break; // línea final aún incompleta
        want *= 2; continue; // línea más larga que el trozo
      }
      want = CHUNK;
      for (const line of buf.toString('utf8', 0, nl).split('\n')) if (line) parseLine(kind, line, st);
      st.offset += nl + 1;
      await new Promise((r) => setImmediate(r)); // no bloquear el host de extensiones
    }
  } finally { await fh.close(); }
}

export async function scanUsage(): Promise<void> {
  if (scanning) return;
  scanning = true;
  try {
    const home = os.homedir();
    const cutoff = Date.now() - WEEK_MS - 3600_000;
    const claude: string[] = []; const agy: string[] = [];
    listClaudeFiles(path.join(home, '.claude', 'projects'), cutoff, claude);
    listAgyFiles(path.join(home, '.gemini', 'antigravity', 'brain'), cutoff, agy);
    listAgyFiles(path.join(home, '.gemini', 'antigravity-cli', 'brain'), cutoff, agy);
    for (const f of claude) { try { await readNew('claude', f); } catch { /* skip */ } }
    for (const f of agy) { try { await readNew('agy', f); } catch { /* skip */ } }
    const min = Math.floor((Date.now() - KEEP_MS) / 60_000);
    for (const m of Object.values(buckets)) for (const k of [...m.keys()]) if (k < min) m.delete(k);
    firstScanDone = true;
  } finally { scanning = false; }
}

function sum(kind: Kind, sinceMs: number): Tok {
  const min = Math.floor(sinceMs / 60_000);
  let i = 0, o = 0;
  for (const [k, v] of buckets[kind]) if (k >= min) { i += v[0]; o += v[1]; }
  return { inT: i, outT: o };
}

function win(ms: number): WindowTotals {
  const since = Date.now() - ms;
  const claude = sum('claude', since); const agy = sum('agy', since);
  return { claude, agy, total: { inT: claude.inT + agy.inT, outT: claude.outT + agy.outT } };
}

export function getUsageTotals(): UsageTotals {
  return { h5: win(5 * 3600_000), d1: win(24 * 3600_000), w1: win(WEEK_MS), ready: firstScanDone };
}
