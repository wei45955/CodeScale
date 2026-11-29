import * as fs from 'fs';
import * as path from 'path';
import ignore from 'ignore';
import { getMessages, translate, type Locale } from './i18n';
import { getCommentSyntax, getLanguageName } from './languages';

type Ignore = ReturnType<typeof ignore>;

export type FilterMode = 'exclude' | 'include' | 'both';

export interface LineCounts {
  total: number;
  blank: number;
  comment: number;
  code: number;
}

export interface FileStat extends LineCounts {
  /** Path relative to the scanned root, using forward slashes. */
  rel: string;
  ext: string;
  language: string;
  size: number;
}

export interface ScanOptions {
  root: string;
  respectGitignore: boolean;
  locale?: Locale;
  maxFileSize?: number;
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

export interface ScanResult {
  root: string;
  files: FileStat[];
  scannedFiles: number;
  skippedBinary: number;
  skippedLarge: number;
  skippedSymlinks: number;
  errors: number;
  elapsedMs: number;
}

export interface FilterOptions {
  /** `both` applies exclusions first, then keeps only files matching `includePatterns`. */
  mode: FilterMode;
  /** Exclusion patterns in `exclude`/`both` mode; inclusion patterns in `include` mode. */
  patterns: string[];
  /** Inclusion patterns used only in `both` mode. */
  includePatterns?: string[];
  /** Preset patterns are always removed, regardless of mode. */
  presetPatterns: string[];
}

export interface StatRow extends LineCounts {
  ext: string;
  language: string;
  files: number;
}

export interface Totals extends LineCounts {
  files: number;
}

export interface FilterResult {
  rows: StatRow[];
  totals: Totals;
  matchedFiles: number;
  elapsedMs: number;
}

interface IgnoreRule {
  baseRel: string;
  matcher: Ignore;
}

interface DirTask {
  dir: string;
  rel: string;
  rules: IgnoreRule[];
}

const VCS_DIRS = new Set(['.git', '.hg', '.svn']);
const DEFAULT_MAX_FILE_SIZE = 5 * 1024 * 1024;
const DEFAULT_CONCURRENCY = 24;

export async function scanDirectory(options: ScanOptions): Promise<ScanResult> {
  const startedAt = Date.now();
  const root = path.resolve(options.root);
  const messages = getMessages(options.locale ?? 'en');
  const rootStat = await fs.promises.stat(root);
  if (!rootStat.isDirectory()) {
    throw new Error(translate(messages, 'notDirectory', { root }));
  }

  const candidates: string[] = [];
  let skippedSymlinks = 0;
  let traversalErrors = 0;

  const baseRules: IgnoreRule[] = [];
  if (options.respectGitignore) {
    // .git/info/exclude has lower priority than .gitignore, so load it first.
    const excludeFile = path.join(root, '.git', 'info', 'exclude');
    const excludeLines = await readLines(excludeFile);
    if (excludeLines) {
      baseRules.push({ baseRel: '', matcher: ignore().add(excludeLines) });
    }
  }

  const stack: DirTask[] = [{ dir: root, rel: '', rules: baseRules }];
  while (stack.length > 0) {
    const task = stack.pop()!;
    const rules = task.rules.slice();

    if (options.respectGitignore) {
      const gitignoreLines = await readLines(path.join(task.dir, '.gitignore'));
      if (gitignoreLines) {
        rules.push({ baseRel: task.rel, matcher: ignore().add(gitignoreLines) });
      }
    }

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(task.dir, { withFileTypes: true });
    } catch {
      traversalErrors += 1;
      continue;
    }

    for (const entry of entries) {
      const rel = task.rel ? `${task.rel}/${entry.name}` : entry.name;

      if (entry.isSymbolicLink()) {
        skippedSymlinks += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (VCS_DIRS.has(entry.name)) {
          continue;
        }
        if (options.respectGitignore && isIgnored(rel, true, rules)) {
          continue;
        }
        stack.push({
          dir: path.join(task.dir, entry.name),
          rel,
          rules,
        });
      } else if (entry.isFile()) {
        if (options.respectGitignore && isIgnored(rel, false, rules)) {
          continue;
        }
        candidates.push(path.join(task.dir, entry.name));
      }
    }
  }

  const maxFileSize = options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const total = candidates.length;
  const files: FileStat[] = [];
  let done = 0;
  let skippedBinary = 0;
  let skippedLarge = 0;
  let errors = traversalErrors;
  let nextIndex = 0;

  const report = () => {
    if (options.onProgress) {
      options.onProgress(done, total);
    }
  };
  report();

  const worker = async (): Promise<void> => {
    while (true) {
      const index = nextIndex++;
      if (index >= total) {
        return;
      }
      const fullPath = candidates[index];
      try {
        const stat = await fs.promises.stat(fullPath);
        if (stat.size > maxFileSize) {
          skippedLarge += 1;
          continue;
        }
        const buffer = await fs.promises.readFile(fullPath);
        if (isBinary(buffer)) {
          skippedBinary += 1;
          continue;
        }
        const baseName = path.basename(fullPath);
        const ext = path.extname(baseName).toLowerCase();
        const text = buffer.toString('utf8');
        const counts = countText(text, ext, baseName);
        files.push({
          rel: toPosix(path.relative(root, fullPath)),
          ext,
          language: getLanguageName(ext, baseName, messages.noExtension),
          size: stat.size,
          ...counts,
        });
      } catch {
        errors += 1;
      } finally {
        done += 1;
        if (done % 100 === 0 || done === total) {
          report();
        }
      }
    }
  };

