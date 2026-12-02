import Foundation

/// Holding types the API accepts. Lives here rather than in Models.swift so the unit conversion that
/// trades depend on runs under `swift test`.
enum AssetType: String, Codable, CaseIterable, Identifiable {
    case stock, us_stock, metal, fund
    var id: String { rawValue }

    /// Input units the API accepts for this type (backend `unit_conversion`); the first is the form default.
    var units: [String] {
        switch self {
        case .stock: ["張", "股"]
        case .us_stock: ["股"]
        case .metal: ["錢", "兩"]
        case .fund: ["單位"]
        }
    }

    /// Base units (股 / 錢 / 單位) in one `unit`: 1 張 = 1000 股, 1 兩 = 10 錢, everything else 1.
    /// nil when this type doesn't use `unit`.
    func baseUnits(per unit: String) -> Decimal? {
        guard units.contains(unit) else { return nil }
        switch (self, unit) {
        case (.stock, "張"): return 1000
        case (.metal, "兩"): return 10
        default: return 1
        }
    }
}

/// POST /asset-trades/buy body.
struct AssetTradeBuyRequest: Encodable, Equatable {
    let account_uid: UUID
    let asset_type: AssetType
    let name: String
    let input_quantity: Money
    let input_unit: String
    let amount: Money
    /// "YYYY-MM-DD" (Asia/Taipei)
    let trade_date: String
}

/// POST /asset-trades/sell body.
struct AssetTradeSellRequest: Encodable, Equatable {
    let account_uid: UUID
    let financial_asset_uid: UUID
    let input_quantity: Money
    let input_unit: String
    let amount: Money
    /// "YYYY-MM-DD" (Asia/Taipei)
    let trade_date: String
}

/// Buy / sell form input → request body, the sell estimate, and the texts the trade screens show.
/// Decimal throughout, never Double. The cost rule must match backend `asset_quantity.sell_cost`.
enum TradeInput {
    /// Shown next to the disabled buy / sell / delete controls while offline.
    static let offlineNotice = "買賣需要連線"
    /// Added to a 409 from deleting a trade when the server's reason doesn't already say what to do.
    static let deleteNewerFirst = "請先刪除這檔較新的成交"

    enum Problem: Error, Equatable {
        case noAccount, emptyName, nameTooLong, invalidQuantity, tooManyQuantityDecimals, invalidUnit
        case invalidAmount, tooManyAmountDecimals, exceedsHolding, futureDate

        var message: String {
            switch self {
            case .noAccount: "請選擇新台幣帳戶"
            case .emptyName: "請輸入代號或名稱"
            case .nameTooLong: "代號或名稱最多 100 字"
            case .invalidQuantity: "數量需大於 0"
            case .tooManyQuantityDecimals: "數量最多 4 位小數"
            case .invalidUnit: "這類資產不能用這個單位"
            case .invalidAmount: "金額需大於 0"
            case .tooManyAmountDecimals: "金額最多 2 位小數"
            case .exceedsHolding: "賣出數量超過持有數量"
            case .futureDate: "成交日期不能晚於今天"
            }
        }
    }

    // MARK: Quantities and cost

    /// Quantity in the holding's base unit; nil when the type doesn't use `unit`.
    static func baseQuantity(_ quantity: Decimal, type: AssetType, unit: String) -> Decimal? {
        type.baseUnits(per: unit).map { quantity * $0 }
    }

    /// Average cost of selling `sellBase` of `heldBase` (both base units). The *remaining* principal is
    /// rounded half-up to the cent and kept at ≥ 0.01; cost = principal − remaining, so selling a holding
    /// off in pieces adds back up to the principal (1,000 over 3 shares → 333.33, 333.33, 333.34).
    /// Selling everything costs the whole principal.
    static func sellCost(principal: Decimal, sellBase: Decimal, heldBase: Decimal) -> Decimal {
        if sellBase >= heldBase { return principal }
        let remaining = rounded(principal * (heldBase - sellBase) / heldBase, scale: 2)
        return principal - max(remaining, cent)
    }

    struct SellEstimate: Equatable {
        let cost: Decimal
        /// nil until a valid amount is entered.
        let gain: Decimal?
        let soldAll: Bool
    }

    /// nil when the holding has no principal, the quantity or unit isn't valid, or it's more than is held.
    static func estimateSell(type: AssetType, heldBase: Decimal, principal: Decimal?, quantity: String, unit: String,
                             amount: String) -> SellEstimate? {
        guard let principal, heldBase > 0,
              case let .success(q) = parseQuantity(quantity),
              let sold = baseQuantity(q, type: type, unit: unit), sold <= heldBase else { return nil }
        let cost = sellCost(principal: principal, sellBase: sold, heldBase: heldBase)
        var gain: Decimal?
        if case let .success(a) = parseAmount(amount) { gain = a - cost }
        return SellEstimate(cost: cost, gain: gain, soldAll: sold == heldBase)
    }

