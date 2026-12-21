export const DOVO_UI_DYNAMIC_EXPORTS = [
  'Poll',
  'PollOption',
  'Ranker',
  'OptionPicker',
  'ProsConsVoter',
  'ConfidenceSlider',
  'ImpactEstimator',
  'ScopeToggle',
  'EffortSizer',
  'RiskSlider',
  'BudgetAllocator',
  'WhatIf',
  'CostCalculator',
  'LatencyBudget',
  'BudgetStage',
  'CapacityPlanner',
  'RolloutDial',
  'ABTestCalc',
  'SLACalculator',
  'UnitConverter',
  'ConvertOption',
  'FilterableList',
  'FilterItem',
  'SortableTable',
  'SearchableGlossary',
  'GlossaryEntry',
  'ExpandableJson',
  'DiffToggle',
  'VariantSwitch',
  'Variant',
  'InspectDrawer',
  'InspectItem',
  'ComparisonSlider',
  'InteractiveChecklist',
  'CheckTask',
  'GuidedTour',
  'TourStop',
  'DecisionWizard',
  'WizardStep',
  'QuizCard',
  'Spoiler',
  'Flashcard',
  'StateSimulator',
  'SimState',
  'PlaybookRunner',
  'PlaybookStep',
  'LiveCounter',
  'Stopwatch',
  'Countdown',
  'LiveToggle',
  'LiveSelect',
  'LiveRange',
  'LiveFeed',
  'FeedEvent',
  'ApprovalGate',
  'QuickForm',
  'FormField',
] as const

