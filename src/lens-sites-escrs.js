import { IOL_DATABASE } from './iol-data.js';

const { formulas } = IOL_DATABASE.sites.find(site => site.id === 'escrs');

// The registry supplies the two menus per eye, scoped to the selected manufacturer.
function controlsForEye(eye, index) {
  const scopeSelector = `.mud-grid.mud-grid-spacing-xs-6.noprint > .mud-grid-item:nth-child(${index + 1})`;
  const linked = {
    eye, control: 'linked-select', rootSelector: scopeSelector + ' .mud-input-control',
    valueMode: 'label', optionSelector: '[role="option"]',
  };
  return [
    {
      ...linked, id: eye + '.manufacturer', role: 'manufacturer', label: 'Manufacturer',
      rootLabels: ['Manufacturer'], activatorSelector: '[role="combobox"][aria-label="Manufacturer"]',
      optionKind: 'group',
    },
    {
      ...linked, id: eye + '.model', role: 'primary', label: 'Select IOL',
      rootLabels: ['Select IOL'], activatorSelector: 'input[role="combobox"][aria-autocomplete="list"]',
      dependsOn: eye + '.manufacturer', requireOptionCommit: true, searchInput: true,
      parameters: formulas.map(({ key, label }) => ({ key, label, labels: [label], scopeSelector, unit: '1' })),
    },
  ];
}

export const ESCRS_LENS_DEFINITIONS = Object.freeze({
  escrs: {
    siteId: 'escrs', url: 'https://iolcalculator.escrs.org/',
    controls: ['OD', 'OS'].flatMap(controlsForEye),
  },
});
