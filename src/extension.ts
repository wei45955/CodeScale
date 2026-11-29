import * as path from 'path';
import * as vscode from 'vscode';
import {
  aggregate,
  filterFiles,
  FilterOptions,
  StatRow,
  scanDirectory,
  ScanResult,
  totalOf,
  Totals,
} from './counter';
import {
  getIntlLocale,
  getMessages,
  MessageKey,
  resolveLocale,
  translate,
} from './i18n';

const VIEW_TYPE = 'codeScale.panel';
const locale = resolveLocale(vscode.env.language);
const messages = getMessages(locale);

type Vars = Record<string, string | number>;

function t(key: MessageKey, vars: Vars = {}): string {
  return translate(messages, key, vars);
}

interface WebviewMessage {
  type?: string;
  dir?: string;
  current?: string;
  respectGitignore?: boolean;
  filters?: unknown;
  excludedExts?: unknown;
}

interface ScanDonePayload {
  root: string;
  rows: StatRow[];
  totals: Totals;
  scannedFiles: number;
  skippedBinary: number;
  skippedLarge: number;
  skippedSymlinks: number;
  errors: number;
  elapsedMs: number;
}

export function activate(context: vscode.ExtensionContext): void {
  let panel: vscode.WebviewPanel | undefined;
  let currentScan: ScanResult | undefined;
  let generation = 0;

  const command = vscode.commands.registerCommand('codeScale.open', (uri?: vscode.Uri) => {
    const initialDir = resolveInitialDir(uri);

    if (panel) {
      panel.reveal(vscode.ViewColumn.One, false);
      if (uri) {
        void panel.webview.postMessage({ type: 'setDir', dir: initialDir, autoScan: true });
      }
      return;
    }

    panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      t('appTitle'),
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
      },
    );

    panel.webview.html = getHtml(panel.webview, context.extensionUri);

    panel.webview.onDidReceiveMessage(async (raw: WebviewMessage) => {
      const webviewPanel = panel;
      if (!webviewPanel) {
        return;
      }

      try {
        switch (raw.type) {
          case 'ready': {
            await webviewPanel.webview.postMessage({
              type: 'init',
              dir: currentScan?.root ?? initialDir,
              respectGitignore: true,
            });
            break;
          }

          case 'pickDirectory': {
            const picked = await vscode.window.showOpenDialog({
              canSelectFiles: false,
              canSelectFolders: true,
              canSelectMany: false,
              defaultUri: raw.current ? vscode.Uri.file(raw.current) : undefined,
              openLabel: t('chooseDirectoryLabel'),
              title: t('chooseDirectoryTitle'),
            });
            if (picked?.[0]) {
              await webviewPanel.webview.postMessage({
                type: 'directoryPicked',
                dir: picked[0].fsPath,
              });
            }
            break;
          }

          case 'scan': {
            if (!raw.dir) {
              await webviewPanel.webview.postMessage({
                type: 'error',
                message: t('selectFolderFirst'),
              });
              break;
            }

            const requestId = ++generation;
            currentScan = undefined;
            let lastProgressAt = 0;

            try {
              const result = await scanDirectory({
                root: raw.dir,
                respectGitignore: raw.respectGitignore !== false,
                locale,
                onProgress: (done, total) => {
                  if (requestId !== generation) {
                    return;
                  }
                  const now = Date.now();
                  if (now - lastProgressAt < 150 && done !== total) {
                    return;
                  }
                  lastProgressAt = now;
                  void panel?.webview.postMessage({ type: 'progress', done, total });
                },
              });

              if (requestId !== generation) {
                return;
              }
              currentScan = result;

              const rows = aggregate(result.files);
              const payload: ScanDonePayload = {
                root: result.root,
                rows,
                totals: totalOf(rows),
                scannedFiles: result.scannedFiles,
                skippedBinary: result.skippedBinary,
                skippedLarge: result.skippedLarge,
                skippedSymlinks: result.skippedSymlinks,
                errors: result.errors,
                elapsedMs: result.elapsedMs,
              };
              await webviewPanel.webview.postMessage({ type: 'scanDone', payload });
            } catch (error) {
              if (requestId !== generation) {
                return;
              }
              await webviewPanel.webview.postMessage({
                type: 'error',
                message: error instanceof Error ? error.message : String(error),
              });
            }
            break;
          }

          case 'filter': {
            if (!currentScan) {
              break;
            }
            const result = filterFiles(currentScan.files, normalizeFilters(raw.filters));
            await webviewPanel.webview.postMessage({
              type: 'filterDone',
              payload: {
                rows: result.rows,
                totals: result.totals,
                matchedFiles: result.matchedFiles,
                elapsedMs: result.elapsedMs,
              },
            });
            break;
          }

          case 'export': {
            if (!currentScan) {
              break;
            }
            const filtered = filterFiles(currentScan.files, normalizeFilters(raw.filters));
            const excluded = new Set(normalizeStrings(raw.excludedExts));
            const rows = filtered.rows.filter((row) => !excluded.has(row.ext));
            const target = await vscode.window.showSaveDialog({
              defaultUri: vscode.Uri.file(path.join(currentScan.root, 'codescale-report.csv')),
              filters: { CSV: ['csv'] },
              saveLabel: t('exportDialogLabel'),
              title: t('exportDialogTitle'),
            });
            if (!target) {
              break;
            }
            const content = formatCsv(rows, totalOf(rows));
            await vscode.workspace.fs.writeFile(target, Buffer.from(`\uFEFF${content}`, 'utf8'));
            const action = await vscode.window.showInformationMessage(
              t('exported', { path: target.fsPath }),
              t('openFile'),
            );
            if (action === t('openFile')) {
              await vscode.commands.executeCommand('vscode.open', target);
            }
            break;
          }

          case 'copySummary': {
            if (!currentScan) {
              break;
            }
            const filtered = filterFiles(currentScan.files, normalizeFilters(raw.filters));
            const excluded = new Set(normalizeStrings(raw.excludedExts));
            const rows = filtered.rows.filter((row) => !excluded.has(row.ext));
            const text = formatSummary(rows, totalOf(rows), currentScan.root);
            await vscode.env.clipboard.writeText(text);
            await webviewPanel.webview.postMessage({
              type: 'toast',
              message: t('summaryCopied'),
            });
            break;
          }

          default:
            break;
        }
      } catch (error) {
        await webviewPanel.webview.postMessage({
          type: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });

    panel.onDidDispose(() => {
      panel = undefined;
      currentScan = undefined;
      generation += 1;
    });
  });

  context.subscriptions.push(command);
}

export function deactivate(): void {
  // Nothing to clean up.
}

function resolveInitialDir(uri?: vscode.Uri): string {
  if (uri) {
    return uri.fsPath;
  }
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
}

function normalizeFilters(input: unknown): FilterOptions {
  const source = (input ?? {}) as Partial<FilterOptions>;
  const mode = source.mode === 'include' || source.mode === 'both' ? source.mode : 'exclude';
  return {
    mode,
    patterns: normalizeStrings(source.patterns),
    includePatterns: normalizeStrings(source.includePatterns),
    presetPatterns: normalizeStrings(source.presetPatterns),
  };
}

function normalizeStrings(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [];
  }
  return input.filter((item): item is string => typeof item === 'string');
}

