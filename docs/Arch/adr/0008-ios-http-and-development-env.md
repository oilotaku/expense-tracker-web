# ADR-0008: iOS 允許 http 連線、線上維持 `APP_ENV=development`（登記放寬）

- **狀態**：Accepted（追認既有現況；使用者 2026-11-13 選擇 http、2026-12-01 同意登記放寬）
- **日期**：2026-12-01
- **決策者**：使用者；本次 session（Claude Code）代筆，待人類複核

## 背景（Context）

- 使用者要在外網用 iOS App 直連自架主機。主機對外只有 http（DDNS + port 轉發），沒有公開的 HTTPS 入口；
  既有的 HTTPS 入口只在私有網路內可達。
- iOS 1.2.2 起伺服器位址不再擋 `http://`，`Info.plist` 加 `NSAllowsArbitraryLoads`（對所有網域關閉 ATS）。
- http 登入能運作，是因為線上 `APP_ENV=development` → `backend/app/core/cookies.py` 不加 `Secure`。
  同一個設定同時造成：不送 HSTS、CSP 含 `'unsafe-eval'` 與 `ws:`、不加 `upgrade-insecure-requests`、
  啟動 fail-fast 不擋 development 預設金鑰（→ CORE-032、CORE-116、CORE-128）。
- 以上三件事互相綁定，過去分別記在掃描報告與維運紀錄，沒有單一真相；本 ADR 是唯一寫處，其他地方寫 `→ ADR-0008`。

## 決策（Decision）

- **保留 iOS 走 http**，接受明文傳輸風險（帳號密碼、cookie、記帳資料在公網路段未加密）。使用者已知悉。
- **線上維持 `APP_ENV=development`**，作為對 CORE-116 / CORE-128 的登記放寬，直到公開 HTTPS 入口建好為止。
- **ATS 維持全域 `NSAllowsArbitraryLoads`**，不縮成單一網域例外：伺服器位址由使用者在 App 內輸入，
  不寫進公開 repo（`NSExceptionDomains` 必須把網域寫進 `Info.plist`）。
- 放寬的前提（任一不成立就要重審本 ADR）：
  - 線上 `JWT_SECRET_KEY`、`INTERNAL_TRIGGER_SECRET` 必須是自行產生的值，不是程式內的 development 預設值
    （2026-12-01 於執行中的容器比對確認兩者皆非預設值）。
  - `/api/docs`、`/api/openapi.json` 不得經對外入口可達（2026-12-01 確認經前端入口為 404）。
- **解除條件**：公開 HTTPS 入口上線後，iOS 改回只接受 https、移除 ATS 例外、線上改 `APP_ENV=production`
  並重建前端映像（CSP / HSTS 在 build 時寫入，只改執行環境變數不生效）。屆時本 ADR 改 Superseded。

## 拒絕方案（Rejected Alternatives）

- **只走私有網路的 HTTPS 入口**：外網使用時每台裝置都要先連上私有網路，使用者不接受這個前置步驟。
- **立刻架公開 HTTPS（反向代理 + 憑證）**：動態 DNS 網域與其他用戶共用憑證簽發額度、ISP 是否放行 80/443 未知，
  需要先實測；列為獨立版本，不在這次處理。
- **`NSExceptionDomains` 只放行單一網域**：要把主機網域寫進公開 repo，與「伺服器位址不進版控」的既有做法牴觸。
- **新增獨立開關控制 cookie `Secure`、把 `APP_ENV` 改 production**：`upgrade-insecure-requests` 與 HSTS
  仍會讓 http 存取失效，等於要再開更多開關把 production 的保護逐項關掉，比維持 development 並登記更難追蹤。

## 後果（Consequences）

- 公網路段的登入資訊與資料可被側錄；風險由使用者承擔。
- `NSAllowsArbitraryLoads` 也讓 `Core/QuoteService.swift` 直連的第三方報價來源失去 ATS 強制（目前皆為 https 網址，
  行為不變，但日後誤填 http 不會被系統擋下）。
- `/harness-scan` 對 cookie `Secure`、CSP、HSTS、fail-fast 的告警在解除條件達成前視為已登記（`→ ADR-0008`），
  不逐次修。**若有人把 cookie 改成一律 `Secure`，iOS 走 http 會變成登入成功但下一個請求 401。**
- 前端映像在 CI 以 `APP_ENV=development` 建置（`.github/workflows/ci.yml`），解除時要一併改。
