const otherMetrics = ['toricPower', 'axis', 'residualCylinder', 'residualAxis', 'refractionSphere', 'refractionCylinder', 'refractionAxis'];

export const available = text => typeof text === 'string' && text.trim() &&
  !/^(?:[-–—?]+|n\/?a|unknown|none|unspecified|not specified|standard|generic|other|未知|不明|未註明)$/i.test(text.trim());

// Match equivalent decimal spellings without rounding distinct site values.
export function decimal(value) {
  if (!['number', 'string'].includes(typeof value) || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return '';
  const [whole, fraction = ''] = String(value).replace(/^[+-]/, '').split('.');
  const digits = [whole.replace(/^0+/, '') || '0', fraction.replace(/0+$/, '')].filter(Boolean).join('.');
  return String(value).startsWith('-') && digits !== '0' ? '-' + digits : digits;
}

export function constants(group) {
  return (group.constants || []).filter(item => available(item.name) && available(String(item.value ?? '')));
}

export function constantKey(group) {
  const items = constants(group).map(({name, value, unit}) => [name, decimal(value) || value, unit || '']);
  return items.length ? JSON.stringify(items.sort()) : '';
}

export function predictionLens(group, row) {
  // Never substitute a sphere, residual cylinder, or a toric alternative.
  if (otherMetrics.some(key => row[key] != null)) return null;
  const power = decimal(row.iolPower);
  const model = row.lensModel || group.lensModel;
  if (!power || !available(model)) return null;
  const maker = available(group.manufacturer) ? group.manufacturer.trim() : '';
  const lens = JSON.stringify([maker, model.trim()]);
  return {eye: group.eye, lens, power, maker, model};
}
