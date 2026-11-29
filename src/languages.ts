export interface CommentSyntax {
  /** Line comment prefixes, e.g. ["//"] or ["#", ";"] */
  line: string[];
  blockStart?: string;
  blockEnd?: string;
}

const FILE_LANGUAGES: Record<string, string> = {
  dockerfile: 'Dockerfile',
  makefile: 'Makefile',
  'cmakelists.txt': 'CMake',
  gemfile: 'Ruby',
  rakefile: 'Ruby',
  jenkinsfile: 'Groovy',
  procfile: 'Procfile',
  '.gitignore': 'Git Ignore',
  '.gitattributes': 'Git Attributes',
  '.editorconfig': 'EditorConfig',
  '.npmrc': 'INI',
};

const EXT_LANGUAGES: Record<string, string> = {
  '.go': 'Go',
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.jsx': 'JavaScript React',
  '.ts': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.tsx': 'TypeScript React',
  '.vue': 'Vue',
  '.svelte': 'Svelte',
  '.astro': 'Astro',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.kts': 'Kotlin',
  '.scala': 'Scala',
  '.groovy': 'Groovy',
  '.c': 'C',
  '.h': 'C/C++ Header',
  '.cc': 'C++',
  '.cpp': 'C++',
  '.cxx': 'C++',
  '.hpp': 'C++',
  '.hh': 'C++',
  '.hxx': 'C++',
  '.m': 'Objective-C',
  '.mm': 'Objective-C++',
  '.cs': 'C#',
  '.fs': 'F#',
  '.fsx': 'F#',
  '.vb': 'Visual Basic',
  '.php': 'PHP',
  '.rb': 'Ruby',
  '.py': 'Python',
  '.pyi': 'Python',
  '.ipynb': 'Jupyter Notebook',
  '.rs': 'Rust',
  '.swift': 'Swift',
  '.dart': 'Dart',
  '.lua': 'Lua',
  '.pl': 'Perl',
  '.pm': 'Perl',
  '.r': 'R',
  '.ex': 'Elixir',
  '.exs': 'Elixir',
  '.erl': 'Erlang',
  '.hs': 'Haskell',
  '.clj': 'Clojure',
  '.cljs': 'ClojureScript',
  '.cljc': 'Clojure',
  '.elm': 'Elm',
  '.zig': 'Zig',
  '.nim': 'Nim',
  '.v': 'V',
  '.sol': 'Solidity',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.zsh': 'Shell',
  '.fish': 'Fish',
  '.ps1': 'PowerShell',
  '.bat': 'Batch',
  '.cmd': 'Batch',
  '.sql': 'SQL',
  '.graphql': 'GraphQL',
  '.gql': 'GraphQL',
  '.proto': 'Protocol Buffers',
  '.thrift': 'Thrift',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.xhtml': 'HTML',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.sass': 'Sass',
  '.less': 'Less',
  '.xml': 'XML',
  '.xsl': 'XSLT',
  '.svg': 'SVG',
  '.md': 'Markdown',
  '.mdx': 'MDX',
  '.rst': 'reStructuredText',
  '.tex': 'TeX',
  '.json': 'JSON',
  '.jsonc': 'JSON with Comments',
  '.json5': 'JSON5',
  '.yaml': 'YAML',
  '.yml': 'YAML',
  '.toml': 'TOML',
  '.ini': 'INI',
  '.cfg': 'INI',
  '.conf': 'Config',
  '.env': 'Dotenv',
  '.tf': 'Terraform',
  '.tfvars': 'Terraform',
  '.hcl': 'HCL',
  '.nix': 'Nix',
  '.asm': 'Assembly',
  '.s': 'Assembly',
  '.lisp': 'Lisp',
  '.scm': 'Scheme',
  '.rkt': 'Racket',
  '.txt': 'Plain Text',
  '.csv': 'CSV',
  '.tsv': 'TSV',
  '.sum': 'Checksum',
  '.lock': 'Lock File',
  '.map': 'Source Map',
};