export const DOVO_UI_DYNAMIC_MODULE = `
const DOVO_DYN_SIZES = ['xs', 's', 'm', 'l', 'xl'];
const DOVO_DYN_POINTS = { xs: 1, s: 2, m: 4, l: 8, xl: 13 };

function dynFmtDur(sec) {
  const s = Math.max(0, Math.floor(sec));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

function dynFmtDown(sec) {
  if (sec < 60) return sec.toFixed(1) + 's';
  if (sec < 3600) return (sec / 60).toFixed(1) + 'm';
  if (sec < 86400) return (sec / 3600).toFixed(2) + 'h';
  return (sec / 86400).toFixed(2) + 'd';
}

function dynShell(title, right, body) {
  return React.createElement(
    'section',
    { className: 'dovo-ui-card', style: { padding: 0, overflow: 'hidden' } },
    (title || right) ? React.createElement(
      'div',
      { style: { padding: '8px 14px', borderBottom: '1px solid var(--preview-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 600 } },
      React.createElement('span', null, title || ''),
      right ? React.createElement('span', { style: { fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace', fontSize: 11.5, opacity: 0.8 } }, right) : null
    ) : null,
    body
  );
}

function dynEmit(signal, event, payload) {
  if (signal && event && typeof emitSignal === 'function') {
    void emitSignal(signal, event, payload);
  }
}

export function PollOption() { return null; }
export function Poll({ question, title, multi = false, signal, event, options = [], children }) {
  const opts = [];
  if (Array.isArray(options)) options.forEach((l) => opts.push({ label: String(l), votes: 0 }));
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) {
      opts.push({ label: c.props.label || c.props.children || '', votes: Number(c.props.votes || 0), note: c.props.note });
    }
  });
  const [sel, setSel] = React.useState([]);
  const counts = opts.map((o, i) => o.votes + (sel.includes(i) ? 1 : 0));
  const total = counts.reduce((a, b) => a + b, 0);
  return dynShell(question || title || 'Poll', total + ' votes',
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8 } },
      opts.map((o, i) => {
        const picked = sel.includes(i);
        const pct = total > 0 ? Math.round((counts[i] / total) * 100) : 0;
        return React.createElement('button', {
          key: i, type: 'button',
          onClick: () => {
            const next = multi ? (picked ? sel.filter((x) => x !== i) : [...sel, i]) : (picked ? [] : [i]);
            setSel(next);
            dynEmit(signal, event, { selected: next.map((x) => opts[x]?.label) });
          },
          style: { textAlign: 'left', padding: 10, borderRadius: 8, border: '1px solid var(--preview-border)', background: picked ? 'color-mix(in srgb, var(--preview-accent) 12%, transparent)' : 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12.5 }
        },
          React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8 } },
            React.createElement('strong', null, (picked ? '● ' : '○ ') + o.label),
            React.createElement('code', null, counts[i] + ' (' + pct + '%)')
          ),
          o.note ? React.createElement('div', { style: { fontSize: 11.5, opacity: 0.72, marginTop: 2 } }, o.note) : null
        );
      })
    )
  );
}

export function Ranker({ title = 'Rank order', items = [], signal, event }) {
  const [list, setList] = React.useState(() => Array.isArray(items) ? [...items] : []);
  const move = (idx, d) => {
    const t = idx + d;
    if (t < 0 || t >= list.length) return;
    const next = [...list];
    const tmp = next[idx]; next[idx] = next[t]; next[t] = tmp;
    setList(next);
    dynEmit(signal, event, { order: next });
  };
  return dynShell(title, null,
    React.createElement('div', null,
      list.map((it, i) => React.createElement('div', { key: it, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 14px', borderTop: i > 0 ? '1px solid var(--preview-border)' : 'none', fontSize: 12.5 } },
        React.createElement('span', null, (i + 1) + '. ' + it),
        React.createElement('span', { style: { display: 'inline-flex', gap: 4 } },
          React.createElement('button', { type: 'button', className: 'dovo-ui-btn', disabled: i === 0, onClick: () => move(i, -1) }, '↑'),
          React.createElement('button', { type: 'button', className: 'dovo-ui-btn', disabled: i === list.length - 1, onClick: () => move(i, 1) }, '↓')
        )
      ))
    )
  );
}

export function OptionPicker({ title = 'Choose option', options = [], descriptions = [], selected, multi = false, signal, event }) {
  const [picked, setPicked] = React.useState(() => (selected ? [selected] : []));
  return dynShell(title, picked.join(', ') || 'None',
    React.createElement('div', { style: { padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 } },
      options.map((opt, idx) => {
        const active = picked.includes(opt);
        return React.createElement('button', {
          key: opt, type: 'button',
          onClick: () => {
            const next = multi ? (active ? picked.filter((x) => x !== opt) : [...picked, opt]) : [opt];
            setPicked(next);
            dynEmit(signal, event, { selected: multi ? next : next[0] });
          },
          style: { textAlign: 'left', padding: 10, borderRadius: 8, border: '1px solid var(--preview-border)', background: active ? 'color-mix(in srgb, var(--preview-accent) 12%, transparent)' : 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12.5 }
        },
          React.createElement('strong', null, (active ? '✓ ' : '') + opt),
          descriptions[idx] ? React.createElement('div', { style: { fontSize: 11.5, opacity: 0.72, marginTop: 2 } }, descriptions[idx]) : null
        );
      })
    )
  );
}

export function ProsConsVoter({ title = 'Weighted pros & cons', pros = [], cons = [] }) {
  const [pw, setPw] = React.useState(() => pros.map(() => 1));
  const [cw, setCw] = React.useState(() => cons.map(() => 1));
  const pt = pw.reduce((a, b) => a + b, 0);
  const ct = cw.reduce((a, b) => a + b, 0);
  return dynShell(title, '+' + pt + ' / -' + ct,
    React.createElement('div', { style: { padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, fontSize: 12.5 } },
      React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        pros.map((t, i) => React.createElement('button', { key: i, type: 'button', className: 'dovo-ui-btn', onClick: () => setPw((p) => p.map((v, k) => k === i ? (v + 1) % 4 : v)), style: { display: 'flex', justifyContent: 'space-between' } }, React.createElement('span', null, '+ ' + t), React.createElement('code', null, '×' + pw[i])))
      ),
      React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        cons.map((t, i) => React.createElement('button', { key: i, type: 'button', className: 'dovo-ui-btn', onClick: () => setCw((p) => p.map((v, k) => k === i ? (v + 1) % 4 : v)), style: { display: 'flex', justifyContent: 'space-between' } }, React.createElement('span', null, '− ' + t), React.createElement('code', null, '×' + cw[i])))
      )
    )
  );
}

export function ConfidenceSlider({ label = 'Confidence', value = 65, lowLabel = 'Low', midLabel = 'Moderate', highLabel = 'High', signal, event }) {
  const [v, setV] = React.useState(Number(value));
  const band = v >= 70 ? highLabel : v >= 40 ? midLabel : lowLabel;
  return dynShell(label, v + '% · ' + band,
    React.createElement('div', { style: { padding: 14 } },
      React.createElement('input', { type: 'range', min: 0, max: 100, value: v, style: { width: '100%' }, onChange: (e) => { const n = Number(e.target.value); setV(n); dynEmit(signal, event, { value: n }); } })
    )
  );
}

export function ImpactEstimator({ title = 'RICE impact estimator', reach = 500, impact = 2, confidence = 80, effort = 2 }) {
  const [r, setR] = React.useState(Number(reach));
  const [im, setIm] = React.useState(Number(impact));
  const [c, setC] = React.useState(Number(confidence));
  const [ef, setEf] = React.useState(Number(effort));
  const score = Math.round((r * im * (c / 100)) / Math.max(0.5, ef));
  return dynShell(title, 'Score ' + score,
    React.createElement('div', { style: { padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, fontSize: 12 } },
      React.createElement('label', null, 'Reach: ' + r, React.createElement('input', { type: 'range', min: 50, max: Math.max(5000, r * 2), step: 50, value: r, style: { width: '100%' }, onChange: (e) => setR(Number(e.target.value)) })),
      React.createElement('label', null, 'Impact: ' + im + '×', React.createElement('input', { type: 'range', min: 0.25, max: 3, step: 0.25, value: im, style: { width: '100%' }, onChange: (e) => setIm(Number(e.target.value)) })),
      React.createElement('label', null, 'Confidence: ' + c + '%', React.createElement('input', { type: 'range', min: 10, max: 100, step: 10, value: c, style: { width: '100%' }, onChange: (e) => setC(Number(e.target.value)) })),
      React.createElement('label', null, 'Effort: ' + ef + 'w', React.createElement('input', { type: 'range', min: 0.5, max: 12, step: 0.5, value: ef, style: { width: '100%' }, onChange: (e) => setEf(Number(e.target.value)) }))
    )
  );
}

export function ScopeToggle({ title = 'Interactive scope', items = [], defaultIncluded, signal, event }) {
  const [inc, setInc] = React.useState(() => Array.isArray(defaultIncluded) ? [...defaultIncluded] : [...items]);
  return dynShell(title, inc.length + '/' + items.length + ' in v1',
    React.createElement('div', { style: { padding: 12, display: 'flex', flexWrap: 'wrap', gap: 6 } },
      items.map((it) => {
        const on = inc.includes(it);
        return React.createElement('button', {
          key: it, type: 'button', className: 'dovo-ui-btn',
          onClick: () => {
            const next = on ? inc.filter((x) => x !== it) : [...inc, it];
            setInc(next);
            dynEmit(signal, event, { included: next });
          },
          style: { opacity: on ? 1 : 0.5, textDecoration: on ? 'none' : 'line-through' }
        }, (on ? '✓ ' : '✕ ') + it);
      })
    )
  );
}

export function EffortSizer({ title = 'Effort sizer', tasks = [], sizes = [] }) {
  const [cur, setCur] = React.useState(() => tasks.map((_, i) => String(sizes[i] || 'm').toLowerCase()));
  const pts = cur.reduce((s, x) => s + (DOVO_DYN_POINTS[x] || 4), 0);
  return dynShell(title, pts + ' pts',
    React.createElement('div', null,
      tasks.map((t, i) => React.createElement('div', { key: i, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 14px', borderTop: i > 0 ? '1px solid var(--preview-border)' : 'none', fontSize: 12.5 } },
        React.createElement('span', null, t),
        React.createElement('span', { style: { display: 'inline-flex', gap: 4 } },
          DOVO_DYN_SIZES.map((sz) => React.createElement('button', { key: sz, type: 'button', className: 'dovo-ui-btn', onClick: () => setCur((p) => p.map((v, k) => k === i ? sz : v)), style: { opacity: cur[i] === sz ? 1 : 0.5, textTransform: 'uppercase' } }, sz))
        )
      ))
    )
  );
}

export function RiskSlider({ label = 'Risk threshold', min = 0, max = 100, value = 50, step = 1, unit = '', safeMax = 40, warnMax = 75 }) {
  const [v, setV] = React.useState(Number(value));
  const band = v <= safeMax ? 'Safe' : v <= warnMax ? 'Caution' : 'High risk';
  return dynShell(label, v + unit + ' · ' + band,
    React.createElement('div', { style: { padding: 14 } },
      React.createElement('input', { type: 'range', min, max, step, value: v, style: { width: '100%' }, onChange: (e) => setV(Number(e.target.value)) })
    )
  );
}

export function BudgetAllocator({ title = 'Budget allocator', total = 100, unit = '%', categories = [], values = [] }) {
  const [vals, setVals] = React.useState(() => categories.map((_, i) => Number(values[i] ?? Math.floor(total / Math.max(1, categories.length)))));
  const sum = vals.reduce((a, b) => a + b, 0);
  return dynShell(title, sum + '/' + total + unit,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 } },
      categories.map((cat, i) => React.createElement('label', { key: cat },
        React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between' } }, React.createElement('span', null, cat), React.createElement('code', null, vals[i] + unit)),
        React.createElement('input', { type: 'range', min: 0, max: total, value: vals[i], style: { width: '100%' }, onChange: (e) => setVals((p) => p.map((v, k) => k === i ? Number(e.target.value) : v)) })
      ))
    )
  );
}

export function WhatIf({ title = 'What-if simulator', label = 'Input', baseValue = 10, min = 0, max = 100, step = 1, unit = '', multiplier = 1, resultLabel = 'Result', resultUnit = '' }) {
  const [v, setV] = React.useState(Number(baseValue));
  const out = Number((v * multiplier).toFixed(2));
  return dynShell(title, resultLabel + ': ' + out + (resultUnit ? ' ' + resultUnit : ''),
    React.createElement('div', { style: { padding: 14, fontSize: 12.5 } },
      React.createElement('div', { style: { marginBottom: 6 } }, label + ': ' + v + unit),
      React.createElement('input', { type: 'range', min, max, step, value: v, style: { width: '100%' }, onChange: (e) => setV(Number(e.target.value)) })
    )
  );
}

export function CostCalculator({ title = 'Cost estimator', unitLabel = 'seats', unitPrice = 10, quantity = 10, min = 0, max = 100, step = 1, currency = '$', period = 'mo', fixedCost = 0 }) {
  const [q, setQ] = React.useState(Number(quantity));
  const cost = fixedCost + q * unitPrice;
  return dynShell(title, currency + cost.toFixed(2) + '/' + period,
    React.createElement('div', { style: { padding: 14, fontSize: 12.5 } },
      React.createElement('div', { style: { marginBottom: 6 } }, q + ' ' + unitLabel + ' × ' + currency + unitPrice),
      React.createElement('input', { type: 'range', min, max, step, value: q, style: { width: '100%' }, onChange: (e) => setQ(Number(e.target.value)) })
    )
  );
}

export function BudgetStage() { return null; }
export function LatencyBudget({ title = 'Latency budget', budgetMs = 200, children }) {
  const initial = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) initial.push({ name: c.props.name || c.props.label || '', ms: Number(c.props.ms || 0) });
  });
  const [ms, setMs] = React.useState(() => initial.map((s) => s.ms));
  const total = ms.reduce((a, b) => a + b, 0);
  return dynShell(title, total + 'ms / ' + budgetMs + 'ms',
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
      initial.map((s, i) => React.createElement('div', { key: i, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
        React.createElement('span', null, s.name),
        React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
          React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => setMs((p) => p.map((v, k) => k === i ? Math.max(0, v - 5) : v)) }, '-5'),
          React.createElement('code', null, ms[i] + 'ms'),
          React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => setMs((p) => p.map((v, k) => k === i ? v + 5 : v)) }, '+5')
        )
      ))
    )
  );
}

export function CapacityPlanner({ title = 'Capacity planner', rps = 500, perNodeRps = 250, nodes = 3, maxNodes = 20, unit = 'req/s' }) {
  const [load, setLoad] = React.useState(Number(rps));
  const [n, setN] = React.useState(Number(nodes));
  const util = Math.round((load / Math.max(1, n * perNodeRps)) * 100);
  return dynShell(title, util + '% util',
    React.createElement('div', { style: { padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, fontSize: 12 } },
      React.createElement('label', null, 'Load: ' + load + ' ' + unit, React.createElement('input', { type: 'range', min: 10, max: Math.max(load * 3, perNodeRps * maxNodes), step: 10, value: load, style: { width: '100%' }, onChange: (e) => setLoad(Number(e.target.value)) })),
      React.createElement('label', null, 'Nodes: ' + n, React.createElement('input', { type: 'range', min: 1, max: maxNodes, value: n, style: { width: '100%' }, onChange: (e) => setN(Number(e.target.value)) }))
    )
  );
}

export function RolloutDial({ title = 'Rollout dial', percent = 5, totalUsers = 10000, flag, signal, event }) {
  const [pct, setPct] = React.useState(Number(percent));
  return dynShell(title, pct + '% (' + Math.round((totalUsers * pct) / 100) + ' users)',
    React.createElement('div', { style: { padding: 12, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
      flag ? React.createElement('code', { style: { fontSize: 11, opacity: 0.7 } }, flag) : null,
      [0, 1, 5, 10, 25, 50, 100].map((p) => React.createElement('button', { key: p, type: 'button', className: 'dovo-ui-btn', onClick: () => { setPct(p); dynEmit(signal, event, { percent: p }); }, style: { opacity: pct === p ? 1 : 0.6 } }, p + '%'))
    )
  );
}

export function ABTestCalc({ title = 'A/B test calculator', metric = 'Conversion', controlRate = 10, variantRate = 12, visitors = 5000 }) {
  const [c, setC] = React.useState(Number(controlRate));
  const [v, setV] = React.useState(Number(variantRate));
  const lift = ((v - c) / Math.max(0.01, c)) * 100;
  return dynShell(title || metric, (lift >= 0 ? '+' : '') + lift.toFixed(1) + '%',
    React.createElement('div', { style: { padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, fontSize: 12 } },
      React.createElement('label', null, 'Control: ' + c + '%', React.createElement('input', { type: 'range', min: 1, max: 80, step: 0.5, value: c, style: { width: '100%' }, onChange: (e) => setC(Number(e.target.value)) })),
      React.createElement('label', null, 'Variant: ' + v + '%', React.createElement('input', { type: 'range', min: 1, max: 80, step: 0.5, value: v, style: { width: '100%' }, onChange: (e) => setV(Number(e.target.value)) })),
      React.createElement('div', { style: { alignSelf: 'center', opacity: 0.75 } }, 'Sample: ' + visitors)
    )
  );
}

export function SLACalculator({ title = 'SLA downtime budget', target = 99.9 }) {
  const [t, setT] = React.useState(Number(target));
  const err = Math.max(0, (100 - t) / 100);
  return dynShell(title, t + '%',
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 } },
      React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
        [99, 99.5, 99.9, 99.95, 99.99].map((p) => React.createElement('button', { key: p, type: 'button', className: 'dovo-ui-btn', onClick: () => setT(p), style: { opacity: t === p ? 1 : 0.6 } }, p + '%'))
      ),
      React.createElement('code', null, 'Day ' + dynFmtDown(86400 * err) + ' · Month ' + dynFmtDown(2592000 * err) + ' · Year ' + dynFmtDown(31536000 * err))
    )
  );
}

export function ConvertOption() { return null; }
export function UnitConverter({ title = 'Unit converter', value = 1, fromUnit = 'units', children }) {
  const [v, setV] = React.useState(Number(value));
  const opts = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) opts.push({ label: c.props.label || c.props.unit, factor: Number(c.props.factor || 1), unit: c.props.unit || '' });
  });
  return dynShell(title, v + ' ' + fromUnit,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      React.createElement('input', { type: 'number', value: v, onChange: (e) => setV(Number(e.target.value) || 0), style: { width: 120, padding: '4px 8px' } }),
      opts.map((o, i) => React.createElement('div', { key: i }, o.label + ': ', React.createElement('strong', null, Number((v * o.factor).toFixed(4)) + ' ' + o.unit)))
    )
  );
}

export function FilterItem() { return null; }
export function FilterableList({ title = 'Filterable list', placeholder = 'Filter…', children }) {
  const [q, setQ] = React.useState('');
  const items = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) items.push({ label: c.props.label || c.props.children || '', tag: c.props.tag, detail: c.props.detail });
  });
  const filtered = items.filter((i) => !q.trim() || String(i.label).toLowerCase().includes(q.toLowerCase()) || String(i.detail || '').toLowerCase().includes(q.toLowerCase()));
  return dynShell(title, filtered.length + '/' + items.length,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      React.createElement('input', { type: 'search', value: q, placeholder, onChange: (e) => setQ(e.target.value), style: { padding: '6px 8px' } }),
      filtered.map((i, idx) => React.createElement('div', { key: idx }, React.createElement('strong', null, i.label), i.tag ? ' [' + i.tag + ']' : '', i.detail ? ' — ' + i.detail : ''))
    )
  );
}

export function SortableTable({ title, columns = [], searchable = true, children }) {
  const [col, setCol] = React.useState(null);
  const [asc, setAsc] = React.useState(true);
  const [q, setQ] = React.useState('');
  const rows = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props && Array.isArray(c.props.cells)) rows.push(c.props.cells);
  });
  const list = rows.filter((r) => !q.trim() || r.some((x) => String(x).toLowerCase().includes(q.toLowerCase())));
  if (col !== null) list.sort((a, b) => (asc ? 1 : -1) * String(a[col] || '').localeCompare(String(b[col] || '')));
  return dynShell(title || 'Table', null,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8 } },
      searchable ? React.createElement('input', { type: 'search', value: q, placeholder: 'Filter…', onChange: (e) => setQ(e.target.value), style: { padding: '5px 8px' } }) : null,
      React.createElement('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 } },
        React.createElement('thead', null, React.createElement('tr', null, columns.map((h, i) => React.createElement('th', { key: i, style: { textAlign: 'left', padding: 6, cursor: 'pointer' }, onClick: () => { if (col === i) setAsc(!asc); else { setCol(i); setAsc(true); } } }, h + (col === i ? (asc ? ' ▲' : ' ▼') : ' ⇅'))))),
        React.createElement('tbody', null, list.map((r, ri) => React.createElement('tr', { key: ri, style: { borderTop: '1px solid var(--preview-border)' } }, columns.map((_, ci) => React.createElement('td', { key: ci, style: { padding: 6 } }, r[ci] ?? '—')))))
      )
    )
  );
}

export function GlossaryEntry() { return null; }
export function SearchableGlossary({ title = 'Glossary', children }) {
  const [q, setQ] = React.useState('');
  const list = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) list.push({ term: c.props.term || '', definition: c.props.definition || c.props.children || '' });
  });
  const shown = list.filter((e) => !q.trim() || e.term.toLowerCase().includes(q.toLowerCase()) || String(e.definition).toLowerCase().includes(q.toLowerCase()));
  return dynShell(title, shown.length + ' terms',
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      React.createElement('input', { type: 'search', value: q, placeholder: 'Search terms…', onChange: (e) => setQ(e.target.value), style: { padding: '5px 8px' } }),
      shown.map((e, i) => React.createElement('div', { key: i }, React.createElement('strong', null, e.term + ': '), e.definition))
    )
  );
}

export function ExpandableJson({ title = 'JSON', collapsed = false, json, children }) {
  const [open, setOpen] = React.useState(!collapsed);
  const raw = json || (typeof children === 'string' ? children : '');
  return dynShell(title, React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => setOpen(!open) }, open ? 'Collapse' : 'Expand'),
    React.createElement('pre', { style: { margin: 0, padding: 12, fontSize: 12, overflowX: 'auto' } }, open ? raw : String(raw).slice(0, 60) + '…')
  );
}

export function DiffToggle({ title = 'Comparison', beforeLabel = 'Before', afterLabel = 'After', before = '', after = '' }) {
  const [mode, setMode] = React.useState('split');
  return dynShell(title,
    React.createElement('span', { style: { display: 'inline-flex', gap: 4 } },
      ['split', 'before', 'after'].map((m) => React.createElement('button', { key: m, type: 'button', className: 'dovo-ui-btn', onClick: () => setMode(m) }, m === 'before' ? beforeLabel : m === 'after' ? afterLabel : 'Split'))
    ),
    React.createElement('div', { style: { padding: 12, display: 'grid', gridTemplateColumns: mode === 'split' ? '1fr 1fr' : '1fr', gap: 8 } },
      (mode === 'split' || mode === 'before') ? React.createElement('pre', { style: { margin: 0, padding: 8, border: '1px solid var(--preview-border)', borderRadius: 8, fontSize: 12 } }, before) : null,
      (mode === 'split' || mode === 'after') ? React.createElement('pre', { style: { margin: 0, padding: 8, border: '1px solid var(--preview-border)', borderRadius: 8, fontSize: 12 } }, after) : null
    )
  );
}

export function Variant({ children }) { return React.createElement(React.Fragment, null, children); }
export function VariantSwitch({ title = 'Variants', children }) {
  const items = React.Children.toArray(children).filter(React.isValidElement);
  const [idx, setIdx] = React.useState(0);
  return dynShell(title,
    React.createElement('span', { style: { display: 'inline-flex', gap: 4 } },
      items.map((it, i) => React.createElement('button', { key: i, type: 'button', className: 'dovo-ui-btn', onClick: () => setIdx(i), style: { opacity: i === idx ? 1 : 0.6 } }, it.props.label || ('Option ' + (i + 1))))
    ),
    React.createElement('div', { style: { padding: 12 } }, items[idx] || null)
  );
}

export function InspectItem({ children }) { return React.createElement(React.Fragment, null, children); }
export function InspectDrawer({ title = 'Inspector', children }) {
  const items = React.Children.toArray(children).filter(React.isValidElement);
  const [idx, setIdx] = React.useState(0);
  return dynShell(title, null,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8 } },
      React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
        items.map((it, i) => React.createElement('button', { key: i, type: 'button', className: 'dovo-ui-btn', onClick: () => setIdx(idx === i ? -1 : i) }, it.props.label || ('Item ' + (i + 1))))
      ),
      idx >= 0 && items[idx] ? React.createElement('div', { style: { padding: 10, border: '1px solid var(--preview-border)', borderRadius: 8 } }, items[idx]) : null
    )
  );
}

export function ComparisonSlider({ title = 'Comparison', leftLabel = 'Option A', rightLabel = 'Option B', leftText = '', rightText = '', initial = 50 }) {
  const [pct, setPct] = React.useState(Number(initial));
  return dynShell(title, (100 - pct) + '% / ' + pct + '%',
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      React.createElement('input', { type: 'range', min: 0, max: 100, value: pct, onChange: (e) => setPct(Number(e.target.value)) }),
      React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } },
        React.createElement('div', { style: { opacity: Math.max(0.35, (100 - pct) / 100) } }, React.createElement('strong', null, leftLabel), React.createElement('div', null, leftText)),
        React.createElement('div', { style: { opacity: Math.max(0.35, pct / 100) } }, React.createElement('strong', null, rightLabel), React.createElement('div', null, rightText))
      )
    )
  );
}

export function CheckTask() { return null; }
export function InteractiveChecklist({ title = 'Interactive checklist', signal, event, children }) {
  const items = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) items.push({ label: c.props.label || c.props.children || '', checked: Boolean(c.props.checked), note: c.props.note });
  });
  const [chk, setChk] = React.useState(() => items.map((i) => i.checked));
  const done = chk.filter(Boolean).length;
  return dynShell(title, done + '/' + items.length,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
      items.map((it, i) => React.createElement('label', { key: i, style: { display: 'flex', gap: 8, cursor: 'pointer' } },
        React.createElement('input', { type: 'checkbox', checked: chk[i], onChange: () => { const n = chk.map((v, k) => k === i ? !v : v); setChk(n); dynEmit(signal, event, { done: n.filter(Boolean).length, total: n.length }); } }),
        React.createElement('span', { style: { textDecoration: chk[i] ? 'line-through' : 'none' } }, it.label)
      ))
    )
  );
}

export function TourStop({ children }) { return React.createElement(React.Fragment, null, children); }
export function GuidedTour({ title = 'Guided tour', children }) {
  const stops = React.Children.toArray(children).filter(React.isValidElement);
  const [i, setI] = React.useState(0);
  const cur = stops[i];
  return dynShell(title, (i + 1) + '/' + stops.length,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8 } },
      cur ? React.createElement('strong', null, cur.props.title) : null,
      cur || null,
      React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between' } },
        React.createElement('button', { type: 'button', className: 'dovo-ui-btn', disabled: i === 0, onClick: () => setI(i - 1) }, 'Prev'),
        React.createElement('button', { type: 'button', className: 'dovo-ui-btn', disabled: i >= stops.length - 1, onClick: () => setI(i + 1) }, 'Next')
      )
    )
  );
}

export function WizardStep() { return null; }
export function DecisionWizard({ title = 'Decision wizard', children }) {
  const steps = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) steps.push({ prompt: c.props.prompt || c.props.question || '', yesLabel: c.props.yesLabel || 'Yes', noLabel: c.props.noLabel || 'No', yesResult: c.props.yesResult, noResult: c.props.noResult });
  });
  const [idx, setIdx] = React.useState(0);
  const [res, setRes] = React.useState(null);
  const cur = steps[idx];
  return dynShell(title, res ? React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => { setIdx(0); setRes(null); } }, 'Reset') : null,
    React.createElement('div', { style: { padding: 12, fontSize: 12.5 } },
      res ? React.createElement('strong', null, 'Recommendation: ' + res)
        : cur ? React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
            React.createElement('div', null, cur.prompt),
            React.createElement('div', { style: { display: 'flex', gap: 8 } },
              React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => cur.yesResult ? setRes(cur.yesResult) : (idx < steps.length - 1 ? setIdx(idx + 1) : setRes(cur.yesLabel)) }, cur.yesLabel),
              React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => cur.noResult ? setRes(cur.noResult) : (idx < steps.length - 1 ? setIdx(idx + 1) : setRes(cur.noLabel)) }, cur.noLabel)
            )
          ) : null
    )
  );
}

export function QuizCard({ question, options = [], answerIndex = 0, explanation }) {
  const [picked, setPicked] = React.useState(null);
  return dynShell(question, null,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
      options.map((opt, idx) => React.createElement('button', {
        key: idx, type: 'button', className: 'dovo-ui-btn',
        onClick: () => setPicked(idx),
        style: { textAlign: 'left', borderColor: picked === null ? undefined : idx === answerIndex ? '#16a34a' : picked === idx ? '#dc2626' : undefined }
      }, opt)),
      picked !== null && explanation ? React.createElement('div', { style: { opacity: 0.8 } }, explanation) : null
    )
  );
}

export function Spoiler({ label = 'Hidden details', revealLabel = 'Reveal', hideLabel = 'Hide', children }) {
  const [open, setOpen] = React.useState(false);
  return dynShell(label, React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => setOpen(!open) }, open ? hideLabel : revealLabel),
    React.createElement('div', { style: { padding: 12, fontSize: 12.5 } }, open ? children : 'Click "' + revealLabel + '" to show.')
  );
}

export function Flashcard({ front, back, badge = 'Front' }) {
  const [flipped, setFlipped] = React.useState(false);
  return React.createElement('div', { onClick: () => setFlipped(!flipped), style: { cursor: 'pointer' } },
    dynShell(flipped ? 'Back' : badge, 'Click to flip',
      React.createElement('div', { style: { padding: 16, fontSize: 14, fontWeight: 600 } }, flipped ? back : front)
    )
  );
}

export function SimState() { return null; }
export function StateSimulator({ title = 'State simulator', initial, children }) {
  const states = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) states.push({ state: c.props.state || '', description: c.props.description, next: Array.isArray(c.props.next) ? c.props.next : [] });
  });
  const start = initial || states[0]?.state || '';
  const [cur, setCur] = React.useState(start);
  const st = states.find((s) => s.state === cur) || states[0];
  return dynShell(title, cur,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      st?.description ? React.createElement('div', { style: { opacity: 0.8 } }, st.description) : null,
      React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
        (st?.next || []).map((n) => React.createElement('button', { key: n, type: 'button', className: 'dovo-ui-btn', onClick: () => setCur(n) }, '→ ' + n)),
        React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => setCur(start) }, 'Reset')
      )
    )
  );
}

export function PlaybookStep() { return null; }
export function PlaybookRunner({ title = 'Playbook', children }) {
  const steps = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) steps.push({ title: c.props.title || '', command: c.props.command, check: c.props.check });
  });
  const [done, setDone] = React.useState(() => steps.map(() => false));
  return dynShell(title, done.filter(Boolean).length + '/' + steps.length,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      steps.map((s, i) => React.createElement('label', { key: i, style: { display: 'flex', gap: 8, cursor: 'pointer' } },
        React.createElement('input', { type: 'checkbox', checked: done[i], onChange: () => setDone((p) => p.map((v, k) => k === i ? !v : v)) }),
        React.createElement('span', null, React.createElement('strong', null, s.title), s.command ? ' · ' + s.command : '')
      ))
    )
  );
}

export function LiveCounter({ label = 'Counter', value = 0, step = 1, min, max, unit = '', signal, event }) {
  const [v, setV] = React.useState(Number(value));
  const upd = (n) => {
    const c = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    setV(c);
    dynEmit(signal, event, { value: c });
  };
  return React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: '1px solid var(--preview-border)', borderRadius: 10, fontSize: 12.5 } },
    React.createElement('strong', null, label),
    React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => upd(v - step) }, '−'),
    React.createElement('code', null, v + unit),
    React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => upd(v + step) }, '+')
  );
}

export function Stopwatch({ label = 'Stopwatch', autoStart = false }) {
  const [run, setRun] = React.useState(Boolean(autoStart));
  const [sec, setSec] = React.useState(0);
  React.useEffect(() => {
    if (!run) return;
    const id = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [run]);
  return React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: '1px solid var(--preview-border)', borderRadius: 10, fontSize: 12.5 } },
    React.createElement('strong', null, label),
    React.createElement('code', null, dynFmtDur(sec)),
    React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => setRun(!run) }, run ? 'Pause' : 'Start'),
    React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => { setRun(false); setSec(0); } }, 'Reset')
  );
}

export function Countdown({ label = 'Countdown', seconds = 60, autoStart = false }) {
  const [run, setRun] = React.useState(Boolean(autoStart));
  const [left, setLeft] = React.useState(Number(seconds));
  React.useEffect(() => {
    if (!run || left <= 0) return;
    const id = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [run, left]);
  return React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: '1px solid var(--preview-border)', borderRadius: 10, fontSize: 12.5 } },
    React.createElement('strong', null, label),
    React.createElement('code', null, left === 0 ? 'Done' : dynFmtDur(left)),
    React.createElement('button', { type: 'button', className: 'dovo-ui-btn', disabled: left === 0, onClick: () => setRun(!run) }, run ? 'Pause' : 'Start'),
    React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => { setRun(false); setLeft(Number(seconds)); } }, 'Reset')
  );
}

export function LiveToggle({ label, checked = false, activeLabel = 'On', inactiveLabel = 'Off', description, signal, event }) {
  const [on, setOn] = React.useState(Boolean(checked));
  return dynShell(label, React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => { const n = !on; setOn(n); dynEmit(signal, event, { checked: n }); } }, on ? activeLabel : inactiveLabel),
    description ? React.createElement('div', { style: { padding: 12, fontSize: 12, opacity: 0.8 } }, description) : null
  );
}

export function LiveSelect({ label = 'Select', options = [], value, signal, event }) {
  const [val, setVal] = React.useState(value || options[0] || '');
  return dynShell(label, val,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexWrap: 'wrap', gap: 6 } },
      options.map((o) => React.createElement('button', { key: o, type: 'button', className: 'dovo-ui-btn', onClick: () => { setVal(o); dynEmit(signal, event, { value: o }); }, style: { opacity: val === o ? 1 : 0.6 } }, o))
    )
  );
}

export function LiveRange({ label = 'Value', min = 0, max = 100, step = 1, value = 50, unit = '', signal, event }) {
  const [v, setV] = React.useState(Number(value));
  return dynShell(label, v + (unit ? ' ' + unit : ''),
    React.createElement('div', { style: { padding: 14 } },
      React.createElement('input', { type: 'range', min, max, step, value: v, style: { width: '100%' }, onChange: (e) => { const n = Number(e.target.value); setV(n); dynEmit(signal, event, { value: n }); } })
    )
  );
}

export function FeedEvent() { return null; }
export function LiveFeed({ title = 'Live feed', maxItems = 20, children }) {
  const [paused, setPaused] = React.useState(false);
  const items = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props) items.push({ time: c.props.time, label: c.props.label || '', detail: c.props.detail });
  });
  return dynShell(title, React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => setPaused(!paused) }, paused ? 'Resume' : 'Pause'),
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
      items.slice(0, maxItems).map((e, i) => React.createElement('div', { key: i }, (e.time ? e.time + ' · ' : '') + e.label + (e.detail ? ' — ' + e.detail : '')))
    )
  );
}

export function ApprovalGate({ title, summary, status = 'pending', signal, approveEvent = 'approve', rejectEvent = 'request-changes' }) {
  const [dec, setDec] = React.useState(status);
  return dynShell(title, dec,
    React.createElement('div', { style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 } },
      summary ? React.createElement('div', { style: { opacity: 0.8 } }, summary) : null,
      React.createElement('div', { style: { display: 'flex', gap: 6 } },
        React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => { setDec('approved'); dynEmit(signal, approveEvent, { decision: 'approved' }); } }, 'Approve'),
        React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => { setDec('changes-requested'); dynEmit(signal, rejectEvent, { decision: 'changes-requested' }); } }, 'Request changes'),
        React.createElement('button', { type: 'button', className: 'dovo-ui-btn', onClick: () => setDec('on-hold') }, 'Hold')
      )
    )
  );
}

export function FormField() { return null; }
export function QuickForm({ title = 'Quick form', submitLabel = 'Submit', signal, event, children }) {
  const fields = [];
  React.Children.forEach(children, (c) => {
    if (React.isValidElement(c) && c.props && c.props.name) fields.push({ name: c.props.name, label: c.props.label || c.props.name, placeholder: c.props.placeholder, defaultValue: c.props.defaultValue || '' });
  });
  const [vals, setVals] = React.useState(() => Object.fromEntries(fields.map((f) => [f.name, f.defaultValue])));
  const [sent, setSent] = React.useState(false);
  return dynShell(title, sent ? 'Submitted' : null,
    React.createElement('form', {
      onSubmit: (e) => { e.preventDefault(); setSent(true); dynEmit(signal, event, vals); },
      style: { padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 }
    },
      fields.map((f) => React.createElement('label', { key: f.name, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
        React.createElement('span', null, f.label),
        React.createElement('input', { type: 'text', value: vals[f.name] || '', placeholder: f.placeholder, onChange: (e) => setVals((v) => ({ ...v, [f.name]: e.target.value })), style: { padding: '5px 8px' } })
      )),
      React.createElement('button', { type: 'submit', className: 'dovo-ui-btn', style: { alignSelf: 'flex-start' } }, submitLabel)
    )
  );
}
`
