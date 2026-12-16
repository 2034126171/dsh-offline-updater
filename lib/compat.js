/** Judge whether a plugin version fits the running environment, and recommend one. */

import { compareParsed, parseVersion, satisfiesRange } from './semver-range.js';

function dshPeerRequirements(manifest) {
  const engines = manifest?.engines && typeof manifest.engines === 'object' ? manifest.engines : {};
  if (Object.hasOwn(engines, 'dsh')) {
    return { 'engines.dsh': engines.dsh };
  }
  const peers = manifest?.peerDependencies && typeof manifest.peerDependencies === 'object' ? manifest.peerDependencies : {};
  const unmet = {};
  for (const [name, range] of Object.entries(peers)) {
    if (name !== '@deepseek-ai/dsh' && !name.startsWith('@deepseek-ai/dsh-')) continue;
    if (typeof range !== 'string') continue;
    const requirement = ['workspace:^', 'workspace:~', 'workspace:*'].includes(range) ? 'runtime' : range;
    if (requirement === 'runtime') continue;
    unmet[name] = range;
  }
  return unmet;
}

/**
 * Evaluate one candidate against the runtime.
 *
 * Mirrors DSH's own admission rules (`engines.dsh` decides alone when present,
 * otherwise DSH peers), plus Node's `engines.node` and the bundle's host platforms.
 *
 * @param manifest package.json of the candidate.
 * @param runtime `{ dsh, node, platform }`; any field may be null when unknown.
 * @returns `{ compatible: boolean|null, reasons: string[] }`; null when nothing could be checked.
 */
export function evaluateCompatibility(manifest, runtime = {}) {
  const reasons = [];
  let checked = 0;

  const dsh = runtime.dsh ? parseVersion(runtime.dsh) : null;
  if (dsh) {
    const requirements = dshPeerRequirements(manifest);
    for (const [field, range] of Object.entries(requirements)) {
      checked += 1;
      if (typeof range !== 'string' || !satisfiesRange(runtime.dsh, range)) {
        reasons.push(`${field} 要求 ${range}，当前 DSH 是 ${runtime.dsh}`);
      }
    }
  }

  const node = runtime.node ? parseVersion(runtime.node) : null;
  const nodeRange = manifest?.engines?.node;
  if (node && typeof nodeRange === 'string' && nodeRange.trim()) {
    checked += 1;
    if (!satisfiesRange(runtime.node, nodeRange)) {
      reasons.push(`engines.node 要求 ${nodeRange}，当前 Node 是 ${runtime.node}`);
    }
  }

  const platforms = manifest?.dsh?.bundle?.platforms;
  if (Array.isArray(platforms) && platforms.length && runtime.platform) {
    checked += 1;
    if (!platforms.includes(runtime.platform)) {
      reasons.push(`仅支持 ${platforms.join(', ')}，当前平台是 ${runtime.platform}`);
    }
  }

  if (checked === 0) return { compatible: null, reasons };
  return { compatible: reasons.length === 0, reasons };
}

/** Whether a manifest declares a DSH bundle layer. */
export function isBundleManifest(manifest) {
  return Boolean(manifest && typeof manifest === 'object' && manifest.dsh && typeof manifest.dsh === 'object' && manifest.dsh.bundle);
}

/**
 * Pick the version most worth installing in this environment.
 *
 * Preference order: not deprecated, compatible, a real bundle, stable over
 * prerelease, newer over older. A version that is incompatible or has no build
 * output is never recommended.
 */
export function pickRecommended(versions) {
  const candidates = (versions ?? []).filter((item) => item && item.version);
  if (!candidates.length) return null;
  const score = (item) => {
    const compatible = item.compatibility?.compatible;
    const installable = item.sourceOnly !== true && item.bundle !== false;
    return [
      item.deprecated ? 0 : 1,
      compatible === true ? 1 : compatible === null ? 0.5 : 0,
      installable ? 1 : 0,
      item.prerelease ? 0 : 1,
    ];
  };
  let best = null;
  let bestScore = null;
  for (const item of candidates) {
    const s = score(item);
    if (!best) {
      best = item;
      bestScore = s;
      continue;
    }
    let better = false;
    for (let index = 0; index < s.length; index += 1) {
      if (s[index] !== bestScore[index]) {
        better = s[index] > bestScore[index];
        break;
      }
    }
    if (better || (s.every((value, index) => value === bestScore[index]) && isNewerVersion(item.version, best.version))) {
      best = item;
      bestScore = s;
    }
  }
  // Only recommend something actually installable and compatible.
  if (!best || best.sourceOnly === true || best.bundle === false || best.deprecated) return null;
  if (best.compatibility?.compatible === false) return null;
  return best.version;
}

function isNewerVersion(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return false;
  return compareParsed(a, b) > 0;
}
