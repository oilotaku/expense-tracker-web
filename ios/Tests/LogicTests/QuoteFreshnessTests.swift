import XCTest
@testable import ExpenseTrackerLogic

final class QuoteFreshnessTests: XCTestCase {
    private let hour: TimeInterval = 3600
    private let day: TimeInterval = 86400

    func test_S180_15_twoHourOldQuoteWithNinetySecondTTLIsUsableStale() {
        XCTAssertEqual(QuoteFreshness.classify(age: 2 * hour, ttl: 90, maxStaleAge: 7 * day), .usableStale)
    }

    func test_S180_18_eightDayOldQuoteIsUnusable() {
        XCTAssertEqual(QuoteFreshness.classify(age: 8 * day, ttl: 600, maxStaleAge: 7 * day), .unusable)
    }

    func test_S180_19_exactlySevenDaysIsStillUsableStale() {
        XCTAssertEqual(QuoteFreshness.classify(age: 7 * day, ttl: 90, maxStaleAge: 7 * day), .usableStale)
    }

    func test_S180_19_sevenDaysAndOneSecondIsUnusable() {
        XCTAssertEqual(QuoteFreshness.classify(age: 7 * day + 1, ttl: 90, maxStaleAge: 7 * day), .unusable)
    }

    func test_defaultMaxStaleAgeIsSevenDays() {
        XCTAssertEqual(QuoteFreshness.maxStaleAge, 7 * day)
        XCTAssertEqual(QuoteFreshness.classify(age: 7 * day, ttl: 90), .usableStale)
        XCTAssertEqual(QuoteFreshness.classify(age: 7 * day + 1, ttl: 90), .unusable)
    }

    func test_ageBelowTTLIsFresh() {
        XCTAssertEqual(QuoteFreshness.classify(age: 89, ttl: 90), .fresh)
        XCTAssertEqual(QuoteFreshness.classify(age: 0, ttl: 90), .fresh)
    }

    func test_ageEqualToTTLIsNoLongerFresh() {
        XCTAssertEqual(QuoteFreshness.classify(age: 90, ttl: 90), .usableStale)
    }

    /// Clock set back: the quote looks like it comes from the future, so it is never trusted as fresh,
    /// but it is still shown first and refreshed in the background.
    func test_negativeAgeIsUsableStaleNotFresh() {
        XCTAssertEqual(QuoteFreshness.classify(age: -1, ttl: 90), .usableStale)
        XCTAssertEqual(QuoteFreshness.classify(age: -30 * day, ttl: 90), .usableStale)
    }

    func test_S180_20_staleServerPricesAreRecheckedUpToThreeTimes() {
        XCTAssertTrue(QuoteFreshness.shouldRecheckServer(pricesStale: true, rechecksDone: 0))
        XCTAssertTrue(QuoteFreshness.shouldRecheckServer(pricesStale: true, rechecksDone: 1))
        XCTAssertTrue(QuoteFreshness.shouldRecheckServer(pricesStale: true, rechecksDone: 2))
        XCTAssertFalse(QuoteFreshness.shouldRecheckServer(pricesStale: true, rechecksDone: 3))
    }

    func test_S180_20_freshOrMissingServerFlagIsNotRechecked() {
        XCTAssertFalse(QuoteFreshness.shouldRecheckServer(pricesStale: false, rechecksDone: 0))
        XCTAssertFalse(QuoteFreshness.shouldRecheckServer(pricesStale: nil, rechecksDone: 0))
    }

    func test_S180_20_recheckIntervalIsTwoSecondsAndLimitIsThree() {
        XCTAssertEqual(QuoteFreshness.serverRecheckInterval, 2)
        XCTAssertEqual(QuoteFreshness.serverMaxRechecks, 3)
    }
}
