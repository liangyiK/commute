# 給接手代理的說明

自用的通勤網站。功能、算法和限制都在 `說明.md`，先讀那份。這裡寫部署方式和不能碰的地方。

## 現況

- 網站本體全部在 `public/`，原生 ES module，沒有套件、沒有建置步驟、沒有 `package.json`。
- `public/_worker.js` 是 Cloudflare Pages 的後端（advanced mode），只處理 `/api/*`。金鑰只在這裡從環境變數讀。
- 沒有後端或沒有金鑰時，網站照樣能用：雙北公車倒數由瀏覽器直接抓公開檔，其他地方的公車、捷運、臺鐵看事先打包的時刻表。少的是捷運倒數、臺鐵誤點、雙北以外的公車即時到站和「找更多走法」。
- 全台的公車、捷運、臺鐵資料在 2026-12-26 用真實資料上線，格式在 `docs/全台分工.md`。`.github/workflows/data.yml` 會定期更新並提交到 `main`：臺鐵每週一，公車和捷運每月 2 日。
- **高雄市公車在 TDX 沒有班表，只有即時到站**，所以要接上後端才排得出來。2026-12-27 12:34 在 Cloudflare Pages 正式站查美麗島站到高雄車站，26A 從郵政總局（捷運美麗島站）上車，畫面顯示「23 分後進站，即時」。同日 `check.html` 的臺北捷運倒數和臺鐵誤點檢查均通過。
- Cloudflare Pages 正式站：<https://tw-commute.pages.dev/>。專案 `tw-commute` 已連結 GitHub `liangyiK/commute`，從 `main` 自動部署 `public/`，Preview branch 設為 `None`。
- 沒有後端的版本放在 GitHub Pages：<https://liangyik.github.io/commute/>，來源是 `gh-pages` 分支，內容等於 `main` 的 `public/`。

## 更新 GitHub Pages

先把 `main` 推上去，再把 `public/` 做成 `gh-pages` 的下一個提交。不要強制推送。

```bash
git fetch origin gh-pages
git push origin "$(git commit-tree HEAD:public -p origin/gh-pages -m '更新網站')":refs/heads/gh-pages
```

## 部署到 Cloudflare Pages（從 GitHub）

一定要用 GitHub 連結部署，不要用拖曳上傳或 `wrangler pages deploy` 建專案。用上傳建立的專案之後不能改接 GitHub，自動更新的班次就不會進到網站；官方的進階模式說明也寫透過 Git 部署才會啟用 `_worker.js`。

1. 使用者登入 Cloudflare。授權 Cloudflare 讀 GitHub 時由使用者自己按，**只選 `liangyiK/commute` 這一個倉庫**。用免費方案，不買網域、不升級。
2. **Workers & Pages > Create application**，在頁面下方選繼續到 Pages（**Get started** 或 **Continue to Pages**），再選 **Import an existing Git repository**，選這個倉庫。不要建成 Workers 專案，後端是照 Pages 寫的。
3. 設定值：

   | 欄位 | 值 |
   |---|---|
   | Project name | `tw-commute`，被用掉就換一個 |
   | Production branch | `main` |
   | Framework preset | 不選 |
   | Build command | 留空 |
   | Build output directory | `public` |
   | Root directory | 留空 |

4. 部署完，打開 `網址/api/status`。要看到 `{"pass":false,"key":false,"right":false}`。如果是網頁或 404，代表後端沒有跑，先查輸出資料夾是不是 `public`。
5. 到專案設定的分支部署控制（branch control），把 Preview branch 設成 **None**。不然 `gh-pages` 和 `claude/*` 這些分支每次更新都會多部署一次，而 `gh-pages` 裡沒有 `public`，會一直失敗。
6. **Settings > Variables and Secrets > Add**，在 Production 加三項，都選 **Encrypt**：`TDX_ID`、`TDX_SECRET`、`SITE_PASS`。**值由使用者自己貼**：前兩項在 TDX 會員中心的 API 金鑰頁，`SITE_PASS` 由使用者自己取，12 個字以上。代理不要打開或讀取金鑰頁，不要請使用者把值傳過來，也不要寫進檔案或指令。GitHub Secrets 裡雖然有同樣的金鑰，但讀不出來，要再貼一次。
7. 重新部署一次，設定才會生效。
8. 再看 `/api/status`，`pass` 和 `key` 要變成 `true`。`right` 是 `false` 沒關係，直接開網址沒有帶通行碼。

### 部署後要確認的

- 使用者打開 `網址/check.html`，自己輸入通行碼，按「開始檢查」。這一頁只檢查臺北。
- 首頁選高雄市區的起點和終點，白天查一次，市區公車要出現即時到站。沒有的話看 `/api/bus-eta` 回了什麼，相關程式是 `public/_worker.js`、`public/js/feed.js`、`public/js/core.js` 的 `busTimes`。
- 推一個提交到 `main`，確認 Cloudflare 會自己重新部署。
- 新網址不會有舊網址存的家和公司，要重新選一次。GitHub Pages 的舊網址留著當備用。

TDX 每月只有 3 點，用完當月就停用，2026 年 12 月已經用掉約 1.3 點。測試時不要反覆重新整理，不要重跑「更新資料」的公車，「找更多走法」最多按一次。

官方文件：<https://developers.cloudflare.com/pages/get-started/git-integration/>、<https://developers.cloudflare.com/pages/functions/advanced-mode/>

## 不要做的事

- 不要把金鑰、通行碼寫進程式、設定檔、提交訊息或對話。
- 不要拿掉 `_worker.js` 的通行碼檢查和查詢白名單。沒有它們，別人打開網址就會用掉使用者的 TDX 額度。
- 不要讓網站自動呼叫 `route`（找走法）。TDX 免費會員每月只有 3 點，這項怎麼扣點沒有公布，只能由使用者按按鈕觸發。
- 臺北、新北的公車到站走公開檔，不要改成走 TDX。其他縣市才走 TDX。
- 不要加回「建議走法」、幾點出門的提示，或限制只列幾種。使用者要的是一張完整清單，自己看倒數挑。
- 不要加建置工具或套件，除非使用者要求。

## 測試

需要 Node 22 以上。

```powershell
node --test
```

本機看畫面：`node dev/server.mjs`，打開 http://127.0.0.1:8788 ，通行碼 `demo`。公車是真的，捷運倒數和臺鐵是假資料。
