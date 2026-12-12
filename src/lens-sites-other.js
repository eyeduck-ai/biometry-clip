import { siteOptions } from './iol-data.js';

const linked = {
  control: 'linked-select', valueMode: 'label', optionSelector: '[role="option"]', valueAttribute: 'data-value',
};
const dgsSelect = {
  ...linked, rootSelector: '.iol-v-select.v-select',
  activatorSelector: '.v-input__slot[role="button"][aria-haspopup="listbox"][aria-owns]',
  selectedSelector: '.v-select__selection',
};

function dgsControl(siteId, eye, scopeSelector) {
  const id = eye ? 'model-' + eye : 'model';
  const scope = scopeSelector ? { scopeSelector } : {};
  return {
    id, ...(eye ? { eye } : {}), role: 'primary', formula: 'PEARL-DGS',
    ...dgsSelect, rootLabel: 'IOL Model', ...scope, options: siteOptions(siteId, id),
    parameters: [{ key: 'aConstant', label: 'A constant', ...scope, unit: '1' }],
  };
}

export const LENS_OTHER_DEFINITIONS = {
  cooke: {
    siteId: 'cooke', url: 'https://cookeformula.com/', eyeMode: 'both',
    controls: ['OD', 'OS'].map(eye => ({
      id: 'model-' + eye, eye, role: 'primary', formula: 'Cooke K6', ...linked,
      selector: '#' + eye.toLowerCase() + '-iol', options: siteOptions('cooke', 'model-' + eye),
      parameters: [{ key: 'aConstant', selector: '#' + eye.toLowerCase() + '-a-constant', unit: '1' }],
    })),
  },
  kane: {
    siteId: 'kane', url: 'https://www.iolformula.com/', allowedHosts: ['iolformula.com'], eyeMode: 'both',
    controls: ['OD', 'OS'].map((eye, index) => ({
      id: 'model-' + eye, eye, role: 'primary', formula: 'Kane', control: 'native-select',
      selector: `select.d-block[name="ioltype_${index + 1}"]`, styledNative: true, emptyValues: ['0', ''],
      options: siteOptions('kane', 'model-' + eye),
      parameters: [{ key: 'aConstant', selector: '#A-Constant' + (index + 1), unit: '1' }],
      changeEffects: ['constant', 'toric-mode'],
    })),
  },
  'solver-regular': {
    siteId: 'solver-regular', url: 'https://iolsolver.com/regular', eyeMode: 'both',
    controls: [dgsControl('solver-regular', 'OD', '.iol-right-v-sheet'), dgsControl('solver-regular', 'OS', '.iol-left-v-sheet')],
  },
  'solver-complex': {
    siteId: 'solver-complex', url: 'https://iolsolver.com/complex', eyeMode: 'single',
    controls: [dgsControl('solver-complex')],
  },
  'solver-second': {
    siteId: 'solver-second', url: 'https://iolsolver.com/second', eyeMode: 'single',
    controls: [dgsControl('solver-second')],
  },
  'solver-toric': {
    siteId: 'solver-toric', url: 'https://iolsolver.com/toric', eyeMode: 'single',
    inheritedModel: true, modelEntrySiteId: 'solver-regular',
    controls: [{
      id: 'toric-geometry', role: 'geometry', formula: 'PEARL-DGS Toric', ...dgsSelect,
      rootLabel: 'Toric IOL Style', options: siteOptions('solver-toric', 'toric-geometry'),
    }],
  },
};
