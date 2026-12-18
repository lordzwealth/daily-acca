// Reading and writing data/ (history, latest snapshot for the dashboard).
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './config.mjs';
import { recordStats } from './settle.mjs';
import { computeMetrics } from './metrics.mjs';

export const DATA = path.resolve(process.env.DATA_DIR || 'data');
export const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return d; } };
const write = (f, v, pretty) => { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(path.join(DATA, f), JSON.stringify(v, null, pretty ? 1 : 0)); };

export const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: CONFIG.timezone }).format(d);
export const shiftDay = (d, n) => ymd(new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5));

// Keep history lean: no per-day leg pool, compact leg context
const leanCtx = (ctx, full) => ctx && {
  match: ctx.match, league: ctx.league, comp: ctx.comp, kickoff: ctx.kickoff, teams: ctx.teams,
  ...(full ? { referee: ctx.referee, xg: ctx.xg, marketXg: ctx.marketXg, why: ctx.why } : {}),
};
const leanSlip = (s, full = true) => s && { ...s, legs: s.legs.map(({ ctx, ...l }) => ({ ...l, ctx: leanCtx(ctx, full) })) };

/** Save history and refresh latest.json for the dashboard (latest = the newest day's entry). */
export function saveAll(history) {
  history.sort((a, b) => a.date.localeCompare(b.date));
  const lean = history.map(({ topLegs, ...d }) => ({ ...d, slips: (d.slips || []).map(leanSlip), lottery: leanSlip(d.lottery, false) }));
  write('history.json', lean, false);

  const entry = history[history.length - 1];
  if (!entry) return;
  const prev = history.find((d) => d.date === shiftDay(entry.date, -1));
  const prevLatest = readJson('latest.json', {});
  write('latest.json', {
    ...entry,
    topLegs: entry.topLegs ?? (prevLatest.date === entry.date ? prevLatest.topLegs : []),
    stats: recordStats(history),
    metrics: computeMetrics(history),
    yesterday: prev ? { date: prev.date, slips: prev.slips, lottery: prev.lottery } : null,
  }, true);
}
