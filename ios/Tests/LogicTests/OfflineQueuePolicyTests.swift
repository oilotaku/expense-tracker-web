import XCTest
@testable import ExpenseTrackerLogic

private typealias Policy = OfflineQueuePolicy
private typealias Queue = [(id: String, status: OfflineQueuePolicy.Status)]

/// Answers each send from a per-item script (default: success) and records every request it receives.
private final class FakeServer {
    var script: [String: [Policy.SendResult]] = [:]
    private(set) var received: [String] = []

    func send(_ id: String) -> Policy.SendResult {
        received.append(id)
        guard var answers = script[id], !answers.isEmpty else { return .success }
        let answer = answers.removeFirst()
        script[id] = answers
        return answer
    }

    func count(_ id: String) -> Int { received.filter { $0 == id }.count }
}

/// What AppState does with each step: uploaded items leave the queue, marked items change status.
private func applying(_ steps: [Policy.Step<String>], to queue: Queue) -> Queue {
    var q = queue
    for step in steps {
        switch step.action {
        case .remove: q.removeAll { $0.id == step.id }
        case .keepWaiting: break
        case .markUncertain: if let i = q.firstIndex(where: { $0.id == step.id }) { q[i].status = .uncertain }
        case .markFailed: if let i = q.firstIndex(where: { $0.id == step.id }) { q[i].status = .failed }
        }
    }
    return q
}

private let timeout = Policy.SendResult.apiError(status: -1, notSent: false)
private let offline = Policy.SendResult.apiError(status: -1, notSent: true)

final class OfflineQueuePolicyTests: XCTestCase {
    // MARK: new write → queue or not (TransactionFormView.postOrQueue)

    func test_S120_15_requestThatNeverLeftThePhoneIsQueued() {
        XCTAssertTrue(Policy.shouldQueue(offline))
    }

    func test_S120_15_timeoutAnd504AreNotQueued() {
        XCTAssertFalse(Policy.shouldQueue(timeout))
        XCTAssertFalse(Policy.shouldQueue(.apiError(status: 504, notSent: false)))
    }

    func test_successRejectionAndOtherErrorsAreNotQueued() {
        XCTAssertFalse(Policy.shouldQueue(.success))
        XCTAssertFalse(Policy.shouldQueue(.apiError(status: 422, notSent: false)))
        XCTAssertFalse(Policy.shouldQueue(.apiError(status: 503, notSent: false)))
        XCTAssertFalse(Policy.shouldQueue(.otherError))
    }

    // MARK: one queued item's result → what happens to it

    func test_uploadedItemIsRemoved() {
        XCTAssertEqual(Policy.action(for: .success), .remove)
    }

    func test_S120_15_timeoutAnd504AreMarkedUncertain() {
        XCTAssertEqual(Policy.action(for: timeout), .markUncertain)
        XCTAssertEqual(Policy.action(for: .apiError(status: 504, notSent: false)), .markUncertain)
    }

    func test_stillUnreachableLoggedOutRateLimitedOrServerDownKeepsWaiting() {
        XCTAssertEqual(Policy.action(for: offline), .keepWaiting)
        for status in [401, 429, 500, 502, 503] {
            XCTAssertEqual(Policy.action(for: .apiError(status: status, notSent: false)), .keepWaiting, "HTTP \(status)")
        }
    }

    func test_rejectedByServerIsMarkedFailed() {
        for status in [400, 404, 409, 422] {
            XCTAssertEqual(Policy.action(for: .apiError(status: status, notSent: false)), .markFailed, "HTTP \(status)")
        }
        XCTAssertEqual(Policy.action(for: .otherError), .markFailed)
    }

    /// APIClient reports a cancelled request as status -2; the app marks it failed (the user can retry).
    func test_cancelledIsMarkedFailed() {
        XCTAssertEqual(Policy.action(for: .apiError(status: -2, notSent: false)), .markFailed)
    }

    // MARK: upload passes after reconnecting

    func test_S120_15_afterReconnectEachQueuedItemIsUploadedOnceInOrder() async {
        let server = FakeServer()
        var queue: Queue = [("a", .waiting), ("b", .waiting), ("c", .waiting)]

        let first = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertEqual(first, [.init(id: "a", action: .remove), .init(id: "b", action: .remove), .init(id: "c", action: .remove)])
        queue = applying(first, to: queue)
        XCTAssertTrue(queue.isEmpty)

        // reconnect fires again (reachability + 30 s monitor): nothing left to send
        let second = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertTrue(second.isEmpty)
        XCTAssertEqual(server.received, ["a", "b", "c"])
    }

    func test_S120_15_timedOutItemIsMarkedUncertainAndNeverResentAutomatically() async {
        let server = FakeServer()
        server.script["b"] = [timeout]
        var queue: Queue = [("a", .waiting), ("b", .waiting), ("c", .waiting)]

        let first = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertEqual(first, [.init(id: "a", action: .remove), .init(id: "b", action: .markUncertain)])
        queue = applying(first, to: queue)

        let second = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertEqual(second, [.init(id: "c", action: .remove)])
        queue = applying(second, to: queue)

        let third = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertTrue(third.isEmpty)
        XCTAssertEqual(queue.map { $0.id }, ["b"])
        XCTAssertEqual(queue.map { $0.status }, [.uncertain])
        XCTAssertEqual(server.count("b"), 1)
    }

    func test_S120_15_gateway504IsMarkedUncertainAndStopsThePass() async {
        let server = FakeServer()
        server.script["a"] = [.apiError(status: 504, notSent: false)]
        let queue: Queue = [("a", .waiting), ("b", .waiting)]

        let steps = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertEqual(steps, [.init(id: "a", action: .markUncertain)])
        XCTAssertEqual(server.received, ["a"])
    }

    func test_stillUnreachableStopsThePassSoLaterItemsDoNotJumpAhead() async {
        let server = FakeServer()
        server.script["a"] = [offline]
        var queue: Queue = [("a", .waiting), ("b", .waiting)]

        let first = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertEqual(first, [.init(id: "a", action: .keepWaiting)])
        queue = applying(first, to: queue)
        XCTAssertEqual(queue.map { $0.status }, [.waiting, .waiting])

        let second = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertEqual(second, [.init(id: "a", action: .remove), .init(id: "b", action: .remove)])
        XCTAssertEqual(server.received, ["a", "a", "b"])
    }

    func test_rejectedItemIsMarkedFailedAndThePassContinues() async {
        let server = FakeServer()
        server.script["a"] = [.apiError(status: 422, notSent: false)]
        let queue: Queue = [("a", .waiting), ("b", .waiting)]

        let steps = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertEqual(steps, [.init(id: "a", action: .markFailed), .init(id: "b", action: .remove)])
    }

    func test_onlyWaitingItemsAreSentAutomatically() async {
        let server = FakeServer()
        let queue: Queue = [("a", .uncertain), ("b", .failed), ("c", .waiting)]

        let steps = await Policy.uploadPass(queue) { server.send($0) }
        XCTAssertEqual(steps, [.init(id: "c", action: .remove)])
        XCTAssertEqual(server.received, ["c"])
    }
}
