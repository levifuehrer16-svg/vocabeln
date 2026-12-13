/**
 * word-upgrade.js — Aktive Wort-Aufwertung B1 → C1 (Baustein 4, rein additiv).
 *
 * Erkennt im eingefügten Text typische „Schulenglisch“-Wörter (good, bad, say,
 * think, important, …) und schlägt deterministisch C1-„Abitur-Upgrades“ vor.
 * Bestätigte Upgrades werden über den übergebenen `addVocabCard`-Callback als
 * neue Karte ins FSRS-Deck (state.customWords) geschoben.
 *
 * Kein DOM/Netzwerk im Kernmodul; UI nur über native document.createElement-Hilfen.
 */

export const WORD_UPGRADE_LEVEL = 'C1';

/**
 * Deterministische B1 → C1-Aufwertungsliste.
 * `from` = einfaches Basiswort/-phrase, `to` = C1-Upgrade, `meaning` = deutsche
 * Bedeutung, `pos` = Wortart.
 */
export const B1_TO_C1_UPGRADES = [
  { from: 'very important', to: 'crucial', meaning: 'entscheidend, von zentraler Bedeutung', pos: 'Adjektiv' },
  { from: 'many people think', to: 'it is widely argued that', meaning: 'es wird vielfach argumentiert, dass', pos: 'Phrase' },
  { from: 'a lot of', to: 'a substantial amount of', meaning: 'eine beträchtliche Menge an', pos: 'Phrase' },
  { from: 'good', to: 'beneficial', meaning: 'förderlich, vorteilhaft', pos: 'Adjektiv' },
  { from: 'bad', to: 'detrimental', meaning: 'abträglich, schädlich', pos: 'Adjektiv' },
  { from: 'important', to: 'paramount', meaning: 'von größter Bedeutung', pos: 'Adjektiv' },
  { from: 'big', to: 'substantial', meaning: 'erheblich, beträchtlich', pos: 'Adjektiv' },
  { from: 'say', to: 'assert', meaning: 'behaupten, geltend machen', pos: 'Verb' },
  { from: 'think', to: 'contend', meaning: 'argumentieren, die Ansicht vertreten', pos: 'Verb' },
  { from: 'get', to: 'obtain', meaning: 'erlangen, erhalten', pos: 'Verb' },
  { from: 'help', to: 'facilitate', meaning: 'erleichtern, ermöglichen', pos: 'Verb' },
  { from: 'show', to: 'demonstrate', meaning: 'aufzeigen, belegen', pos: 'Verb' },
  { from: 'very', to: 'exceedingly', meaning: 'außerordentlich, überaus', pos: 'Adverb' },
  { from: 'problem', to: 'predicament', meaning: 'missliche Lage, Dilemma', pos: 'Nomen' },
];

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Findet C1-Upgrades im Text. Phrasen werden zuerst erkannt; Einzelwörter, die
 * bereits Teil einer erkannten Phrase sind, werden übersprungen (keine Doppeltreffer).
 */