const C_LIKE = new Set([
  '.go',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.java',
  '.kt',
  '.kts',
  '.scala',
  '.groovy',
  '.c',
  '.h',
  '.cc',
  '.cpp',
  '.cxx',
  '.hpp',
  '.hh',
  '.hxx',
  '.m',
  '.mm',
  '.cs',
  '.php',
  '.rs',
  '.swift',
  '.dart',
  '.sol',
  '.zig',
  '.v',
  '.proto',
  '.thrift',
  '.vue',
  '.svelte',
  '.scss',
  '.sass',
  '.less',
  '.jsonc',
  '.json5',
  '.tf',
  '.hcl',
]);

const HASH_LIKE = new Set([
  '.py',
  '.pyi',
  '.rb',
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.yml',
  '.yaml',
  '.toml',
  '.r',
  '.pl',
  '.pm',
  '.ex',
  '.exs',
  '.graphql',
  '.gql',
  '.nim',
  '.nix',
  '.dockerfile',
  '.makefile',
  '.gemfile',
  '.rakefile',
  '.jenkinsfile',
]);

const SEMICOLON_LIKE = new Set([
  '.ini',
  '.cfg',
  '.conf',
  '.lisp',
  '.clj',
  '.cljs',
  '.cljc',
  '.scm',
  '.rkt',
  '.asm',
  '.s',
]);

export function getLanguageName(ext: string, baseName: string, noExtensionLabel = 'No extension'): string {
  const byFile = FILE_LANGUAGES[baseName.toLowerCase()];
  if (byFile) {
    return byFile;
  }
  const byExt = EXT_LANGUAGES[ext];
  if (byExt) {
    return byExt;
  }
  if (!ext) {
    return noExtensionLabel;
  }
  return ext.slice(1).toUpperCase();
}

export function getCommentSyntax(ext: string, baseName: string): CommentSyntax {
  const lowerName = baseName.toLowerCase();
  if (!ext && (lowerName === 'dockerfile' || lowerName.startsWith('dockerfile.'))) {
    return { line: ['#'] };
  }
  if (!ext && lowerName === 'makefile') {
    return { line: ['#'] };
  }
  if (!ext && (lowerName === 'gemfile' || lowerName === 'rakefile')) {
    return { line: ['#'] };
  }

  if (ext === '.html' || ext === '.htm' || ext === '.xhtml' || ext === '.xml' || ext === '.xsl' || ext === '.svg' || ext === '.md' || ext === '.mdx') {
    return { line: [], blockStart: '<!--', blockEnd: '-->' };
  }
  if (ext === '.css') {
    return { line: [], blockStart: '/*', blockEnd: '*/' };
  }
  if (ext === '.sql' || ext === '.lua' || ext === '.hs') {
    return {
      line: ['--'],
      blockStart: ext === '.sql' ? '/*' : ext === '.hs' ? '{-' : undefined,
      blockEnd: ext === '.sql' ? '*/' : ext === '.hs' ? '-}' : undefined,
    };
  }
  if (ext === '.tex' || ext === '.erl') {
    return { line: ['%'] };
  }
  if (ext === '.ps1') {
    return { line: ['#'], blockStart: '<#', blockEnd: '#>' };
  }
  if (ext === '.vb') {
    return { line: ["'"] };
  }
  if (ext === '.bat' || ext === '.cmd') {
    return { line: ['REM ', 'rem ', '::'] };
  }
  if (ext === '.fs' || ext === '.fsx') {
    return { line: ['//'], blockStart: '(*', blockEnd: '*)' };
  }
  if (ext === '.tf' || ext === '.hcl') {
    return { line: ['#', '//'], blockStart: '/*', blockEnd: '*/' };
  }
  if (ext === '.thrift') {
    return { line: ['//', '#'], blockStart: '/*', blockEnd: '*/' };
  }
  if (HASH_LIKE.has(ext)) {
    return { line: ['#'] };
  }
  if (SEMICOLON_LIKE.has(ext)) {
    return { line: [';'] };
  }
  if (C_LIKE.has(ext)) {
    return {
      line: ext === '.php' ? ['//', '#'] : ['//'],
      blockStart: '/*',
      blockEnd: '*/',
    };
  }
  return { line: [] };
}
