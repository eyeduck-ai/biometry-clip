# Cross-calculator IOL registry

Clip reads [iol-database v2.0.0](https://github.com/eyeduck-ai/iol-database/tree/v2.0.0) through `src/iol-data.js`. The data package supplies identities, site menu rows, one-way links and parameter observations. Clip owns the calculator URL checks, selectors, transfer logic and local storage. The extension uses the bundled snapshot offline.

## Identity and selection

- The shared file contains 989 entries. Clip's 1.1 exchange format requires an exact menu alias, so the picker contains 771 entries. A code listed only as a member of a manufacturer's matrix remains searchable in the shared JSON.
- Each alias preserves its original site value and label. Eye, manufacturer, control and role distinguish menus. Model codes retain signs, injector suffixes and regional qualifiers. `AR40e` and `AR40E` remain separate.
- A `targets` row is a one-way relation. For example, `SN60WF` can select Cooke's `Alcon SA60WF/SN60WF` group. The group alone cannot identify the original lens. Multiple possible TECNIS families for `ZCB00` require a manual choice.
- EVO's documented Standard fallback only applies to a known non-toric ESCRS model with no specific EVO mapping. Geometry-only matches require a warning. DGS has separate rules.
- ESCRS has 645 displayed options across 41 manufacturers and two modes. The 14 indistinguishable rows remain in the source menus. Even if a search filter returns just one of those rows, Clip withholds automatic selection and parameter assignment.

The catalog stores parameters with the originating site, control, formula when available, and unit. The 1.1 format requires a unit. ESCRS's seven formula fields have an empty unit in the shared data, so use the [offline lookup](../data/README.md) or `options[].parameters` for those observations. A selection plan never copies a source preset into another calculator.

## Integration

```js
import { mergeLensCatalog, planLensSelections } from './lens-registry.js';

const catalog = mergeLensCatalog(storedCatalog);
const plan = planLensSelections(caseData, profile.id, inspectedInventory, {
  eye: 'OU',
  catalog,
});
```

`plan.selections` orders ESCRS manufacturer selection before the dependent model. Barrett Rx uses the implanted destination only for an explicitly implanted source. Two differing requested models cannot write into one shared native control during OU transfer.

Open menus and native selects determine actual availability. For closed autocomplete menus, Clip plans with the bundled options and checks the open menu again before selection.

`mergeLensCatalog()` follows the shared ID redirects, drops superseded preset targets from Clip 0.5.4, and preserves custom aliases and independently recorded evidence. A filtered capture retains the complete published menu when the catalog loads. Conflicting aliases fail validation before import can overwrite storage.

## Reproduce the audit

```sh
npm ci
node --test tests/iol-data.test.js tests/lens-registry.test.js tests/platform-lens.test.js
node scripts/build-lens-registry.mjs
```

The script writes `default-lens-catalog.json`, `registry-coverage.json` and `registry-coverage.md` to `artifacts/lens-catalog-2.0.0/`. It checks all 645 ESCRS rows against 14 other calculator definitions offline. In v2.0.0, 150 rows resolve to a unique model, family or group on at least one other calculator. Geometry-only matches are counted separately. Live menus and clinical calculations require separate verification.

[Shared evidence and maintenance](https://github.com/eyeduck-ai/iol-database/blob/v2.0.0/sources/README.md) · [APACRS collection record](research-apacrs-lenses-038.md) · [ESCRS collection record](research-escrs-constants-039.md)
