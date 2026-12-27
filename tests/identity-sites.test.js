import assert from 'node:assert/strict';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import {bridgeArguments, siteBridge} from '../src/bridge.js';
import {parseInterchange} from '../src/interchange.js';
import {SITES} from '../src/sites.js';

// These small synthetic forms and expected targets are independent of the
// adapter definitions. No live calculator requests or calculations are made.
const radios = (od, os) => `<input type="radio" name="eye" id="${od}" checked><input type="radio" name="eye" id="${os}">`;
const apacrsIdentity = '<input id="MainContent_PatientNo"><input id="MainContent_PatientName">';
const apacrsFields = {patientId: '#MainContent_PatientNo', name: '#MainContent_PatientName'};
const apacrsBoth = {
  html: apacrsIdentity + '<input id="MainContent_Axlength"><input id="MainContent_Axlength0">',
  identity: apacrsFields, al: {OD: '#MainContent_Axlength', OS: '#MainContent_Axlength0'},
};
const apacrsSingle = {
  html: apacrsIdentity + radios('MainContent_Rad1', 'MainContent_Rad2') + '<input id="MainContent_AxLength">',
  identity: apacrsFields, al: '#MainContent_AxLength',
};
const evo = {
  html: radios('RadioButtonRLEye_0', 'RadioButtonRLEye_1') + '<input id="TextBoxID"><input id="TextBoxName"><input id="txtAL">',
  identity: {patientId: '#TextBoxID', name: '#TextBoxName'}, al: '#txtAL',
};
const solverId = '<label for="patient">Patient ID / Name</label><input id="patient">';
const solverSingle = {
  html: solverId + '<div class="switch-eye"><input type="checkbox" checked></div><label for="al">AL (mm)</label><input id="al">',
  identity: {patientId: '#patient'}, al: '#al',
};
const forms = {
  'barrett-universal': apacrsBoth,
  'barrett-true-k': apacrsBoth,
  'barrett-toric': apacrsSingle,
  'barrett-true-k-toric': apacrsSingle,
  'barrett-rx': apacrsSingle,
  escrs: {
    html: `<label for="identifier">Id</label><input id="identifier">
      <label for="initials">Patient Initials</label><input id="initials" required>
      <label for="right">AL</label><input id="right"><label for="left">AL</label><input id="left">`,
    identity: {patientId: '#identifier', initials: '#initials'}, al: {OD: '#right', OS: '#left'},
  },
  cooke: {
    html: `<label for="identifier">ID</label><input id="identifier">
      <label for="alias">Name *</label><input id="alias" required><input id="od-al"><input id="os-al">`,
    identity: {patientId: '#identifier', name: '#alias'}, al: {OD: '#od-al', OS: '#os-al'},
  },
  kane: {
    html: '<input id="ID"><input id="Patient"><input name="al_right"><input name="al_left">',
    identity: {patientId: '#ID', name: '#Patient'}, al: {OD: '[name="al_right"]', OS: '[name="al_left"]'},
  },
  evo,
  'evo-toric': evo,
  'solver-regular': {
    html: solverId + '<label for="right">AL (mm)</label><input id="right"><label for="left">AL (mm)</label><input id="left">',
    identity: {patientId: '#patient'}, al: {OD: '#right', OS: '#left'},
  },
  'solver-complex': solverSingle,
  'solver-second': {...solverSingle, html: solverSingle.html + '<label for="fellow">Preop. AL (mm)</label><input id="fellow" value="22.75">'},
  'tecnis-toric': {
    html: radios('eyeSelection1', 'eyeSelection2') + `<input id="patientInfo"><input id="axialLength">
      <select id="kIndex"><option value="1.3375">1.3375</option></select>`,
    identity: {patientId: '#calculate-form #patientInfo'}, al: '#calculate-form #axialLength',
  },
};
assert.deepEqual(Object.keys(forms).sort(), SITES.map(site => site.id).filter(id => id !== 'solver-toric').sort());

function importedCase({id, OD, OS}) {
  const field = (value, unit = null) => ({
    value, candidate_value: value, unit, status: 'verified', data_status: 'present', verification_status: 'cross_checked',
  });
  return parseInterchange(JSON.stringify({
    schema_version: 1, source: 'orders', documents: [{data: {
      schema_version: '1.2', source_sha256: '', workflow: 'synthetic', verification_state: 'verified',
      patient_id: field(id), eyes: {OD: {al: field(OD, 'mm')}, OS: {al: field(OS, 'mm')}},
    }}],
  })).data;
}

for (const [id, form] of Object.entries(forms)) {
  test(`${id} pastes complete VGHKS-bot identifiers and the correct AL after switching eyes and patients`, async t => {
    const profile = {...SITES.find(site => site.id === id), writeSettleMs: 0};
    const dom = new JSDOM(`<form id="calculate-form">${form.html}</form>`, {url: profile.url, runScripts: 'outside-only'});
    t.after(() => dom.window.close());
    const {document, HTMLElement} = dom.window;
    HTMLElement.prototype.getClientRects = () => [{width: 80, height: 24}];
    const bridge = dom.window.eval(`(${siteBridge.toString()})`);
    const value = selector => document.querySelector(selector).value;
    const single = typeof form.al === 'string';
    assert.equal(profile.eyeMode, single ? 'single' : 'both');
    const patients = [
      {id: '00002149', OD: '23.45', OS: '24.16'},
      {id: '00005782', OD: '25.21', OS: '22.98'},
    ];
    for (const patient of patients) {
      const data = importedCase(patient), original = structuredClone(data);
      const scopes = !single && patient === patients[1] ? ['OU'] : ['OD', 'OS'];
      for (const eye of scopes) {
        const options = {eye, includeIdentifiers: true};
        if (single) bridge(...bridgeArguments('select-eye', profile, data, options));
        const snapshot = () => [...document.querySelectorAll('input')].map(input => input.value);
        const before = snapshot();
        const plan = bridge(...bridgeArguments('preview', profile, data, options));
        assert.equal(plan.error, undefined);
        assert.deepEqual(snapshot(), before);
        if (single) assert.equal(plan.detectedEye, eye);
        const expected = plan.rows.filter(row => row.status === 'ready');
        const applied = await bridge(...bridgeArguments('apply', profile, data, {...options, expected}));
        assert.equal(applied.error, undefined);
        for (const [field, selector] of Object.entries(form.identity)) {
          const key = 'patient.' + field;
          assert.equal(expected.find(row => row.key === key)?.mappedValue, patient.id, key);
          assert.equal(applied.rows.find(row => row.key === key)?.status, 'filled', key);
          assert.equal(value(selector), patient.id, selector);
        }
        for (const side of eye === 'OU' ? ['OD', 'OS'] : [eye]) {
          const selector = single ? form.al : form.al[side];
          const isAl = row => row.key === 'al' && row.eye === side;
          assert.equal(expected.find(isAl)?.mappedValue, patient[side]);
          assert.equal(applied.rows.find(isAl)?.status, 'filled');
          assert.equal(value(selector), patient[side], selector);
        }
        if (!single && eye === 'OD') assert.equal(value(form.al.OS), '');
        if (!single && eye === 'OS') assert.equal(value(form.al.OD), patient.OD);
        if (id === 'solver-second') assert.equal(value('#fellow'), '22.75');
        assert.deepEqual(data, original);
      }
    }
  });
}
