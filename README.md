# iPad 電量監控站

設定步驟 8 的 Google Apps Script 排程後，系統約每 30 分鐘從 Jamf Pro 讀取全校 iPad 上次回報的電量，找出可能「充電線沒插好或壞掉」的平板。不用每天登入 Jamf，打開網頁就知道今天要去檢查哪幾台；畫面顯示的是上次回報的電量，不一定是此刻的電量。

- 石門國小的正式網站：https://cagoooo.github.io/ipad-battery-monitor/
- 開源授權：MIT（可以自由使用、修改、分享，請保留 `LICENSE` 裡的原作者標示）
- 不用架主機、不用付費：GitHub Actions 抓資料，GitHub Pages 放網頁，Google Apps Script 當鬧鐘

## 它會做什麼

1. 設定步驟 8 後，**約每 30 分鐘**登入 Jamf，讀全校平板上次回報的電量與回報時間。若未設定，GitHub 內建排程約每 6 小時作為備援，且可能延遲。
2. 每次抓資料時，也請所有平板立刻回報一次電量（選用，開機又連上 Wi-Fi 的平板幾分鐘內就會回報，下一輪就看得到）。
3. 依下表標出有問題的平板，整理成「今天要去檢查的平板」清單和「充電車總覽」。
4. 有新問題時推播到 Google Chat 聊天室（選用）。
5. 點任何一台平板，詳情窗有「🔧 到 Jamf 排查這台」按鈕，另開分頁直接跳到這台在 Jamf 的資產頁（網址用 Jamf 行動裝置 ID 組成，例：`…/mobileDevices.html?id=95&o=r`）。登入由網管自己輸入帳密，公開網頁不存帳密；自動讀取所需的帳密存於 GitHub Secrets。「失聯」和「電量沒回報」兩區清單的每一台，右側也有「🔧 Jamf」按鈕可以直接跳過去，不用先開詳情窗。超過 30 天沒消息的標橘色、超過 60 天標紅色；超過 30 天沒連線的另外列在「優先聯繫」區，最久的排最前面。「充電車總覽」的格子用同一套顏色，需要留意的格子下方也有「🔧Jamf」按鈕。

| 標記 | 條件（數字都可以在 `config.json` 改） |
|---|---|
| 電量危險 | 低於 20% |
| 電量偏低 | 20–49% |
| 半夜沒充飽 | 學生車平板在 0:00–7:30 回報時不到 80%，而且之後沒有回升到 80%；只要之後電量開始上升（比途中最低點多 2% 以上，代表線插好了），之後的下一輪更新（通常約 30 分鐘）就會自動從清單消失 |
| 連續低電量 | 最新一次回報和「至少 2 小時前」的那次回報都低於 50%，而且沒有回升 |
| 淡色提醒 | 超過 3 天（72 小時，`softStaleHours`）沒回報電量，但還沒到 5 天：格子保留原本電量顏色，只加淺色點線外框與「N天」小標，不列入失聯、不加 Jamf 按鈕；週末或連假後常見 |
| 失聯 | 超過 5 天（120 小時）沒有回報電量，而且也超過 5 天沒跟 Jamf 聯絡（原為 3 天，但週末或連假放車上沒充電，週一一早整車會被誤標失聯，所以放寬） |
| 電量沒回報 | 超過 5 天沒有回報電量，但 5 天內還有跟 Jamf 聯絡 |

## 列印巡車單

網頁右上角按「🖨️ 列印巡車單」（或直接按 Ctrl+P），會印出 A4 的巡車單：第一頁是今天要檢查的平板清單，附「換線後會充、換一格會充、平板充電孔」勾選欄；後面是每一台充電車的格子圖。要檢查的格子是粗框加 □，電量很久沒回報的是虛線框，每格也用一個字標出問題（危、低、夜、續、久），黑白印表機也看得懂。

## 分享卡片與新版本通知

