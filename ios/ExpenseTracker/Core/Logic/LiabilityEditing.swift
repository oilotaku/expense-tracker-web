import Foundation

/// POST /liabilities and PATCH /liabilities/{uid} body. `amount` nil → the key is left out
/// (synthesized encodeIfPresent), so PATCH keeps the stored amount.
struct LiabilityWrite: Encodable {
    let name: String
    let amount: Money?
    let interest_rate: Money?
}

/// Liability form → request body (S120-13). A paid-off liability (amount 0) can still be renamed and
/// have its rate changed: its amount is read-only and not sent, since the API only accepts amounts > 0.
enum LiabilityEditing {
    enum Problem: Error, Equatable {
        case emptyName, nonPositiveAmount, invalidRate

        var message: String {
            switch self {
            case .emptyName: "請輸入名稱"
            case .nonPositiveAmount: "金額需大於 0"
            case .invalidRate: "利率格式錯誤"
            }
        }
    }

    static func isPaidOff(_ amount: Decimal) -> Bool { amount <= 0 }

    /// `original` is the stored amount when editing, nil for a new liability.
    static func body(name: String, amount: String, rate: String, original: Decimal?) -> Result<LiabilityWrite, Problem> {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return .failure(.emptyName) }
        let paidOff = original.map(isPaidOff) ?? false
        var sendAmount: Decimal?
        if !paidOff {
            guard let a = AmountParsing.parseAmount(amount), a > 0 else { return .failure(.nonPositiveAmount) }
            sendAmount = a
        }
        let r = rate.isEmpty ? nil : AmountParsing.parseAmount(rate)
        if !rate.isEmpty && r == nil { return .failure(.invalidRate) }
        return .success(LiabilityWrite(name: n, amount: sendAmount.map(Money.init), interest_rate: r.map(Money.init)))
    }
}
