# Biometry-Clip

Biometry-Clip is a Chrome extension for reusing eye measurements across IOL calculators and saving their calculation results for later review or analysis.

[繁體中文](README.zh-TW.md) · [User guide](docs/user-guide.md) · [15 supported calculators](docs/supported-sites.md) · [API setup](docs/api-setup.md) · [Development](docs/development.md)

## Install

Share the [v0.6.0 release](https://github.com/eyeduck-ai/biometry-clip/releases/tag/v0.6.0) with colleagues for installation before Chrome Web Store publication. They need **Chrome 140 or newer**. No developer account or Node.js installation is required.

1. Download [biometry-clip-0.6.0.zip](https://github.com/eyeduck-ai/biometry-clip/releases/download/v0.6.0/biometry-clip-0.6.0.zip) from **Assets**. Skip the **Source code** archives.
2. Extract the ZIP to a permanent folder. Keep the folder in place after installation.
3. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the folder containing `manifest.json`.
4. Pin **Biometry-Clip** to the toolbar. Open a [supported calculator](docs/supported-sites.md) and click the icon. To test a blank draft in **Data**, enter **43** for OD K1 and **44** for OD K2. Kavg should show **43.50 D**. Clear the sample values before use.

**Manual updates** — Save temporary exams and back up the patient library first. Replace the files at the same path, click **Reload** on the extension card in `chrome://extensions`, then refresh calculator tabs. Keep the extension installed to retain access to local records.

## Transfer measurements between calculators

1. In **Data**, press **Ctrl+V** outside a field to paste a JSON measurement or screenshot. Under **Import data**, use **Choose files** for PDFs, images or JSON and **Paste data** for screenshots or JSON. You can also drop files onto the panel or choose **Read site** on a completed form. A single Biometry-Clip case, biometry-parser result or VGHKS-bot report opens as a new measurement. Check OCR fields against the PDF or image. Open the gear in the header for settings.
2. Check the active patient and exam date. Edit **OD (right)** and **OS (left)** side by side, with separate Toric, KC, LVC and lens settings. Editing either column preserves your manual **Site eye** selection. For a VGHKS-bot batch, select reports and choose **Use for this session**. The first selected report opens. Click the patient bar at the top to switch reports under **Session imports**.
3. Open another [supported calculator](docs/supported-sites.md) from **Sites** or in your own tab. Check the eye shown on **Paste OD**, **Paste OS**, or **Paste OD+OS**. On bilateral forms, a temporary or saved measurement with values for only one eye defaults to that eye. On supported single-eye forms, the extension selects the requested eye. Lens selection transfers when the mapping is unambiguous. You can opt in to transferring IOL constants.
4. Handle any terms prompt or reCAPTCHA yourself when it appears. Check the fields and run the calculation on the website.

[Measurement transfer guide](docs/user-guide.md#cross-site-measurements)

## Save and export calculator results

1. Optionally enable **Auto-capture after paste** under **Data → Options**. It defaults to off and is shared for the Chrome session. Paste, then calculate on the original site. In **Results** you can also watch a tab or capture the displayed results manually.
2. In **Current exam**, confirm result links and choose an eye and lens. **All powers** opens by default and marks each formula’s predicted postoperative SE closest to its target, including ties.
3. **Compare exams** opens **Target summary** for saved and temporary exams with the same patient ID. Each formula shows the IOL power and SE when one prediction is closest to the target. Click a power for **By power**, a formula name for **By formula**, or an SE for the source record. Click **Summary** to return. **Measurements** shows **Kavg** above K1 and K2. Dimming and folding leave statistics unchanged. To exclude a date, uncheck it in **Select exams**.
4. In **All records**, filter by link status, website, patient or eye and use **Export current filter**. JSON keeps the nested calculation records, and CSV contains one row per candidate.

[Result capture, export format, and verification](docs/calculation-results.md)

On a supported calculator, the toolbar icon opens a draggable, resizable floating panel. Collapse it to see the patient ID, exam date, and **Paste** button with the selected eye. Elsewhere the icon opens a wider workbench. English is the default, and the header language button switches to Traditional Chinese.

## Switch patients and manage records

Click the patient bar to choose from **Session imports** or **Recently used**. Search by patient ID or name across all temporary and saved records. For a patient with several exams, select the exam you need. Browsing the list leaves the current selection unchanged. Switching patients updates the shared draft across tabs and windows in the same Chrome profile. Each panel keeps its own target and eye selection. Website fields change only when you click **Paste**.

- **Manage → Temporary records** keeps each imported measurement and its edits separate. Select measurements for one patient and click **Save to patient** to file them together.
- **Manage → Saved** lets you add patients and measurements, edit or duplicate records, and delete entries. Use **Backup** to import or export saved records. After editing a saved measurement, click **Save changes** and choose **Save as new** or **Update original**.

## PDF and image recognition

PDFs show page thumbnails before recognition, with up to **three selected PDF pages per batch**. Native PDF text and layout are read first; image-only or insufficient-text pages use OCR automatically. The default local engine is **PP-OCRv6 Small**, packaged with the extension and usable offline. Tiny is also available.

Review presents the source and paired OD/OS fields, with a processing stage and elapsed time. Fields with an actual OCR confidence below **85%** have a dark red highlight. Native PDF extraction and models without a confidence score remain unscored.

The principal report family tested is **ZEISS IOLMaster 700**: a native-text PDF and a scanned PDF. Representative pages matched **18/18 shared numerical fields** against human-reviewed answers in installed-extension tests. This is a bounded test result, not an accuracy claim for every report or device. Argos is supported as a calculator instrument preference, but has not been independently validated as an OCR report type. See the [report scope](docs/user-guide.md#report-types-and-validation) and [recorded validation](docs/validation-evidence.md#iolmaster-700-report-checks).

## Data and optional cloud services

Chrome session storage keeps temporary records available after you close the panel. Restarting Chrome or reloading, updating, or disabling the extension can clear them. Save any records you want to keep before ending the session. The saved library, preferences, and API credentials use **unencrypted local extension storage**.

Local OCR needs no cloud account. Gemini and official PaddleOCR APIs are optional. Settings include application instructions and require only a key/token and model choice in normal mode. Actual cloud image requests require upload confirmation. A readable native PDF does not get uploaded merely because a cloud provider is selected.

Case/library backups use `biometry-clipboard` **1.3** or **1.4** when they include a report summary. Imports support 1.0–1.4. Use the measurement export to share a case with the Python kit, and the **Results** export to archive local calculation history. [Backup schema](docs/interchange.md) · [biometry-parser exchange](docs/parser-exchange.md) · [Calculation result schema](schemas/biometry-calculation-runs.schema.json)

## Build from source

Requires Node.js **22.13 or newer**; development has been tested with Node.js 24 and npm. Initial dependency/model downloads require network access.

```sh
npm ci
npm run vendor:ocr
npm run check
```

`npm run check` runs tests and builds `dist`. Select that folder in Chrome with **Load unpacked**. `npm run dev` starts the development UI. `vendor:ocr` generates the runtime and model assets. See [development and architecture](docs/development.md) and the [v0.4.0 architecture review](docs/architecture-review-0.4.0.md).

`npm ci` installs the pinned [iol-database v2.0.0](https://github.com/eyeduck-ai/iol-database/tree/v2.0.0) data package. Clip bundles the lens models, calculator menu names and formula-specific presets for offline use. Other projects can read the same [JSON](https://github.com/eyeduck-ai/iol-database/blob/v2.0.0/data/iol.json) and [schema](https://github.com/eyeduck-ai/iol-database/blob/v2.0.0/schemas/iol.schema.json). The [ESCRS lookup](data/README.md) covers 645 source options across seven formulas.

Repository: [eyeduck-ai/biometry-clip](https://github.com/eyeduck-ai/biometry-clip). See the [documentation index](docs/README.md) for current guides, schema references, and historical research/validation records.
