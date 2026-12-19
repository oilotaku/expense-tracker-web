import Foundation
import XCTest
@testable import ExpenseTrackerLogic

/// v1.6.0 帳戶排序模式（propose-v1.6.0 S160-14～18；→ ADR-0011）。
final class AccountReorderTests: XCTestCase {
    private let 中信 = UUID(), 台新 = UUID(), 日幣 = UUID(), 歷史 = UUID()
    private var all: [UUID] { [中信, 台新, 日幣, 歷史] }

    func test_S160_14_moveSecondToTop() {
        var r = AccountReorder()
        r.start(with: all)
        r.move(fromOffsets: IndexSet(integer: 1), toOffset: 0)
        XCTAssertEqual(r.current, [台新, 中信, 日幣, 歷史])
        XCTAssertEqual(r.finish(), [台新, 中信, 日幣, 歷史])
        XCTAssertEqual(r.mode, .saving)
    }

    func test_S160_14_moveDownMatchesOnMoveSemantics() {
        // SwiftUI onMove：toOffset 是「移動前」清單中要插在其前面的位置
        XCTAssertEqual(AccountReorder.move(all, fromOffsets: IndexSet(integer: 0), toOffset: 2), [台新, 中信, 日幣, 歷史])
        XCTAssertEqual(AccountReorder.move(all, fromOffsets: IndexSet(integer: 0), toOffset: 4), [台新, 日幣, 歷史, 中信])
        XCTAssertEqual(AccountReorder.move(all, fromOffsets: IndexSet([0, 2]), toOffset: 4), [台新, 歷史, 中信, 日幣])
    }

    func test_S160_14_unchangedOrderNeedsNoRequest() {
        var r = AccountReorder()
        r.start(with: all)
        r.move(fromOffsets: IndexSet(integer: 1), toOffset: 0)
        r.move(fromOffsets: IndexSet(integer: 0), toOffset: 2)
        XCTAssertNil(r.finish())
        XCTAssertEqual(r.mode, .idle)
    }

    func test_S160_15_deleteDisabledWhileReordering() {
        var r = AccountReorder()
        XCTAssertTrue(r.allowsDelete)
        r.start(with: all)
        XCTAssertFalse(r.allowsDelete)
        r.move(fromOffsets: IndexSet(integer: 3), toOffset: 0)
        _ = r.finish()
        XCTAssertFalse(r.allowsDelete)  // saving
        r.failed(message: "x")
        XCTAssertTrue(r.allowsDelete)
    }

    func test_S160_16_failureRestoresOriginalOrder() {
        var r = AccountReorder()
        r.start(with: all)
        r.move(fromOffsets: IndexSet(integer: 1), toOffset: 0)
        _ = r.finish()
        r.failed(message: "帳戶清單已變更，請重新整理後再排序")
        XCTAssertEqual(r.mode, .idle)
        XCTAssertEqual(r.current, all)
        XCTAssertEqual(r.error, "帳戶清單已變更，請重新整理後再排序")
    }

    func test_S160_16_cancelRestoresWithoutRequest() {
        var r = AccountReorder()
        r.start(with: all)
        r.move(fromOffsets: IndexSet(integer: 1), toOffset: 0)
        r.cancel()
        XCTAssertEqual(r.mode, .idle)
        XCTAssertEqual(r.current, all)
        XCTAssertNil(r.error)
    }

    func test_S160_17_cannotStartOfflineOrWithOneAccount() {
        XCTAssertFalse(AccountReorder.canStart(isOnline: false, accountCount: 4))
        XCTAssertFalse(AccountReorder.canStart(isOnline: true, accountCount: 1))
        XCTAssertTrue(AccountReorder.canStart(isOnline: true, accountCount: 2))
        XCTAssertEqual(AccountReorder.offlineHint, "需要連線才能排序")
    }

    func test_S160_18_successAdoptsServerOrder() {
        var r = AccountReorder()
        r.start(with: all)
        r.move(fromOffsets: IndexSet(integer: 1), toOffset: 0)
        _ = r.finish()
        let server = [台新, 中信, 歷史, 日幣]
        r.succeeded(serverOrder: server)
        XCTAssertEqual(r.mode, .idle)
        XCTAssertEqual(r.current, server)
        XCTAssertNil(r.error)
        XCTAssertTrue(r.needsReload)
        r.didReload()
        XCTAssertFalse(r.needsReload)
    }
}
