# 給接手代理的說明

自用的通勤網站。功能、算法和限制都在 `說明.md`，先讀那份。這裡寫部署方式和不能碰的地方。

## 現況

- 網站本體全部在 `public/`，原生 ES module，沒有套件、沒有建置步驟、沒有 `package.json`。
- `public/_worker.js` 是 Cloudflare Pages 的後端（advanced mode），只處理 `/api/*`。金鑰只在這裡從環境變數讀。
- 沒有後端或沒有金鑰時，網站照樣能用：公車倒數由瀏覽器直接抓臺北市公開檔，捷運看內建時刻表。少的是捷運倒數、臺鐵班次和「找更多走法」。
- **目前只有臺北、新北的公車和捷運。** 全台版正在做，資料格式和分工在 `docs/全台分工.md`。新程式不要寫死雙北。
- 還沒有部署過 Cloudflare。使用者還沒有 Cloudflare 帳號。
- 沒有後端的版本放在 GitHub Pages：<https://liangyik.github.io/commute/>，來源是 `gh-pages` 分支，內容等於 `main` 的 `public/`。

## 更新 GitHub Pages

先把 `main` 推上去，再把 `public/` 做成 `gh-pages` 的下一個提交。不要強制推送。

```bash
git fetch origin gh-pages
git push origin "$(git commit-tree HEAD:public -p origin/gh-pages -m '更新網站')":refs/heads/gh-pages
```

## 部署到 Cloudflare Pages（從 GitHub）

用 GitHub 連結部署，不要用後台的拖曳上傳：官方的進階模式說明寫的是透過 Git 部署才會啟用 `_worker.js`，拖曳上傳有沒有帶到後端沒有寫清楚。

1. 請使用者自己註冊並登入 Cloudflare，再授權 Cloudflare 讀這一個 GitHub 倉庫就好。
2. **Workers & Pages > Create application**，在頁面下方選繼續到 Pages，再選 **Import an existing Git repository**，選這個倉庫。
3. 設定值：

   | 欄位 | 值 |
   |---|---|
   | Production branch | `main` |
   | Framework preset | 不選 |
   | Build command | 留空 |
   | Build output directory | `public` |
   | Root directory | 留空 |

4. 部署完，打開 `網址/api/status`。要看到 `{"pass":false,"key":false,"right":false}` 這樣的內容。如果是網頁或 404，代表後端沒有跑，先查輸出資料夾是不是 `public`。
5. **Settings > Variables and Secrets** 加三項，都選 **Encrypt**：`TDX_ID`、`TDX_SECRET`、`SITE_PASS`。**值由使用者自己貼**，不要請他傳給你，也不要寫進檔案或指令。
6. 重新部署一次，設定才會生效。
7. 再看 `/api/status`，`pass` 和 `key` 要變成 `true`。最後請使用者用手機打開 `網址/check.html` 按「開始檢查」。

官方文件：<https://developers.cloudflare.com/pages/get-started/git-integration/>、<https://developers.cloudflare.com/pages/functions/advanced-mode/>

## 不要做的事

- 不要把金鑰、通行碼寫進程式、設定檔、提交訊息或對話。
- 不要拿掉 `_worker.js` 的通行碼檢查和查詢白名單。沒有它們，別人打開網址就會用掉使用者的 TDX 額度。
- 不要讓網站自動呼叫 `route`（找走法）。TDX 免費會員每月只有 3 點，這項怎麼扣點沒有公布，只能由使用者按按鈕觸發。
- 不要把公車到站改回走 TDX。
- 不要加建置工具或套件，除非使用者要求。

## 測試

需要 Node 22 以上。

```powershell
node --test
```

本機看畫面：`node dev/server.mjs`，打開 http://127.0.0.1:8788 ，通行碼 `demo`。公車是真的，捷運倒數和臺鐵是假資料。
