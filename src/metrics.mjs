// "Is it working?" — the evidence measures from the statistics guide:
//  - Brier score: ours vs the bookmakers' margin-free probability (lesson 5)
//  - Average (result − price): edge over the price, with a t-statistic (lessons 7, 14, 17)
//  - Closing line value: did the market move toward our pick before kick-off? (lesson 9)
//  - Calibration: when we say 85%, how often does it happen? (lesson 5)

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const sd = (xs) => {
  if (xs.length < 2) return null;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};
const tStat = (xs) => {
  const s = sd(xs);
  return s ? mean(xs) / (s / Math.sqrt(xs.length)) : null;
};
const r = (x, d = 3) => (x == null || !isFinite(x) ? null : +x.toFixed(d));

export function allLegs(history, { lottery = false } = {}) {
  const out = [];
  for (const d of history) {
    for (const s of d.slips || []) for (const l of s.legs) out.push({ ...l, date: d.date, source: 'daily' });
    if (lottery && d.lottery) for (const l of d.lottery.legs) out.push({ ...l, date: d.date, source: 'lottery' });
  }
  // the same leg can appear in main and backup only once per fixture+market, but dedupe anyway
  const seen = new Set();
  return out.filter((l) => {
    const k = `${l.fixtureId}|${l.settle.kind}|${l.settle.side}|${l.settle.line ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function computeMetrics(history) {
  const legs = allLegs(history, { lottery: true });
  const settled = legs.filter((l) => l.result === 'won' || l.result === 'lost');
  const o = (l) => (l.result === 'won' ? 1 : 0);

  const brierOurs = mean(settled.map((l) => (l.p - o(l)) ** 2));
  const brierBook = mean(settled.map((l) => (l.fair - o(l)) ** 2));
  const edgeXs = settled.map((l) => o(l) - l.fair);

  const withClose = legs.filter((l) => l.close?.fair != null);
  const clvXs = withClose.map((l) => l.close.fair - l.fair);

  const bins = [[0.7, 0.8], [0.8, 0.85], [0.85, 0.9], [0.9, 1.01]].map(([lo, hi]) => {
    const b = settled.filter((l) => l.p >= lo && l.p < hi);
    return { range: `${Math.round(lo * 100)}–${Math.min(100, Math.round(hi * 100))}%`, n: b.length, predicted: r(mean(b.map((l) => l.p))), actual: b.length ? r(mean(b.map(o))) : null };
  });

  // Evidence level, weakest to strongest (lesson 17)
  const tEdge = tStat(edgeXs), tClv = tStat(clvXs);
  let level = 1, levelText = 'Win rate only — not evidence yet.';
  if (settled.length >= 50 && mean(edgeXs) > 0) { level = 2; levelText = 'Results beat the price so far, but could still be luck.'; }
  if (settled.length >= 100 && tEdge > 3) { level = 3; levelText = 'Edge over the price with t above 3.'; }
  if (withClose.length >= 100 && tClv > 3 && tEdge > 2) { level = 4; levelText = 'Beating the closing line and the results — strong evidence.'; }

  const lot = history.filter((d) => d.lottery && ['won', 'lost'].includes(d.lottery.result));
  return {
    legsSettled: settled.length,
    brier: { ours: r(brierOurs, 4), bookmakers: r(brierBook, 4), skill: brierBook ? r(1 - brierOurs / brierBook) : null },
    edgeOverPrice: { mean: r(mean(edgeXs)), t: r(tStat(edgeXs), 2), n: edgeXs.length },
    clv: { mean: r(mean(clvXs)), t: r(tClv, 2), n: clvXs.length, positiveShare: clvXs.length ? r(clvXs.filter((x) => x > 0).length / clvXs.length, 2) : null },
    calibration: bins,
    evidence: { level, text: levelText },
    lottery: {
      played: lot.length,
      won: lot.filter((d) => d.lottery.result === 'won').length,
      returnedUnits: r(lot.reduce((s, d) => s + (d.lottery.result === 'won' ? d.lottery.paidOdds : 0), 0), 2),
    },
  };
}
