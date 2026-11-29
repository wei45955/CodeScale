(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const i18n = window.__CODESCALE_I18N__ || { locale: 'en', messages: {} };
  const strings = i18n.messages;
  const intlLocale = i18n.locale === 'zh-cn' ? 'zh-CN' : 'en';
  const numberFormat = new Intl.NumberFormat(intlLocale);

  const PRESETS = [
    {
      id: 'go-test',
      labelKey: 'presetGoTest',
      desc: '*_test.go',
      patterns: ['*_test.go'],
    },
    {
      id: 'js-test',
      labelKey: 'presetJsTest',
      desc: '*.test.* / *.spec.*',
      patterns: [
        '*.test.js',
        '*.test.jsx',
        '*.test.ts',
        '*.test.tsx',
        '*.test.mjs',
        '*.test.cjs',
        '*.spec.js',
        '*.spec.jsx',
        '*.spec.ts',
        '*.spec.tsx',
      ],
    },
    {
      id: 'generated',
      labelKey: 'presetGenerated',
      desc: '*.pb.go / *.gen.go',
      patterns: ['*.pb.go', '*_generated.go', '*.gen.go', '*.g.dart', '*.designer.cs'],
    },
    {
      id: 'minified',
      labelKey: 'presetMinified',
      desc: '*.min.js / *.map',
      patterns: ['*.min.js', '*.min.css', '*.map'],
    },
    {
      id: 'vendor',
      labelKey: 'presetVendor',
      desc: 'vendor / node_modules / dist',
      patterns: ['vendor/**', 'node_modules/**', 'dist/**', 'build/**', 'out/**', 'target/**'],
    },
    {
      id: 'lock',
      labelKey: 'presetLock',
      desc: 'go.sum / package-lock.json',
      patterns: [
        '*.lock',
        'package-lock.json',
        'pnpm-lock.yaml',
        'yarn.lock',
        'go.sum',
        'Cargo.lock',
        'composer.lock',
        'Gemfile.lock',
      ],
    },
  ];

  const state = {
    dir: '',
    scannedDir: '',
    rows: [],
    checked: new Set(),
    knownExts: new Set(),
    presets: new Set(),
    mode: 'exclude',
    sortKey: 'code',
    sortDir: -1,
    search: '',
    scanning: false,
    hasResult: false,
  };

  const el = {
    dir: byId('dir'),
    pick: byId('pick'),
    scan: byId('scan'),
    gitignore: byId('respect-gitignore'),
    progress: byId('progress'),
    progressTitle: byId('progress-title'),
    progressDetail: byId('progress-detail'),
    progressBar: byId('progress-bar'),
    error: byId('error'),
    results: byId('results'),
    sumCode: byId('sum-code'),
    sumCodeNote: byId('sum-code-note'),
    sumFiles: byId('sum-files'),
    sumTotal: byId('sum-total'),
    sumComment: byId('sum-comment'),
    sumBlank: byId('sum-blank'),
    scanMeta: byId('scan-meta'),
    extSearch: byId('ext-search'),
    toggleAll: byId('toggle-all'),
    checkAll: byId('check-all'),
    body: byId('ext-body'),
    typesEmpty: byId('types-empty'),
    presets: byId('presets'),
    excludeEnabled: byId('exclude-enabled'),
    excludePatterns: byId('exclude-patterns'),
    includeEnabled: byId('include-enabled'),
    includePatterns: byId('include-patterns'),
    filterHint: byId('filter-hint'),
    resetFilters: byId('reset-filters'),
    exportCsv: byId('export-csv'),
    copySummary: byId('copy-summary'),
    toast: byId('toast'),
  };

  let filterTimer = 0;
  let toastTimer = 0;

  bindEvents();
  renderPresets();
  updateSortIndicators();
  updateRuleFields();
  vscode.postMessage({ type: 'ready' });

  function byId(id) {
    return document.getElementById(id);
  }

  function t(key, vars) {
    const template = strings[key] || key;
    return template.replace(/\{(\w+)\}/g, (match, name) =>
      vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
    );
  }

  function bindEvents() {
    el.pick.addEventListener('click', () => {
      vscode.postMessage({ type: 'pickDirectory', current: el.dir.value.trim() });
    });

    el.scan.addEventListener('click', () => startScan());

    el.dir.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        startScan();
      }
    });

    el.gitignore.addEventListener('change', () => {
      if (state.hasResult) {
        toast(t('settingsUpdated'));
      }
    });

    el.extSearch.addEventListener('input', () => {
      state.search = el.extSearch.value.trim().toLowerCase();
      renderTable();
    });

    el.checkAll.addEventListener('change', () => setAll(el.checkAll.checked));

    el.toggleAll.addEventListener('click', () => {
      const all = state.rows.length > 0 && state.rows.every((row) => state.checked.has(row.ext));
      setAll(!all);
    });

    el.body.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') {
        return;
      }
      const ext = target.dataset.ext || '';
      if (target.checked) {
        state.checked.add(ext);
      } else {
        state.checked.delete(ext);
      }
      const row = target.closest('tr');
      if (row) {
        row.classList.toggle('row-off', !target.checked);
      }
      renderSummary();
      updateToggleAll();
    });

    document.querySelectorAll('th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (!key) {
          return;
        }
        if (state.sortKey === key) {
          state.sortDir *= -1;
        } else {
          state.sortKey = key;
          state.sortDir = key === 'ext' ? 1 : -1;
        }
        updateSortIndicators();
        renderTable();
      });
    });

    el.excludeEnabled.addEventListener('change', onRuleToggle);
    el.includeEnabled.addEventListener('change', onRuleToggle);
    el.excludePatterns.addEventListener('input', scheduleFilter);
    el.includePatterns.addEventListener('input', scheduleFilter);

    el.resetFilters.addEventListener('click', () => {
      resetFilters();
      if (state.hasResult) {
        scheduleFilter();
      }
    });

    el.exportCsv.addEventListener('click', () => {
      if (!state.hasResult) {
        return;
      }
      vscode.postMessage({
        type: 'export',
        filters: buildFilters(),
        excludedExts: [...state.knownExts].filter((ext) => !state.checked.has(ext)),
      });
    });

    el.copySummary.addEventListener('click', () => {
      if (!state.hasResult) {
        return;
      }
      vscode.postMessage({
        type: 'copySummary',
        filters: buildFilters(),
        excludedExts: [...state.knownExts].filter((ext) => !state.checked.has(ext)),
      });
    });

    window.addEventListener('message', (event) => {
      const message = event.data || {};
      switch (message.type) {
        case 'init':
          if (typeof message.dir === 'string' && message.dir) {
            el.dir.value = message.dir;
            state.dir = message.dir;
            startScan();
          }
          break;
        case 'setDir':
          if (typeof message.dir === 'string' && message.dir) {
            el.dir.value = message.dir;
            state.dir = message.dir;
            if (message.autoScan) {
              startScan();
            }
          }
          break;
        case 'directoryPicked':
          if (typeof message.dir === 'string' && message.dir) {
            el.dir.value = message.dir;
            state.dir = message.dir;
            startScan();
          }
          break;
        case 'progress':
          showProgress(message.done, message.total);
          break;
        case 'scanDone':
          onScanDone(message.payload);
          break;
        case 'filterDone':
          onFilterDone(message.payload);
          break;
        case 'error':
          onError(message.message);
          break;
        case 'toast':
          toast(message.message);
          break;
        default:
          break;
      }
    });
  }

  function startScan() {
    const dir = el.dir.value.trim();
    if (!dir) {
      toast(t('selectFolderFirst'));
      el.dir.focus();
      return;
    }

    if (dir !== state.scannedDir) {
      resetFilters();
    }

    state.dir = dir;
    state.scanning = true;
    state.hasResult = false;
    state.rows = [];
    state.checked.clear();
    state.knownExts.clear();
    state.search = '';

    el.extSearch.value = '';
    el.results.classList.add('hidden');
    el.error.classList.add('hidden');
    el.progress.classList.remove('hidden');
    el.progressBar.style.width = '0%';
    el.progressTitle.textContent = t('readingDirectory');
    el.progressDetail.textContent = '';
    el.filterHint.textContent = '';
    setBusy(true);

    vscode.postMessage({
      type: 'scan',
      dir,
      respectGitignore: el.gitignore.checked,
    });
  }

  function setBusy(busy) {
    state.scanning = busy;
    el.scan.disabled = busy;
    el.pick.disabled = busy;
    el.scan.textContent = busy ? t('scanning') : state.hasResult ? t('rescan') : t('startScan');
  }

  function onScanDone(payload) {
    if (!payload) {
      return;
    }

    state.scanning = false;
    state.hasResult = true;
    state.scannedDir = payload.root;
    state.dir = payload.root;
    state.rows = Array.isArray(payload.rows) ? payload.rows : [];
    state.knownExts = new Set(state.rows.map((row) => row.ext));
    state.checked = new Set(state.knownExts);
    state.search = '';

    el.extSearch.value = '';
    el.dir.value = payload.root;
    el.progress.classList.add('hidden');
    el.error.classList.add('hidden');
    el.results.classList.remove('hidden');
    setBusy(false);

    renderAll();

    const meta = [
      t('scanMetaFiles', { count: fmt(payload.scannedFiles) }),
      t('scanMetaElapsed', { time: fmtMs(payload.elapsedMs) }),
    ];
    if (payload.skippedBinary) {
      meta.push(t('scanMetaBinary', { count: fmt(payload.skippedBinary) }));
    }
    if (payload.skippedLarge) {
      meta.push(t('scanMetaLarge', { count: fmt(payload.skippedLarge) }));
    }
    if (payload.skippedSymlinks) {
      meta.push(t('scanMetaSymlinks', { count: fmt(payload.skippedSymlinks) }));
    }
    if (payload.errors) {
      meta.push(t('scanMetaErrors', { count: fmt(payload.errors) }));
    }
    el.scanMeta.textContent = `${payload.root} · ${meta.join(' · ')}`;

    const hasCustomRules =
      (el.excludeEnabled.checked && el.excludePatterns.value.trim()) ||
      (el.includeEnabled.checked && el.includePatterns.value.trim());
    if (state.presets.size > 0 || hasCustomRules) {
      scheduleFilter();
    }
  }

  function onFilterDone(payload) {
    if (!payload) {
      return;
    }

    state.rows = Array.isArray(payload.rows) ? payload.rows : [];
    for (const row of state.rows) {
      if (!state.knownExts.has(row.ext)) {
        state.knownExts.add(row.ext);
        state.checked.add(row.ext);
      }
    }

    if (payload.matchedFiles === 0) {
      const filters = buildFilters();
      const includeEmpty =
        filters.mode === 'include'
          ? filters.patterns.length === 0
          : filters.mode === 'both' && filters.includePatterns.length === 0;
      el.filterHint.textContent = includeEmpty
        ? t('filterHintNoRules')
        : t('filterHintNoMatches');
    } else {
      el.filterHint.textContent = t('filterHintCurrent', { count: fmt(payload.matchedFiles) });
    }

    renderAll();
  }

  function onError(message) {
    state.scanning = false;
    setBusy(false);
    el.progress.classList.add('hidden');
    el.error.textContent = message || t('errorUnknown');
    el.error.classList.remove('hidden');
    el.filterHint.textContent = '';
    if (!state.hasResult) {
      el.results.classList.add('hidden');
    }
    toast(t('operationFailed'));
  }

  function showProgress(done, total) {
    if (!total) {
      el.progressTitle.textContent = t('readingDirectory');
      el.progressDetail.textContent = '';
      el.progressBar.style.width = '0%';
      return;
    }
    el.progressTitle.textContent = t('scanningFiles', { count: fmt(total) });
    el.progressDetail.textContent = `${fmt(done)} / ${fmt(total)}`;
    el.progressBar.style.width = `${Math.min(100, (done / total) * 100)}%`;
  }

  function renderAll() {
    renderPresets();
    renderSummary();
    renderTable();
    updateToggleAll();
  }

  function renderPresets() {
    el.presets.textContent = '';
    for (const preset of PRESETS) {
      const active = state.presets.has(preset.id);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chip${active ? ' active' : ''}`;
      button.setAttribute('aria-pressed', String(active));

      const label = document.createElement('span');
      label.className = 'chip-label';
      label.textContent = t(preset.labelKey);

      const desc = document.createElement('span');
      desc.className = 'chip-desc';
      desc.textContent = preset.desc;

      button.append(label, desc);
      button.addEventListener('click', () => {
        if (state.presets.has(preset.id)) {
          state.presets.delete(preset.id);
        } else {
          state.presets.add(preset.id);
        }
        renderPresets();
        scheduleFilter();
      });
      el.presets.appendChild(button);
    }
  }

  function renderSummary() {
    const rows = selectedRows();
    const totals = sumRows(rows);

    el.sumCode.textContent = fmt(totals.code);
    el.sumFiles.textContent = fmt(totals.files);
    el.sumTotal.textContent = fmt(totals.total);
    el.sumComment.textContent = fmt(totals.comment);
    el.sumBlank.textContent = fmt(totals.blank);
    el.sumCodeNote.textContent =
      totals.total > 0
        ? t('summaryCodeNoteShare', { percent: pct(totals.code, totals.total) })
        : t('summaryCodeNoteEmpty');
  }

  function renderTable() {
    const query = state.search;
    const visible = state.rows
      .filter(
        (row) =>
          !query ||
          row.ext.toLowerCase().includes(query) ||
          row.language.toLowerCase().includes(query),
      )
      .slice()
      .sort(compareRows);

    const filteredTotalCode = state.rows.reduce((sum, row) => sum + row.code, 0);
    el.body.textContent = '';

    for (const row of visible) {
      const tr = document.createElement('tr');
      const checked = state.checked.has(row.ext);
      if (!checked) {
        tr.className = 'row-off';
      }

      const checkCell = document.createElement('td');
      checkCell.className = 'col-check';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = checked;
      checkbox.dataset.ext = row.ext;
      checkbox.setAttribute('aria-label', t('typeRowAria', { ext: displayExt(row.ext) }));
      checkCell.appendChild(checkbox);

      const typeCell = document.createElement('td');
      const type = document.createElement('span');
      type.className = 'type-cell';
      const ext = document.createElement('span');
      ext.className = 'ext';
      ext.textContent = displayExt(row.ext);
      type.appendChild(ext);
      if (row.ext) {
        const language = document.createElement('span');
        language.className = 'lang';
        language.textContent = row.language;
        type.appendChild(language);
      }
      typeCell.appendChild(type);

      const filesCell = numberCell(fmt(row.files));
      const codeCell = numberCell(fmt(row.code));
      codeCell.title = t('commentBlankTitle', {
        comments: fmt(row.comment),
        blanks: fmt(row.blank),
      });
      const totalCell = numberCell(fmt(row.total));

      const shareCell = document.createElement('td');
      shareCell.className = 'num share-cell';
      shareCell.title = t('shareTitle');
      const share = document.createElement('span');
      share.className = 'share';
      const track = document.createElement('span');
      track.className = 'share-track';
      const bar = document.createElement('span');
      bar.className = 'share-bar';
      bar.style.width = `${filteredTotalCode > 0 ? (row.code / filteredTotalCode) * 100 : 0}%`;
      track.appendChild(bar);
      const shareText = document.createElement('span');
      shareText.className = 'share-text';
      shareText.textContent = pct(row.code, filteredTotalCode);
      share.append(track, shareText);
      shareCell.appendChild(share);

      tr.append(checkCell, typeCell, filesCell, codeCell, totalCell, shareCell);
      el.body.appendChild(tr);
    }

    const empty = visible.length === 0;
    el.typesEmpty.classList.toggle('hidden', !empty);
    if (empty) {
      el.typesEmpty.textContent =
        state.rows.length === 0 ? t('emptyNoMatchFilter') : t('emptyNoSearch');
    }
  }

  function setAll(checked) {
    if (checked) {
      for (const ext of state.knownExts) {
        state.checked.add(ext);
      }
    } else {
      state.checked.clear();
    }
    renderTable();
    renderSummary();
    updateToggleAll();
  }

  function updateToggleAll() {
    const rows = state.rows;
    const all = rows.length > 0 && rows.every((row) => state.checked.has(row.ext));
    const some = rows.some((row) => state.checked.has(row.ext));
    el.checkAll.checked = all;
    el.checkAll.indeterminate = !all && some;
    el.toggleAll.textContent = all ? t('selectNone') : t('selectAll');
  }

  function updateSortIndicators() {
    document.querySelectorAll('th.sortable').forEach((th) => {
      const active = th.dataset.sort === state.sortKey;
      th.dataset.active = String(active);
      th.dataset.dir = state.sortDir === 1 ? 'asc' : 'desc';
    });
  }

  function compareRows(a, b) {
    const key = state.sortKey;
    let result;
    if (key === 'ext') {
      result = a.ext.localeCompare(b.ext);
    } else {
      result = (a[key] || 0) - (b[key] || 0);
    }
    return result * state.sortDir || a.ext.localeCompare(b.ext);
  }

  function selectedRows() {
    return state.rows.filter((row) => state.checked.has(row.ext));
  }

  function sumRows(rows) {
    return rows.reduce(
      (acc, row) => {
        acc.files += row.files;
        acc.code += row.code;
        acc.total += row.total;
        acc.comment += row.comment;
        acc.blank += row.blank;
        return acc;
      },
      { files: 0, code: 0, total: 0, comment: 0, blank: 0 },
    );
  }

  function onRuleToggle() {
    state.mode = currentMode();
    updateRuleFields();
    if (state.hasResult) {
      scheduleFilter();
    }
  }

  function currentMode() {
    if (el.excludeEnabled.checked && el.includeEnabled.checked) {
      return 'both';
    }
    if (el.includeEnabled.checked) {
      return 'include';
    }
    return 'exclude';
  }

  function updateRuleFields() {
    el.excludePatterns.disabled = !el.excludeEnabled.checked;
    el.includePatterns.disabled = !el.includeEnabled.checked;
  }

  function splitPatterns(value) {
    return value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function buildFilters() {
    const presetPatterns = [];
    for (const preset of PRESETS) {
      if (state.presets.has(preset.id)) {
        presetPatterns.push(...preset.patterns);
      }
    }
    const mode = currentMode();
    const excludePatterns = el.excludeEnabled.checked
      ? splitPatterns(el.excludePatterns.value)
      : [];
    const includePatterns = el.includeEnabled.checked
      ? splitPatterns(el.includePatterns.value)
      : [];
    return {
      mode,
      patterns: mode === 'include' ? includePatterns : excludePatterns,
      includePatterns,
      presetPatterns,
    };
  }

  function scheduleFilter() {
    clearTimeout(filterTimer);
    filterTimer = window.setTimeout(() => {
      if (!state.hasResult) {
        return;
      }
      el.filterHint.textContent = t('applyingFilters');
      vscode.postMessage({ type: 'filter', filters: buildFilters() });
    }, 220);
  }

  function resetFilters() {
    state.presets.clear();
    state.mode = 'exclude';
    el.excludeEnabled.checked = true;
    el.includeEnabled.checked = false;
    el.excludePatterns.value = '';
    el.includePatterns.value = '';
    updateRuleFields();
    el.filterHint.textContent = '';
    renderPresets();
  }

  function numberCell(text) {
    const td = document.createElement('td');
    td.className = 'num';
    td.textContent = text;
    return td;
  }

  function displayExt(ext) {
    return ext || t('noExtension');
  }

  function fmt(value) {
    return numberFormat.format(Number(value) || 0);
  }

  function pct(part, whole) {
    if (!whole) {
      return '0%';
    }
    const value = (part / whole) * 100;
    if (value > 0 && value < 0.1) {
      return '<0.1%';
    }
    return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)}%`;
  }

  function fmtMs(ms) {
    const value = Number(ms) || 0;
    return value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`;
  }

  function toast(message) {
    if (!message) {
      return;
    }
    el.toast.textContent = message;
    el.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      el.toast.classList.add('hidden');
    }, 2400);
  }
})();
