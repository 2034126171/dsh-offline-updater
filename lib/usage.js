/**
 * Static usage analysis for a plugin's declared dependencies.
 *
 * The dependency probe only knows what `package.json` declares. That is not the
 * same as what the Host needs in order to start the plugin:
 *
 *   - `import x from 'pkg'` in the entry, or in a local module the entry imports
 *     statically, runs while the entry is being evaluated. A missing package
 *     here really can stop the plugin from loading.
 *   - `await import('pkg')` inside a function only runs when that feature is
 *     used (for example `dsh-ai4scholar` loading `pdf-parse` when extracting a
 *     PDF). A missing package here does not stop the plugin from starting.
 *   - A declared package that the reachable Host code never references is
 *     usually bundled into the output by the build, or used only by the client
 *     bundle. It is not a startup dependency.
 *
 * This module walks the Host entry's local module graph without executing any
 * plugin code. It tokenizes JS/ESM/CJS well enough to ignore comments, strings
 * and template literals, and classifies bare specifiers found in static import
 * / re-export declarations and top-level `require()` calls as `startup`, and
 * those found only in dynamic `import()` or nested `require()` calls as `lazy`.
 *
 * It is a heuristic, not a parser: conditional top-level requires inside a
 * block and `require()` calls through computed names are not resolved. The
 * classification says "what the entry's reachable code appears to load", and
 * `unused` means "not found", not "proven unused".
 */

import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';

const MAX_FILES = 600;
const MAX_FILE_BYTES = 6 * 1024 * 1024;

const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$]/;

const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw',
  'case', 'yield', 'await', 'else', 'do',
]);

/**
 * Tokenize JavaScript into identifiers, string literals, template/regex/number
 * literals and single-character punctuation, dropping whitespace and comments.
 *
 * Only what the import scanner needs is kept; template literals are skipped as
 * a whole (including their `${…}` expressions), because a dependency specifier
 * inside a template is computed and cannot be classified statically anyway.
 */
export function tokenizeSource(source) {
  const tokens = [];
  const n = source.length;
  let i = 0;

  const regexAllowed = () => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.type === 'punct') return ![')', ']', '}'].includes(prev.value);
    if (prev.type === 'ident') return REGEX_PREFIX_KEYWORDS.has(prev.value);
    return false;
  };

  while (i < n) {
    const c = source[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v' || c === '\uFEFF') {
      i += 1;
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (c === '/' && regexAllowed()) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const ch = source[j];
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (ch === '\n' || ch === '\r') break;
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) {
          closed = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (closed) {
        while (j < n && /[a-z]/i.test(source[j])) j += 1;
        tokens.push({ type: 'literal', value: '' });
        i = j;
        continue;
      }
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let value = '';
      while (j < n) {
        const ch = source[j];
        if (ch === '\\') {
          const next = source[j + 1];
          if (next === 'n') value += '\n';
          else if (next === 't') value += '\t';
          else if (next === 'r') value += '\r';
          else if (next !== undefined) value += next;
          j += 2;
          continue;
        }
        if (ch === c) {
          j += 1;
          break;
        }
        if (ch === '\n' || ch === '\r') break;
        value += ch;
        j += 1;
      }
      tokens.push({ type: 'string', value });
      i = j;
      continue;
    }
    if (c === '`') {
      let j = i + 1;
      while (j < n) {
        const ch = source[j];
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (ch === '`') {
          j += 1;
          break;
        }
        if (ch === '$' && source[j + 1] === '{') {
          j += 2;
          let depth = 1;
          while (j < n && depth > 0) {
            const cj = source[j];
            if (cj === '\\') {
              j += 2;
              continue;
            }
            if (cj === '"' || cj === "'" || cj === '`') {
              const quote = cj;
              j += 1;
              while (j < n) {
                if (source[j] === '\\') {
                  j += 2;
                  continue;
                }
                if (source[j] === quote) {
                  j += 1;
                  break;
                }
                j += 1;
              }
              continue;
            }
            if (cj === '/' && source[j + 1] === '/') {
              j += 2;
              while (j < n && source[j] !== '\n') j += 1;
              continue;
            }
            if (cj === '/' && source[j + 1] === '*') {
              j += 2;
              while (j < n && !(source[j] === '*' && source[j + 1] === '/')) j += 1;
              j += 2;
              continue;
            }
            if (cj === '{') depth += 1;
            else if (cj === '}') depth -= 1;
            j += 1;
          }
          continue;
        }
        j += 1;
      }
      tokens.push({ type: 'template', value: '' });
      i = j;
      continue;
    }
    if (IDENT_START.test(c)) {
      let j = i + 1;
      while (j < n && IDENT_PART.test(source[j])) j += 1;
      tokens.push({ type: 'ident', value: source.slice(i, j) });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[0-9A-Za-z._]/.test(source[j])) j += 1;
      tokens.push({ type: 'number', value: source.slice(i, j) });
      i = j;
      continue;
    }
    if (c === '=' && source[i + 1] === '>') {
      tokens.push({ type: 'punct', value: '=>' });
      i += 2;
      continue;
    }
    tokens.push({ type: 'punct', value: c });
    i += 1;
  }
  return tokens;
}