  const workerCount = Math.min(concurrency, Math.max(total, 1));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  report();

  return {
    root,
    files,
    scannedFiles: total,
    skippedBinary,
    skippedLarge,
    skippedSymlinks,
    errors,
    elapsedMs: Date.now() - startedAt,
  };
}

export function countText(text: string, ext: string, baseName: string): LineCounts {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const syntax = getCommentSyntax(ext, baseName);
  let blank = 0;
  let comment = 0;
  let code = 0;
  let openBlockEnd: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === '') {
      blank += 1;
      continue;
    }
    if (openBlockEnd !== null) {
      comment += 1;
      if (line.includes(openBlockEnd)) {
        openBlockEnd = null;
      }
      continue;
    }
    if (syntax.line.some((token) => line.startsWith(token))) {
      comment += 1;
      continue;
    }
    if (syntax.blockStart && syntax.blockEnd && line.startsWith(syntax.blockStart)) {
      comment += 1;
      if (!line.slice(syntax.blockStart.length).includes(syntax.blockEnd)) {
        openBlockEnd = syntax.blockEnd;
      }
      continue;
    }
    code += 1;
  }

  return { total: lines.length, blank, comment, code };
}

export function filterFiles(files: FileStat[], options: FilterOptions): FilterResult {
  const startedAt = Date.now();
  const presetMatcher = buildMatcher(options.presetPatterns);
  const excludeMatcher = buildMatcher(
    options.mode === 'include' ? [] : options.patterns,
  );
  const includeMatcher = buildMatcher(
    options.mode === 'both' ? options.includePatterns ?? [] : options.mode === 'include' ? options.patterns : [],
  );

  const kept = files.filter((file) => {
    if (presetMatcher && matches(presetMatcher, file.rel)) {
      return false;
    }
    if (excludeMatcher && matches(excludeMatcher, file.rel)) {
      return false;
    }
    if (options.mode === 'include' || options.mode === 'both') {
      return includeMatcher !== null && matches(includeMatcher, file.rel);
    }
    return true;
  });

  const rows = aggregate(kept);
  return {
    rows,
    totals: totalOf(rows),
    matchedFiles: kept.length,
    elapsedMs: Date.now() - startedAt,
  };
}

export function aggregate(files: FileStat[]): StatRow[] {
  const byExt = new Map<string, StatRow>();

  for (const file of files) {
    let row = byExt.get(file.ext);
    if (!row) {
      row = {
        ext: file.ext,
        language: file.language,
        files: 0,
        total: 0,
        blank: 0,
        comment: 0,
        code: 0,
      };
      byExt.set(file.ext, row);
    }
    row.files += 1;
    row.total += file.total;
    row.blank += file.blank;
    row.comment += file.comment;
    row.code += file.code;
  }

  return [...byExt.values()].sort(
    (a, b) => b.code - a.code || b.files - a.files || a.ext.localeCompare(b.ext),
  );
}

export function totalOf(rows: StatRow[]): Totals {
  return rows.reduce<Totals>(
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

function isIgnored(rel: string, isDir: boolean, rules: IgnoreRule[]): boolean {
  let ignored = false;

  for (const rule of rules) {
    let sub: string;
    if (rule.baseRel === '') {
      sub = rel;
    } else if (rel === rule.baseRel) {
      continue;
    } else if (rel.startsWith(`${rule.baseRel}/`)) {
      sub = rel.slice(rule.baseRel.length + 1);
    } else {
      continue;
    }
    if (isDir) {
      sub += '/';
    }

    const result = rule.matcher.test(sub);
    if (result.ignored) {
      ignored = true;
    } else if (result.unignored) {
      ignored = false;
    }
  }

  return ignored;
}

function buildMatcher(patterns: string[]): Ignore | null {
  const cleaned = patterns.map((pattern) => pattern.trim()).filter((pattern) => pattern && !pattern.startsWith('#'));
  if (cleaned.length === 0) {
    return null;
  }
  try {
    return ignore().add(cleaned);
  } catch {
    return null;
  }
}

function matches(matcher: Ignore, rel: string): boolean {
  try {
    return matcher.ignores(rel);
  } catch {
    return false;
  }
}

async function readLines(filePath: string): Promise<string[] | null> {
  try {
    const content = await fs.promises.readFile(filePath, 'utf8');
    return content.split(/\r?\n/);
  } catch {
    return null;
  }
}

function isBinary(buffer: Buffer): boolean {
  const probeLength = Math.min(buffer.length, 8000);
  for (let i = 0; i < probeLength; i += 1) {
    if (buffer[i] === 0) {
      return true;
    }
  }
  return false;
}

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}
