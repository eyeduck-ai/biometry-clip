# Save and export calculator results

The **Results** tab stores the candidate rows displayed by supported
calculators in Chrome. Use the saved history to review a calculation later or
link it to follow-up data for analysis. [Cross-site measurement transfer guide](user-guide.md#cross-site-measurements)

## Capture a calculation

1. Select a temporary import or saved measurement. In **Data → Options**,
   enable **Auto-capture after paste** and paste the requested eye or eyes into
   a supported calculator. This option is off by default and shared by panels
   in this Chrome session. A successful paste of numeric measurements starts
   watching the target tab for new results.
2. Check the form and lens on the website, handle any terms, sign-in or
   reCAPTCHA, and press **Calculate** there. The extension reads recognized
   results displayed by the site. It never submits a calculation.
3. Open **Results → Current exam** to review the captured rows. If a result is
   already on screen or watching failed to start, choose
   **Capture current results**. The floating panel targets its own tab.
   In the standalone workspace, select the calculator tab first.

You can also enable **Watch this tab** in **Results** before calculating.
Watches follow supported result pages for the same calculator, including a
new result tab when Chrome identifies its opener. Use **Stop watching** to
end a watch now. Closing that tab or leaving the calculator also ends its
watch. The transfer option controls future pastes.

After a paste, the watch keeps the exam and eye selection used for that tab.
Switching the shared draft to another patient leaves this context in place.
A new paste clears the watch's previous exam reference before changing fields.
A watch started without a paste loses its suggested link if you switch cases.

Each saved record has its own stable ID, capture time, site, captured URL without
query or fragment, adapter version and candidate tables. The original values stay
available after reopening the panel and after changes to the working draft or the
linked measurement. Automatic capture skips identical output in the same
document and changes limited to site highlights or selection marks. The manual
button can save another snapshot of that output.

## Check the link to an exam

**Current exam** shows results for the selected temporary import or the exact
saved patient and measurement. **All records** lets you filter by link status,
temporary import or saved patient, website and eye.

- **Linked automatically** means every result group identifies a pasted eye,
  echoes matching AL, K1 and K2, and has no conflict with other comparable
  pasted values. Automatic confirmation requires a saved measurement or
  temporary import and an automatic capture.
- **Link needs review** includes suggested links from manual captures and
  results with incomplete evidence. Check the patient, exam, eye, lens and
  values, then choose **Confirm link to current selection**. The record
  will show **Link confirmed**.
- **Unlinked** includes captures with conflicting values, an unexpected eye
  or no available exam. Choose the correct exam, find the result in
  **All records**, then use **Link to current selection**. **Unlink** removes a
  mistaken association while keeping the snapshot.

Open a record to inspect the original candidate rows. The detail view
separates result echoes from fields filled during paste and form snapshots
taken when watching started, before calculation and at capture. The snapshots
alone cannot establish what inputs a calculation used. Toric residual and
implantation axes stay separate. Use **My annotations → Save annotations** to
mark candidates independently of the website's highlights and selections.

To retain the links after a Chrome restart or extension reload, choose
**Manage → Temporary records**, select imports for the same patient and
choose **Save to patient**. Each result follows its import to the corresponding
saved measurement and retains its review status. Deleting an import or letting
it expire leaves its calculations available under **All records → Unlinked**.
Delete individual calculation records separately.

## Compare formulas

In **Current exam**, choose **Load remaining records to compare** if prompted.
The table includes only confirmed links, whether verified manually
or automatically. Choose **OD** or **OS** and an IOL model. A single
formula can show several powers. **Compare formulas** brings together
two or more formulas for the same eye and lens, even from one report.

When multiple powers are available, **Current exam** defaults to **All powers**. Each row is
an IOL power and each column is a formula. Read across a row to compare
predicted postoperative spherical equivalent (SE) in diopters. Repeat
calculations of the same formula have separate numbered columns. Click a
formula heading to dim or restore its columns. Select an SE to open its
record or expand **Settings and sources** to check constants, targets and
echoed inputs.

The comparison groups exact model labels and numeric powers. Different
manufacturer labels stay separate. Results without a manufacturer can only
appear together under the same model, with a missing-manufacturer notice.
Unknown eyes, unidentified models and separate cylinder or axis rows are
excluded. Missing predictions appear as “—”. The original record preserves
the website's highlights and selections.

### Compare SE with the target

Each calculation uses the target for the same eye from the pre-calculation
form, then the report, then the pasted data if both are absent. A valid
pre-calculation target takes priority when the report disagrees, with a
notice. A missing or invalid target leaves the closest SE unmarked.

- **All powers** compares `|predicted SE − target|` at the recorded decimal
  precision for each formula independently. All equally close values share
  the mark. For example, +0.19 D and +0.21 D are equally close to +0.20 D.
- **Target summary** shows a power and its SE only if one power is uniquely
  closest for that formula. These rows need no highlight. See **All powers**
  for ties.
- Selecting a specific power filters the rows. The closest values still
  reflect the full set of powers.

## Compare exams

Open **Results → Compare exams** to compare one patient's measurements and predictions by exam date. Temporary exams and one saved patient can share an exact, nonempty patient ID after trimming. Case and leading zeros matter. Conflicting source IDs and ambiguous saved owners prevent automatic matching. The comparison leaves storage, filing and result links unchanged.

**Select exams** prioritizes the current exam and one from the other storage group when both are present. Otherwise it starts with the latest two exams with eligible predictions, filling any gap with recent measurements. Add or remove dates without changing the active clipboard selection. Columns run from oldest to newest, with undated exams last. A short reference distinguishes same-day or undated exams.

**Compare exams** opens **Target summary** by default. Read down a date
to compare formulas or across a formula to compare dates. Each cell shows
the IOL power on top and its predicted SE below. Only the prediction
closest to the target appears, so the summary uses no background highlight.
Power and SE have separate statistics. A missing target or a tie leaves
the cell marked “—”.

Click a power to open **By power** at that exact value. Click a formula
name to open **By formula** and inspect its available powers, even when
the summary has a gap. Both actions keep the selected eye, lens and dates.
Click an SE to open the source record. **Summary** returns to the original
position in the grid.

In **All powers**, dates stay in place as you switch between **By power**
(a block per IOL power, one row per formula) and **By formula** (a block per
formula, one row per power). Select a formula or power in the first column
to switch views at that exact row. Shading marks the closest SE for each
formula and date independently, including ties. Click **Per formula** to
step through the shaded cells. Use **Measurements** and **Formulas** to
move between the two sections.

Click a date to dim its column, a measurement name to dim its row, or the
eye icon beside a formula to dim that formula. Click a section heading to
collapse or expand it. **Reset** expands all sections and clears dimming.
These display changes leave statistics unchanged. To exclude an exam from
statistics, uncheck it in **Select exams**.

Each row aligns confirmed SE values for the same site, formula, eye,
manufacturer, lens model and exact numeric power. For example, `20.5` and
`+20.50` D align. A power reported on just one date still appears. Missing
cells show “—”. For repeat calculations, the newest capture for that exam
and formula supplies the whole series. Older powers never fill gaps. A
specific power filters this same grid. If changing dates removes that power,
the view returns to **All powers**. Conflicting values at the same power
or incompatible captures tied at the latest time are skipped.

Review **Notes** for missing or different inputs, targets and constants.
The measurement rows
exclude unsaved draft edits and may differ from the original calculation inputs.

The minimum, maximum and arithmetic mean require at least two valid values in a row. Missing cells and axes are excluded. Equal rows have no high/low markers. The floating panel pins the mean and marks the extremes in place. The wide view adds dedicated minimum and maximum columns.

**Kavg** appears above K1 and K2 in **Compare exams → Measurements**. It is (K1 + K2) / 2 for each eye, shown to at most three decimals. It updates in **Data** as you type. This read-only value leaves the device report and website fields unchanged.

## Export contract

Choose **JSON** or **CSV** under **Export current exam** or
**Export current filter**. Exports cover all matching pages, including pending links in the
current exam. The comparison controls do not narrow the export. An eye filter
selects runs containing that eye and keeps all tables in each run.

- **JSON** uses `biometry-clip-calculation-runs` version `1.0` with a nested
  run → group → candidate structure and an explicit output unit table.
  Optional `pastedEye` and `pastedForm` record the transfer scope and numeric
  fields filled. A temporary link uses `association.importId` with blank
  patient and measurement references. `association.automatic` marks an
  automatically confirmed link. Older exports omit these fields. Use the
  [current JSON Schema](../schemas/biometry-calculation-runs.schema.json)
  to validate both. Earlier strict validators reject the added fields.
- **CSV** uses one row per candidate and includes `run_id`, group/row indices,
  site, formula, eye, lens, power, predicted refraction, cylinder/axis fields,
  annotation, verification of the patient link and input/context JSON columns.
  The last three columns are `import_ref`, `pasted_form_json` for the result
  eye, and `automatic_association`.
  IDs are local references. Keep a consistent mapping if you combine data from
  several Chrome profiles or restore patient records with new IDs.
- Result records live in a separate IndexedDB store, with paged browsing and
  export. Patient/measurement backups and parser JSON exchange have their own
  formats. Use a result export to keep these rows outside the browser.

For postoperative error analysis, join confirmed records to the actual implanted
lens and postoperative refraction using your study's case and eye identifier.
The feature saves the original estimates and annotations. Recorded candidate
choices and actual implantation remain separate.

## Adapter verification

Versions 0.5.1 and 0.5.2 use sanitized result pages from synthetic calculations run on
the live sites on 2026-11-18. Coverage includes the following site flows.

| Calculator | Result checked |
| --- | --- |
| Barrett Universal II | Spherical prediction and displayed constants |
| Barrett True-K | Post-LVC spherical prediction and displayed constants |
| Barrett Toric | Spherical equivalent, IOL cylinder and residual cylinder/axis |
| Barrett True-K Toric | Post-LVC spherical equivalent and toric predictions |
| Barrett Rx | Exchange and piggyback predictions, including spherical/cylinder/axis values displayed for each option |
| PEARL-DGS Regular | Bilateral adjusted spherical results |
| PEARL-DGS Complex | Adjusted post-LVC results |
| PEARL-DGS Second Eye | Adjusted prediction after first-eye outcome input |
| PEARL-DGS Toric | Toric results after selecting a spherical power |
| Cooke K6 | Bilateral predictions from Print Preview |
| Kane | Bilateral spherical results and separate toric candidates |
| EVO 2.0 | Spherical results, including axial length and CCT echoed by the site |
| EVO Toric 2.0 | Spherical and toric results, including separate implantation and residual axes |
| TECNIS Toric | Lens codes, implantation axes, residual cylinder/axis and the selected candidate |
| ESCRS | Bilateral spherical results, OD Toric, and OS post-myopic LASIK/PRK results. Tested with two live synthetic cases. |

Barrett Toric, Barrett True-K Toric and Barrett Rx show the result eye in a
graphic. The text reader leaves these results marked **Eye not specified**.

The installed extension captured Barrett Universal II, all four PEARL-DGS
flows, and Cooke K6 directly from the live calculators. In 0.5.1, an isolated
replay used sanitized pages from 14 entries to confirm automatic capture,
persistence after panel reload and JSON/CSV export. It saved 15 runs, including
both Barrett Rx modes, and verified all 124 CSV rows against JSON.

ESCRS prints several formulas side by side. The archive preserves each eye's
formula columns separately. The Toric results retain IOL cylinder, implantation
axis, residual cylinder, residual axis, and the echoed SIA and incision axis.
The verified post-myopic result has an explicit LASIK/PRK note in the OS section.
The ordinary bilateral run returned six formulas per eye after an upstream
Barrett error. Its Cooke cell `-+0.00` stays available as source text in JSON;
the numerical refraction for that cell is blank.

In 0.5.2, the installed extension captured the live mixed ESCRS result and
preserved it after reopening the panel. All 70 rows matched the site and both
export formats, including 21 OD cylinder candidates and 26 OS post-myopic
rows. A same-page replay of that result verified automatic capture. A separate
bilateral spherical replay verified both manual and automatic capture across
all 72 source cells.

These checks cover the dated scenarios listed above. [Calculator entry list and field input coverage](supported-sites.md)
