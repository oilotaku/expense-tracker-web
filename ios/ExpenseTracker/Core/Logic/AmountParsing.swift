import Foundation

/// Amount input → Decimal. Foundation only: compiled into the app and into the `swift test` package.
enum AmountParsing {
    private static let posix = Locale(identifier: "en_US_POSIX")

    /// "7,400.5" → 7400.5, no rounding; nil when empty or not a number. Zero and negatives pass through.
    static func parse(_ s: String) -> Decimal? {
        let cleaned = s.replacingOccurrences(of: ",", with: "").trimmingCharacters(in: .whitespaces)
        guard !cleaned.isEmpty else { return nil }
        return Decimal(string: cleaned, locale: posix)
    }

    /// Money fields: `parse` rounded to cents, since the API accepts at most 2 decimal places.
    static func parseAmount(_ s: String) -> Decimal? {
        parse(s).map(roundToCents)
    }

    /// Half away from zero at the third decimal (NSDecimalRound `.plain`): 1.005 → 1.01, -1.005 → -1.01.
    static func roundToCents(_ value: Decimal) -> Decimal {
        var input = value
        var out = Decimal()
        NSDecimalRound(&out, &input, 2, .plain)
        return out
    }

    /// Keypad expression (digits, ".", ÷ × − +) with × ÷ before + −; nil when empty, invalid or ≤ 0.
    static func evaluate(_ expr: String) -> Decimal? {
        var terms: [Decimal] = []
        var ops: [Character] = []
        var number = ""
        func flush() -> Bool {
            guard let v = Decimal(string: number, locale: posix) else { return false }
            terms.append(v)
            number = ""
            return true
        }
        for ch in expr {
            if "÷×−+".contains(ch) {
                if !flush() { return nil }
                ops.append(ch)
            } else {
                number.append(ch)
            }
        }
        if number.isEmpty { if !ops.isEmpty { ops.removeLast() } } else if !flush() { return nil }
        guard !terms.isEmpty else { return nil }

        var sums: [Decimal] = [terms[0]]
        var signs: [Character] = []
        for (i, op) in ops.enumerated() where i + 1 < terms.count {
            let rhs = terms[i + 1]
            switch op {
            case "×": sums[sums.count - 1] *= rhs
            case "÷":
                if rhs == 0 { return nil }
                sums[sums.count - 1] /= rhs
            default:
                signs.append(op)
                sums.append(rhs)
            }
        }
        var result = sums[0]
        for (i, s) in signs.enumerated() { result = s == "+" ? result + sums[i + 1] : result - sums[i + 1] }
        let rounded = roundToCents(result)
        return rounded > 0 ? rounded : nil
    }
}
