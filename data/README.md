# ESCRS 七公式常數查詢

Biometry-Clip 從 [iol-database v2.0.0](https://github.com/eyeduck-ai/iol-database/tree/v2.0.0) 讀取晶體選項和公式參數。其他專案可[下載相同版本的完整 JSON](https://github.com/eyeduck-ai/iol-database/releases/download/v2.0.0/iol.json)，並以 [JSON Schema 1.0](https://github.com/eyeduck-ai/iol-database/blob/v2.0.0/schemas/iol.schema.json) 驗證結構。更新型號、跨站名稱或常數時，請在共用資料庫維護來源和對照。

## 在 Biometry-Clip 查詢

在專案根目錄執行 `npm ci` 安裝鎖定的純資料套件後，即可離線查詢。套件提供 `iol-database/data` 和 `iol-database/schema` 兩個 JSON 匯入路徑。

```sh
node scripts/query-escrs-constants.mjs SN60WF
node scripts/query-escrs-constants.mjs "AC 205"
node scripts/build-escrs-query.mjs
```

CLI 只讀取共用資料庫中 `siteId` 為 `escrs` 的選項，輸出原始來源網址、擷取時間、命中數與各列參數。第二個例子會保留兩筆 Ophtec 同名選項。辨識來源列時請同時核對模式、廠商、`optionIndex` 與原始名稱。`optionIndex` 只代表本次選單中的位置。

第三個指令會在 `artifacts/escrs-constants-2.0.0/` 產生 `escrs-constants-lookup.html`、JSON、CSV 與統計。直接用瀏覽器開啟 HTML 即可離線搜尋，保留同目錄的 JSON 和 CSV 即可使用下載連結。這些輸出可隨時從共用資料重建。

原查詢格式仍沿用 [biometry-escrs-formula-constants 1.0](../schemas/escrs-formula-constants-1.0.schema.json)。每一欄保留原始數值字串 `rawValue` 或 `null`，並以 `status` 區分 `observed`、`blank`、`not-exposed` 和 `not-collected`。Hoffer pACD 和其他公式的 A constant 分開保存。Toric 晶體的 Cooke 與 Hill-RBF 數值在切回一般模式後讀取，相關脈絡保存在 `selectionContext`、`revealedInMode` 及 `sourceSelectionVerified`。

## 2026-11-15 的觀察與核對

[ESCRS IOL Calculator](https://iolcalculator.escrs.org/) 的原始快照共有 645 列，一般模式 465 列、Toric 180 列。4,515 個欄位中有 4,363 個數值和 152 個原站空白。617 列七欄皆有值，9 列部分空白，19 列七欄皆空。數值只反映當時的表單預設，請回原站核對。缺值不以其他公式或晶體的數字填補。

[獨立重查報告](verification-report.json) 保留當時重新載入網站核對的 28 列識別資訊與時間，包含全部 19 列七欄皆空的選項。當時 28 列均一致。`checkpoint` 是歷史來源名稱。執行 `node --test tests/escrs-constants.test.js` 可核對共用資料的涵蓋率和這些來源列，測試不會連線重新觀察網站。

## 歷史檔案

若要重現拆分前的版本，請使用[原始快照目錄](https://github.com/eyeduck-ai/biometry-clip/tree/ac0360deed29718076bfe5f87878442a7bd47a9f/data)。其中保留七公式 JSON、CSV、離線查詢頁、覆蓋統計和同名選項差異。下載 HTML、JSON 與 CSV 至同一資料夾即可使用當時的離線查詢頁。原始研究的[收集方法與防殘值驗證](../docs/research-escrs-constants-039.md)另有紀錄。