    /// Hint under the sell quantity field: nil while it's empty or valid, so it doesn't nag before anything is typed.
    static func sellQuantityProblem(type: AssetType, heldBase: Decimal, quantity: String, unit: String) -> Problem? {
        guard !quantity.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        if case let .failure(p) = soldQuantity(type: type, heldBase: heldBase, quantity: quantity, unit: unit) { return p }
        return nil
    }

    // MARK: Request bodies

    /// `tradeDate` and `today` are "YYYY-MM-DD" in Asia/Taipei.
    static func buyRequest(accountUID: UUID?, type: AssetType, name: String, quantity: String, unit: String, amount: String,
                           tradeDate: String, today: String) -> Result<AssetTradeBuyRequest, Problem> {
        guard let accountUID else { return .failure(.noAccount) }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        // Same as 登錄已持有的部位: US tickers are upper-case; fund codes are case-sensitive and kept as typed.
        let normalized = type == .us_stock ? trimmed.uppercased() : trimmed
        guard !normalized.isEmpty else { return .failure(.emptyName) }
        // The API counts code points (max_length=100).
        guard normalized.unicodeScalars.count <= 100 else { return .failure(.nameTooLong) }
        let q: Decimal
        switch parseQuantity(quantity) {
        case let .success(v): q = v
        case let .failure(p): return .failure(p)
        }
        guard type.baseUnits(per: unit) != nil else { return .failure(.invalidUnit) }
        let a: Decimal
        switch parseAmount(amount) {
        case let .success(v): a = v
        case let .failure(p): return .failure(p)
        }
        guard tradeDate <= today else { return .failure(.futureDate) }
        return .success(AssetTradeBuyRequest(account_uid: accountUID, asset_type: type, name: normalized,
                                             input_quantity: Money(q), input_unit: unit, amount: Money(a),
                                             trade_date: tradeDate))
    }

    /// `heldBase` is the holding's `base_quantity`; `tradeDate` and `today` are "YYYY-MM-DD" in Asia/Taipei.
    static func sellRequest(accountUID: UUID?, assetUID: UUID, type: AssetType, heldBase: Decimal, quantity: String,
                            unit: String, amount: String, tradeDate: String,
                            today: String) -> Result<AssetTradeSellRequest, Problem> {
        guard let accountUID else { return .failure(.noAccount) }
        let q: Decimal
        switch soldQuantity(type: type, heldBase: heldBase, quantity: quantity, unit: unit) {
        case let .success(v): q = v
        case let .failure(p): return .failure(p)
        }
        let a: Decimal
        switch parseAmount(amount) {
        case let .success(v): a = v
        case let .failure(p): return .failure(p)
        }
        guard tradeDate <= today else { return .failure(.futureDate) }
        return .success(AssetTradeSellRequest(account_uid: accountUID, financial_asset_uid: assetUID,
                                              input_quantity: Money(q), input_unit: unit, amount: Money(a),
                                              trade_date: tradeDate))
    }

    // MARK: Gain sign and text

    enum Tone: Equatable { case gain, loss, even }

    static func tone(_ value: Decimal) -> Tone {
        value > 0 ? .gain : value < 0 ? .loss : .even
    }

    /// "+1,000.00", "-3,000.00", "0.00".
    static func signedText(_ value: Decimal) -> String {
        let v = rounded(value, scale: 2)
        let sign = v > 0 ? "+" : v < 0 ? "-" : ""
        return sign + grouped(abs(v))
    }

    /// VoiceOver wording: "賺 1,000.00 元" / "賠 3,000.00 元".
    static func spokenGain(_ value: Decimal?) -> String {
        guard let value else { return "未計損益" }
        switch tone(value) {
        case .gain: return "賺 \(grouped(value)) 元"
        case .loss: return "賠 \(grouped(abs(value))) 元"
        case .even: return "損益 0 元"
        }
    }

    // MARK: Result and list texts

    /// "100 股" (trailing zeros dropped), or just the number when there's no unit.
    static func quantityText(_ quantity: Decimal, unit: String) -> String {
        let n = NSDecimalNumber(decimal: quantity).stringValue
        return unit.isEmpty ? n : "\(n) \(unit)"
    }