- **分享到 LINE、Facebook**：網頁已設定好分享卡片（`site/og.png`，1200×630）。部署時程式會自動把卡片網址換成你自己專案的網址。圖上有石門國小的字樣，別校可以換成自己的圖，檔名維持 `og.png`、尺寸 1200×630。
- **新版本通知**：網頁有 Service Worker，斷線時可開啟網頁框架；電量資料需連線取得，無法在重新開頁後離線查看。改了網頁程式要發布新版時，下面 5 個地方的版本號要一起改（例：`1.3.0` → `1.3.1`）：`site/version.json`、`site/sw.js` 的 `VERSION`、`site/app.js` 的 `APP_VERSION`、`site/index.html` 的 `?v=` 和頁尾版本號。老師開著網頁時，最晚 5 分鐘內會跳出「有新版本」提示，按「立即更新」就會載入新版。網頁會連線讀取最新發布的資料，但電量仍以平板上次回報時間為準。

## 檔案說明

| 檔案 | 用途 |
|---|---|
| `config.json` | **學校名稱、分車規則、判斷門檻。別校只要改這個檔** |
| `scripts/fetch_jamf.py` | 從 Jamf 抓資料、判斷問題、推播（只用 Python 標準函式庫） |
| `.github/workflows/monitor.yml` | GitHub 自動流程：抓資料 → 發布網頁 |
| `site/` | 網頁（純 HTML／CSS／JS，讀 `data.json`） |
| `gas/Code.gs` | Apps Script 鬧鐘：每 30 分鐘叫 GitHub 跑一次（GitHub 內建排程常延遲好幾小時，只當每 6 小時的備援） |

---

## 給其他學校：改成自己的版本

大約需要 30～60 分鐘。需要：一個 GitHub 帳號、Jamf Pro 管理權限；若要設定約每 30 分鐘自動更新，還需要 Google 帳號完成步驟 8。

### ⚠️ 開始前先確認：平板名稱不能有學生姓名

GitHub 免費帳號的網頁一定是**公開的**，知道網址的人都看得到（已設定不讓搜尋引擎收錄）。網頁會顯示 Jamf 裡的**裝置名稱**和**使用者名稱**。

- ✅ 可以：`SMES-STU3-12`、`STU3-12`、`英語車-05`
- ❌ 不行：`王小明的 iPad`、使用者欄位填學生姓名或學號

如果你們學校的平板是用學生姓名命名，請先在 Jamf 改成編號再使用。

### 步驟 1：複製這個專案

到 https://github.com/cagoooo/ipad-battery-monitor 按右上角綠色的 **Use this template → Create a new repository**，名稱例如 `ipad-battery-monitor`，選 **Public**。

> 用 Fork 也可以，但 Fork 出來的專案預設會關掉自動流程，要到 **Actions** 分頁按「I understand my workflows, go ahead and enable them」。

### 步驟 2：準備學校的 Jamf 帳號

準備學校平常登入 Jamf Pro 使用的管理帳號、密碼和 Jamf 網址。石門國小目前就是使用這種方式，不需要另外申請 API 用戶端。帳號需要有讀取行動裝置的權限；若要啟用定期請平板回報，也需要能傳送清查要求。

帳號與密碼請依下一步存入 GitHub Secrets，不要寫進程式碼或貼到對話中。

### 步驟 3：把帳密放進 GitHub 保險箱

到你的專案 **Settings → Secrets and variables → Actions**：

**Secrets 分頁**（機密，儲存後無法再直接查看原值；需要更換時重新設定）：

| 名稱 | 填什麼 |
|---|---|
| `JAMF_URL` | 你們的 Jamf 網址，例如 `https://xxxx.jamfcloud.com`（結尾不要加 `/`） |
| `JAMF_USER` / `JAMF_PASSWORD` | 步驟 2 準備的 Jamf 管理帳號和密碼 |
| `GCHAT_WEBHOOK` | 選填：Google Chat 聊天室的 Webhook 網址（步驟 7） |

**Variables 分頁**（一般設定，選用）：

| 名稱 | 填什麼 |
|---|---|
| `JAMF_SEND_UPDATE_INVENTORY` | 填 `1` 就會每隔一段時間請所有平板立刻回報電量 |
| `JAMF_UPDATE_INTERVAL_MIN` | 多久請一次，預設 `30`（分鐘） |

### 步驟 4：改 `config.json`

在 GitHub 網頁上點 `config.json` → 右上角鉛筆圖示編輯：

