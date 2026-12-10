/**
 * folder-tree.js — Rekursive, beliebig tiefe Akkordeon-Ordnerstruktur mit Auto-Collapse-Logik
 *
 * Architektur-Gesetz (Strikte Trennung Engine vs. Softcode):
 * - Reiner Programm-Kern OHNE hart einprogrammierte Ordner oder Vokabeln.
 * - Sämtliche Ordnerstrukturen kommen ausschließlich aus data/folders.json (+ Nutzer-Delta im localStorage).
 * - Beliebige Verschachtelungstiefe (5, 10, 15+ Ebenen) über parentId.
 * - Echtes Auto-Collapse-Akkordeon: Pro Ebene bleibt immer nur der aktuell aktive Pfad geöffnet;
 *   beim Öffnen eines Geschwister-Ordners klappen alle anderen Geschwister inklusive ihrer
 *   gesamten Unterbäume automatisch wieder ein.
 */

import { renderCrossMiniBadgeHtml, hydrateCrossTranslations } from './cross-translate.js';

export function getRootFolderId(folders) {
  if (!Array.isArray(folders) || folders.length === 0) return null;
  const root = folders.find((f) => !f.parentId) || folders[0];
  return root?.id || null;
}

export function getFolderById(folders, folderId) {
  return (folders || []).find((f) => f.id === folderId) || null;
}

export function getChildFolders(folders, parentId) {
  return (folders || []).filter((f) => (f.parentId || null) === (parentId || null));
}

/**
 * Liefert den kompletten Pfad von Root bis folderId.
 */
export function getAncestorIds(folders, folderId) {
  const path = [];
  const visited = new Set();
  let cur = getFolderById(folders, folderId);
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    path.unshift(cur.id);
    cur = cur.parentId ? getFolderById(folders, cur.parentId) : null;
  }
  return path;
}

/**
 * Findet dynamisch den tiefsten Ordner im Baum (z. B. für die Tiefen-Demo ohne Hardcode).
 */
export function findDeepestFolderId(folders) {
  if (!Array.isArray(folders) || folders.length === 0) return null;
  let bestId = getRootFolderId(folders);
  let bestDepth = 0;
  for (const f of folders) {
    const depth = getAncestorIds(folders, f.id).length;
    if (depth > bestDepth) {
      bestDepth = depth;
      bestId = f.id;
    }
  }
  return bestId;
}

export function getBreadcrumbTrail(folders, folderId) {
  return getAncestorIds(folders, folderId)
    .map((id) => getFolderById(folders, id))
    .filter(Boolean);
}

export function getFolderPathLabel(folders, folderId) {
  const trail = getBreadcrumbTrail(folders, folderId);
  return trail.map((f) => f.name).join(' › ') || getFolderById(folders, getRootFolderId(folders))?.name || 'Root';
}

/**
 * Sammelt rekursiv folderId plus alle darunter liegenden Unterordner-IDs.
 */
export function getDescendantIds(folders, folderId) {
  const result = new Set();
  if (!folderId) return result;
  const stack = [folderId];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (result.has(cur)) continue;
    result.add(cur);
    for (const child of folders || []) {
      if (child.parentId === cur) stack.push(child.id);
    }
  }
  return result;
}

/**
 * Baut eine geordnete flache Liste aller Ordner inkl. Tiefe für Auswahlmenüs (<select>).
 */
export function buildFolderOptions(folders) {
  const out = [];
  const walk = (parentId, depth, trailNames) => {
    const children = getChildFolders(folders, parentId);
    for (const f of children) {
      const nextTrail = [...trailNames, f.name];
      out.push({
        id: f.id,
        name: f.name,
        icon: f.icon || '',
        depth,
        indentLabel: `${'— '.repeat(depth)}${f.name}`,
        pathLabel: nextTrail.join(' › '),
      });
      walk(f.id, depth + 1, nextTrail);
    }
  };
  walk(null, 0, []);
  return out;
}

/**
 * 100% datengetriebene Ordner-Zuordnung anhand der Metadaten aus data/folders.json
 * (matchLevel, matchPos, matchKeywords, isLevelDefault) — komplett ohne hartcodierte Ordner-IDs!
 */
