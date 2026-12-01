import Foundation
import XCTest
@testable import ExpenseTrackerLogic

func dec(_ s: String) -> Decimal {
    Decimal(string: s, locale: Locale(identifier: "en_US_POSIX"))!
}

final class AmountParsingTests: XCTestCase {
    func test_S120_14_thousandsSeparatorParsesTo7400() {
        XCTAssertEqual(AmountParsing.parseAmount("7,400"), dec("7400"))
    }

    func test_plainNumberWithSurroundingSpaces() {
        XCTAssertEqual(AmountParsing.parseAmount("  12.5 "), dec("12.5"))
    }

    func test_emptyOrNonNumericIsNil() {
        XCTAssertNil(AmountParsing.parseAmount(""))
        XCTAssertNil(AmountParsing.parseAmount("   "))
        XCTAssertNil(AmountParsing.parseAmount("abc"))
    }

    func test_roundsHalfUpWhenThirdDecimalIs5() {
        XCTAssertEqual(AmountParsing.parseAmount("1.005"), dec("1.01"))
        XCTAssertEqual(AmountParsing.parseAmount("2.675"), dec("2.68"))
        XCTAssertEqual(AmountParsing.parseAmount("7,400.005"), dec("7400.01"))
    }

    func test_roundsDownWhenThirdDecimalIsBelow5() {
        XCTAssertEqual(AmountParsing.parseAmount("1.004"), dec("1"))
        XCTAssertEqual(AmountParsing.parseAmount("7400.0049"), dec("7400"))
    }

    func test_negativeHalfRoundsAwayFromZero() {
        XCTAssertEqual(AmountParsing.parseAmount("-1.005"), dec("-1.01"))
    }

    func test_roundToCents() {
        XCTAssertEqual(AmountParsing.roundToCents(dec("0.125")), dec("0.13"))
        XCTAssertEqual(AmountParsing.roundToCents(dec("0.124")), dec("0.12"))
        XCTAssertEqual(AmountParsing.roundToCents(dec("42")), dec("42"))
    }

    // Keypad expressions (AmountKeypad.evaluate)

    func test_keypadSingleNumber() {
        XCTAssertEqual(AmountParsing.evaluate("7400"), dec("7400"))
    }

    func test_keypadMultiplicationBeforeAddition() {
        XCTAssertEqual(AmountParsing.evaluate("1+2×3"), dec("7"))
    }

    func test_keypadSubtractionIsLeftAssociative() {
        XCTAssertEqual(AmountParsing.evaluate("10−2−3"), dec("5"))
    }

    func test_keypadResultRoundsToTwoDecimals() {
        XCTAssertEqual(AmountParsing.evaluate("10÷3"), dec("3.33"))
        XCTAssertEqual(AmountParsing.evaluate("1÷8"), dec("0.13"))
    }

    func test_keypadTrailingOperatorIsIgnored() {
        XCTAssertEqual(AmountParsing.evaluate("12+"), dec("12"))
    }

    func test_keypadNilWhenEmptyZeroNegativeOrDivideByZero() {
        XCTAssertNil(AmountParsing.evaluate(""))
        XCTAssertNil(AmountParsing.evaluate("5−5"))
        XCTAssertNil(AmountParsing.evaluate("3−5"))
        XCTAssertNil(AmountParsing.evaluate("10÷0"))
        XCTAssertNil(AmountParsing.evaluate("0.004"))
    }
}
