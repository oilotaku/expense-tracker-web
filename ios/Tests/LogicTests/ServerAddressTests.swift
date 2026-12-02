import XCTest
@testable import ExpenseTrackerLogic

final class ServerAddressTests: XCTestCase {
    func test_missingSchemeGetsHttps() {
        XCTAssertEqual(ServerAddress.normalize("example.ts.net:8443"), "https://example.ts.net:8443")
    }

    func test_httpIsKept() {
        XCTAssertEqual(ServerAddress.normalize("http://192.168.1.10:3000"), "http://192.168.1.10:3000")
    }

    func test_trailingSlashesAreRemoved() {
        XCTAssertEqual(ServerAddress.normalize("https://example.com/"), "https://example.com")
        XCTAssertEqual(ServerAddress.normalize("https://example.com///"), "https://example.com")
    }

    func test_surroundingSpacesAreTrimmed() {
        XCTAssertEqual(ServerAddress.normalize("  example.com/ "), "https://example.com")
    }

    func test_uppercaseSchemeIsRecognisedAndLeftAsTyped() {
        XCTAssertEqual(ServerAddress.normalize("HTTP://Example.com/"), "HTTP://Example.com")
        XCTAssertEqual(ServerAddress.normalize("HTTPS://Example.com"), "HTTPS://Example.com")
    }
}
