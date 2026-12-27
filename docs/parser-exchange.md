# Send report measurements from biometry-parser to Biometry-Clip

Biometry-Clip reads the Python kit's `ExtractionResult` JSON, schema **1.2**.
The report format keeps each eye, unit, source state and verification state explicit.
Clip keeps a separate editable set of values for calculator forms and a compact
snapshot of the report for later review. The usual flow is **parse the report
→ import the JSON → check the active patient and eye → fill a calculator**.
[Parser data contract](https://github.com/eyeduck-ai/biometry-parser/blob/main/docs/data-contract.md)

## Parser to Biometry-Clip

Use compact JSON when copying a result to Clip. Native-text PDFs can use
`--backend native`.

```sh
biometry-parser extract report.pdf --compact -o exchange.json
```

```python
from pathlib import Path
import json
from biometry_parser import BiometryParser, to_exchange_document

result = BiometryParser().parse("report.pdf")
Path("result.json").write_text(result.model_dump_json(indent=2), encoding="utf-8")
Path("exchange.json").write_text(
    json.dumps(to_exchange_document(result), ensure_ascii=False, indent=2),
    encoding="utf-8",
)
```

In **Data**, press **Ctrl+V** outside an input field, or choose **Import data → Paste data**, paste the text, and click **Import**.
For a file, drop it on **Data** or choose **Import data → Choose files**. Select one JSON file separately from PDFs and images.
After validation, a single report opens in **Data** as a new session record.
Each report starts with its own OD and OS values. Missing fields stay empty,
even if the previous patient had values there. You can edit the imported
values immediately. Only PDF and image imports need source-image review.

Valid unverified candidates are included without field-by-field confirmation.
The report summary retains their original verification status. The parser
skips conflicting fields and fields with incompatible units or invalid
formats. A report with no usable eye measurements or a value that fails
the measurement range checks cannot be imported.
[Synthetic example](../examples/biometry-parser.synthetic.json)

Biometry-Clip also accepts the complete JSON copied or downloaded from
VGHKS-bot. Its batch envelope uses `schema_version: 1`, a `source` of `orders`
or `scans`, and a parser result at each successful `documents[].data`. A
single PDF in that envelope opens directly, just like a bare parser result.

### Save several measurements for one patient

When a VGHKS-bot export contains several reports, expand any report to inspect
its OD/OS measurements. Select one or more usable reports, then choose how to
keep them.

- Choose **Use for this session** to create a separate temporary record for each report.
  The first checked report becomes active. Click the patient bar to switch reports
  under **Session imports**. In **Manage → Temporary records**, you can delete
  selected records or select measurements from separate imports for one patient
  and click **Save to patient**.
- To save directly, select reports for one patient. Choose an existing patient
  or enter a new patient's ID or alias, then click **Save to library**.
  The current draft is unchanged.

When saving, Clip checks available patient IDs against the destination.
Conflicting IDs block the save. For a report without a readable ID, verify
who it belongs to before grouping it. Exact duplicates of an identifiable
report may be skipped. Each saved measurement keeps its own source, values,
and reported date when available. Saving temporary records moves them to the
patient library. If the active record was among them, its saved measurement
becomes the current selection.

Tabs and windows in one Chrome profile share the active draft. Edits to a
temporary record follow it when you switch reports. Restarting Chrome or
reloading, updating, or disabling the extension can clear session records.
Save measurements you need to keep to the local patient library before
ending your session. The library is unencrypted. Editing a draft loaded
from the library leaves its saved snapshot intact until you explicitly save.

### What the report retains

Parser schema 1.2 carries two kinds of data. The top-level measurement fields
and `eyes` contain the measured values. The `iol_calculations` array contains
the report's tables, including each eye, lens model, formula, printed
constants and candidate power/refraction rows where available. The compact
form keeps both sets of structured data and trims OCR evidence. The Python
example produces both files from the same parse.

| Parser result | Clip treatment |
| --- | --- |
| AL, ACD, LT, WTW in `mm`; CCT in `um` | Editable per-eye fields |
| K1/K2 and TK1/TK2 power in `D`, independently supplied axes in `degree` | Editable per-eye fields |
| Patient ID and gender | Editable, with text IDs preserved |
| Measurement date, mean K, anterior corneal astigmatism and axis, pupil size | Retained in the report summary |
| Conflicts, blanks, unreadable and explicitly unmeasured fields | Kept as source states in the summary where supplied. They leave editable fields empty |
| Report IOL tables | Kept in the parser result for later comparison. Clip uses the reported measurements to fill calculator inputs |
| Page references, OCR observations and run evidence | Available in the full parser result. Clip stores the compact measurement summary |

If the parser supplies a measurement date, Clip uses it for the saved
measurement and displays it as a calendar date. The summary records source values as they appeared at
import, even after editing working fields. It travels with the saved
measurement and in native backups with `schemaVersion: "1.4"`. Clip emits 1.3
when there are no report summaries.

## Optional export from Biometry-Clip to Python

Choose **Export biometry-parser JSON** under **Data → Export JSON**.
This exports one working measurement in the same 1.2 format. After editing a
measurement, read the current shared field from `candidate_value`. Clip records
edited measurements as unverified candidates. Original supplemental report
fields retain their source state. The document records the provenance of the
attached summary in `metadata.biometry_clip.report_source`.
When the draft and the source carry different patient IDs, review the IDs
before exporting the report fields.

```python
from pathlib import Path
from biometry_parser import ExtractionResult

result = ExtractionResult.model_validate_json(
    Path("biometry-parser.json").read_text(encoding="utf-8")
)
od = result.eyes["OD"]
print(od.al.candidate_value, od.al.unit)
print(od.pupil.candidate_value, od.pupil.data_status)
```

Use [Clip's native case/library backup](interchange.md) for calculator settings,
lens selection, patient histories and the full retained summaries. The
Python kit's original output is the place to keep OCR evidence, source pages
and IOL calculation tables.

## Website calculation results

After you calculate on a supported website, use **Results** to capture its
displayed IOL candidates and export them as calculation-history JSON or CSV.
Each run can link to a saved measurement. The report's `iol_calculations`
remain available in the original parser JSON for comparison. [Result capture and export](calculation-results.md)