function formatCsv(rows: StatRow[], totals: Totals): string {
  const lines = [t('csvHeader')];
  for (const row of rows) {
    lines.push(
      [
        row.ext || t('noExtension'),
        row.language,
        row.files,
        row.code,
        row.comment,
        row.blank,
        row.total,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  lines.push(
    [t('csvTotal'), '', totals.files, totals.code, totals.comment, totals.blank, totals.total]
      .map(csvCell)
      .join(','),
  );
  return `${lines.join('\n')}\n`;
}

function csvCell(value: string | number): string {
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function formatSummary(rows: StatRow[], totals: Totals, root: string): string {
  const intlLocale = getIntlLocale(locale);
  const number = new Intl.NumberFormat(intlLocale);
  const header = [
    t('summaryTitle'),
    t('summaryDir', { root }),
    t('summaryGenerated', { time: new Date().toLocaleString(intlLocale) }),
    '',
    t('summaryFilesLine', { count: number.format(totals.files) }),
    t('summaryCodeLine', { count: number.format(totals.code) }),
    t('summaryCommentLine', { count: number.format(totals.comment) }),
    t('summaryBlankLine', { count: number.format(totals.blank) }),
    t('summaryTotalLine', { count: number.format(totals.total) }),
    '',
  ];
  const table = [t('summaryTableHeader')];
  for (const row of rows) {
    table.push(
      [
        row.ext || t('noExtension'),
        row.language,
        number.format(row.files),
        number.format(row.code),
        number.format(row.total),
      ].join('\t'),
    );
  }
  return `${header.join('\n')}\n${table.join('\n')}\n`;
}

function getNonce(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i += 1) {
    nonce += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  }
  return nonce;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/\n/g, '&#10;');
}

export function getHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'style.css'));
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'main.js'));
  const nonce = getNonce();
  const i18nPayload = JSON.stringify({ locale, messages }).replace(/</g, '\\u003c');
  const htmlLang = locale === 'zh-cn' ? 'zh-CN' : 'en';

  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}' ${webview.cspSource};" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>${escapeHtml(t('appTitle'))}</title>
