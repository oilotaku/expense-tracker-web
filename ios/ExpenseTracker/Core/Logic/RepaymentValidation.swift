import Foundation

enum RepaymentValidation {
    /// The amount to send for a liability repayment, or nil when it can't be sent:
    /// must parse, be > 0 and not exceed what's left (paying exactly the remainder settles it).
    static func validAmount(_ input: String, remaining: Decimal) -> Decimal? {
        guard let a = AmountParsing.parseAmount(input), a > 0, a <= remaining else { return nil }
        return a
    }
}