const isPunct = (token, value) => token && token.type === 'punct' && token.value === value;
const isIdent = (token, value) => token && token.type === 'ident' && token.value === value;

/**
 * Extract module specifiers from a token stream.
 *
 * @param {{ type: string, value: string }[]} tokens
 * @returns {{ specifier: string, kind: 'static' | 'lazy' }[]}
 */
export function extractModuleRefs(tokens) {
  const refs = [];
  let depth = 0;

  const findFrom = (start) => {
    let local = 0;
    for (let j = start; j < tokens.length && j < start + 400; j += 1) {
      const token = tokens[j];
      if (isPunct(token, '{')) local += 1;
      else if (isPunct(token, '}')) local = Math.max(0, local - 1);
      else if (isPunct(token, ';')) return null;
      else if (local === 0 && isIdent(token, 'from')) {
        const next = tokens[j + 1];
        return next && next.type === 'string' ? next.value : null;
      } else if (local === 0 && (isPunct(token, '=') || isPunct(token, '('))) return null;
    }
    return null;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (isPunct(token, '{')) {
      depth += 1;
      continue;
    }
    if (isPunct(token, '}')) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (token.type !== 'ident') continue;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    if (token.value === 'require') {
      // `require('pkg')` and `module.require('pkg')`; ignore `obj.require` and `require.resolve`.
      const member = isPunct(prev, '.') && isIdent(tokens[i - 2], 'module');
      if (!isPunct(prev, '.') || member) {
        const arg = tokens[i + 2];
        if (isPunct(next, '(') && arg && arg.type === 'string' && isPunct(tokens[i + 3], ')')) {
          // A `require()` inside a block is deferred (function body, conditional);
          // one that is the expression body of an arrow function is deferred too,
          // even though arrow bodies do not open a brace.
          const arrowBody =
            isPunct(prev, '=>') || (isPunct(prev, '(') && isPunct(tokens[i - 2], '=>'));
          refs.push({ specifier: arg.value, kind: depth === 0 && !arrowBody ? 'static' : 'lazy' });
        }
      }
      continue;
    }
    if (isPunct(prev, '.')) continue; // property access, `obj.import`, `obj.require`

    if (token.value === 'import') {
      if (isPunct(next, '.')) continue; // import.meta
      if (isPunct(next, '(')) {
        const arg = tokens[i + 2];
        const after = tokens[i + 3];
        if (arg && arg.type === 'string' && (isPunct(after, ')') || isPunct(after, ','))) {
          const topAwait = depth === 0 && isIdent(prev, 'await');
          refs.push({ specifier: arg.value, kind: topAwait ? 'static' : 'lazy' });
        }
        continue;
      }
      if (next && next.type === 'string') {
        refs.push({ specifier: next.value, kind: 'static' });
        continue;
      }
      const from = findFrom(i + 1);
      if (from !== null) refs.push({ specifier: from, kind: 'static' });
      continue;
    }

    if (token.value === 'export' && (isPunct(next, '*') || isPunct(next, '{'))) {
      const from = findFrom(i + 1);
      if (from !== null) refs.push({ specifier: from, kind: 'static' });
    }
  }
  return refs;
}

/** The npm package name a bare specifier belongs to (`@scope/pkg/sub` → `@scope/pkg`). */
export function packageNameOf(specifier) {
  const parts = String(specifier).split('/');
  if (specifier.startsWith('@')) return parts.slice(0, 2).join('/');
  return parts[0];
}

function pickCondition(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const picked = pickCondition(item);
      if (picked) return picked;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  for (const key of Object.keys(value)) {
    if (key === 'types' || key === 'typings') continue;
    if (key === 'node' || key === 'import' || key === 'default' || key === 'require') {
      const picked = pickCondition(value[key]);
      if (picked) return picked;
    }
  }
  return null;
}

