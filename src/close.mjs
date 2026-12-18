// Closing-odds snapshot (closing line value, lesson 9 of the statistics guide).
// Run every ~2 hours on match days. For picked legs kicking off within the next window, it fetches the
// latest odds and records the bookmakers' margin-free probability for that exact market.
import { CONFIG } from './config.mjs';
import { createOddsApi } from './sources.mjs';
import { fitMarket, marketProbs } from './model.mjs';
import { summariseOdds, buildLegs } from './markets.mjs';
import { pairMatches } from './teams.mjs';
import { readJson, saveAll } from './store.mjs';

const isoNoMs = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const sameMarket = (a, b) => a.kind === b.kind && a.side === b.side && (a.line ?? null) === (b.line ?? null);

async function main() {
  const now = Number(process.env.NOW_MS) || Date.now();
  const odds = process.env.MOCK ? (await import('./mock.mjs')).createMocks(process.env.RUN_DATE).odds : createOddsApi(process.env.ODDS_API_KEY);
  const history = readJson('history.json', []);

  // Legs still to snapshot: kick-off between 10 min ago and the end of the window
  const due = [];
  for (const d of history.slice(-3)) {
    for (const s of [...(d.slips || []), d.lottery].filter(Boolean)) {
      for (const l of s.legs) {
        const ko = Date.parse(l.ctx?.kickoff);
        if (l.close || !l.ctx?.comp || !l.ctx?.teams) continue;
        if (ko > now - 10 * 60e3 && ko <= now + CONFIG.closeWindowMinutes * 60e3) due.push(l);
      }
    }
  }
  if (!due.length) { console.log('no legs due for a closing snapshot'); return; }

  const byComp = {};
  for (const l of due) (byComp[l.ctx.comp] ||= []).push(l);
  // main/backup slip legs first, so they get credits before lottery-only leagues
  const comps = Object.keys(byComp).sort((a, b) => byComp[b].length - byComp[a].length);

  let snapped = 0;
  for (const code of comps) {
    if (odds.remaining() < CONFIG.minCreditsForClose) { console.log(`credits low (${odds.remaining()}), stopping`); break; }
    const comp = CONFIG.competitions[code];
    const legs = byComp[code];
    const times = legs.map((l) => Date.parse(l.ctx.kickoff));
    try {
      const events = await odds.get(`sports/${comp.odds}/odds`, {
        regions: CONFIG.oddsRegion, markets: 'h2h,totals', oddsFormat: 'decimal', dateFormat: 'iso',
        commenceTimeFrom: isoNoMs(Math.min(...times) - 60e3), commenceTimeTo: isoNoMs(Math.max(...times) + 60e3),
      });
      // rebuild minimal fixture objects for name matching
      const fixtures = [...new Map(legs.map((l) => [l.fixtureId, { id: l.fixtureId, utcDate: l.ctx.kickoff, homeTeam: l.ctx.teams.home, awayTeam: l.ctx.teams.away }])).values()];
      const pairs = pairMatches(fixtures, events || []);
      for (const fx of fixtures) {
        const ev = pairs.get(fx.id);
        const S = ev && summariseOdds(ev);
        if (!S) continue;
        const mk = fitMarket(S.fair, S.ou);
        const F = marketProbs(mk.lh, mk.la);
        const market = buildLegs(fx, F, F, S);
        for (const l of legs.filter((x) => x.fixtureId === fx.id)) {
          const m = market.find((x) => sameMarket(x.settle, l.settle));
          if (!m) continue;
          l.close = { fair: +m.fair.toFixed(4), odd: m.estimated ? null : m.odd, at: new Date(now).toISOString() };
          snapped++;
        }
      }
    } catch (e) {
      console.error(`${code}:`, e.message);
    }
  }
  console.log(`closing snapshot for ${snapped}/${due.length} legs; odds credits left: ${odds.remaining()}`);
  if (snapped) saveAll(history);
}

main().catch((e) => { console.error(e); process.exit(1); });
