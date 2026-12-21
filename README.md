# Portfolio Lab 4.0 GitHub Edition
## 部署
1. 解壓縮，開啟空白 GitHub repository 畫面中的 uploading an existing file。上傳 requirements.txt、update.py、quant.py、valuation.py、watchlist.json、README.md 以及 site 資料夾。不可上傳私人持股備份。本專案網站會公開股票名單與分析數據。
2. 確認 .github/workflows/update.yml 已上傳。若瀏覽器不支援隱藏資料夾，使用 Add file > Create new file，檔名輸入 .github/workflows/update.yml，將解壓後的該檔案內容原樣貼上，Commit changes。確認路徑正確。
3. Settings > Pages > Source: GitHub Actions。若 Actions 無法執行，確認 Settings > Actions > General 允許 actions，workflow permissions 允許寫入；不要任意修改其他安全設定。
4. Actions > Update and publish Portfolio Lab > Run workflow。確認執行與部署成功後，在 Settings > Pages > Visit site 開啟網站。
5. Safari 分享 > 加入主畫面。持股數量及成本只存目前瀏覽器 localStorage，可匯出 JSON 備份；清除網站資料可能遺失，沒有跨裝置同步。
## 更新
平日 UTC 22:30完整資料/五因子更新，UTC 14–21 時每小時第10、40分更新 30 分鐘報價。不是即時行情，沒有保證頻率，可能在假日執行。每日完整執行保存估值及五因子歷史至 site/data.json。Actions 存取 Yahoo Finance 可能被限流、失效或資料缺漏；全數失敗時舊網站保持不變。頁面每五分鐘讀取已發布資料，按鈕不觸發 GitHub workflow。若要立即抓新資料，使用 Actions > Run workflow。觀察名單與同業可改 watchlist.json。
## 模型及隱私
網站公開，不提供個人登入保護。勿上傳私人數量、成本、備份、API 密碼。請確認資料供應商允許使用與發布，若需受授權資料改用合適供應商。歷史 P/E 使用四季 EPS 與財報期末延後90天估計，可能有拆股、重編、期間缺漏；不保證五年。缺值不是零。五因子非 Seeking Alpha 官方分數。股權 DCF 為 CFO-capex 近似，不適用銀行、ETF、REIT、負 FCF 等。盤中只更新價格，基本面/評分依最近完整更新。Email、銀行專屬模型、歷史 Forward P/E 未實作。僅供研究。GitHub 架構非永續資料保證。