export function inferDefaultFolderId(vocab, folders) {
  if (!Array.isArray(folders) || folders.length === 0) return null;
  const blob = `${vocab.word || ''} ${vocab.translation || ''} ${vocab.example || ''} ${
    vocab.pos || ''
  }`.toLowerCase();
  const lvl = vocab.level || 'B1';
  const sameLvl = folders.filter((f) => f.matchLevel === lvl);
  const candidates = sameLvl.length > 0 ? sameLvl : folders;

  let bestId = null;
  let bestScore = 0;

  for (const f of candidates) {
    if (!Array.isArray(f.matchKeywords) || f.matchKeywords.length === 0) continue;
    if (f.matchPos && f.matchPos !== vocab.pos) continue;
    let hits = 0;
    for (const kw of f.matchKeywords) {
      if (kw && blob.includes(String(kw).toLowerCase())) hits++;
    }
    if (hits > 0) {
      const depth = getAncestorIds(folders, f.id).length;
      const score = hits * 10 + depth * 3 + (f.matchPos === vocab.pos ? 15 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestId = f.id;
      }
    }
  }

  if (bestId) return bestId;
  const levelDefault = sameLvl.find((f) => f.isLevelDefault);
  if (levelDefault) return levelDefault.id;
  if (sameLvl[0]) return sameLvl[0].id;
  return getRootFolderId(folders);
}

export function resolveWordFolderId(vocab, folders) {
  if (vocab.folderId && (folders || []).some((f) => f.id === vocab.folderId)) {
    return vocab.folderId;
  }
  return inferDefaultFolderId(vocab, folders);
}

/**
 * Prüft vor dem Verschieben eines Ordners, ob targetParentId ein Nachfahre von folderId wäre (Zyklusschutz).
 */
export function canMoveFolder(folders, folderId, targetParentId) {
  const rootId = getRootFolderId(folders);
  if (!folderId || folderId === rootId) return false;
  if (folderId === targetParentId) return false;
  const descendants = getDescendantIds(folders, folderId);
  return !descendants.has(targetParentId);
}

/**
 * Erzeugt die komplette Ordner-Statistik (eigene + rekursive Vokabel- & Mastered-Zähler).
 */
export function computeFolderStats(folders, vocabList, progress) {
  const directCount = new Map();
  const directMastered = new Map();
  for (const f of folders) {
    directCount.set(f.id, 0);
    directMastered.set(f.id, 0);
  }
  for (const w of vocabList) {
    const fid = resolveWordFolderId(w, folders);
    directCount.set(fid, (directCount.get(fid) || 0) + 1);
    if (progress[w.id]?.status === 'mastered') {
      directMastered.set(fid, (directMastered.get(fid) || 0) + 1);
    }
  }

  const totalCount = new Map();
  const totalMastered = new Map();

  const aggregate = (fid) => {
    if (totalCount.has(fid)) return { t: totalCount.get(fid), m: totalMastered.get(fid) };
    let t = directCount.get(fid) || 0;
    let m = directMastered.get(fid) || 0;
    for (const child of getChildFolders(folders, fid)) {
      const sub = aggregate(child.id);
      t += sub.t;
      m += sub.m;
    }
    totalCount.set(fid, t);
    totalMastered.set(fid, m);
    return { t, m };
  };

  for (const f of folders) aggregate(f.id);

  return {
    directCount,
    directMastered,
    totalCount,
    totalMastered,
  };
}

/**
 * Rendert das unendlich tiefe Auto-Collapse-Akkordeon rekursiv.
 *
 * Auto-Collapse-Regel:
 * `openSet` enthält strikt den aktuellen aktiven Pfad (`getAncestorIds(folders, activeFolderId)`).
 * Sobald ein anderer Ordner auf derselben Ebene geöffnet wird, ändert sich `activeFolderId` →
 * alle Geschwister-Ordner + ihre kompletten Unterbäume fallen sofort aus `openSet` heraus
 * und klappen über CSS-Transition (`grid-template-rows: 0fr`) geschmeidig ein!
 */
