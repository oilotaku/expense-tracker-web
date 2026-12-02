import Foundation
import XCTest
@testable import ExpenseTrackerLogic

private let account = UUID(uuidString: "a0000000-0000-0000-0000-000000000001")!
private let holding = UUID(uuidString: "f0000000-0000-0000-0000-000000000001")!

/// JSON body as a flat [key: value-as-string] map, so key order doesn't matter.
private func jsonFields<T: Encodable>(_ body: T) throws -> [String: String] {
    let data = try JSONEncoder().encode(body)
    let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    return object.mapValues { "\($0)" }
}

private func sell(type: AssetType = .stock, held: String, quantity: String, unit: String = "股",
                  amount: String = "100", date: String = "2026-12-02", today: String = "2026-12-02",
                  account: UUID? = account) -> Result<AssetTradeSellRequest, TradeInput.Problem> {
    TradeInput.sellRequest(accountUID: account, assetUID: holding, type: type, heldBase: dec(held),
                           quantity: quantity, unit: unit, amount: amount, tradeDate: date, today: today)
}

private func buy(type: AssetType = .stock, name: String = "2330", quantity: String = "100", unit: String = "股",
                 amount: String = "102145", date: String = "2026-12-02", today: String = "2026-12-02",
                 account: UUID? = account) -> Result<AssetTradeBuyRequest, TradeInput.Problem> {
    TradeInput.buyRequest(accountUID: account, type: type, name: name, quantity: quantity, unit: unit,
                          amount: amount, tradeDate: date, today: today)
}

final class TradeInputTests: XCTestCase {
    // MARK: S130-04 partial sell at average cost

    func test_S130_04_sellHalfOf14SharesEstimatesCost18000AndLoss3000() throws {
        let e = try XCTUnwrap(TradeInput.estimateSell(type: .stock, heldBase: dec("14"), principal: dec("36000"),
                                                      quantity: "7", unit: "股", amount: "15000"))
        XCTAssertEqual(e.cost, dec("18000"))
        XCTAssertEqual(e.gain, dec("-3000"))
        XCTAssertFalse(e.soldAll)
    }

    func test_S130_04_lossReadsAsLossWithMinusSign() {
        XCTAssertEqual(TradeInput.tone(dec("-3000")), .loss)
        XCTAssertEqual(TradeInput.signedText(dec("-3000")), "-3,000.00")
    }

    // MARK: S130-06 selling 3 shares one at a time adds back up to the principal

    func test_S130_06_threeSingleShareSellsCost333_33Then333_33Then333_34() {
        let first = TradeInput.sellCost(principal: dec("1000"), sellBase: dec("1"), heldBase: dec("3"))
        XCTAssertEqual(first, dec("333.33"))
        let second = TradeInput.sellCost(principal: dec("666.67"), sellBase: dec("1"), heldBase: dec("2"))
        XCTAssertEqual(second, dec("333.33"))
        let third = TradeInput.sellCost(principal: dec("333.34"), sellBase: dec("1"), heldBase: dec("1"))
        XCTAssertEqual(third, dec("333.34"))
        XCTAssertEqual(first + second + third, dec("1000"))
    }

    func test_S130_06_estimateUsesTheSameRuleAsSellCost() throws {
        let e = try XCTUnwrap(TradeInput.estimateSell(type: .stock, heldBase: dec("2"), principal: dec("666.67"),
                                                      quantity: "1", unit: "股", amount: "300"))
        XCTAssertEqual(e.cost, dec("333.33"))
        XCTAssertEqual(e.gain, dec("-33.33"))
    }

    // MARK: S130-07 selling more than held

    func test_S130_07_selling8Of7SharesFailsValidation() {
        XCTAssertEqual(sell(held: "7", quantity: "8"), .failure(.exceedsHolding))
    }

    func test_S130_07_selling8Of7SharesHasNoEstimate() {
        XCTAssertNil(TradeInput.estimateSell(type: .stock, heldBase: dec("7"), principal: dec("18000"),
                                             quantity: "8", unit: "股", amount: "20000"))
    }

    func test_S130_07_selling8Of7SharesShowsTheHintUnderTheQuantity() {
        XCTAssertEqual(TradeInput.sellQuantityProblem(type: .stock, heldBase: dec("7"), quantity: "8", unit: "股"), .exceedsHolding)
        XCTAssertEqual(TradeInput.sellQuantityProblem(type: .stock, heldBase: dec("7"), quantity: "0.008", unit: "張"), .exceedsHolding)
    }

