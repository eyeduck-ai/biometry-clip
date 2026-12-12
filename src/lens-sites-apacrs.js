import { siteOptions } from './iol-data.js';

// Keep the expected origins and DOM selectors in the extension. Native postbacks
// can temporarily change the displayed label, so retain value-only kind hints.
function nativeControl(siteId, role, selector, parameters) {
  const options = siteOptions(siteId, role);
  const values = kind => options.filter(option => option.kind === kind).map(option => option.value);
  return {
    id: role, role, control: 'native-select', selector, navigationExpected: true,
    options, geometryValues: values('geometry'), familyValues: values('family'), parameters,
  };
}

function barrett(siteId, path, roles = ['primary']) {
  return {
    siteId, url: 'https://calc.apacrs.org/' + path,
    controls: roles.map(role => {
      const suffix = role === 'exchange' ? 'Ex' : '';
      return nativeControl(siteId, role, '#MainContent_IOLModel' + suffix, [
        { key: 'aConstant', selector: '#MainContent_Aconstant' + suffix, unit: '1' },
        { key: 'lensFactor', selector: '#MainContent_LensFactor' + suffix, unit: '1' },
      ]);
    }),
  };
}

export const APACRS_LENS_DEFINITIONS = Object.freeze({
  'barrett-universal': barrett('barrett-universal', 'barrett_universal2105/'),
  'barrett-true-k': barrett('barrett-true-k', 'Barrett_True_K_Universal_2105/'),
  'barrett-toric': barrett('barrett-toric', 'toric_calculator20/Toric%20Calculator.aspx'),
  'barrett-true-k-toric': barrett('barrett-true-k-toric', 'TrueKToricTK_preview/TrueKToricTK.aspx'),
  'barrett-rx': barrett('barrett-rx', 'barrett_rx105/', ['implanted', 'exchange']),
});

function evo(siteId, path, selector) {
  return {
    siteId, url: 'https://www.evoiolcalculator.com/' + path,
    allowedHosts: ['www.evoiolcalculator.com', 'evoiolcalculator.com'],
    controls: [nativeControl(siteId, 'primary', selector, [
      { key: 'aConstant', selector: '#txtAConstant', unit: '1' },
    ])],
  };
}

export const EVO_TECNIS_LENS_DEFINITIONS = Object.freeze({
  evo: evo('evo', 'Calculator.aspx', '#DropDownIOLModel'),
  'evo-toric': evo('evo-toric', 'Toric.aspx', '#DropDownToric'),
  'tecnis-toric': {
    siteId: 'tecnis-toric', url: 'https://tecnistoriccalc.com/calculator/',
    controls: [{
      id: 'primary', role: 'primary', control: 'custom-family',
      selector: '.lens-select a[data-bs-attribute]', activatorSelector: '#lensSelect',
      valueAttribute: 'data-bs-attribute', labelSelector: 'img[alt]', selectedSelector: '#lens',
      requireNoResultsSelector: '#results > tr', options: siteOptions('tecnis-toric', 'primary'),
      parameters: [{
        key: 'constantFactor', selector: '#constantFactor', unit: 'site-defined', methodSelector: '#constantFactorLabel',
      }],
    }],
  },
});
