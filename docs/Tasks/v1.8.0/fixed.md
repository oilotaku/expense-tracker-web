# fixed — v1.8.0

## §1 — iOS 經 DDNS 網址開啟時讀很久才顯示「離線中」（既存自 iOS 1.2.2）

- **time**: 2027-01-02T00:30:00+08:00
- **commit**: `47fbf24`
- **files**: `ios/ExpenseTracker/Core/Logic/ServerRoute.swift`、`ios/ExpenseTracker/Core/ServerResolver.swift`、`ios/ExpenseTracker/Core/APIClient.swift`、`ios/ExpenseTracker/Core/AppState.swift`、`ios/Tests/LogicTests/ServerRouteTests.swift`、`ios/project.yml`
- **問題**: 使用者回報用 `http://<DDNS 網域>:3000` 連線時「慢慢卡卡」「開啟時讀很久，然後出現離線中」。伺服器端與外網線路都正常（外部主機每 10 秒連一次，24 小時 7920 次 0 失敗；API 9~20ms）。
- **根因**: 手機開著 Tailscale DNS 時，隔一陣子再開 App 的第一次網域查詢會卡住：6 次樣本都是「DNS 伺服器 0.4 秒內回覆 → 18~37 秒後手機才送出連線 → 連線一到就通」，延遲落在回覆回到手機之前（手機端看不到，屬推論；另有一次是連線回覆在手機剛醒時沒送達）。App 端把這個短暫卡頓放大：所有請求逾時 20 秒、失敗即標離線、之後每 30 秒才重新檢查一次。
- **修正**: （1）送請求前先等手機自己的解析 2 秒；沒回應就由 App 以 IP 直連 `1.1.1.1`／`8.8.8.8` 的 DNS-over-HTTPS 查出目前位址，改連該位址並把原網域放在 Host 標頭、cookie 手動帶上與存回；兩者都查不到才用上次成功的位址。只對 http＋網域名稱生效（https 憑證綁網域、IP 位址不需解析），判定結果沿用 60 秒，請求失敗即重判。（2）讀取（GET）逾時 20 → 10 秒並自動重試一次；寫入維持 20 秒且不自動重送（後端沒有冪等鍵）。（3）離線後重新檢查的間隔由固定 30 秒改成 3、6、12、24、30 秒。判斷規則在 `Core/Logic`，18 個邏輯測試。iOS 版號 1.5.1（build 11）。
- **rule**: NONE
- **後續**: App 端連線程式在這台開發機無法編譯，靠 `ios-build.yml` 驗證能否建置；「解析卡住時改連位址」要在實機上確認（含登入 cookie 是否正常）。解析卡住時，伺服器網域會送給 Cloudflare／Google 的公開 DNS 查詢。換 IP 後 DDNS 更新前的空窗 App 救不了。另見：存一筆後總覽查詢重複 2~3 輪（未修）。