    func test_sellQuantityHintStaysQuietWhileEmptyOrValid() {
        XCTAssertNil(TradeInput.sellQuantityProblem(type: .stock, heldBase: dec("7"), quantity: "", unit: "股"))
        XCTAssertNil(TradeInput.sellQuantityProblem(type: .stock, heldBase: dec("7"), quantity: "  ", unit: "股"))
        XCTAssertNil(TradeInput.sellQuantityProblem(type: .stock, heldBase: dec("7"), quantity: "7", unit: "股"))
        XCTAssertNil(TradeInput.sellQuantityProblem(type: .stock, heldBase: dec("7000"), quantity: "7", unit: "張"))
    }

    func test_sellQuantityHintFlagsZeroAndTooManyDecimals() {
        XCTAssertEqual(TradeInput.sellQuantityProblem(type: .stock, heldBase: dec("7"), quantity: "0", unit: "股"), .invalidQuantity)
        XCTAssertEqual(TradeInput.sellQuantityProblem(type: .stock, heldBase: dec("7"), quantity: "1.00001", unit: "股"),
                       .tooManyQuantityDecimals)
    }

    func test_S130_07_sellingExactlyWhatIsHeldIsAccepted() throws {
        let body = try sell(held: "7", quantity: "7").get()
        XCTAssertEqual(body.input_quantity.value, dec("7"))
    }

    // MARK: S130-08 lots and shares

    func test_S130_08_selling500SharesOf2LotsCosts50000() throws {
        let e = try XCTUnwrap(TradeInput.estimateSell(type: .stock, heldBase: dec("2000"), principal: dec("200000"),
                                                      quantity: "500", unit: "股", amount: "60000"))
        XCTAssertEqual(e.cost, dec("50000"))
        XCTAssertEqual(e.gain, dec("10000"))
        XCTAssertFalse(e.soldAll)
    }

    func test_S130_08_halfALotIs500Shares() throws {
        let e = try XCTUnwrap(TradeInput.estimateSell(type: .stock, heldBase: dec("2000"), principal: dec("200000"),
                                                      quantity: "0.5", unit: "張", amount: "50000"))
        XCTAssertEqual(e.cost, dec("50000"))
    }

    func test_S130_08_threeLotsIsMoreThan2000SharesHeld() {
        XCTAssertEqual(sell(held: "2000", quantity: "3", unit: "張"), .failure(.exceedsHolding))
        XCTAssertEqual(sell(held: "2000", quantity: "2001", unit: "股"), .failure(.exceedsHolding))
    }

    func test_S130_08_twoLotsSellsEverything() throws {
        let e = try XCTUnwrap(TradeInput.estimateSell(type: .stock, heldBase: dec("2000"), principal: dec("200000"),
                                                      quantity: "2", unit: "張", amount: "210000"))
        XCTAssertTrue(e.soldAll)
        XCTAssertEqual(e.cost, dec("200000"))
    }

    // MARK: unit conversion

    func test_baseQuantityConvertsLotsAndTaelsOnly() {
        XCTAssertEqual(TradeInput.baseQuantity(dec("2"), type: .stock, unit: "張"), dec("2000"))
        XCTAssertEqual(TradeInput.baseQuantity(dec("2"), type: .stock, unit: "股"), dec("2"))
        XCTAssertEqual(TradeInput.baseQuantity(dec("1.5"), type: .metal, unit: "兩"), dec("15"))
        XCTAssertEqual(TradeInput.baseQuantity(dec("3"), type: .metal, unit: "錢"), dec("3"))
        XCTAssertEqual(TradeInput.baseQuantity(dec("1.25"), type: .us_stock, unit: "股"), dec("1.25"))
        XCTAssertEqual(TradeInput.baseQuantity(dec("10.5"), type: .fund, unit: "單位"), dec("10.5"))
    }

    func test_baseQuantityRejectsAUnitTheTypeDoesNotUse() {
        XCTAssertNil(TradeInput.baseQuantity(dec("1"), type: .us_stock, unit: "張"))
        XCTAssertNil(TradeInput.baseQuantity(dec("1"), type: .fund, unit: "股"))
        XCTAssertNil(TradeInput.baseQuantity(dec("1"), type: .metal, unit: "股"))
        XCTAssertNil(TradeInput.baseQuantity(dec("1"), type: .stock, unit: "兩"))
    }

