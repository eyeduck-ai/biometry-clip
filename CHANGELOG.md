# Change log

Current user documentation is maintained in the [documentation index](docs/README.md). The [consolidated validation evidence](docs/validation-evidence.md) preserves each check's version and scope; it is not a cumulative claim that every website or report was retested for each release.

## 0.6.0

[Download the Chrome extension](https://github.com/eyeduck-ai/biometry-clip/releases/download/v0.6.0/biometry-clip-0.6.0.zip) · [Install or update](README.md#install) · [繁體中文](README.zh-TW.md)

Before updating, save any temporary exams you need. Reloading the extension clears session storage. Keep the same unpacked folder for updates.

- Edit OD and OS side by side in **Data** and select the eye to paste independently. Show the patient ID, exam date and paste action in the collapsed panel. [Transfer workflow](docs/user-guide.md#cross-site-measurements)
- Import JSON, images and PDFs from one menu. Structured single measurements open directly, while images and PDF pages retain field review. Remove page screenshots and the `activeTab` permission. [Import formats](docs/parser-exchange.md)
- Keep imports and their edits for the Chrome session. Use the patient bar to switch exams across tabs and windows, then **Manage** to save selected exams to a patient. Saved records require an explicit update.
- Link captured results to temporary or saved exams and carry those links over when filing. Compare confirmed predictions by formula, IOL power and exam date alongside the original measurements and calculated Kavg. [Compare exams](docs/calculation-results.md#compare-exams)
- Open **Compare exams** in **Target summary**. Select a power or formula to inspect the full series. Only detailed comparisons shade each formula's nearest SE, including ties. [Target comparison](docs/calculation-results.md#compare-se-with-the-target)

## 0.5.4

- Save selected reports from a VGHKS-bot export as independent measurements for one patient. Review each report, choose a destination, and load the saved measurements individually. [Parser exchange](docs/parser-exchange.md)

## 0.5.3

- Import complete VGHKS-bot JSON exports through the existing measurement review. For a batch, choose one PDF at a time. [Parser exchange](docs/parser-exchange.md)

## 0.5.2

- Enable ESCRS result capture for bilateral spherical, Toric and post-myopic LASIK/PRK calculations. Preserve eye-specific formulas, implantation and residual axes, and the original text of malformed cells. [Site verification](docs/calculation-results.md#adapter-verification)
- Read the explicitly selected ESCRS LVC subtype from its per-eye form control when available.

## 0.5.1

- Validate result capture against synthetic calculations from the live Barrett, PEARL-DGS, Cooke, Kane, EVO and TECNIS sites. [Site verification](docs/calculation-results.md#adapter-verification)
- Keep automatic capture attached when PEARL-DGS and Cooke navigate to a result within the same document. Read Kane's visible tables inside a form with a control named `hidden`.
- Read Barrett's displayed constants and result tables, including the separate Rx exchange and piggyback layouts.

## 0.5.0

- Capture displayed calculator results on demand or automatically for a watched tab.
- Store calculation history locally, record candidate annotations and patient/measurement links, and export filtered JSON/CSV. [Site verification](docs/calculation-results.md)

## 0.4.1

- Paste or upload biometry-parser JSON and export a working measurement for the Python kit.
- Retain compact source report summaries alongside editable measurements. Native backups containing a report use schema 1.4.
- Consolidate earlier acceptance records in [validation evidence](docs/validation-evidence.md).

## 0.4.0

- Rename the product and source package to **Biometry-Clip**; retain existing local storage and `biometry-clipboard` JSON compatibility.
- Add expandable official Gemini and PaddleOCR account/key instructions to recognition settings.
- Replace the chronological README with English/Traditional Chinese entry guides and dedicated usage, site, API and development documentation.
- Fix screenshot image decoding under the extension CSP and avoid redundant refreshes for irrelevant tab metadata changes. See the [architecture review](docs/architecture-review-0.4.0.md) for audit findings and validation.
- Publish the separate ESCRS seven-formula constants snapshot as JSON/CSV with an offline query page; historical raw research inputs remain outside the public repository. [Dataset](data/README.md).

[Release validation](docs/validation-0.4.0.md).

## 0.3.13

OD/OS editor tabs; compact condition controls; recognition stage and elapsed time; source preview beside paired-eye candidates; field-level OCR confidence highlighting and resource cleanup. [Evidence](docs/validation-evidence.md#ui-and-synthetic-regressions).

## 0.3.12

Native-text PDF routing, PP-OCRv6 Small/Tiny packaging, thumbnail page selection and optional official cloud API recognition. [Report evidence](docs/validation-evidence.md#iolmaster-700-report-checks) · [Cloud technical comparison](docs/ocr-cloud-0312.md).

## Earlier versions

- 0.3.9–0.3.11: interface, language, lens and field-mapping changes.
- 0.3.4–0.3.8: adapters, special modes, patient workflows, lens catalogs and import improvements.
- Earlier native calculator reports, synthetic/UI checks and the IOLMaster 700 comparisons are retained in one [evidence summary](docs/validation-evidence.md). Detailed superseded logs remain in [Git history](docs/validation-evidence.md#historical-source-records).
