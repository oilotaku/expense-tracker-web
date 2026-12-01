import Foundation

/// Pydantic serializes Decimal as a JSON string; accept numbers too.
struct Money: Codable, Hashable, Comparable {
    var value: Decimal

    init(_ value: Decimal) { self.value = value }

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let s = try? c.decode(String.self), let d = Decimal(string: s, locale: Locale(identifier: "en_US_POSIX")) {
            value = d
        } else if let d = try? c.decode(Double.self) {
            value = Decimal(d)
        } else {
            throw DecodingError.dataCorruptedError(in: c, debugDescription: "invalid decimal")
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        try c.encode(NSDecimalNumber(decimal: value).stringValue)
    }

    var double: Double { NSDecimalNumber(decimal: value).doubleValue }

    static func < (a: Money, b: Money) -> Bool { a.value < b.value }
    static let zero = Money(0)
}