/** The Host entry file declared by `package.json`, or null when none is usable. */
export function hostEntryOf(manifest) {
  const exported = manifest?.exports;
  if (exported !== undefined) {
    let target = null;
    if (typeof exported === 'string') target = exported;
    else if (exported && typeof exported === 'object') {
      const hasSubpaths = Object.keys(exported).some((key) => key.startsWith('.'));
      target = hasSubpaths ? pickCondition(exported['.']) : pickCondition(exported);
    }
    if (target) return target;
  }
  if (typeof manifest?.main === 'string' && manifest.main) return manifest.main;
  if (typeof manifest?.module === 'string' && manifest.module) return manifest.module;
  return 'index.js';
}

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve a local file the way Node roughly would: exact path, then `.js`,
 * `.mjs`, `.cjs`, `.json`, then a directory `index.*`. Returns null when the
 * target is outside `root` or does not exist.
 */
async function resolveLocalFile(base, root) {
  const rootPrefix = root.endsWith(sep) ? root : root + sep;
  const candidates = [base];
  if (!extname(base)) {
    candidates.push(`${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.json`);
    for (const index of ['index.js', 'index.mjs', 'index.cjs']) candidates.push(join(base, index));
  }
  for (const candidate of candidates) {
    const absolute = resolve(candidate);
    if (absolute !== root && !absolute.startsWith(rootPrefix)) continue;
    if (await isFile(absolute)) return absolute;
  }
  return null;
}

/**
 * Classify how the plugin's Host entry uses each declared dependency.
 *
 * @param {object} manifest parsed `package.json`
 * @param {string} directory the plugin's real directory
 * @param {string[]} names declared dependency names to classify
 * @returns {Promise<{ usage: Record<string, 'startup' | 'lazy' | 'unused' | 'unknown'>, analysis: { entry: string | null, files: number, complete: boolean, note: string } }>}
 */
export async function analyzeDependencyUsage(manifest, directory, names) {
  const declared = new Set(names);
  const usage = {};
  for (const name of names) usage[name] = 'unused';
  const analysis = { entry: null, files: 0, complete: true, note: '' };

  const root = resolve(directory);
  const entrySpec = hostEntryOf(manifest);
  const entryBase = resolve(root, entrySpec);
  const entryFile = await resolveLocalFile(entryBase, root);
  if (!entryFile) {
    analysis.entry = entrySpec;
    analysis.complete = false;
    analysis.note = `找不到入口文件 ${entrySpec}`;
    for (const name of names) usage[name] = 'unknown';
    return { usage, analysis };
  }
  analysis.entry = entryFile.slice(root.length + 1).split(sep).join('/');

  /** @type {Map<string, 'static' | 'lazy'>} */
  const best = new Map();
  const queue = [{ file: entryFile, mode: 'static' }];
  const unreadable = [];

  while (queue.length) {
    const { file, mode } = queue.shift();
    const seen = best.get(file);
    if (seen === 'static' || (seen === 'lazy' && mode === 'lazy')) continue;
    if (best.size >= MAX_FILES) {
      analysis.complete = false;
      unreadable.push(`超过 ${MAX_FILES} 个文件的上限`);
      break;
    }
    best.set(file, mode);
    let source;
    try {
      const info = await stat(file);
      if (info.size > MAX_FILE_BYTES) {
        analysis.complete = false;
        unreadable.push(`${file.slice(root.length + 1)} 超过 ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB`);
        continue;
      }
      source = await readFile(file, 'utf8');
    } catch (error) {
      analysis.complete = false;
      unreadable.push(`${file.slice(root.length + 1)} 读取失败（${error?.code || error?.message || error}）`);
      continue;
    }
    analysis.files += 1;
    for (const ref of extractModuleRefs(tokenizeSource(source))) {
      const effective = mode === 'static' && ref.kind === 'static' ? 'static' : 'lazy';
      const specifier = ref.specifier;
      if (!specifier) continue;
      if (specifier.startsWith('.') || specifier.startsWith('/')) {
        const target = await resolveLocalFile(resolve(dirname(file), specifier), root);
        if (target) queue.push({ file: target, mode: effective });
        continue;
      }
      if (specifier.startsWith('node:') || specifier.startsWith('#') || specifier.startsWith('data:') || specifier.startsWith('file:')) {
        continue;
      }
      const pkg = packageNameOf(specifier);
      if (pkg === manifest?.name || !declared.has(pkg)) continue;
      if (effective === 'static') usage[pkg] = 'startup';
      else if (usage[pkg] !== 'startup') usage[pkg] = 'lazy';
    }
  }

  if (!analysis.complete) {
    analysis.note = unreadable.slice(0, 3).join('；') || '入口分析不完整';
    for (const name of names) if (usage[name] === 'unused') usage[name] = 'unknown';
  }
  return { usage, analysis };
}