    func test_unitOptionsPerType() {
        XCTAssertEqual(AssetType.stock.units, ["張", "股"])
        XCTAssertEqual(AssetType.us_stock.units, ["股"])
        XCTAssertEqual(AssetType.metal.units, ["錢", "兩"])
        XCTAssertEqual(AssetType.fund.units, ["單位"])
    }

    func test_sellingOneTaelOf10MaceSellsEverything() throws {
        let e = try XCTUnwrap(TradeInput.estimateSell(type: .metal, heldBase: dec("10"), principal: dec("98000"),
                                                      quantity: "1", unit: "兩", amount: "100000"))
        XCTAssertTrue(e.soldAll)
        XCTAssertEqual(e.cost, dec("98000"))
        XCTAssertEqual(e.gain, dec("2000"))
    }

    // MARK: cost rounding (same as backend asset_quantity.sell_cost)

    func test_remainingPrincipalRoundsHalfUp() {
        // remaining 0.05 × 1/2 = 0.025 → 0.03 (half up; banker's rounding would give 0.02) → cost 0.02
        XCTAssertEqual(TradeInput.sellCost(principal: dec("0.05"), sellBase: dec("1"), heldBase: dec("2")), dec("0.02"))
    }

    func test_remainingPrincipalKeepsAtLeastOneCent() {
        // remaining 0.01 × 1/1000 rounds to 0.00 → kept at 0.01 → cost 0.00
        XCTAssertEqual(TradeInput.sellCost(principal: dec("0.01"), sellBase: dec("999"), heldBase: dec("1000")), dec("0"))
        XCTAssertEqual(TradeInput.sellCost(principal: dec("100"), sellBase: dec("999999"), heldBase: dec("1000000")),
                       dec("99.99"))
    }

    func test_sellingAllCostsTheWholePrincipalWithoutRounding() {
        XCTAssertEqual(TradeInput.sellCost(principal: dec("1000.01"), sellBase: dec("3"), heldBase: dec("3")), dec("1000.01"))
    }

    func test_fractionalSharesCostIsProportional() {
        // 3 units held at 100: selling 0.0001 leaves 99.9966.. → 100.00 → cost 0.00
        XCTAssertEqual(TradeInput.sellCost(principal: dec("100"), sellBase: dec("0.0001"), heldBase: dec("3")), dec("0"))
        // selling 1.5 of 3 leaves exactly 50
        XCTAssertEqual(TradeInput.sellCost(principal: dec("100"), sellBase: dec("1.5"), heldBase: dec("3")), dec("50"))
    }

    // MARK: estimate edge cases

    func test_noPrincipalMeansNoEstimate() {
        XCTAssertNil(TradeInput.estimateSell(type: .stock, heldBase: dec("10"), principal: nil,
                                             quantity: "1", unit: "股", amount: "100"))
    }

    func test_costIsShownBeforeTheAmountIsEntered() throws {
        let e = try XCTUnwrap(TradeInput.estimateSell(type: .stock, heldBase: dec("14"), principal: dec("36000"),
                                                      quantity: "7", unit: "股", amount: ""))
        XCTAssertEqual(e.cost, dec("18000"))
        XCTAssertNil(e.gain)
    }

    func test_invalidQuantityMeansNoEstimate() {
        for q in ["", "0", "-1", "abc", "1.00001"] {
            XCTAssertNil(TradeInput.estimateSell(type: .stock, heldBase: dec("14"), principal: dec("36000"),
                                                 quantity: q, unit: "股", amount: "100"), q)
        }
    }

    func test_estimateAcceptsThousandsSeparators() throws {
        let e = try XCTUnwrap(TradeInput.estimateSell(type: .stock, heldBase: dec("2000"), principal: dec("200000"),
                                                      quantity: "1,000", unit: "股", amount: "120,000"))
        XCTAssertEqual(e.cost, dec("100000"))
        XCTAssertEqual(e.gain, dec("20000"))
    }

    // MARK: sell request

    func test_sellRequestCarriesTheInputUnitAndAmount() throws {
        let body = try sell(held: "2000", quantity: "0.5", unit: "張", amount: "50,000.5", date: "2026-12-01").get()
        XCTAssertEqual(try jsonFields(body), [
            "account_uid": account.uuidString,
            "financial_asset_uid": holding.uuidString,
            "input_quantity": "0.5",
            "input_unit": "張",
            "amount": "50000.5",
            "trade_date": "2026-12-01",
        ])
    }

    func test_sellRequestNeedsAnAccount() {
        XCTAssertEqual(sell(held: "7", quantity: "1", account: nil), .failure(.noAccount))
    }

