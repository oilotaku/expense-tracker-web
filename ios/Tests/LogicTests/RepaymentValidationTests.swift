import Foundation
import XCTest
@testable import ExpenseTrackerLogic

final class RepaymentValidationTests: XCTestCase {
    private let remaining = dec("7400")

    func test_S120_14_amountEqualToRemainingIsAccepted() {
        XCTAssertEqual(RepaymentValidation.validAmount("7400", remaining: remaining), dec("7400"))
    }

    func test_S120_14_thousandsSeparatorEqualToRemainingIsAccepted() {
        XCTAssertEqual(RepaymentValidation.validAmount("7,400", remaining: remaining), dec("7400"))
    }

    func test_S120_14_overRemainingByOneCentIsRejected() {
        XCTAssertNil(RepaymentValidation.validAmount("7400.01", remaining: remaining))
    }

    func test_S120_14_zeroIsRejected() {
        XCTAssertNil(RepaymentValidation.validAmount("0", remaining: remaining))
    }

    func test_S120_14_negativeIsRejected() {
        XCTAssertNil(RepaymentValidation.validAmount("-1", remaining: remaining))
    }

    func test_partialRepaymentIsAccepted() {
        XCTAssertEqual(RepaymentValidation.validAmount("100.5", remaining: remaining), dec("100.5"))
    }

    func test_emptyOrNonNumericIsRejected() {
        XCTAssertNil(RepaymentValidation.validAmount("", remaining: remaining))
        XCTAssertNil(RepaymentValidation.validAmount("abc", remaining: remaining))
    }

    func test_comparesAfterRoundingToCents() {
        XCTAssertEqual(RepaymentValidation.validAmount("7400.004", remaining: remaining), dec("7400"))
        XCTAssertNil(RepaymentValidation.validAmount("7400.005", remaining: remaining))
        XCTAssertNil(RepaymentValidation.validAmount("0.004", remaining: remaining))
    }

    func test_paidOffLiabilityRejectsAnyAmount() {
        XCTAssertNil(RepaymentValidation.validAmount("1", remaining: 0))
    }
}
