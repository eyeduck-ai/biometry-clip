import {FIELD_GROUPS, measurementError} from './model.js';
import {kAverage, formatKavg} from './keratometry.js';

const main = ['al', 'kavg', 'k1', 'k2', 'acd', 'lt', 'cct', 'wtw', 'target'];
const fields = new Map(FIELD_GROUPS.flatMap(group => group.fields.map(field => [field[0], field])));
fields.set('kavg', ['kavg', 'Kavg', '(K1 + K2) / 2', 'D']);
const keys = main.concat([...fields.keys()].filter(key => !main.includes(key)));

function reading(values, key) {
  if (key === 'kavg') {
    const number = kAverage(values);
    return number === null ? null : {value: formatKavg(number), number};
  }
  const value = values?.[key];
  if (value == null || value === '' || measurementError(key, value)) return null;
  return {value: String(value)};
}

export function measurementRows(exams, eye) {
  const rows = [];
  for (const key of keys) {
    const cells = exams.map(exam => reading(exam.eyes?.[eye], key));
    if (!cells.some(Boolean)) continue;
    const [, label, title, unit] = fields.get(key);
    rows.push({key, label, title, unit, cells, extra: !main.includes(key)});
  }
  return rows;
}

const format = new Intl.NumberFormat('en', {minimumFractionDigits: 2, maximumFractionDigits: 3, useGrouping: false});
export const displayStat = number => Number.isFinite(number) ? format.format(number) : '—';

// One value per exam. Do not interpret missing readings as zero or average axes linearly.
export function statistics({cells, unit}) {
  const values = cells.map(cell => {
    if (!cell || cell.value === '' || cell.value == null) return null;
    const value = cell.number ?? Number(cell.value);
    return Number.isFinite(value) ? Number(value.toPrecision(15)) : null;
  });
  const present = values.filter(value => value !== null);
  if (unit === '°' || present.length < 2) return {values};
  const mean = present.reduce((sum, value) => sum + value, 0) / present.length;
  return {values, min: Math.min(...present), max: Math.max(...present), mean: Number(mean.toPrecision(15))};
}