    static func buyDoneMessage(name: String, quantity: Decimal, unit: String) -> String {
        "已買入 \(name) \(quantityText(quantity, unit: unit))"
    }

    /// Uses the server's realized gain, not the estimate.
    static func sellDoneMessage(name: String, quantity: Decimal, unit: String, gain: Decimal?, removed: Bool) -> String {
        var s = "已賣出 \(name) \(quantityText(quantity, unit: unit))"
        if let gain {
            s += "，損益 \(signedText(gain))"
        } else {
            s += "（此持股沒有本金，未計損益）"
        }
        if removed { s += "，持股已全部賣出" }
        return s
    }

    static func sideLabel(_ side: String) -> String {
        switch side {
        case "buy": "買入"
        case "sell": "賣出"
        default: "買賣"
        }
    }

    /// Message for a failed DELETE /asset-trades/{uid}. A 409 keeps the server's reason when it already says
    /// what to do or isn't about order (account deleted, holding edited by hand); an order conflict without a
    /// hint, or no reason at all, gets "請先刪除這檔較新的成交".
    static func deleteFailureMessage(status: Int, detail: String) -> String {
        let d = detail.trimmingCharacters(in: .whitespacesAndNewlines)
        guard status == 409 else { return d }
        if d.isEmpty || d.hasPrefix("HTTP ") { return "只能刪除這檔最近一筆成交，\(deleteNewerFirst)" }
        if d.contains("請先刪除") { return d }
        if d.contains("最近一筆") { return "\(d)，\(deleteNewerFirst)" }
        return d
    }

    // MARK: Realized gains screen

    /// This year plus every year with a sell, newest first.
    static func yearOptions(current: Int, tradeDates: [String]) -> [Int] {
        Array(Set([current] + tradeDates.compactMap { Int($0.prefix(4)) })).sorted(by: >)
    }

    /// Months (1...12) that have a trade, from "YYYY-MM-DD" dates.
    static func monthsWithTrades(_ tradeDates: [String]) -> Set<Int> {
        Set(tradeDates.compactMap { Int($0.dropFirst(5).prefix(2)) })
    }

    // MARK: Helpers

    private static let cent = Decimal(string: "0.01", locale: Locale(identifier: "en_US_POSIX"))!

    /// > 0 with at most 4 decimals (the API's precision).
    private static func parseQuantity(_ s: String) -> Result<Decimal, Problem> {
        guard let v = AmountParsing.parse(s), v > 0 else { return .failure(.invalidQuantity) }
        guard rounded(v, scale: 4) == v else { return .failure(.tooManyQuantityDecimals) }
        return .success(v)
    }

    /// Sell quantity as typed (input unit), once it's > 0, uses a unit the holding takes and isn't more than is held.
    private static func soldQuantity(type: AssetType, heldBase: Decimal, quantity: String,
                                     unit: String) -> Result<Decimal, Problem> {
        let q: Decimal
        switch parseQuantity(quantity) {
        case let .success(v): q = v
        case let .failure(p): return .failure(p)
        }
        guard let sold = baseQuantity(q, type: type, unit: unit) else { return .failure(.invalidUnit) }
        guard sold <= heldBase else { return .failure(.exceedsHolding) }
        return .success(q)
    }

    /// > 0 with at most 2 decimals; not rounded, so what's sent is what was typed.
    private static func parseAmount(_ s: String) -> Result<Decimal, Problem> {
        guard let v = AmountParsing.parse(s), v > 0 else { return .failure(.invalidAmount) }
        guard rounded(v, scale: 2) == v else { return .failure(.tooManyAmountDecimals) }
        return .success(v)
    }

    /// Half away from zero (NSDecimalRound `.plain`), i.e. Python's ROUND_HALF_UP.
    private static func rounded(_ value: Decimal, scale: Int) -> Decimal {
        var input = value
        var out = Decimal()
        NSDecimalRound(&out, &input, scale, .plain)
        return out
    }

    /// Non-negative value → "1,234,567.50".
    private static func grouped(_ value: Decimal) -> String {
        let plain = NSDecimalNumber(decimal: rounded(value, scale: 2)).stringValue
        let parts = plain.split(separator: ".", omittingEmptySubsequences: false)
        let integer = String(parts[0])
        let fraction = (parts.count > 1 ? String(parts[1]) : "").padding(toLength: 2, withPad: "0", startingAt: 0)
        var out: [Character] = []
        for (i, ch) in integer.reversed().enumerated() {
            if i > 0 && i % 3 == 0 { out.append(",") }
            out.append(ch)
        }
        return String(out.reversed()) + "." + fraction
    }
}
