/**
 * Small semver range evaluator used to judge whether a plugin version accepts the
 * running DSH / Node runtime. Mirrors node-semver's behaviour closely enough for
 * the ranges plugin manifests declare (`^`, `~`, comparators, `||`, x-ranges,
 * hyphen ranges), with prereleases participating in ranges the way DSH evaluates
 * them (`includePrerelease: true`).
 */

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(value) {
  const match = VERSION_RE.exec(String(value ?? '').trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

export function compareParsed(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] - right[key];
  }
  const a = left.prerelease;
  const b = right.prerelease;
  if (!a.length && !b.length) return 0;
  if (!a.length) return 1;
  if (!b.length) return -1;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a[index];
    const y = b[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xNumber = /^\d+$/.test(x);
    const yNumber = /^\d+$/.test(y);
    if (xNumber && yNumber) return Number(x) - Number(y);
    if (xNumber) return -1;
    if (yNumber) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Parse a possibly partial version (`1`, `1.2`, `1.2.3-beta.1`); wildcards become null parts. */
function parsePartial(text) {
  const raw = String(text ?? '').trim().replace(/^v/i, '');
  if (raw === '' || raw === '*' || raw === 'x' || raw === 'X') return { major: null, minor: null, patch: null, prerelease: [] };
  const match = /^(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(raw);
  if (!match) return null;
  const part = (value) => (value === undefined || value === 'x' || value === 'X' || value === '*' ? null : Number(value));
  return {
    major: part(match[1]),
    minor: part(match[2]),
    patch: part(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function full(partial, prerelease) {
  return {
    major: partial.major ?? 0,
    minor: partial.minor ?? 0,
    patch: partial.patch ?? 0,
    prerelease: prerelease ?? partial.prerelease ?? [],
  };
}

/** The exclusive upper bound of a partial version: `1.2` -> `<1.3.0-0`. */
function nextBoundary(partial) {
  if (partial.major === null) return null;
  if (partial.minor === null) return { major: partial.major + 1, minor: 0, patch: 0, prerelease: ['0'] };
  if (partial.patch === null) return { major: partial.major, minor: partial.minor + 1, patch: 0, prerelease: ['0'] };
  return { major: partial.major, minor: partial.minor, patch: partial.patch + 1, prerelease: ['0'] };
}

function testToken(version, token) {
  const match = /^(\^|~>?|>=|<=|>|<|=)?\s*(.*)$/.exec(token.trim());
  if (!match) return false;
  const operator = match[1] ?? '';
  const rest = match[2] ?? '';
  const partial = parsePartial(rest);
  if (!partial) return false;
  if (partial.major === null) {
    // `*` / `x` matches anything for any operator except the strict ones, which nothing can satisfy.
    return operator === '' || operator === '=' || operator === '>=' || operator === '<=';
  }

  const lower = full(partial, partial.prerelease);
  const boundary = nextBoundary(partial);

  if (operator === '^') {
    let upper;
    if (partial.major > 0) upper = { major: partial.major + 1, minor: 0, patch: 0, prerelease: ['0'] };
    else if (partial.minor === null) upper = { major: 1, minor: 0, patch: 0, prerelease: ['0'] };
    else if (partial.minor > 0) upper = { major: 0, minor: partial.minor + 1, patch: 0, prerelease: ['0'] };
    else if (partial.patch === null) upper = { major: 0, minor: 1, patch: 0, prerelease: ['0'] };
    else upper = { major: 0, minor: 0, patch: partial.patch + 1, prerelease: ['0'] };
    return compareParsed(version, lower) >= 0 && compareParsed(version, upper) < 0;
  }

  if (operator === '~' || operator === '~>') {
    let upper;
    if (partial.minor === null) upper = { major: partial.major + 1, minor: 0, patch: 0, prerelease: ['0'] };
    else upper = { major: partial.major, minor: partial.minor + 1, patch: 0, prerelease: ['0'] };
    return compareParsed(version, lower) >= 0 && compareParsed(version, upper) < 0;
  }

  if (operator === '' || operator === '=') {
    if (partial.minor === null || partial.patch === null) {
      return compareParsed(version, lower) >= 0 && compareParsed(version, boundary) < 0;
    }
    return compareParsed(version, lower) === 0;
  }

  if (operator === '>=') return compareParsed(version, lower) >= 0;

  if (operator === '>') {
    // `>1.2` means `>=1.3.0`, `>1` means `>=2.0.0`.
    if (partial.minor === null || partial.patch === null) return compareParsed(version, boundary) >= 0;
    return compareParsed(version, lower) > 0;
  }

  if (operator === '<') return compareParsed(version, lower) < 0;

  if (operator === '<=') {
    if (partial.minor === null || partial.patch === null) return compareParsed(version, boundary) < 0;
    return compareParsed(version, lower) <= 0;
  }

  return false;
}

function testSet(version, set) {
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(set);
  if (hyphen) {
    const low = parsePartial(hyphen[1]);
    const high = parsePartial(hyphen[2]);
    if (!low || !high) return false;
    const atLeastLow = low.major === null ? true : compareParsed(version, full(low)) >= 0;
    let atMostHigh;
    if (high.major === null) atMostHigh = true;
    else if (high.minor === null || high.patch === null) atMostHigh = compareParsed(version, nextBoundary(high)) < 0;
    else atMostHigh = compareParsed(version, full(high)) <= 0;
    return atLeastLow && atMostHigh;
  }
  const tokens = set.split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  return tokens.every((token) => testToken(version, token));
}

/**
 * Whether `version` satisfies `range`.
 * Prereleases are not excluded (DSH passes includePrerelease: true), so bounds are
 * compared literally; caret/tilde/x-ranges still cap before the next release line.
 */
export function satisfiesRange(version, range) {
  const parsed = parseVersion(version);
  if (!parsed) return false;
  const raw = String(range ?? '').trim();
  if (raw === '' || raw === '*' || raw === 'latest') return true;
  return raw.split('||').some((alternative) => testSet(parsed, alternative.trim()));
}
