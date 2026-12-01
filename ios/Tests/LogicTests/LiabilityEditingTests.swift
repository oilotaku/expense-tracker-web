import Foundation
import XCTest
@testable import ExpenseTrackerLogic

private typealias Outcome = Result<LiabilityWrite, LiabilityEditing.Problem>

/// The JSON object the form sends. APIClient's encoder only adds a date strategy, which LiabilityWrite doesn't use.
private func json(_ body: LiabilityWrite) throws -> [String: Any] {
    let data = try JSONEncoder().encode(body)
    return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
}

private func sent(_ outcome: Outcome, file: StaticString = #filePath, line: UInt = #line) throws -> [String: Any] {
    switch outcome {
    case let .success(body): return try json(body)
    case let .failure(problem):
        XCTFail("expected the form to save, got \(problem)", file: file, line: line)
        throw problem
    }
}

private func problem(_ outcome: Outcome) -> LiabilityEditing.Problem? {
    if case let .failure(p) = outcome { return p }
    return nil
}

final class LiabilityEditingTests: XCTestCase {
    // MARK: S120-13 paid-off liability: rename / change rate, amount stays 0

    func test_S120_13_paidOffCanSaveAndSendsNoAmount() throws {
        let body = try sent(LiabilityEditing.body(name: " 車貸（已結清） ", amount: "0", rate: "2.5", original: 0))
        XCTAssertNil(body["amount"])
        XCTAssertEqual(body["name"] as? String, "車貸（已結清）")
        XCTAssertEqual(body["interest_rate"] as? String, "2.5")
        XCTAssertEqual(Set(body.keys), ["name", "interest_rate"])
    }

    func test_S120_13_paidOffIgnoresTheReadOnlyAmountField() throws {
        XCTAssertNil(try sent(LiabilityEditing.body(name: "車貸", amount: "", rate: "", original: 0))["amount"])
        XCTAssertNil(try sent(LiabilityEditing.body(name: "車貸", amount: "500", rate: "", original: 0))["amount"])
    }

    func test_S120_13_paidOffWithBlankNameCannotSave() {
        XCTAssertEqual(problem(LiabilityEditing.body(name: "  ", amount: "0", rate: "", original: 0)), .emptyName)
    }

    func test_S120_13_paidOffWithInvalidRateCannotSave() {
        XCTAssertEqual(problem(LiabilityEditing.body(name: "車貸", amount: "0", rate: "abc", original: 0)), .invalidRate)
    }

    func test_S120_13_isPaidOffOnlyWhenNothingIsLeft() {
        XCTAssertTrue(LiabilityEditing.isPaidOff(0))
        XCTAssertTrue(LiabilityEditing.isPaidOff(dec("0.00")))
        XCTAssertFalse(LiabilityEditing.isPaidOff(dec("0.01")))
    }

    // MARK: S120-13 unpaid liability: unchanged, amount must stay > 0

    func test_S120_13_unpaidWithZeroAmountCannotSave() {
        XCTAssertEqual(problem(LiabilityEditing.body(name: "車貸", amount: "0", rate: "", original: dec("7400"))), .nonPositiveAmount)
    }

    func test_S120_13_unpaidWithEmptyOrNegativeAmountCannotSave() {
        XCTAssertEqual(problem(LiabilityEditing.body(name: "車貸", amount: "", rate: "", original: dec("7400"))), .nonPositiveAmount)
        XCTAssertEqual(problem(LiabilityEditing.body(name: "車貸", amount: "-1", rate: "", original: dec("7400"))), .nonPositiveAmount)
        XCTAssertEqual(problem(LiabilityEditing.body(name: "車貸", amount: "0.004", rate: "", original: dec("7400"))), .nonPositiveAmount)
    }

    func test_S120_13_unpaidWithPositiveAmountSavesAndSendsAmount() throws {
        let body = try sent(LiabilityEditing.body(name: "車貸", amount: "7,000.5", rate: "", original: dec("7400")))
        XCTAssertEqual(body["amount"] as? String, "7000.5")
        XCTAssertEqual(body["name"] as? String, "車貸")
        XCTAssertNil(body["interest_rate"])
    }

    func test_S120_13_unpaidWithBlankNameCannotSave() {
        XCTAssertEqual(problem(LiabilityEditing.body(name: "", amount: "100", rate: "", original: dec("7400"))), .emptyName)
    }

    func test_S120_13_unpaidWithInvalidRateCannotSave() {
        XCTAssertEqual(problem(LiabilityEditing.body(name: "車貸", amount: "100", rate: "年息", original: dec("7400"))), .invalidRate)
    }

    // MARK: new liability: unchanged

    func test_newLiabilityNeedsPositiveAmount() {
        XCTAssertEqual(problem(LiabilityEditing.body(name: "車貸", amount: "0", rate: "", original: nil)), .nonPositiveAmount)
    }

    func test_newLiabilitySendsAmountAndRate() throws {
        let body = try sent(LiabilityEditing.body(name: "車貸", amount: "100", rate: "1.255", original: nil))
        XCTAssertEqual(body["amount"] as? String, "100")
        XCTAssertEqual(body["interest_rate"] as? String, "1.26")
    }

    func test_blankNameIsReportedBeforeAmount() {
        XCTAssertEqual(problem(LiabilityEditing.body(name: " ", amount: "0", rate: "", original: nil)), .emptyName)
    }

    // MARK: LiabilityWrite encoding

    func test_S120_13_liabilityWriteWithNilAmountHasNoAmountKey() throws {
        let data = try JSONEncoder().encode(LiabilityWrite(name: "車貸", amount: nil, interest_rate: nil))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(Set(object.keys), ["name"])
        XCTAssertFalse(String(decoding: data, as: UTF8.self).contains("null"))
    }

    func test_liabilityWriteSendsAmountAsString() throws {
        let body = try json(LiabilityWrite(name: "車貸", amount: Money(dec("7400.50")), interest_rate: Money(dec("2"))))
        XCTAssertEqual(body["amount"] as? String, "7400.5")
        XCTAssertEqual(body["interest_rate"] as? String, "2")
    }
}