    func test_sellRequestRejectsNonPositiveQuantityAndAmount() {
        XCTAssertEqual(sell(held: "7", quantity: "0"), .failure(.invalidQuantity))
        XCTAssertEqual(sell(held: "7", quantity: ""), .failure(.invalidQuantity))
        XCTAssertEqual(sell(held: "7", quantity: "1", amount: "0"), .failure(.invalidAmount))
        XCTAssertEqual(sell(held: "7", quantity: "1", amount: "-5"), .failure(.invalidAmount))
    }

    func test_sellRequestRejectsAUnitTheHoldingCannotUse() {
        XCTAssertEqual(sell(type: .us_stock, held: "7", quantity: "1", unit: "張"), .failure(.invalidUnit))
    }

    func test_sellRequestRejectsAFutureDate() {
        XCTAssertEqual(sell(held: "7", quantity: "1", date: "2026-12-03", today: "2026-12-02"), .failure(.futureDate))
    }

    // MARK: buy request

    func test_buyRequestBody() throws {
        let body = try buy(quantity: "100", amount: "102,145").get()
        XCTAssertEqual(try jsonFields(body), [
            "account_uid": account.uuidString,
            "asset_type": "stock",
            "name": "2330",
            "input_quantity": "100",
            "input_unit": "股",
            "amount": "102145",
            "trade_date": "2026-12-02",
        ])
    }

    func test_buyRequestTrimsTheNameAndUppercasesUSTickers() throws {
        XCTAssertEqual(try buy(type: .us_stock, name: "  aapl ", unit: "股").get().name, "AAPL")
        XCTAssertEqual(try buy(type: .fund, name: " a16003 ", unit: "單位").get().name, "a16003")
    }

    func test_buyRequestRejectsAnEmptyOrTooLongName() {
        XCTAssertEqual(buy(name: "   "), .failure(.emptyName))
        XCTAssertEqual(buy(name: String(repeating: "股", count: 101)), .failure(.nameTooLong))
        XCTAssertNoThrow(try buy(name: String(repeating: "股", count: 100)).get())
    }

    func test_buyRequestNeedsAnAccount() {
        XCTAssertEqual(buy(account: nil), .failure(.noAccount))
    }

    func test_buyRequestRejectsTooManyDecimals() {
        XCTAssertEqual(buy(quantity: "1.00001"), .failure(.tooManyQuantityDecimals))
        XCTAssertNoThrow(try buy(quantity: "1.0001").get())
        XCTAssertEqual(buy(amount: "100.005"), .failure(.tooManyAmountDecimals))
        XCTAssertNoThrow(try buy(amount: "100.01").get())
    }

    func test_buyRequestRejectsAUnitTheTypeDoesNotUse() {
        XCTAssertEqual(buy(type: .metal, unit: "股"), .failure(.invalidUnit))
        XCTAssertNoThrow(try buy(type: .metal, name: "黃金", unit: "兩").get())
    }

    func test_buyRequestRejectsAFutureDateButAcceptsToday() {
        XCTAssertEqual(buy(date: "2027-01-01", today: "2026-12-31"), .failure(.futureDate))
        XCTAssertNoThrow(try buy(date: "2026-12-31", today: "2026-12-31").get())
    }

    func test_everyProblemHasAMessage() {
        let all: [TradeInput.Problem] = [.noAccount, .emptyName, .nameTooLong, .invalidQuantity, .tooManyQuantityDecimals,
                                         .invalidUnit, .invalidAmount, .tooManyAmountDecimals, .exceedsHolding, .futureDate]
        XCTAssertEqual(Set(all.map(\.message)).count, all.count)
        XCTAssertEqual(TradeInput.Problem.exceedsHolding.message, "賣出數量超過持有數量")
    }

    // MARK: gain sign and text

    func test_gainTone() {
        XCTAssertEqual(TradeInput.tone(dec("1000")), .gain)
        XCTAssertEqual(TradeInput.tone(dec("0.01")), .gain)
        XCTAssertEqual(TradeInput.tone(dec("-0.01")), .loss)
        XCTAssertEqual(TradeInput.tone(dec("0")), .even)
    }

    func test_signedTextGroupsThousandsWithTwoDecimals() {
        XCTAssertEqual(TradeInput.signedText(dec("1000")), "+1,000.00")
        XCTAssertEqual(TradeInput.signedText(dec("-10000")), "-10,000.00")
        XCTAssertEqual(TradeInput.signedText(dec("0")), "0.00")
        XCTAssertEqual(TradeInput.signedText(dec("1234567.5")), "+1,234,567.50")
        XCTAssertEqual(TradeInput.signedText(dec("-0.5")), "-0.50")
        XCTAssertEqual(TradeInput.signedText(dec("999.99")), "+999.99")
    }