export function renderRecursiveFolderTree({
  container,
  folders,
  activeFolderId,
  vocabList,
  progress,
  searchQuery = '',
  callbacks,
}) {
  if (!container) return;

  const rootId = getRootFolderId(folders);
  const openSet = new Set(getAncestorIds(folders, activeFolderId || rootId));
  const stats = computeFolderStats(folders, vocabList, progress);
  const q = searchQuery.trim().toLowerCase();

  // Mappe Vokabeln nach Ordner
  const wordsByFolder = new Map();
  for (const w of vocabList) {
    if (q) {
      const hay = `${w.word} ${w.translation} ${w.example || ''} ${w.mnemonic || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const fid = resolveWordFolderId(w, folders);
    if (!wordsByFolder.has(fid)) wordsByFolder.set(fid, []);
    wordsByFolder.get(fid).push(w);
  }

  const FT_SVG = {
    folder: '<svg class="lg-svg sm" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    chevDown: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>',
    chevRight: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>',
    audio: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
    more: '<svg class="lg-svg sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>',
    back: '<svg class="lg-svg sm" viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>',
  };

  const fmtNum = (n) => Number(n || 0).toLocaleString('de-DE');

  const renderNode = (folder, visualDepth) => {
    const isOpen = openSet.has(folder.id);
    const isActive = folder.id === activeFolderId;
    const children = getChildFolders(folders, folder.id);
    const total = stats.totalCount.get(folder.id) || 0;
    const mastered = stats.totalMastered.get(folder.id) || 0;
    const directWords = wordsByFolder.get(folder.id) || [];
    const pct = total ? Math.round((mastered / total) * 100) : 0;
    const hasSubfolders = children.length > 0;

    let innerBodyHtml = '';
    if (isOpen) {
      // Strictly cap visual indentation to 2 levels (0 and 1); deeper folders render via drilldown!
      const childHtml = visualDepth < 1 ? children.map((c) => renderNode(c, visualDepth + 1)).join('') : '';
      const deeperHint =
        visualDepth >= 1 && hasSubfolders
          ? `<div class="ft-word-list">${children
              .map((c) => {
                const cTot = stats.totalCount.get(c.id) || 0;
                const cMas = stats.totalMastered.get(c.id) || 0;
                return `<div class="ft-row" data-drop-folder="${escapeHtml(c.id)}">
                  <button type="button" class="ft-toggle-btn" data-select-drill="${escapeHtml(c.id)}">
                    <span class="ft-chevron" aria-hidden="true">${FT_SVG.chevRight}</span>
                    <span class="ft-icon" aria-hidden="true">${FT_SVG.folder}</span>
                    <span class="ft-name">${escapeHtml(c.name)}</span>
                    <span class="ft-progress-col">
                      <span class="ft-count-pill">${fmtNum(cMas)} / ${fmtNum(cTot)}</span>
                    </span>
                  </button>
                </div>`;
              })
              .join('')}</div>`
          : '';

      const previewWords = directWords.slice(0, 30);
      const hiddenMore = directWords.length - previewWords.length;

      const wordsHtml =
        previewWords.length > 0
          ? `<div class="ft-word-list">
               ${previewWords
                 .map((w) => {
                   const st = progress[w.id]?.status || 'new';
                   const stLabel =
                     st === 'mastered' ? 'Gekonnt' : st === 'learning' ? 'Am Lernen' : 'Neu';
                   return `
                     <div class="ft-word-row" draggable="true" data-drag-word="${escapeHtml(w.id)}">
                       <div class="ft-word-main">
                         <span class="ft-drag-grip" title="In einen anderen Ordner ziehen">⋮⋮</span>
                         <span class="badge-level ${escapeHtml(w.level)}">${escapeHtml(w.level)}</span>
                         <strong>${escapeHtml(w.word)}</strong>
                         <span class="muted">— ${escapeHtml(w.translation)}</span>
                         ${renderCrossMiniBadgeHtml(w.word, w.language || 'en', { compact: true })}
                         <span class="status-pill ${st}">${stLabel}</span>
                       </div>
                       <div class="btn-row">
                         <button type="button" class="btn btn-secondary btn-sm ft-speak-btn" data-word="${escapeHtml(
                           w.word
                         )}" data-lang="${escapeHtml(w.language || 'en')}" title="Vorlesen">${FT_SVG.audio}</button>
                         <button type="button" class="btn btn-secondary btn-sm ft-edit-word-btn" data-id="${escapeHtml(
                           w.id
                         )}" title="Bearbeiten">Bearbeiten</button>
                       </div>
                     </div>
                   `;
                 })
                 .join('')}
               ${
                 hiddenMore > 0
                   ? `<div class="ft-more-hint muted">… und ${fmtNum(hiddenMore)} weitere Vokabeln in diesem Ordner.</div>`
                   : ''
               }
             </div>`
          : children.length === 0
            ? `<div class="ft-empty-hint muted">Noch keine Vokabeln direkt in diesem Ordner — füge über das Menü (⋯) ein Wort hinzu.</div>`
            : '';

      innerBodyHtml = `${childHtml}${deeperHint}${wordsHtml}`;
    }

    return `
      <div class="ft-node ${isOpen ? 'is-open' : ''} ${isActive ? 'is-active' : ''}" data-folder-id="${escapeHtml(
      folder.id
    )}" data-depth="${visualDepth}">
        <div class="ft-row" data-drop-folder="${escapeHtml(folder.id)}">
          <button type="button" class="ft-toggle-btn" data-toggle-folder="${escapeHtml(
            folder.id
          )}" aria-expanded="${isOpen ? 'true' : 'false'}">
            <span class="ft-chevron" aria-hidden="true">${isOpen ? FT_SVG.chevDown : FT_SVG.chevRight}</span>
            <span class="ft-icon" aria-hidden="true">${FT_SVG.folder}</span>
            <span class="ft-name">${escapeHtml(folder.name)}</span>
            <span class="ft-progress-col">
              <span class="ft-count-pill" title="${fmtNum(mastered)} von ${fmtNum(total)} gekonnt (${pct}%)">${fmtNum(mastered)} / ${fmtNum(total)}</span>
              <span class="ft-mini-bar" aria-hidden="true"><span class="ft-mini-bar-fill" style="width:${pct}%"></span></span>
            </span>
          </button>

          <div class="ft-actions-compact">
            <button type="button" class="ft-learn-btn ft-act-daily" data-folder="${escapeHtml(
              folder.id
            )}" title="Lernen für diesen Ordner starten">Lernen starten</button>
            <button type="button" class="ft-more-btn" data-more-folder="${escapeHtml(
              folder.id
            )}" aria-label="Weitere Ordner-Aktionen" aria-expanded="false">${FT_SVG.more}</button>
            <div class="ft-overflow-menu hidden" data-menu-folder="${escapeHtml(folder.id)}">
              <button type="button" class="ft-menu-item ft-act-triage" data-folder="${escapeHtml(folder.id)}">Sortieren starten</button>
              <button type="button" class="ft-menu-item ft-act-addsub" data-folder="${escapeHtml(folder.id)}">+ Unterordner</button>
              <button type="button" class="ft-menu-item ft-act-addword" data-folder="${escapeHtml(folder.id)}">+ Neue Vokabel</button>
              <button type="button" class="ft-menu-item ft-act-export" data-folder="${escapeHtml(folder.id)}">Als JSON exportieren</button>
              ${
                folder.id !== rootId
                  ? `<button type="button" class="ft-menu-item ft-act-rename" data-folder="${escapeHtml(folder.id)}">Umbenennen</button>
                     <button type="button" class="ft-menu-item ft-act-move" data-folder="${escapeHtml(folder.id)}">Verschieben</button>
                     <button type="button" class="ft-menu-item danger ft-act-delete" data-folder="${escapeHtml(folder.id)}">Ordner löschen</button>`
                  : ''
              }
            </div>
          </div>
        </div>

        <div class="ft-children-wrap ${isOpen ? 'open' : ''}">
          <div class="ft-children-inner">
            ${innerBodyHtml}
          </div>
        </div>
      </div>
    `;
  };

  const roots = getChildFolders(folders, null);
  const trail = getBreadcrumbTrail(folders, activeFolderId || rootId);

  // Drilldown anchor when trail depth >= 3 so visual indentation NEVER exceeds 2 levels!
  let displayNodes = roots;
  if (trail.length >= 3) {
    const activeObj = trail[trail.length - 1];
    const activeHasChildren = getChildFolders(folders, activeObj.id).length > 0;
    const anchor = activeHasChildren ? activeObj : trail[trail.length - 2];
    displayNodes = [anchor];
  }

  const parentCrumb = trail.length >= 2 ? trail[trail.length - 2] : null;

  container.innerHTML = `
    <div class="ft-breadcrumbs" aria-label="Aktiver Ordnerpfad">
      ${
        parentCrumb
          ? `<button type="button" class="ft-crumb-btn" data-crumb-folder="${escapeHtml(parentCrumb.id)}" title="Eine Ebene hoch">${FT_SVG.back} Zurück</button><span class="ft-crumb-sep">·</span>`
          : ''
      }
      ${trail
        .map(
          (f, idx) =>
            `${idx > 0 ? '<span class="ft-crumb-sep">›</span>' : ''}
             <button type="button" class="ft-crumb-btn ${idx === trail.length - 1 ? 'current' : ''}" data-crumb-folder="${escapeHtml(
              f.id
            )}">${escapeHtml(f.name)}</button>`
        )
        .join('')}
    </div>
    <div class="ft-tree-root">
      ${displayNodes.map((r) => renderNode(r, 0)).join('')}
    </div>
  `;

  // Event-Bindings: Auto-Collapse-Akkordeon & Drilldown
  container.querySelectorAll('[data-toggle-folder]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onToggleFolder(btn.dataset.toggleFolder);
    });
  });

  container.querySelectorAll('[data-select-drill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onSelectFolder(btn.dataset.selectDrill);
    });
  });

  container.querySelectorAll('[data-crumb-folder]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onSelectFolder(btn.dataset.crumbFolder);
    });
  });

  // Overflow Menu Toggle (...)
  const closeAllMenus = () => {
    container.querySelectorAll('.ft-overflow-menu').forEach((m) => m.classList.add('hidden'));
    container.querySelectorAll('.ft-more-btn').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  };

  container.querySelectorAll('.ft-more-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const fid = btn.dataset.moreFolder;
      const menu = container.querySelector(`.ft-overflow-menu[data-menu-folder="${CSS.escape(fid)}"]`);
      const wasOpen = menu && !menu.classList.contains('hidden');
      closeAllMenus();
      if (menu && !wasOpen) {
        menu.classList.remove('hidden');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });

  if (typeof document !== 'undefined') {
    const onDocClick = (e) => {
      if (!e.target?.closest?.('.ft-actions-compact')) {
        closeAllMenus();
      }
    };
    document.removeEventListener('click', window.__ftMenuCloseHandler);
    window.__ftMenuCloseHandler = onDocClick;
    document.addEventListener('click', onDocClick);
  }

  container.querySelectorAll('.ft-act-daily').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onTrainFolderDaily(btn.dataset.folder);
    });
  });

  container.querySelectorAll('.ft-act-triage').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      callbacks.onTrainFolderTriage(btn.dataset.folder);
    });
  });

  container.querySelectorAll('.ft-act-addsub').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      callbacks.onCreateSubfolder(btn.dataset.folder);
    });
  });

  container.querySelectorAll('.ft-act-addword').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      callbacks.onCreateWordInFolder(btn.dataset.folder);
    });
  });

  container.querySelectorAll('.ft-act-export').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      if (callbacks.onExportFolder) callbacks.onExportFolder(btn.dataset.folder);
    });
  });

  container.querySelectorAll('.ft-act-rename').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      callbacks.onRenameFolder(btn.dataset.folder);
    });
  });

  container.querySelectorAll('.ft-act-move').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      callbacks.onMoveFolder(btn.dataset.folder);
    });
  });

  container.querySelectorAll('.ft-act-delete').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      callbacks.onDeleteFolder(btn.dataset.folder);
    });
  });

  container.querySelectorAll('.ft-speak-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onSpeakWord(btn.dataset.word, btn.dataset.lang);
    });
  });

  container.querySelectorAll('.ft-edit-word-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onEditWord(btn.dataset.id);
    });
  });

  // HTML5 Drag & Drop für Vokabeln → Ordner
  container.querySelectorAll('[data-drag-word]').forEach((row) => {
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', `word:${row.dataset.dragWord}`);
      row.classList.add('is-dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('is-dragging'));
  });

  container.querySelectorAll('[data-drop-folder]').forEach((dropZone) => {
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('is-drop-target');
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('is-drop-target');
    });
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('is-drop-target');
      const payload = e.dataTransfer.getData('text/plain') || '';
      if (payload.startsWith('word:')) {
        callbacks.onDropWordIntoFolder(payload.slice(5), dropZone.dataset.dropFolder);
      }
    });
  });

  hydrateCrossTranslations(container, { maxItems: 24 });
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
