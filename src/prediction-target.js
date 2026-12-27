import {decimal} from './result-matching.js';

const missing = conflict => ({value: '', source: '', conflict});
const present = value => value !== undefined && value !== null;

export const targetSources = {before: '計算前目標', report: '報告目標', paste: '貼上時目標'};

// Keep all significant digits from the capture, even for a target such as -0.125.
export function targetText(value) {
  if (!value) return '—';
  const [whole, fraction = ''] = value.split('.');
  return (value[0] === '-' || value === '0' ? '' : '+') + whole + '.' + fraction.padEnd(2, '0');
}

/** Only evidence captured for this calculation and this eye can supply a target. */
export function predictionTarget(run, group) {
  const eye = group?.eye;
  if (eye !== 'OD' && eye !== 'OS') return missing(false);
  const before = run?.preCalculationForm?.[eye]?.target;
  const report = [group.targetRefraction, group.inputEcho?.target].filter(present).map(decimal);
  if (present(before)) {
    const value = decimal(before);
    if (!value) return missing(true);
    return {value, source: 'before', conflict: report.some(reported => reported !== value)};
  }
  if (report.length) {
    if (!report[0] || report.some(value => value !== report[0])) return missing(true);
    return {value: report[0], source: 'report', conflict: false};
  }
  const paste = run?.pastedForm?.[eye]?.target;
  const value = decimal(paste);
  return value ? {value, source: 'paste', conflict: false} : missing(present(paste));
}

// Scale canonical decimal strings to a common precision for exact ordering.
// For example, 0.2 and 0.4 tie at 0.3 even if binary subtraction disagrees.
export function scaledDecimals(values) {
  const scale = values.reduce((n, value) => Math.max(n, value.split('.')[1]?.length || 0), 0);
  return values.map(value => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(scale, '0'));
  });
}

/** Return the original items, including all ties. Never rank different targets. */
export function nearestToTarget(items) {
  const candidates = [], values = [], nearest = new Set();
  let target;
  for (const item of items) {
    const value = decimal(item?.value);
    if (!value) continue;
    const numericTarget = decimal(item.target);
    if (!numericTarget || (target && target !== numericTarget)) return nearest;
    target = numericTarget;
    candidates.push(item);
    values.push(value);
  }
  if (!candidates.length) return nearest;
  const [desired, ...scaled] = scaledDecimals([target, ...values]);
  let distance;
  for (const [i, value] of scaled.entries()) {
    const diff = value - desired, abs = diff < 0n ? -diff : diff;
    if (distance === undefined || abs < distance) {
      nearest.clear();
      distance = abs;
    }
    if (abs === distance) nearest.add(candidates[i]);
  }
  return nearest;
}