- `school`：學校簡稱、全名、處室，會顯示在網頁標題和頁尾。
- `carts`：分車規則。`prefix` 是 Jamf 使用者名稱或裝置名稱裡的代號，`label` 是網頁上顯示的車名。
  - 代號要在名稱開頭，或前後有 `-`、`_`，例如 `STU3-12`、`SMES-STU3-12` 都會分到 `STU3`。
  - 名稱最後一段數字會當成車上的格號（`STU3-12` 就是 12 號）。
  - `kind` 填 `student` 會列入待檢查清單和推播；填 `teacher` 只顯示、不推播。
  - 對不到任何代號的平板會歸到「其他」。
- `thresholds`、`night`：判斷門檻和半夜的時間範圍，不確定就先不要改。

改完按 **Commit changes**。

### 步驟 5：開啟網頁發布

到 **Settings → Pages**，**Source** 選 **GitHub Actions**。

### 步驟 6：第一次執行

到 **Actions** 分頁 → 左邊選「iPad 電量監控（每 30 分鐘）」→ **Run workflow**。全新架站第一次執行時，勾選「首次架站且資料檔不存在時，建立空白紀錄」；只有網站的資料檔回應 404 才會建立空白紀錄。大約 1 分鐘後變綠色勾勾，網頁就在：

```
https://你的GitHub帳號.github.io/你的專案名稱/
```

變紅色叉叉的話，點進去看是哪一步失敗。最常見的是 Jamf 網址、帳密打錯，或步驟 5 沒開。

### 步驟 7（選用）：Google Chat 推播

在 Google Chat 建一個聊天室 → 聊天室名稱旁的選單 → **應用程式與整合 → Webhook** → 新增，複製網址，存成步驟 3 的 `GCHAT_WEBHOOK`。之後學生機有新問題（電量危險、半夜沒充飽、連續低電量）就會推播。同一台平板只有出現新的問題標記才會再通知（例如從「電量危險」多了「半夜沒充飽」），問題解除後又出現也會再通知，不會因為平板每小時回報就重複推播。「半夜沒充飽」每晚各算一次：前一晚通知過、隔天半夜還是沒充飽，會再提醒一次。

### 步驟 8（建議）：用 Google 鬧鐘取代 GitHub 排程

GitHub 內建的定時執行常常晚好幾個小時才跑，所以石門改用 Google Apps Script 當鬧鐘：

1. **建 GitHub 金鑰**：GitHub 右上角頭像 → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
   - Repository access：**Only select repositories**，只選這個專案
   - Permissions：**Actions** 設 **Read and write**，其他都不用
   - 複製產生的金鑰（`github_pat_` 開頭）
2. **建 Apps Script**：到 https://script.google.com 新增專案，把 `gas/Code.gs` 的內容貼進去，找到 `var REPO = ...` 那一行，將引號內的值改成「你的帳號/你的專案名稱」。
3. **存金鑰**：左邊齒輪「專案設定」→ 最下面「指令碼屬性」→ 新增屬性，名稱 `GITHUB_TOKEN`，值貼上金鑰。
4. **啟動**：回到編輯器，上方函式選 `setup` → 執行 → 照畫面按「審查權限 → 允許」。

設定完成後，Apps Script 會約每 30 分鐘觸發；執行時間可能延遲。如果觸發失敗，請到 Apps Script「執行項目」查看錯誤；若金鑰已過期，請到 GitHub 換一把新金鑰並更新指令碼屬性。

---

## 隱私與安全

- Jamf 帳號和密碼放在 GitHub Secrets；步驟 8 使用的 GitHub 金鑰放在 Apps Script 指令碼屬性，不要把它們寫進程式碼。
- 網頁只顯示裝置名稱、使用者名稱、機型、電量和回報時間，不顯示序號、網路位址、UDID。
- 「到 Jamf 排查」按鈕需要 Jamf 主機網址，所以公開的 `data.json` 會帶有 Jamf 網址（取自 Secret `JAMF_URL`，或 `config.json` 的選填欄位 `jamfConsoleUrl`）；這只是登入頁網址，沒有帳密進不去。
- 每台電量紀錄保留 14 天：最近 48 小時的回報全部保留，更舊的每 3 小時留一筆。

## 授權

MIT License，詳見 [`LICENSE`](LICENSE)。歡迎各校改成自己的版本，也歡迎回饋改進建議。

---

Made with ❤️ by [阿凱老師](https://cagoooo.github.io/Akai/)・桃園市龍潭區石門國民小學
