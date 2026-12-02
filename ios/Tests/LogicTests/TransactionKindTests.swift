import Foundation
import XCTest
@testable import ExpenseTrackerLogic

/// The fields of the app's `Transaction` that these types decode; extra keys in the JSON are ignored
/// exactly as in the app (Transaction itself also needs the app's date strategy).
private struct Row: Decodable {
    let transaction_uid: UUID
    let amount: Money
    let transaction_type: TransactionKind
    let trade: TradeSummary?
}

/// Same shape as GET /transactions' `data`.
private struct Page: Decodable {
    let items: [Row]
    let total: Int
}

private func transactionJSON(_ uid: String, type: String, amount: String, category: String? = "null", trade: String? = "null") -> String {
    var fields = [
        #""transaction_uid": "\#(uid)""#,
        #""account_uid": "a0000000-0000-0000-0000-000000000001""#,
        #""transaction_date": "2026-12-02T00:00:00+08:00""#,
        #""description": """#,
        #""amount": "\#(amount)""#,
        #""transaction_type": "\#(type)""#,
        #""payment_method": """#,
        #""tags": []"#,
        #""transfer_group_uid": null"#,
        #""transfer_direction": null"#,
        #""transfer_counterpart_account_uid": null"#,
    ]
    if let category { fields.append(#""category_uid": \#(category)"#) }
    if let trade { fields.append(#""trade": \#(trade)"#) }
    return "{" + fields.joined(separator: ", ") + "}"
}

private let buySummary = """
{"asset_trade_uid": "b0000000-0000-0000-0000-000000000001", "side": "buy", "asset_name": "台積電",
 "asset_type": "stock", "input_quantity": "10.0000", "input_unit": "股"}
"""

private func summary(side: String, name: String = "台積電", quantity: String = "10.0000", unit: String = "股") throws -> TradeSummary {
    let json = """
    {"asset_trade_uid": "b0000000-0000-0000-0000-000000000001", "side": "\(side)", "asset_name": "\(name)",
     "asset_type": "stock", "input_quantity": "\(quantity)", "input_unit": "\(unit)"}
    """
    return try JSONDecoder().decode(TradeSummary.self, from: Data(json.utf8))
}

private func decodeKind(_ raw: String) throws -> TransactionKind {
    try JSONDecoder().decode([TransactionKind].self, from: Data("[\"\(raw)\"]".utf8))[0]
}

private func encodedKind(_ kind: TransactionKind) throws -> String {
    String(decoding: try JSONEncoder().encode([kind]), as: UTF8.self)
}

final class TransactionKindTests: XCTestCase {
    // MARK: S130-22 a type this build doesn't know

    func test_S130_22_unknownTypeInTheListKeepsTheWholeListDecodable() throws {
        let json = """
        {"items": [
          \(transactionJSON("10000000-0000-0000-0000-000000000001", type: "expense", amount: "120.00", category: "\"c0000000-0000-0000-0000-000000000001\"")),
          \(transactionJSON("10000000-0000-0000-0000-000000000002", type: "dividend", amount: "500.00")),
          \(transactionJSON("10000000-0000-0000-0000-000000000003", type: "income", amount: "42546.00", category: "\"c0000000-0000-0000-0000-000000000002\""))
        ], "total": 3}
        """
        let page = try JSONDecoder().decode(Page.self, from: Data(json.utf8))

        XCTAssertEqual(page.total, 3)
        XCTAssertEqual(page.items.map(\.transaction_type), [.expense, .unknown("dividend"), .income])
        XCTAssertEqual(page.items.map(\.amount.value), [dec("120"), dec("500"), dec("42546")])
        XCTAssertEqual(page.items[0].transaction_uid, UUID(uuidString: "10000000-0000-0000-0000-000000000001"))
        XCTAssertEqual(page.items[2].transaction_uid, UUID(uuidString: "10000000-0000-0000-0000-000000000003"))
        XCTAssertNil(page.items[1].trade)
    }

    func test_S130_22_unknownTypeKeepsTheRawString() throws {
        XCTAssertEqual(try decodeKind("dividend"), .unknown("dividend"))
        XCTAssertEqual(try decodeKind("Income"), .unknown("Income"))
        XCTAssertEqual(try decodeKind(""), .unknown(""))
        XCTAssertEqual(TransactionKind.unknown("dividend").rawValue, "dividend")
    }

    func test_S130_22_unknownRowReadsOtherWithAnUnsignedAmount() {
        let kind = TransactionKind.unknown("dividend")
        XCTAssertEqual(kind.label, "其他")
        XCTAssertEqual(kind.headline(trade: nil), "其他")
        XCTAssertEqual(kind.amountSign(transferOut: false, trade: nil), "")
    }

    func test_S130_22_unknownRowCannotBeEditedOrDeleted() {
        let kind = TransactionKind.unknown("dividend")
        XCTAssertFalse(kind.isEditable)
        XCTAssertNotNil(kind.editBlockedNotice)
    }

    // MARK: decoding the known types

    func test_knownTypesDecode() throws {
        XCTAssertEqual(try decodeKind("income"), .income)
        XCTAssertEqual(try decodeKind("expense"), .expense)
        XCTAssertEqual(try decodeKind("transfer"), .transfer)
        XCTAssertEqual(try decodeKind("trade"), .trade)
    }

    func test_tradeRowWithSummaryDecodes() throws {
        let json = "[\(transactionJSON("10000000-0000-0000-0000-000000000004", type: "trade", amount: "102145.00", trade: buySummary))]"
        let row = try XCTUnwrap(JSONDecoder().decode([Row].self, from: Data(json.utf8)).first)

        XCTAssertEqual(row.transaction_type, .trade)
        let trade = try XCTUnwrap(row.trade)
        XCTAssertEqual(trade.asset_trade_uid, UUID(uuidString: "b0000000-0000-0000-0000-000000000001"))
        XCTAssertEqual(trade.side, "buy")
        XCTAssertEqual(trade.asset_name, "台積電")
        XCTAssertEqual(trade.asset_type, "stock")
        XCTAssertEqual(trade.input_quantity.value, dec("10"))
        XCTAssertEqual(trade.input_unit, "股")
    }

    func test_tradeRowWithNullSummaryDecodes() throws {
        let json = "[\(transactionJSON("10000000-0000-0000-0000-000000000005", type: "trade", amount: "100.00", trade: "null"))]"
        let row = try XCTUnwrap(JSONDecoder().decode([Row].self, from: Data(json.utf8)).first)
        XCTAssertEqual(row.transaction_type, .trade)
        XCTAssertNil(row.trade)
    }

    func test_tradeRowWithoutTheSummaryKeyDecodes() throws {
        let json = "[\(transactionJSON("10000000-0000-0000-0000-000000000006", type: "trade", amount: "100.00", trade: nil))]"
        let row = try XCTUnwrap(JSONDecoder().decode([Row].self, from: Data(json.utf8)).first)
        XCTAssertEqual(row.transaction_type, .trade)
        XCTAssertNil(row.trade)
    }

    func test_tradeSummaryWithAnUnexpectedSideStillDecodes() throws {
        let trade = try summary(side: "split")
        XCTAssertEqual(TransactionKind.trade.amountSign(transferOut: false, trade: trade), "")
        XCTAssertEqual(TransactionKind.trade.headline(trade: trade), "買賣 台積電 10 股")
    }

    // MARK: encoding: only what the app may send

    func test_writableTypesEncodeAsTheirRawString() throws {
        XCTAssertEqual(try encodedKind(.income), #"["income"]"#)
        XCTAssertEqual(try encodedKind(.expense), #"["expense"]"#)
        XCTAssertEqual(try encodedKind(.transfer), #"["transfer"]"#)
    }

    func test_tradeCannotBeEncoded() {
        XCTAssertThrowsError(try JSONEncoder().encode([TransactionKind.trade])) { error in
            XCTAssertTrue(error is EncodingError, "\(error)")
        }
    }

    func test_unknownCannotBeEncoded() {
        XCTAssertThrowsError(try JSONEncoder().encode([TransactionKind.unknown("dividend")])) { error in
            XCTAssertTrue(error is EncodingError, "\(error)")
        }
    }

    func test_writableRoundTrips() throws {
        let data = try JSONEncoder().encode(TransactionKind.writable)
        XCTAssertEqual(try JSONDecoder().decode([TransactionKind].self, from: data), TransactionKind.writable)
    }

    // MARK: type options

    func test_recordFormOptionsAreIncomeExpenseTransfer() {
        XCTAssertEqual(TransactionKind.writable, [.income, .expense, .transfer])
        XCTAssertEqual(TransactionKind.writable.map(\.label), ["收入", "支出", "轉帳"])
    }

    func test_onlyIncomeExpenseTransferAreWritable() {
        XCTAssertTrue(TransactionKind.income.isWritable)
        XCTAssertTrue(TransactionKind.expense.isWritable)
        XCTAssertTrue(TransactionKind.transfer.isWritable)
        XCTAssertFalse(TransactionKind.trade.isWritable)
        XCTAssertFalse(TransactionKind.unknown("dividend").isWritable)
    }

    func test_listFilterAddsTradeButNeverUnknown() {
        XCTAssertEqual(TransactionKind.filterable, [.income, .expense, .transfer, .trade])
        XCTAssertEqual(TransactionKind.trade.label, "買賣")
    }

    func test_idIsTheRawString() {
        XCTAssertEqual(TransactionKind.income.id, "income")
        XCTAssertEqual(TransactionKind.trade.id, "trade")
        XCTAssertEqual(TransactionKind.unknown("dividend").id, "dividend")
    }

    // MARK: trade rows in the list

    func test_buyRowReadsBuyNameQuantityWithMinus() throws {
        let trade = try summary(side: "buy")
        XCTAssertEqual(TransactionKind.trade.headline(trade: trade), "買入 台積電 10 股")
        XCTAssertEqual(TransactionKind.trade.amountSign(transferOut: false, trade: trade), "-")
    }

    func test_sellRowReadsSellNameQuantityWithPlus() throws {
        let trade = try summary(side: "sell", name: "鴻海", quantity: "2.0000")
        XCTAssertEqual(TransactionKind.trade.headline(trade: trade), "賣出 鴻海 2 股")
        XCTAssertEqual(TransactionKind.trade.amountSign(transferOut: true, trade: trade), "+")
    }

    func test_tradeQuantityDropsTrailingZerosOnly() throws {
        XCTAssertEqual(TransactionKind.trade.headline(trade: try summary(side: "buy", name: "黃金", quantity: "0.5000", unit: "錢")),
                       "買入 黃金 0.5 錢")
        XCTAssertEqual(TransactionKind.trade.headline(trade: try summary(side: "sell", name: "0050", quantity: "1000.1250")),
                       "賣出 0050 1000.125 股")
    }

    func test_tradeWithoutUnitHasNoTrailingSpace() throws {
        XCTAssertEqual(TransactionKind.trade.headline(trade: try summary(side: "buy", name: "基金A", quantity: "3.5000", unit: "")),
                       "買入 基金A 3.5")
    }

    func test_tradeWithoutSummaryReadsTradeWithAnUnsignedAmount() {
        XCTAssertEqual(TransactionKind.trade.headline(trade: nil), "買賣")
        XCTAssertEqual(TransactionKind.trade.amountSign(transferOut: false, trade: nil), "")
    }

    func test_tradeRowsAreManagedOnTheAssetsScreen() {
        XCTAssertFalse(TransactionKind.trade.isEditable)
        XCTAssertEqual(TransactionKind.trade.editBlockedNotice, "請到 更多 → 資產 / 負債 管理")
    }

    // MARK: existing rows keep their behaviour

    func test_existingRowsHaveNoHeadlineOverride() {
        XCTAssertNil(TransactionKind.income.headline(trade: nil))
        XCTAssertNil(TransactionKind.expense.headline(trade: nil))
        XCTAssertNil(TransactionKind.transfer.headline(trade: nil))
    }

    func test_existingRowSigns() {
        XCTAssertEqual(TransactionKind.income.amountSign(transferOut: false, trade: nil), "+")
        XCTAssertEqual(TransactionKind.expense.amountSign(transferOut: false, trade: nil), "-")
        XCTAssertEqual(TransactionKind.transfer.amountSign(transferOut: true, trade: nil), "-")
        XCTAssertEqual(TransactionKind.transfer.amountSign(transferOut: false, trade: nil), "+")
    }

    func test_existingRowsStayEditable() {
        for kind in [TransactionKind.income, .expense, .transfer] {
            XCTAssertTrue(kind.isEditable, "\(kind)")
            XCTAssertNil(kind.editBlockedNotice, "\(kind)")
        }
    }
}
