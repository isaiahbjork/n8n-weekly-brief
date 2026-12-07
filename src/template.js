// The plain brief: what goes out if Claude's draft fails the checker twice or the API is down. Same shape as a
// Claude draft, citations only, so it renders and checks the same way. Inlined into the "Plain template" node.

const dir = (table, id, up, down) => {
  const f = table.facts.find(x => x.id === id);
  return !f || f.value === 0 ? null : f.value > 0 ? up : down;
};

export function plainDraft(table) {
  const has = id => table.facts.some(f => f.id === id);
  const s = (id, up = 'up', down = 'down') => dir(table, id, up, down);
  const sentence = (text, ...ids) => (ids.every(has) ? text : null);
  const sales = [
    sentence(`Net sales were {sales.net}, ${s('sales.net.vs_base') ?? 'level'}${s('sales.net.vs_base') ? ' {sales.net.vs_base}' : ''} against the 4-week average.`, 'sales.net', 'sales.net.vs_base'),
    sentence(`{sales.orders} orders at {sales.aov} on average.`, 'sales.orders', 'sales.aov'),
    sentence(`Refunds came to {refunds.amount}; refunded orders: {refunds.count}.`, 'refunds.amount', 'refunds.count'),
  ];
  const watch = table.anomalies.map(a => ({
    anomaly_id: a.id,
    sentence: `${a.title}. ${a.facts.slice(0, 3).map(id => { const f = table.facts.find(x => x.id === id); return f?.label ? `${f.label}: {${id}}` : `{${id}}`; }).join('; ')}.`,
    action: 'Review this before the end of Monday.',
  }));
  return {
    subject: `Weekly brief: week of {week.start}`,
    headline: table.anomalies.length ? `Flagged this week: ${table.anomalies.map(a => a.title).join('; ')}.` : 'Nothing was flagged this week.',
    watch,
    sections: [
      { heading: 'Sales', sentences: sales.filter(Boolean) },
      { heading: 'Subscriptions', sentences: [sentence('MRR ended the week at {subs.mrr} across {subs.active} active subscriptions, with {subs.new} new and {subs.canceled} canceled.', 'subs.mrr', 'subs.active', 'subs.new', 'subs.canceled')].filter(Boolean) },
      { heading: 'Wholesale', sentences: [sentence('{pipeline.open.count} open deals worth {pipeline.open.value} a year; {deals.won.count} won this week.', 'pipeline.open.count', 'pipeline.open.value', 'deals.won.count')].filter(Boolean) },
      { heading: 'Traffic', sentences: [sentence(`{traffic.sessions} sessions, ${s('traffic.sessions.vs_base') ?? 'level'}${s('traffic.sessions.vs_base') ? ' {traffic.sessions.vs_base}' : ''} against the 4-week average.`, 'traffic.sessions', 'traffic.sessions.vs_base')].filter(Boolean) },
      { heading: 'Cash', sentences: [sentence('{cash.in} in, {cash.out} out; the balance closed at {cash.balance}.', 'cash.in', 'cash.out', 'cash.balance')].filter(Boolean) },
    ].filter(x => x.sentences.length),
  };
}
