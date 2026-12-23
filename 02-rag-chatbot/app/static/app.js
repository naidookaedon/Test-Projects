// Chat UI. All model output is inserted as text nodes, never as HTML.
(() => {
  const thread = document.getElementById('thread');
  const empty = document.getElementById('empty');
  const form = document.getElementById('ask-form');
  const input = document.getElementById('question');
  const button = document.getElementById('ask-button');
  const count = document.getElementById('count');
  const corpus = document.getElementById('corpus');
  const examples = document.getElementById('examples');

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function scrollToEnd() {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  }

  // Turn "... [1][3]" into text with superscript links to the source cards.
  function renderAnswerText(text, answerId) {
    const p = el('p');
    const parts = text.split(/(\[\d+\])/g);
    for (const part of parts) {
      const m = part.match(/^\[(\d+)\]$/);
      if (m) {
        const a = el('a', 'cite-ref', m[1]);
        a.href = `#${answerId}-src-${m[1]}`;
        a.setAttribute('aria-label', `Source ${m[1]}`);
        p.append(a);
      } else if (part) {
        p.append(document.createTextNode(part));
      }
    }
    return p;
  }

  function renderSources(citations, answerId) {
    const list = el('div', 'sources');
    for (const c of citations) {
      const card = el('div', 'source');
      card.id = `${answerId}-src-${c.number}`;
      const head = el('div', 'head');
      head.append(el('span', 'n', String(c.number)));
      const text = el('div');
      text.append(el('span', 'title', c.bylaw));
      const where = c.section ? ` · Section ${c.section}: ${c.heading}` : ` · ${c.heading}`;
      text.append(el('span', 'where', where));
      head.append(text);
      card.append(head);
      card.append(el('blockquote', '', c.excerpt));
      const link = el('a', '', `Open the official PDF at page ${c.page}`);
      link.href = c.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      card.append(link);
      list.append(card);
    }
    return list;
  }

  let answerCounter = 0;

  async function ask(question) {
    empty?.remove();
    thread.append(el('div', 'q', question));
    const pending = el('div', 'loading');
    pending.append(el('span', 'spinner'), el('span', '', 'Searching the by-laws…'));
    thread.append(pending);
    scrollToEnd();
    button.disabled = true;

    // The free server sleeps when idle; tell people why the first answer is slow.
    const slow = setTimeout(() => {
      pending.lastChild.textContent = 'Waking the demo server. Free hosting sleeps when idle, so this can take up to a minute…';
    }, 4000);

    const id = `answer-${++answerCounter}`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 90000);
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message || `Something went wrong (${res.status}). Please try again.`);

      const box = el('div', data.status === 'answered' ? 'a' : 'a unknown');
      box.id = id;
      box.append(renderAnswerText(data.answer, id));
      if (data.citations.length) box.append(renderSources(data.citations, id));
      box.append(el('div', 'meta tabular', `Answered in ${(data.timings.total_ms / 1000).toFixed(1)} s`));
      pending.replaceWith(box);
    } catch (err) {
      const message =
        err.name === 'AbortError'
          ? 'The server took too long to respond. Please try again.'
          : err instanceof TypeError
            ? "Couldn't reach the server. Check your connection and try again."
            : err.message;
      const box = el('div', 'a error');
      box.setAttribute('role', 'alert');
      box.append(el('p', '', message));
      pending.replaceWith(box);
    } finally {
      clearTimeout(slow);
      button.disabled = false;
      input.focus();
      scrollToEnd();
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const question = input.value.trim();
    if (question.length < 3 || button.disabled) return;
    input.value = '';
    count.textContent = '0 / 500';
    ask(question);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  input.addEventListener('input', () => {
    count.textContent = `${input.value.length} / 500`;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  });

  fetch('/api/info')
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((info) => {
      corpus.textContent = `Answers from ${info.documents} official eThekwini by-laws (${info.pages.toLocaleString('en-ZA')} pages), with sources.`;
      for (const q of info.examples) {
        const chip = el('button', 'chip', q);
        chip.type = 'button';
        chip.addEventListener('click', () => ask(q));
        examples.append(chip);
      }
    })
    .catch(() => {
      examples.append(el('p', '', 'Example questions could not be loaded. You can still type your own.'));
    });
})();
