'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { filterFiles, scanDirectory } = require('../out/counter');

function write(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function rowFor(result, ext) {
  return result.rows.find((row) => row.ext === ext);
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codescale-'));

  try {
    write(
      path.join(root, '.gitignore'),
      ['node_modules/', 'build/', '*.log', '*.tmp', '*.bin', ''].join('\n'),
    );
    write(path.join(root, 'README.md'), '# Demo\ntext\n');
    write(path.join(root, 'keep.log'), 'ignored\n');
    write(path.join(root, 'debug.log'), 'ignored\n');
    write(path.join(root, 'pic.bin'), Buffer.from([0, 1, 2, 3]));

    write(path.join(root, 'src', '.gitignore'), '!keep.tmp\n*_test.go\n');
    write(path.join(root, 'src', 'a.go'), 'package main\n\n// hello\nfunc main() {}\n');
    write(path.join(root, 'src', 'a_test.go'), 'package main\nfunc TestA() {}\n');
    write(path.join(root, 'src', 'b.ts'), 'const a = 1;\nconst b = 2;\n');
    write(path.join(root, 'src', 'keep.tmp'), 'kept by negation\n');
    write(path.join(root, 'src', 'other.tmp'), 'ignored\n');

    write(path.join(root, 'node_modules', 'x.js'), 'console.log(1);\n');
    write(path.join(root, 'build', 'out.js'), 'console.log(2);\n');

    try {
      fs.symlinkSync(path.join(root, 'src'), path.join(root, 'src-link'), 'dir');
    } catch {
      // Symlinks may be unavailable on some platforms.
    }

    const respected = await scanDirectory({ root, respectGitignore: true });
    const respectedFiles = respected.files.map((file) => file.rel).sort();
    assert.deepStrictEqual(respectedFiles, [
      '.gitignore',
      'README.md',
      'src/.gitignore',
      'src/a.go',
      'src/b.ts',
      'src/keep.tmp',
    ]);
    assert.strictEqual(respected.skippedBinary, 0);

    const everything = await scanDirectory({ root, respectGitignore: false });
    assert.strictEqual(everything.scannedFiles, 13, 'should scan every candidate file');
    assert.strictEqual(everything.files.length, 12, 'binary file should be skipped');
    assert.strictEqual(everything.skippedBinary, 1);
    assert.strictEqual(everything.skippedSymlinks, 1);

    const goFile = everything.files.find((file) => file.rel === 'src/a.go');
    assert.deepStrictEqual(
      { total: goFile.total, blank: goFile.blank, comment: goFile.comment, code: goFile.code },
      { total: 4, blank: 1, comment: 1, code: 2 },
    );

    const unfiltered = filterFiles(everything.files, {
      mode: 'exclude',
      patterns: [],
      presetPatterns: [],
    });
    assert.strictEqual(rowFor(unfiltered, '.go').files, 2);

    const withoutTests = filterFiles(everything.files, {
      mode: 'exclude',
      patterns: ['*_test.go'],
      presetPatterns: [],
    });
    assert.strictEqual(rowFor(withoutTests, '.go').files, 1);

    const onlyGoTests = filterFiles(everything.files, {
      mode: 'include',
      patterns: ['*_test.go'],
      presetPatterns: [],
    });
    assert.strictEqual(onlyGoTests.matchedFiles, 1);
    assert.strictEqual(rowFor(onlyGoTests, '.go').files, 1);

    const includeGoWithoutTests = filterFiles(everything.files, {
      mode: 'include',
      patterns: ['*.go'],
      presetPatterns: ['*_test.go'],
    });
    assert.strictEqual(includeGoWithoutTests.matchedFiles, 1);

    const bothModes = filterFiles(everything.files, {
      mode: 'both',
      patterns: ['src/b*.go'],
      includePatterns: ['src/*.go'],
      presetPatterns: ['*_test.go'],
    });
    assert.strictEqual(bothModes.matchedFiles, 1);
    assert.strictEqual(rowFor(bothModes, '.go').code, 2);

    const onlyGo = filterFiles(everything.files, {
      mode: 'include',
      patterns: ['src/*.go'],
      presetPatterns: [],
    });
    assert.strictEqual(onlyGo.matchedFiles, 2);

    console.log('smoke OK');
    console.log(`  gitignore on : ${respected.files.length} files`);
    console.log(`  gitignore off: ${everything.files.length} files (${everything.scannedFiles} scanned)`);
    console.log(`  Go code lines without tests: ${rowFor(withoutTests, '.go').code}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
