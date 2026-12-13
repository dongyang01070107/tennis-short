# 第 4 題〈網球短盤賽〉即時計分系統

作者：視傳四勤 121253015 陳冬昀  
計分員帳號：`scorer@just.example`  
密碼：老師統一規定的密碼

## 網址

- 觀眾頁：<https://dongyang01070107.github.io/tennis-short/>
- 計分台：<https://dongyang01070107.github.io/tennis-short/score.html>
- 規則測試頁：<https://dongyang01070107.github.io/tennis-short/test.html>
- 原始碼：<https://github.com/dongyang01070107/tennis-short>

GitHub Pages 已從 `main` 分支根目錄發布。計分台登入前，請確認 Firebase Authentication 的已授權網域包含 `dongyang01070107.github.io`。

## 架構與一分的資料流程

```mermaid
flowchart LR
  Scorer[計分台 score.html / score.js] -->|登入| Auth[Firebase Authentication]
  Scorer -->|授權後寫入計分事件與摘要| DB[(Firebase Realtime Database)]
  DB -->|onValue 即時訂閱| Viewer[觀眾頁 index.html / app.js]
  Viewer -->|讀取公開賽事資料| DB
  Rules[rules.js 純計分規則] -->|replay / canApply| Scorer
  Rules -->|describe / standings| Viewer
```

計分員登入後按下某方的「得一分」，計分台先檢查 `canApply`，再透過資料庫交易加入一筆含時間的動作事件，重播該場事件並更新比賽摘要；如果比賽結束，同一交易會記下勝方並釋放場地。觀眾頁透過 `onValue` 訂閱資料庫變更，再由 `rules.js` 的 `describe` 顯示觀眾比分，無須登入或定時重抓。

## 專案檔案

- `index.html`、`app.js`、`style.css`：觀眾頁。
- `score.html`、`score.js`：登入、賽程管理與計分台。
- `rules.js`：不依賴外部程式庫的純計分及排名規則。
- `db.js`：Firebase Authentication／Realtime Database 的初始化、讀寫和即時訂閱。
- `config.js`：Firebase Web app 設定。部署時填入自己的專案設定。
- `database.rules.json`：Realtime Database 安全規則。
- `test.html`：瀏覽器內執行規則測試。

## Realtime Database 資料結構

```text
/
├── meta/                 賽事名稱、建立時間、資料格式版本
├── teams/{teamId}/       隊名與選手假名
├── matches/{matchId}/    階段、雙方隊伍、場地、狀態、比賽狀態摘要、勝方
├── events/{matchId}/{eventId}/ 每一筆計分動作及時間
└── courts/{courtId}/     場地 1、場地 2 目前進行中的比賽代號；空場為 null
```

勝敗場數、得失局數、局差、同戰績隊伍的對戰勝場及名次不寫入資料庫；`rules.js` 的 `standings` 只根據已結束的循環賽逐次計算排名。比賽目前比分摘要會儲存以便即時顯示，但其正確狀態可由事件紀錄交給 `replay` 重算。

## 安全性

`database.rules.json` 設定所有人可讀（`.read: true`），只有已登入使用者可寫（`.write: "auth != null"`）。`matches/{matchId}/status` 的 `.validate` 只接受「未開始」、「進行中」或「已結束」。計分台需用 Firebase Authentication 登入；觀眾頁唯讀。部署前請在 Realtime Database 規則頁發布此檔案內容，並在 Authentication 的設定中加入 Pages 網域。

Firebase Web `firebaseConfig` 會隨前端程式送到瀏覽器，屬於識別 Firebase 專案的公開設定，不是登入憑證。真正的存取限制應由 Authentication 和資料庫安全規則執行。計分員密碼不能放進程式碼或公開儲存庫；本 README 只保留「老師統一規定的密碼」提示。

## 計分規則對應函式

- `ACTIONS`：一般局 A／B 得分，以及搶七 A／B 得分動作。
- `canApply(state, action)`：拒絕已結束後計分、未知一方，以及一般局／搶七使用錯誤動作。
- `replay(events)`：逐筆重播得分事件；一般局顯示 0、15、30、40，40 平後顯示平分／占先；先贏 4 局獲勝。局數到 3:3 自動開始搶七，搶七先到 7 且至少領先 2 分獲勝，最終局數記為 4:3。
- `describe(state)`：產生觀眾比分文字；一般局顯示 15／30／40／平分／占先，搶七分數顯示 1、2、3 等數字。
- `roundRobin(teams)`：產生四隊單循環的 6 場對戰。
- `standings(teams, matches)`：只取已結束循環賽，依序以勝場、同勝場隊伍間對戰勝場、局差、總得局、原隊伍順序排列。

## 測試紀錄

- `test.html`：包含 15 項自動規則測試；頁面會即時列出通過、失敗與總數。最近一次已知結果：15 項通過。
- 兩個視窗即時同步：待部署後實測／待回報。
- 手機離線再恢復：待實測／待回報。
- 未登入不能寫入：待實測／待回報。
- 比分顯示 15、30、40，不是 1、2、3：由自動規則測試涵蓋；部署後觀眾頁驗收待回報。
- 40:40 之後得分顯示「占先」，占先的人失分回到「平分」：由自動規則測試涵蓋；部署後觀眾頁驗收待回報。
- 局數 3:3 自動進入搶七，分數改成 1、2、3：由自動規則測試涵蓋；部署後觀眾頁驗收待回報。

版本：v4