</head>
<body>
  <main class="app">
    <header class="hero">
      <div>
        <div class="brand"><span class="brand-mark">CS</span><span>${escapeHtml(t('appTitle'))}</span></div>
        <h1>${escapeHtml(t('heroTitle'))}</h1>
        <p class="hero-sub">${escapeHtml(t('heroSubtitle'))}</p>
      </div>
    </header>

    <section class="card setup">
      <div class="field">
        <label for="dir">${escapeHtml(t('dirLabel'))}</label>
        <div class="path-row">
          <input id="dir" type="text" spellcheck="false" placeholder="${escapeAttr(t('dirPlaceholder'))}" />
          <button id="pick" class="ghost" type="button">${escapeHtml(t('pickFolder'))}</button>
          <button id="scan" class="primary" type="button">${escapeHtml(t('startScan'))}</button>
        </div>
      </div>
      <div class="setup-foot">
        <label class="check"><input id="respect-gitignore" type="checkbox" checked /> ${escapeHtml(t('respectGitignore'))}</label>
        <span class="muted">${escapeHtml(t('gitignoreHint'))}</span>
      </div>
    </section>

    <section id="progress" class="card scan-state hidden">
      <span class="spinner" aria-hidden="true"></span>
      <div class="progress-copy">
        <strong id="progress-title">${escapeHtml(t('readingDirectory'))}</strong>
        <span id="progress-detail" class="muted"></span>
        <div class="progress-track"><div id="progress-bar" class="progress-bar"></div></div>
      </div>
    </section>

    <section id="error" class="card error hidden" role="alert"></section>

    <section id="results" class="hidden">
      <div class="summary-grid">
        <article class="stat stat-main">
          <span class="stat-label">${escapeHtml(t('summaryCode'))}</span>
          <strong id="sum-code">0</strong>
          <span id="sum-code-note" class="stat-note"></span>
        </article>
        <article class="stat">
          <span class="stat-label">${escapeHtml(t('summaryFiles'))}</span>
          <strong id="sum-files">0</strong>
        </article>
        <article class="stat">
          <span class="stat-label">${escapeHtml(t('summaryTotal'))}</span>
          <strong id="sum-total">0</strong>
        </article>
        <article class="stat">
          <span class="stat-label">${escapeHtml(t('summaryComments'))}</span>
          <strong id="sum-comment">0</strong>
          <span class="stat-note">${escapeHtml(t('summaryCommentsHint'))}</span>
        </article>
        <article class="stat">
          <span class="stat-label">${escapeHtml(t('summaryBlank'))}</span>
          <strong id="sum-blank">0</strong>
        </article>
      </div>
      <p id="scan-meta" class="muted meta"></p>

      <section class="card types">
        <div class="card-head">
          <div>
            <h2>${escapeHtml(t('typesTitle'))}</h2>
            <p class="muted">${escapeHtml(t('typesHint'))}</p>
          </div>
          <div class="tools">
            <input id="ext-search" type="search" placeholder="${escapeAttr(t('extSearchPlaceholder'))}" />
            <button id="toggle-all" class="ghost small" type="button">${escapeHtml(t('selectNone'))}</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="col-check"><input id="check-all" type="checkbox" checked aria-label="${escapeAttr(t('selectAllAria'))}" /></th>
                <th class="sortable" data-sort="ext">${escapeHtml(t('colType'))}</th>
                <th class="sortable num" data-sort="files">${escapeHtml(t('colFiles'))}</th>
                <th class="sortable num" data-sort="code">${escapeHtml(t('colCodeLines'))}</th>
                <th class="sortable num" data-sort="total">${escapeHtml(t('colTotalLines'))}</th>
                <th class="num">${escapeHtml(t('colShare'))}</th>
              </tr>
            </thead>
            <tbody id="ext-body"></tbody>
          </table>
        </div>
        <p id="types-empty" class="empty hidden"></p>
      </section>

      <section class="card filters">
        <div class="card-head">
          <div>
            <h2>${escapeHtml(t('filtersTitle'))}</h2>
            <p class="muted">${escapeHtml(t('filtersHint'))}</p>
          </div>
          <button id="reset-filters" class="ghost small" type="button">${escapeHtml(t('resetFilters'))}</button>
        </div>
        <div id="presets" class="presets"></div>
        <div class="filter-grid">
          <div class="field">
            <label class="check"><input id="exclude-enabled" type="checkbox" checked /> ${escapeHtml(t('excludeMatched'))}</label>
            <textarea id="exclude-patterns" rows="3" spellcheck="false" placeholder="${escapeAttr(t('excludePlaceholder'))}"></textarea>
          </div>
          <div class="field">
            <label class="check"><input id="include-enabled" type="checkbox" /> ${escapeHtml(t('includeMatched'))}</label>
            <textarea id="include-patterns" rows="3" spellcheck="false" disabled placeholder="${escapeAttr(t('includePlaceholder'))}"></textarea>
          </div>
        </div>
        <p id="filter-hint" class="muted"></p>
      </section>

      <section class="card actions">
        <div>
          <h2>${escapeHtml(t('takeResults'))}</h2>
          <p class="muted">${escapeHtml(t('takeResultsHint'))}</p>
        </div>
        <div class="action-buttons">
          <button id="export-csv" class="primary" type="button">${escapeHtml(t('exportCsv'))}</button>
          <button id="copy-summary" class="ghost" type="button">${escapeHtml(t('copySummary'))}</button>
        </div>
      </section>
    </section>

    <div id="toast" class="toast hidden" role="status"></div>
  </main>
  <script nonce="${nonce}">window.__CODESCALE_I18N__ = ${i18nPayload};</script>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
