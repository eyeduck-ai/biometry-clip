# Biometry-Clip

Biometry-Clip 是 Chrome 擴充功能，可將同一份眼部生物測量資料帶入不同人工水晶體計算網站，並保存各站計算結果供日後回顧與分析。

[English](README.md) · [使用說明](docs/user-guide.md) · [15 個支援網站](docs/supported-sites.md) · [API 申請設定](docs/api-setup.md) · [開發說明](docs/development.md)

## 安裝

在 Chrome 線上應用程式商店上架前，可將 [v0.6.0 發佈頁](https://github.com/eyeduck-ai/biometry-clip/releases/tag/v0.6.0)分享給同事。只需 **Chrome 140 以上版本**，無須申請開發者帳號或安裝 Node.js。

1. 下載 **Assets** 下的 [biometry-clip-0.6.0.zip](https://github.com/eyeduck-ai/biometry-clip/releases/download/v0.6.0/biometry-clip-0.6.0.zip)，請略過 **Source code** 原始碼壓縮檔。
2. 將 ZIP 完整解壓到固定資料夾。安裝後請保留這個資料夾。
3. 開啟 `chrome://extensions`，啟用「開發人員模式」，點「載入未封裝項目」，選取含有 `manifest.json` 的資料夾。
4. 將 **Biometry-Clip** 固定在工具列。開啟[支援網站](docs/supported-sites.md)，點擊圖示。在「資料」頁的空白個案試填右眼 OD 的 K1 **43**、K2 **44**，確認 Kavg 顯示 **43.50 D**。使用前請清空測試值。

**手動更新**前，請先保存暫存檢查並備份病人資料庫。將新版檔案解壓到原安裝路徑並覆蓋舊檔，在 `chrome://extensions` 點 **Biometry-Clip** 的「重新載入」，再重新整理計算網站分頁。請勿移除擴充功能，以免遺失本機紀錄。

## 跨站帶入測量資料

1. 在**資料**頁的輸入欄位外按 **Ctrl+V** 貼上 JSON 或截圖，也可用**匯入資料 → 選擇檔案**（PDF、圖片或 JSON）或**匯入資料 → 貼上資料**。支援直接拖入檔案，或在已填好資料的網站按**從網站讀取**。Biometry-Clip 個案、biometry-parser 結果或 VGHKS-bot 單份報告會直接開啟為新測量。PDF、圖片與截圖請先對照原圖核對欄位。設定在標題列的齒輪。
2. 確認目前病人與檢查日期。**OD 右眼**和 **OS 左眼**可並排檢視及編輯，Toric、KC、LVC 和水晶體也能分眼設定。編輯欄位會保留你在底部手動選定的**網站眼別**。VGHKS-bot 批次匯出可一次選取多份報告，按**暫存並帶入**會開啟第一筆勾選的報告。點頂端病人列，即可從**本次匯入**切換報告。
3. 透過**入口**或手動開啟另一個[支援計算網站](docs/supported-sites.md)。確認按鈕顯示**貼到網站 OD**、**貼到網站 OS** 或**貼到網站 OD+OS**。若暫存或已保存的測量只有一眼有值，雙眼表單也會預設只貼該眼。支援的單眼表單會依選擇切換眼別。有明確對照時可帶入晶體，IOL 常數可在選項中手動啟用。
4. 原站出現條款或 reCAPTCHA 時，由使用者自行處理。在原站核對欄位後，按下計算。

[跨站帶入操作說明](docs/user-guide.md#cross-site-measurements)

## 保存、匯出公式結果

1. 在**資料 → 選項**勾選**貼上後自動擷取結果**，貼上後自行在原站計算。此選項預設關閉，在本次 Chrome 工作階段共用。仍可在**結果**頁啟用單頁擷取，或手動**擷取目前結果**。
2. 在**目前檢查**核對關聯，選擇眼別與晶體型號。預設顯示**全部度數**，逐一標出各公式最接近目標的預測術後 SE，等距並列。
3. **歷次比較**預設開啟**目標摘要**，依日期並排相同 Patient ID 的已保存與暫存檢查。各公式有唯一最近值時，顯示該度數及 SE。點單筆 IOL 度數可切到**同度數看公式**，點公式名稱可切到**同公式看度數**，點 SE 可回查原紀錄。按**回到摘要**即可返回。**原始測量**將 **Kavg** 列在 K1、K2 上方。淡化與收合不影響統計。要排除某次檢查，請在**選擇檢查**取消勾選。
4. 在**全部紀錄**依關聯狀態、網站、病人或眼別篩選，再從**匯出目前篩選**下載 JSON 或 CSV。JSON 保留完整紀錄結構，CSV 每列對應一個候選項目。

[擷取、匯出格式及驗證範圍](docs/calculation-results.md)

在支援的計算網站點擊工具列圖示會開啟可拖曳、縮放的懸浮窗。收合後仍可查看病人 ID、檢驗日期及標有眼別的**貼上**按鈕。在其他頁面點擊圖示則開啟較寬的工作台。介面預設英文，標題右上角可切換繁體中文。

## 切換病人與管理紀錄

點頂端病人列，可從**本次匯入**或**最近使用**選取檢查，也可依病人 ID 或姓名搜尋所有暫存與已保存紀錄。同一人有多次檢查時，展開清單後再選取需要的那一筆。只瀏覽清單不會切換測量。

同一 Chrome 使用者設定檔的視窗與分頁共用一份工作副本。任一面板切換病人或修改數值，其他面板也會同步。目標分頁與貼上眼別由各面板分別選擇。切換病人後，原站欄位會保留原值，請核對病人和眼別再按**貼上**。

- **管理 → 暫存資料** 會逐筆保留匯入資料及編輯內容。勾選同一位病人的測量，按**歸戶並保存**，即可存入既有或新增的病人紀錄。
- **管理 → 已保存** 可新增病人與測量、編輯、複製、刪除紀錄，並從**備份**選單匯入或匯出已保存資料。修改歷史測量後，按**保存修改**可選擇**另存新測量**或**更新原測量**。

## PDF／圖片辨識

PDF 先顯示每頁縮圖，**每批最多選三頁**。程式先讀原生文字與座標；影像型或文字不足的頁面自動交給 OCR。預設是隨擴充功能打包、可離線執行的 **PP-OCRv6 Small**，也可選 Tiny。

辨識過程顯示處理階段與經過時間。核對頁提供來源影像及 OD／OS 欄位；實際 OCR 信心分數低於 **85%** 的欄位以暗紅色提示。原生 PDF 或沒有提供分數的模型不會產生假信心分數。

主要測試報告為 **ZEISS IOLMaster 700**：一份原生文字 PDF、一份掃描 PDF。已在實際載入擴充功能的環境，比對代表頁面的 18 項共同數值，結果為 18/18；這不是所有報告、儀器或影像品質的普遍準確率。Argos 已支援部分網站的測量儀器偏好，尚未作為 OCR 報告種類獨立驗證。[測試範圍](docs/user-guide.md#report-types-and-validation)與[驗證紀錄](docs/validation-evidence.md#iolmaster-700-report-checks)。

## 儲存與雲端選項

關閉面板後仍可取用暫存資料。重新啟動 Chrome、重新載入、更新或停用擴充功能都可能清空暫存。請在結束工作前保存要保留的紀錄。已保存的病人資料庫、設定與 API 金鑰存於擴充功能本機儲存空間，**沒有加密**。

本機 OCR 不需雲端帳號。Gemini 與官方 PaddleOCR API 為選配，正常設定只需金鑰／Token 與模型選項，設定頁可展開申請說明。真正送出雲端圖像請求前才會確認上傳。選了雲端服務也不會把可直接解析的原生 PDF 自動上傳。

個案與病人資料庫使用 `biometry-clipboard` **1.3**，含報告摘要時使用 **1.4**，可匯入 1.0–1.4。單筆測量可匯出供 Python kit 讀取。計算紀錄另存於本機，可從**結果**頁匯出。[備份格式](docs/interchange.md) · [biometry-parser 交換方式](docs/parser-exchange.md) · [計算結果資料格式](schemas/biometry-calculation-runs.schema.json)

## 從原始碼建置

需要 Node.js **22.13 以上**，開發環境已使用 Node.js 24 與 npm 驗證；首次下載套件及模型需要網路。

```sh
npm ci
npm run vendor:ocr
npm run check
```

完成後在 Chrome 載入 `dist`。`npm run dev` 僅啟動開發介面，不會安裝擴充功能。完整流程及架構請見[開發說明](docs/development.md)與 [v0.4.0 架構檢視](docs/architecture-review-0.4.0.md)。其餘文件見[文件索引](docs/README.md)。

`npm ci` 會安裝鎖定版本的 [iol-database v2.0.0](https://github.com/eyeduck-ai/iol-database/tree/v2.0.0) 純資料套件。Clip 將晶體型號、各站選單名稱與各公式預設值打包，供離線查詢。其他專案可直接讀取同一份 [JSON](https://github.com/eyeduck-ai/iol-database/blob/v2.0.0/data/iol.json) 與 [JSON Schema](https://github.com/eyeduck-ai/iol-database/blob/v2.0.0/schemas/iol.schema.json)。[ESCRS 七公式查詢](data/README.md) 涵蓋 645 個原站選項。

GitHub：[eyeduck-ai/biometry-clip](https://github.com/eyeduck-ai/biometry-clip)。
