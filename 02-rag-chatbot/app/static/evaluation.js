// Evaluation dashboard. Reads the latest stored run; all text is inserted as text nodes.
(() => {
  const content = document.getElementById('content');
  const runMeta = document.getElementById('run-meta');

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const pct = (v) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(1)}%`);
  const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

  const METRICS = [
    ['retrieval_hit_rate', 'Retrieval hit rate', 'Answerable questions where an expected by-law section was among the passages retrieved'],
    ['citation_accuracy', 'Citation accuracy', 'Answered questions that cite an expected section'],
    ['faithfulness', 'Faithfulness', 'Answers a judge model found fully supported by the cited text'],
    ['abstention_accuracy', 'Says "I don\'t know"', 'Out-of-scope questions correctly declined'],
    ['false_refusal_rate', 'False refusals', 'Answerable questions it declined (lower is better)'],
  ];

  function tiles(summary) {
    const wrap = el('div', 'tiles');
    for (const [key, label, help] of METRICS) {
      const tile = el('div', 'tile');
      tile.title = help;
      tile.append(el('div', 'label', label), el('div', 'value tabular', pct(summary[key])), el('div', 'sub', help));
      wrap.append(tile);
    }
    const latency = el('div', 'tile');
    latency.append(
      el('div', 'label', 'Latency (median / p95)'),
      el('div', 'value tabular', `${secs(summary.latency_p50_ms)} / ${secs(summary.latency_p95_ms)}`),
      el('div', 'sub', `End to end per question; retrieval alone ${summary.retrieval_p50_ms} ms median`),
    );
    wrap.append(latency);
    return wrap;
  }

  function histogram(results) {
    const card = el('section', 'card');
    card.append(el('h2', '', 'Latency distribution'), el('p', '', 'Seconds per question, end to end. Questions declined before calling the model are fastest.'));
    const values = results.map((r) => r.total_ms / 1000);
    const max = Math.max(...values, 1);
    const binSize = max <= 6 ? 0.5 : max <= 15 ? 1 : 2;
    const bins = Array.from({ length: Math.ceil(max / binSize) + 1 }, () => 0);
    for (const v of values) bins[Math.floor(v / binSize)]++;
    const peak = Math.max(...bins);

    const hist = el('div', 'hist');
    hist.setAttribute('role', 'img');
    hist.setAttribute('aria-label', `Histogram of ${values.length} question latencies`);
    bins.forEach((count, i) => {
      const bar = el('div');
      bar.style.height = `${(count / peak) * 100}%`;
      const label = `${(i * binSize).toFixed(1)}–${((i + 1) * binSize).toFixed(1)} s: ${count} question${count === 1 ? '' : 's'}`;
      bar.title = label;
      bar.setAttribute('aria-label', label);
      hist.append(bar);
    });
    const axis = el('div', 'hist-axis');
    axis.append(el('span', '', '0 s'), el('span', '', `${(bins.length * binSize).toFixed(0)} s`));
    card.append(hist, axis);
    return card;
  }

  function pill(value, yes, no) {
    if (value === null || value === undefined) return el('span', 'pill na', '–');
    return value ? el('span', 'pill ok', `✓ ${yes}`) : el('span', 'pill bad', `✕ ${no}`);
  }

  function isProblem(r) {
    if (!r.answerable) return r.status !== 'unknown';
    return r.status !== 'answered' || r.retrieval_hit === false || r.citation_correct === false || r.faithful === false;
  }

  function table(results) {
    const card = el('section', 'card');
    const head = el('div');
    head.append(el('h2', '', 'Every question'));
    const filter = el('select', 'filter');
    filter.setAttribute('aria-label', 'Filter questions');
    for (const [value, label] of [['all', 'All questions'], ['problems', 'Problems only'], ['unanswerable', 'Out-of-scope questions']]) {
      const o = el('option', '', label);
      o.value = value;
      filter.append(o);
    }
    const intro = el('p', '', 'Expected sections were checked by hand against the by-law text. ');
    intro.append(filter);
    card.append(head, intro);

    const wrap = el('div', 'table-wrap');
    const t = el('table', 'results');
    const thead = el('thead');
    const hr = el('tr');
    for (const h of ['Question', 'Outcome', 'Retrieved', 'Cited right section', 'Faithful', 'Time']) hr.append(el('th', '', h));
    thead.append(hr);
    const tbody = el('tbody');
    t.append(thead, tbody);
    wrap.append(t);
    card.append(wrap);

    const render = () => {
      tbody.replaceChildren();
      const rows = results.filter((r) => filter.value === 'all' || (filter.value === 'problems' ? isProblem(r) : !r.answerable));
      if (!rows.length) {
        const tr = el('tr');
        const td = el('td', '', 'Nothing to show for this filter.');
        td.colSpan = 6;
        tr.append(td);
        tbody.append(tr);
      }
      for (const r of rows) {
        const tr = el('tr');
        const q = el('td');
        const details = el('details');
        details.append(el('summary', '', r.question));
        details.append(el('p', '', r.answer));
        if (r.expected.length) details.append(el('p', 'sub', `Expected: ${r.expected.join(', ')}`));
        if (r.cited.length) details.append(el('p', 'sub', `Cited: ${r.cited.join(', ')}`));
        if (r.unsupported_claims.length) details.append(el('p', 'sub', `Unsupported: ${r.unsupported_claims.join(' | ')}`));
        q.append(details);

        const outcomeOk = r.answerable ? r.status === 'answered' : r.status === 'unknown';
        const outcome = el('td');
        outcome.append(
          outcomeOk
            ? el('span', 'pill ok', r.answerable ? '✓ Answered' : '✓ Declined')
            : el('span', 'pill bad', r.answerable ? '✕ Declined' : '✕ Answered'),
        );
        const retrieved = el('td');
        retrieved.append(pill(r.retrieval_hit, 'Hit', 'Miss'));
        const cited = el('td');
        cited.append(pill(r.citation_correct, 'Yes', 'No'));
        const faithful = el('td');
        faithful.append(pill(r.faithful, 'Yes', 'No'));
        tr.append(q, outcome, retrieved, cited, faithful, el('td', 'tabular', secs(r.total_ms)));
        tbody.append(tr);
      }
    };
    filter.addEventListener('change', render);
    render();
    return card;
  }

  function config(cfg, summary) {
    const card = el('section', 'card');
    card.append(el('h2', '', 'Configuration'));
    const p = el(
      'p',
      '',
      `${summary.questions} questions (${summary.answerable} answerable, ${summary.unanswerable} out of scope) over ${cfg.chunks.toLocaleString('en-ZA')} passages. ` +
        `Answer model ${cfg.model}; embeddings ${cfg.embedding_model}; top ${cfg.top_k} passages; ` +
        `declines without calling the model below similarity ${cfg.min_similarity}. ` +
        `Faithfulness is judged by ${cfg.judge_model}, which is the same model family as the answerer, so treat it as indicative rather than independent.`,
    );
    card.append(p);
    return card;
  }

  fetch('/api/eval/latest')
    .then(async (r) => {
      if (r.status === 404) throw new Error('No evaluation has been run yet.');
      if (!r.ok) throw new Error(`Couldn't load the results (${r.status}).`);
      return r.json();
    })
    .then((run) => {
      const when = new Date(run.created_at).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' });
      runMeta.textContent = `Latest run: ${when}. Measured on a fixed set of questions with known answers.`;
      content.replaceChildren(tiles(run.summary), histogram(run.results), table(run.results), config(run.config, run.summary));
    })
    .catch((err) => {
      runMeta.textContent = 'Evaluation results';
      const box = el('div', 'a error');
      box.setAttribute('role', 'alert');
      box.append(el('p', '', err instanceof TypeError ? "Couldn't reach the server. Please try again." : err.message));
      content.replaceChildren(box);
    });
})();
