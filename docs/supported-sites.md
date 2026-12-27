# Supported calculators

Biometry-Clip currently registers **15 calculator entry pages**. The URLs and eye-mode capabilities below follow `src/sites.js` and its adapters. This is the supported integration list, not a claim that all sites passed a new live-browser acceptance run in the current release.

**Dual-capable** means OD+OS can be transferred together only when independent supported eye groups are detected in the current form. OD or OS can also be selected alone. **Single** means transfer one eye at a time, with the adapter selecting the site's eye control when available.

| Calculator / entry | Main use | Eye mode | Important modes or fields |
| --- | --- | --- | --- |
| [Barrett Universal II](https://calc.apacrs.org/barrett_universal2105/) | General IOL | Dual-capable | Shared biometry and Target |
| [Barrett True-K](https://calc.apacrs.org/Barrett_True_K_Universal_2105/) | Post-LVC / RK | Dual-capable | LVC type and available historical measurements |
| [Barrett Toric](https://calc.apacrs.org/toric_calculator20/Toric%20Calculator.aspx) | Toric | Single | K axes, SIA, incision axis, posterior/total K where exposed |
| [Barrett True-K Toric](https://calc.apacrs.org/TrueKToricTK_preview/TrueKToricTK.aspx) | Post-LVC + Toric | Single | LVC and Toric inputs remain separate |
| [Barrett Rx / Exchange](https://calc.apacrs.org/barrett_rx105/) | Postoperative / exchange | Single | Refraction, implanted IOL and pre-/postoperative K |
| [ESCRS IOL Calculator](https://iolcalculator.escrs.org/) | Multiple formulas / special modes | Dual-capable | Toric, KC, Argos and Post LASIK/PRK/RK mode controls |
| [Cooke K6](https://cookeformula.com/) | General / available LVC modes | Dual-capable | Biometer mapping, including Argos and other instruments |
| [Kane Formula](https://www.iolformula.com/) | General / Toric / available KC modes | Dual-capable | Fields follow the selected original-site mode |
| [EVO 2.0](https://www.evoiolcalculator.com/Calculator.aspx) | General / available LVC modes | Single | Eye control, CCT in µm, explicit LVC state |
| [EVO Toric 2.0](https://www.evoiolcalculator.com/Toric.aspx) | Toric | Single | CCT in µm, K axes, SIA and incision axis |
| [PEARL-DGS · Regular](https://iolsolver.com/regular) | General | Dual-capable | Eye switch and biometer controls |
| [PEARL-DGS · Complex](https://iolsolver.com/complex) | Post-LVC / special cornea | Single | Mode-dependent special/history measurements |
| [PEARL-DGS · Second Eye](https://iolsolver.com/second) | Second eye | Single | Fellow-eye measurements, implanted IOL and refraction |
| [PEARL-DGS · Toric](https://iolsolver.com/toric) | Toric after spherical calculation | Single | Complete spherical calculation and select IOL Power first |
| [TECNIS Toric](https://tecnistoriccalc.com/calculator/) | Toric | Single | Planned SE IOL Power, lens family, K units, SIA and incision axis |

## Mode and transfer rules

- The **Sites** tab groups entries by use: general, Toric, post-LVC/RK, special cornea/KC, postoperative/exchange and second eye. A calculator can appear in more than one group.
- Required fields are derived from the detected current form. Original-site mode changes may reveal additional fields; the extension cannot fill a field the site has not exposed.
- ESCRS combined switches are treated as mode controls, not numeric measurements. Post-LVC subtype and remaining original-site selections still require review. A compatible default biometer can drive Argos-specific controls; IOLMaster 700 is the default instrument preference.
- Toric SIA and incision defaults apply only to missing applicable data. The preferred cylinder display is `−ve` where supported. Conventional K, total K and posterior K are separate values.
- LVC defaults do not turn a measured normal eye into a myopic-LVC eye. Explicit No LVC, Myopic, Hyperopic and RK states are mapped separately. Historical unknown values require review.
- **PEARL-DGS Toric** inherits the patient and eye from a spherical calculation. Complete that calculation on the site, select an **IOL Power**, then enter Toric calculation. When identifier transfer is enabled and both IDs are present, a mismatch with the inherited patient ID blocks preview and paste. Check the patient and eye on the original site before continuing.
- **TECNIS:** Planned SE IOL Power is distinct from Target, implanted IOL power and fellow-eye IOL power. They are never substituted for one another.
- Lens selection requires a supported unambiguous model/family mapping. Constants are site-specific and excluded from ordinary paste by default. [Lens transfer reference](lens-transfer.md).

Terms, login, CAPTCHA and original-site calculation actions remain on the website. A site may change its markup or available fields; review the transfer result on the original form. Report a problem with the entry URL, mode, eye and field names, using synthetic values.

## What has been validated

### Cross-window transfer check on 2026-12-26

In isolated Chromium 149 profiles running the built extension, PEARL-DGS Regular, Complex and Second Eye passed 12 live transfers. Each form received two synthetic VGHKS-bot reports through the panel, once across tabs in a single window and once across separate windows. The first transfer used the expanded panel after a manual OD edit. The second used the compact panel after switching patients. Regular received both eyes. Complex and Second Eye received OD followed by OS. The combined Patient ID / Name, eye controls or bilateral groups, AL, K1, K2 and ACD matched the expected values on readback.

On these three forms the expanded panel reserves space at the edge. Narrower layouts can stack the two eye sections. Collapsing or closing restores the site's layout. Across seven viewport sizes from 1024 × 768 to 1920 × 1080, the expanded and compact panel bounds did not intersect the tested form controls or labels at the default position. Scrolling, manual placement and other form modes can change that result.

### Follow-up in desktop Chrome

The other 12 entries received two synthetic cases each using an independent QA installation. The workbench targeted Barrett Universal II in a different tab of the same window and the other 11 calculators in a second window. The cases had distinct IDs with leading zeros and different measurements for each eye. Names and initials were left unset to test the ID fallback. Site readback matched the selected patient and eye for all 24 transfers.

- Barrett Universal II, Barrett True-K, ESCRS, Cooke K6 and Kane received both eyes. AL and K1 matched on both sides, including a manual edit to the first patient's OD AL.
- Barrett Toric, Barrett True-K Toric, Barrett Rx / Exchange, EVO, EVO Toric and TECNIS Toric received the first patient's OD followed by the second patient's OS. The eye and AL matched. Rx uses pre- and postoperative K inputs, so ordinary K1 was excluded from its check.
- Two synthetic spherical calculations enabled PEARL-DGS Toric. The inherited ID and eye matched each time. K1 axis, SIA and incision axis were checked without submitting a Toric calculation. A separate mismatch check blocked paste and left those three values unchanged. Switching back to the matching patient allowed paste.

At the default dock, neither expanded nor compact panel bounds overlapped the tested visible form controls and labels on the 12 pages at 1701 × 927, 1280 × 775 and 1024 × 768 CSS pixels (2126 × 1159, 1600 × 969 and 1280 × 960 on ESCRS at 80% zoom). The narrow checks include fixes for compact placement on Kane and the animated ESCRS page margins. Some Barrett tables require horizontal scrolling inside the form. At the narrowest width, focusing the Rx patient ID scrolled the field into view beside the panel.

The embedded panel content did not load in the debugger-controlled tabs, so these checks measured the outer shell and used the workbench for transfers. A separate regular Chrome tab on Barrett Universal II verified compact paste, selecting a different patient without changing the site, and explicitly pasting again. These checks cover the observed layouts and representative inputs. Other scroll positions, modes and clinical calculation results were outside their scope.

The separate offline suite in [identity-sites.test.js](../tests/identity-sites.test.js) covers the 14 entries that expose identity and AL inputs, including separate name and initials fields. It uses synthetic HTML fixtures.

See [result capture evidence](calculation-results.md#adapter-verification) for the separate output adapters.

Automated adapter tests cover synthetic field mapping, eye groups, mode controls and units. Historical live-site checks and user acceptance results are recorded separately in the [documentation archive](README.md#research-and-validation-archive). The installed-extension IOLMaster 700 tests cover report import and review.
