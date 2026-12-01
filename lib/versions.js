/** Version helpers shared by the updater. */

export function normalizeVersion(value) {
  return String(value ?? '').trim().replace(/^v/i, '');
}

function parse(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(normalizeVersion(value));
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  };
}

/** Compare two version strings. Returns <0, 0 or >0; unparseable values compare as strings. */
export function compareVersions(left, right) {
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) {
    const x = normalizeVersion(left);
    const y = normalizeVersion(right);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] - b.core[index];
  }
  if (!a.pre.length && !b.pre.length) return 0;
  if (!a.pre.length) return 1;
  if (!b.pre.length) return -1;
  const length = Math.max(a.pre.length, b.pre.length);
  for (let index = 0; index < length; index += 1) {
    const x = a.pre[index];
    const y = b.pre[index];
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

export function isNewer(candidate, current) {
  if (!normalizeVersion(candidate)) return false;
  if (!normalizeVersion(current)) return true;
  return compareVersions(candidate, current) > 0;
}

/** Filesystem-safe fragment for a package name. */
export function safeName(name) {
  return String(name).replace(/^@/, '').replace(/[\\/:*?"<>|\s]+/g, '-');
}