    func test_spokenGainSaysProfitOrLoss() {
        XCTAssertEqual(TradeInput.spokenGain(dec("1000")), "賺 1,000.00 元")
        XCTAssertEqual(TradeInput.spokenGain(dec("-3000")), "賠 3,000.00 元")
        XCTAssertEqual(TradeInput.spokenGain(dec("0")), "損益 0 元")
        XCTAssertEqual(TradeInput.spokenGain(nil), "未計損益")
    }

    // MARK: result messages

    func test_buyDoneMessage() {
        XCTAssertEqual(TradeInput.buyDoneMessage(name: "2330", quantity: dec("100.0000"), unit: "股"), "已買入 2330 100 股")
    }

    func test_sellDoneMessageShowsTheRealizedGain() {
        XCTAssertEqual(TradeInput.sellDoneMessage(name: "鴻海", quantity: dec("7.0000"), unit: "股", gain: dec("-3000"), removed: false),
                       "已賣出 鴻海 7 股，損益 -3,000.00")
    }

    func test_sellDoneMessageSaysWhenTheHoldingIsGone() {
        XCTAssertEqual(TradeInput.sellDoneMessage(name: "中鋼", quantity: dec("100"), unit: "股", gain: dec("-4000"), removed: true),
                       "已賣出 中鋼 100 股，損益 -4,000.00，持股已全部賣出")
    }

    func test_sellDoneMessageWithoutPrincipal() {
        XCTAssertEqual(TradeInput.sellDoneMessage(name: "黃金", quantity: dec("0.5"), unit: "兩", gain: nil, removed: false),
                       "已賣出 黃金 0.5 兩（此持股沒有本金，未計損益）")
    }

    // MARK: trade history

    func test_sideLabel() {
        XCTAssertEqual(TradeInput.sideLabel("buy"), "買入")
        XCTAssertEqual(TradeInput.sideLabel("sell"), "賣出")
        XCTAssertEqual(TradeInput.sideLabel("split"), "買賣")
    }

    func test_deleteConflictWithoutDetailAsksToDeleteTheNewerTradeFirst() {
        XCTAssertEqual(TradeInput.deleteFailureMessage(status: 409, detail: "HTTP 409"), "只能刪除這檔最近一筆成交，請先刪除這檔較新的成交")
        XCTAssertEqual(TradeInput.deleteFailureMessage(status: 409, detail: ""), "只能刪除這檔最近一筆成交，請先刪除這檔較新的成交")
    }

    func test_deleteConflictKeepsAClearServerDetail() {
        let detail = "只能刪除這檔持股最近一筆買賣，請先刪除後面的買賣"
        XCTAssertEqual(TradeInput.deleteFailureMessage(status: 409, detail: detail), detail)
    }

    func test_deleteConflictAboutOrderWithoutAHintGetsOne() {
        XCTAssertEqual(TradeInput.deleteFailureMessage(status: 409, detail: "不是最近一筆"), "不是最近一筆，請先刪除這檔較新的成交")
    }

    func test_deleteConflictForAnotherReasonIsShownAsIs() {
        XCTAssertEqual(TradeInput.deleteFailureMessage(status: 409, detail: "這筆買賣的帳戶已刪除，無法還原"), "這筆買賣的帳戶已刪除，無法還原")
    }

    func test_otherDeleteFailuresShowTheServerDetail() {
        XCTAssertEqual(TradeInput.deleteFailureMessage(status: 404, detail: "找不到成交紀錄"), "找不到成交紀錄")
    }

    // MARK: realized gains year and months

    func test_yearOptionsIncludeThisYearAndEveryYearWithASellNewestFirst() {
        XCTAssertEqual(TradeInput.yearOptions(current: 2026, tradeDates: ["2024-03-01", "2026-12-02", "2024-11-30", "2025-01-01"]),
                       [2026, 2025, 2024])
        XCTAssertEqual(TradeInput.yearOptions(current: 2026, tradeDates: []), [2026])
    }

    func test_monthsWithTrades() {
        XCTAssertEqual(TradeInput.monthsWithTrades(["2026-11-03", "2026-12-02", "2026-12-01"]), [11, 12])
        XCTAssertEqual(TradeInput.monthsWithTrades([]), [])
    }
}
