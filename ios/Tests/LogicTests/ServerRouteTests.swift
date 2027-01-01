import XCTest
@testable import ExpenseTrackerLogic

/// fixed v1.8.0 §1: the phone's resolver (Tailscale DNS) can stall for 20–30 s right after the app
/// opens; the app then finds the server's address itself instead of waiting.
final class ServerRouteTests: XCTestCase {
    // MARK: when the bypass applies

    func test_bypassOnlyForPlainHttpWithAName() {
        XCTAssertTrue(ServerRoute.canBypassDNS(scheme: "http", host: "home.example.com"))
        XCTAssertTrue(ServerRoute.canBypassDNS(scheme: "HTTP", host: "home.example.com"))
    }

    func test_noBypassForHttps_certificateIsTiedToTheName() {
        XCTAssertFalse(ServerRoute.canBypassDNS(scheme: "https", host: "home.example.com"))
    }

    func test_noBypassWhenTheServerIsAlreadyAnIP() {
        XCTAssertFalse(ServerRoute.canBypassDNS(scheme: "http", host: "192.168.1.10"))
        XCTAssertFalse(ServerRoute.canBypassDNS(scheme: "http", host: nil))
        XCTAssertFalse(ServerRoute.canBypassDNS(scheme: nil, host: "home.example.com"))
    }

    func test_isIPv4() {
        XCTAssertTrue(ServerRoute.isIPv4("61.230.103.106"))
        XCTAssertTrue(ServerRoute.isIPv4("0.0.0.0"))
        XCTAssertFalse(ServerRoute.isIPv4("256.1.1.1"))
        XCTAssertFalse(ServerRoute.isIPv4("1.2.3"))
        XCTAssertFalse(ServerRoute.isIPv4("1.2.3.4.5"))
        XCTAssertFalse(ServerRoute.isIPv4("a.b.c.d"))
        XCTAssertFalse(ServerRoute.isIPv4("1.2.3.-4"))
        XCTAssertFalse(ServerRoute.isIPv4(""))
        XCTAssertFalse(ServerRoute.isIPv4("home.example.com"))
    }

    // MARK: reading the DNS-over-HTTPS answer

    func test_dohAnswer_cloudflareShape() {
        let json = #"{"Status":0,"Answer":[{"name":"home.example.com","type":1,"TTL":900,"data":"61.230.103.106"}]}"#
        XCTAssertEqual(ServerRoute.ipv4(fromDoHJSON: Data(json.utf8)), "61.230.103.106")
    }

    func test_dohAnswer_skipsCNAMEAndTakesTheARecord() {
        let json = #"{"Status":0,"Answer":[{"name":"a.","type":5,"data":"b.example.com."},{"name":"b.","type":1,"data":"1.2.3.4"}]}"#
        XCTAssertEqual(ServerRoute.ipv4(fromDoHJSON: Data(json.utf8)), "1.2.3.4")
    }

    func test_dohAnswer_failuresGiveNil() {
        XCTAssertNil(ServerRoute.ipv4(fromDoHJSON: Data(#"{"Status":3}"#.utf8)), "NXDOMAIN has no Answer")
        XCTAssertNil(ServerRoute.ipv4(fromDoHJSON: Data(#"{"Status":2,"Answer":[{"type":1,"data":"1.2.3.4"}]}"#.utf8)), "SERVFAIL is not trusted")
        XCTAssertNil(ServerRoute.ipv4(fromDoHJSON: Data(#"{"Status":0,"Answer":[{"type":1,"data":"not-an-ip"}]}"#.utf8)))
        XCTAssertNil(ServerRoute.ipv4(fromDoHJSON: Data(#"{"Status":0,"Answer":[{"type":28,"data":"::1"}]}"#.utf8)), "AAAA only")
        XCTAssertNil(ServerRoute.ipv4(fromDoHJSON: Data("<html>captive portal</html>".utf8)))
        XCTAssertNil(ServerRoute.ipv4(fromDoHJSON: Data()))
    }

    // MARK: which address to use

    func test_systemResolverAnswered_useTheNameAsBefore() {
        XCTAssertEqual(ServerRoute.choose(systemResolved: true, doh: "1.2.3.4", remembered: "5.6.7.8"), .hostname)
    }

    func test_systemResolverStuck_freshLookupBeatsTheRememberedAddress() {
        // the home IP changes every few days: a fresh answer must win over the remembered one
        XCTAssertEqual(ServerRoute.choose(systemResolved: false, doh: "1.2.3.4", remembered: "5.6.7.8"), .ip("1.2.3.4", .doh))
    }

    func test_systemResolverStuck_noFreshLookup_fallsBackToRemembered() {
        XCTAssertEqual(ServerRoute.choose(systemResolved: false, doh: nil, remembered: "5.6.7.8"), .ip("5.6.7.8", .remembered))
    }

    func test_nothingKnown_keepsTheName() {
        XCTAssertEqual(ServerRoute.choose(systemResolved: false, doh: nil, remembered: nil), .hostname)
    }

    // MARK: rewriting the request

    func test_rewrite_keepsPortPathAndEncodedQuery() {
        let url = URL(string: "http://home.example.com:3000/api/v1/dashboard/trend?date_from=2027-01-01T00%3A00%3A00%2B08%3A00&limit=5")!
        let r = ServerRoute.rewrite(url, toIP: "1.2.3.4")
        XCTAssertEqual(r?.url.absoluteString, "http://1.2.3.4:3000/api/v1/dashboard/trend?date_from=2027-01-01T00%3A00%3A00%2B08%3A00&limit=5")
        XCTAssertEqual(r?.hostHeader, "home.example.com:3000")
    }

    func test_rewrite_withoutPort() {
        let r = ServerRoute.rewrite(URL(string: "http://home.example.com/api/v1/health")!, toIP: "1.2.3.4")
        XCTAssertEqual(r?.url.absoluteString, "http://1.2.3.4/api/v1/health")
        XCTAssertEqual(r?.hostHeader, "home.example.com")
    }

    func test_rewrite_refusesABadAddress() {
        XCTAssertNil(ServerRoute.rewrite(URL(string: "http://home.example.com/x")!, toIP: "evil.example.com"))
    }

    // MARK: retry and re-probe

    func test_onlyReadsAreRetriedAndOnlyOnce() {
        XCTAssertTrue(RetryPolicy.shouldRetry(method: "GET", attempt: 1, cancelled: false))
        XCTAssertFalse(RetryPolicy.shouldRetry(method: "GET", attempt: 2, cancelled: false))
        XCTAssertFalse(RetryPolicy.shouldRetry(method: "GET", attempt: 1, cancelled: true))
    }

    func test_writesAreNeverResentAutomatically() {
        // no idempotency key on the backend: a resent POST could save the transaction twice
        for m in ["POST", "PATCH", "PUT", "DELETE"] {
            XCTAssertFalse(RetryPolicy.shouldRetry(method: m, attempt: 1, cancelled: false), m)
        }
    }

    func test_readsGiveUpSoonerThanWrites() {
        XCTAssertEqual(RetryPolicy.timeout(method: "GET"), 10)
        XCTAssertEqual(RetryPolicy.timeout(method: "POST"), 20)
    }

    func test_offlineProbeBacksOffFrom3sTo30s() {
        XCTAssertEqual((0...5).map { RetryPolicy.probeDelay(failures: $0) }, [3, 6, 12, 24, 30, 30])
        XCTAssertEqual(RetryPolicy.probeDelay(failures: -1), 3)
        XCTAssertEqual(RetryPolicy.probeDelay(failures: 1000), 30)
    }
}
