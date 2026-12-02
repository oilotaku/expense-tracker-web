import Foundation

/// A transaction's `transaction_type`. Decoding never fails on the string: a value this build doesn't
/// know (a type added after it shipped) becomes `.unknown(raw)`, so one row can't make the whole list
/// unreadable (S130-22). Only income / expense / transfer can be encoded, since nothing else may be sent:
/// `trade` rows are created by /asset-trades and the API refuses them on /transactions.
enum TransactionKind: Hashable, Codable, Identifiable {
    case income, expense, transfer, trade
    case unknown(String)

    /// Record form (create), and what the offline queue accepts.
    static let writable: [TransactionKind] = [.income, .expense, .transfer]
    /// Transaction list type filter.
    static let filterable: [TransactionKind] = writable + [.trade]

    init(rawValue: String) {
        switch rawValue {
        case "income": self = .income
        case "expense": self = .expense
        case "transfer": self = .transfer
        case "trade": self = .trade
        default: self = .unknown(rawValue)
        }
    }

    var rawValue: String {
        switch self {
        case .income: "income"
        case .expense: "expense"
        case .transfer: "transfer"
        case .trade: "trade"
        case let .unknown(raw): raw
        }
    }

    var id: String { rawValue }

    var label: String {
        switch self {
        case .income: "收入"
        case .expense: "支出"
        case .transfer: "轉帳"
        case .trade: "買賣"
        case .unknown: "其他"
        }
    }

    var isWritable: Bool { Self.writable.contains(self) }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        guard isWritable else {
            throw EncodingError.invalidValue(self, .init(codingPath: encoder.codingPath,
                                                         debugDescription: "transaction_type \(rawValue) can't be sent"))
        }
        var c = encoder.singleValueContainer()
        try c.encode(rawValue)
    }
}

/// `trade` on a transaction row (null on every other row). `side` and `asset_type` stay strings so an
/// unexpected value can't fail the list either.
struct TradeSummary: Codable, Hashable {
    let asset_trade_uid: UUID
    /// "buy" | "sell"
    let side: String
    let asset_name: String
    let asset_type: String
    let input_quantity: Money
    let input_unit: String

    var isBuy: Bool { side == "buy" }
    var isSell: Bool { side == "sell" }
}

// MARK: - Transaction rows

extension TransactionKind {
    /// Rows the edit form and swipe-to-delete handle. The API answers 409 to editing or deleting a trade
    /// row, and an unknown type can't be sent back.
    var isEditable: Bool { isWritable }

    /// Shown when a row that can't be edited is tapped.
    var editBlockedNotice: String? {
        switch self {
        case .income, .expense, .transfer: nil
        case .trade: "請到 更多 → 資產 / 負債 管理"
        case .unknown: "這個版本的 App 還不支援這類交易，請到網頁查看"
        }
    }

    /// Text after the date in place of the category: "買入 台積電 10 股" for a trade, "其他" for an
    /// unknown type; nil keeps the existing category / transfer text.
    func headline(trade: TradeSummary?) -> String? {
        switch self {
        case .income, .expense, .transfer:
            return nil
        case .unknown:
            return label
        case .trade:
            guard let trade else { return label }
            let side = trade.isBuy ? "買入" : trade.isSell ? "賣出" : label
            // "10.0000" → "10", "0.5000" → "0.5"; Decimal throughout, no Double.
            let quantity = NSDecimalNumber(decimal: trade.input_quantity.value).stringValue
            let amount = trade.input_unit.isEmpty ? quantity : "\(quantity) \(trade.input_unit)"
            return "\(side) \(trade.asset_name) \(amount)"
        }
    }

    /// Sign before the unsigned amount the API sends: a buy takes money out (−), a sell brings it in (+);
    /// "" when the direction isn't known.
    func amountSign(transferOut: Bool, trade: TradeSummary?) -> String {
        switch self {
        case .income: "+"
        case .expense: "-"
        case .transfer: transferOut ? "-" : "+"
        case .trade: trade?.isBuy == true ? "-" : trade?.isSell == true ? "+" : ""
        case .unknown: ""
        }
    }
}