export function analyzeTextForUpgrades(text) {
  const src = String(text || '');
  if (!src.trim()) return [];

  const results = [];
  const consumed = [];
  const phraseEntries = B1_TO_C1_UPGRADES.filter((e) => /\s/.test(e.from));
  const wordEntries = B1_TO_C1_UPGRADES.filter((e) => !/\s/.test(e.from));

  for (const e of phraseEntries) {
    const re = new RegExp(`\\b${escapeRegExp(e.from)}\\b`, 'gi');
    let m;
    while ((m = re.exec(src)) !== null) {
      results.push({ ...e });
      consumed.push([m.index, m.index + m[0].length]);
    }
  }

  for (const e of wordEntries) {
    const re = new RegExp(`\\b${escapeRegExp(e.from)}\\b`, 'gi');
    let m;
    while ((m = re.exec(src)) !== null) {
      const start = m.index;
      const end = m.index + m[0].length;
      const insidePhrase = consumed.some(([s, en]) => start >= s && end <= en);
      if (!insidePhrase) results.push({ ...e });
    }
  }

  const seen = new Set();
  return results.filter((r) => {
    const key = `${r.from}|${r.to}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function createWordUpgradeController({ addVocabCard, showToast }) {
  let stageEl = null;
  let suggestions = [];

  function runAnalysis() {
    const ta = stageEl?.querySelector('#wu-input');
    suggestions = analyzeTextForUpgrades(ta?.value || '');
    render();
  }

  function addOne(s) {
    try {
      addVocabCard?.({
        word: s.to,
        translation: s.meaning,
        level: WORD_UPGRADE_LEVEL,
        pos: s.pos,
        example: `Abitur-Upgrade für „${s.from}“`,
      });
      suggestions = suggestions.filter((x) => x !== s);
      render();
    } catch {
      showToast?.('Konnte die Karte nicht speichern.');
    }
  }

  function render(targetEl) {
    if (targetEl) stageEl = targetEl;
    if (!stageEl) return;

    const card = document.createElement('section');
    card.className = 'card panel word-upgrade-card';
    card.setAttribute('aria-label', 'Wort-Aufwertung B1 → C1');

    const head = document.createElement('div');
    head.className = 'panel-header';
    const headLeft = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = 'Wort-Aufwertung (B1 → C1)';
    const sub = document.createElement('p');
    sub.className = 'muted';
    sub.textContent = 'Schulenglisch erkennen & gehobene Abitur-Formulierungen ins FSRS-Deck schieben';
    headLeft.appendChild(title);
    headLeft.appendChild(sub);
    head.appendChild(headLeft);
    card.appendChild(head);

    const body = document.createElement('div');
    body.className = 'word-upgrade-body';

    const ta = document.createElement('textarea');
    ta.id = 'wu-input';
    ta.className = 'wu-input';
    ta.placeholder = 'Füge hier deinen eigenen englischen Text ein (z. B. „Many people think that very important topics are…“)';
    body.appendChild(ta);

    const actions = document.createElement('div');
    actions.className = 'btn-row';
    const scanBtn = document.createElement('button');
    scanBtn.type = 'button';
    scanBtn.className = 'btn btn-primary';
    scanBtn.textContent = 'C1-Upgrades finden';
    scanBtn.addEventListener('click', runAnalysis);
    actions.appendChild(scanBtn);
    body.appendChild(actions);

    const list = document.createElement('div');
    list.className = 'wu-list';
    if (suggestions.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'Noch keine Vorschläge. Tippe Text ein und starte die Analyse.';
      list.appendChild(empty);
    } else {
      for (const s of suggestions) {
        const item = document.createElement('div');
        item.className = 'wu-item';

        const pair = document.createElement('div');
        pair.className = 'wu-pair';
        const fromEl = document.createElement('span');
        fromEl.className = 'wu-from';
        fromEl.textContent = s.from;
        const arrow = document.createElement('span');
        arrow.className = 'wu-arrow';
        arrow.textContent = '→';
        const toEl = document.createElement('span');
        toEl.className = 'wu-to';
        toEl.textContent = s.to;
        const meaning = document.createElement('span');
        meaning.className = 'wu-meaning';
        meaning.textContent = s.meaning;
        const toLine = document.createElement('span');
        toLine.className = 'wu-to-line';
        toLine.appendChild(toEl);
        toLine.appendChild(arrow);
        toLine.appendChild(document.createTextNode(' '));
        toLine.appendChild(meaning);
        pair.appendChild(fromEl);
        pair.appendChild(toLine);

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'btn btn-secondary btn-sm';
        addBtn.textContent = 'Ins FSRS-Deck';
        addBtn.addEventListener('click', () => addOne(s));

        item.appendChild(pair);
        item.appendChild(addBtn);
        list.appendChild(item);
      }
    }
    body.appendChild(list);

    card.appendChild(body);
    stageEl.replaceChildren(card);
  }

  return { render };
}

