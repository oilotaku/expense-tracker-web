import XCTest
@testable import ExpenseTrackerLogic

/// 注音等輸入法組字中（有 marked text）不能把欄位內容回寫或截斷，否則第一個注音會被直接上屏。
final class ComposingTextPolicyTests: XCTestCase {
    func testComposingTextIsNotPushedToBinding() {
        XCTAssertNil(ComposingTextPolicy.valueToCommit(fieldText: "ㄊ", isComposing: true, maxLength: 255))
    }

    func testCommittedTextIsPushed() {
        XCTAssertEqual(ComposingTextPolicy.valueToCommit(fieldText: "午餐", isComposing: false, maxLength: 255), "午餐")
    }

    func testMaxLengthAppliedOnlyAfterCommit() {
        let long = String(repeating: "飯", count: 6)
        XCTAssertNil(ComposingTextPolicy.valueToCommit(fieldText: long, isComposing: true, maxLength: 5))
        XCTAssertEqual(ComposingTextPolicy.valueToCommit(fieldText: long, isComposing: false, maxLength: 5), "飯飯飯飯飯")
    }

    func testFieldNotOverwrittenWhileComposing() {
        XCTAssertFalse(ComposingTextPolicy.shouldOverwriteField(fieldText: "午ㄘ", bindingText: "午", isComposing: true))
    }

    func testFieldOverwrittenWhenBindingChangesExternally() {
        XCTAssertTrue(ComposingTextPolicy.shouldOverwriteField(fieldText: "", bindingText: "早餐", isComposing: false))
        XCTAssertFalse(ComposingTextPolicy.shouldOverwriteField(fieldText: "早餐", bindingText: "早餐", isComposing: false))
    }
}
