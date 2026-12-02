import Foundation
import XCTest
@testable import ExpenseTrackerLogic

private typealias Policy = OfflineQueuePolicy
private typealias Queue = [(item: String, status: OfflineQueuePolicy.Status)]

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
private func apply(_ step: Policy.Step<String>, to queue: inout Queue) {
    switch step.action {
    case .remove: queue.removeAll { $0.item == step.item }
    case .keepWaiting: break
    case .markUncertain: if let i = queue.firstIndex(where: { $0.item == step.item }) { queue[i].status = .uncertain }
    case .markFailed: if let i = queue.firstIndex(where: { $0.item == step.item }) { queue[i].status = .failed }
    }
}

/// One pass the way AppState runs it: each result is written back to the queue before the next send.
private func runPass(_ queue: inout Queue, on server: FakeServer) async -> [Policy.Step<String>] {
    let snapshot = queue
    return await Policy.uploadPass(snapshot, send: { server.send($0) }, onStep: { apply($0, to: &queue) })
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

    // MARK: stored status (pending.json keeps these strings)

    func test_statusKeepsItsStoredStrings() throws {
        XCTAssertEqual(Policy.Status.waiting.rawValue, "waiting")
        XCTAssertEqual(Policy.Status.uncertain.rawValue, "uncertain")
        XCTAssertEqual(Policy.Status.failed.rawValue, "failed")
        let decoded = try JSONDecoder().decode([Policy.Status].self, from: Data(#"["waiting","uncertain","failed"]"#.utf8))
        XCTAssertEqual(decoded, [.waiting, .uncertain, .failed])
    }

    // MARK: each result is written back before the next item is sent

    func test_eachStepIsReportedBeforeTheNextItemIsSent() async {
        var events: [String] = []
        let queue: Queue = [("a", .waiting), ("b", .waiting)]

        _ = await Policy.uploadPass(queue, send: { id in
            events.append("send \(id)")
            return .success
        }, onStep: { step in
            events.append("step \(step.item)")
        })

        XCTAssertEqual(events, ["send a", "step a", "send b", "step b"])
    }

    func test_afterKeepWaitingLaterItemsAreNeitherSentNorReported() async {
        var events: [String] = []
        let queue: Queue = [("a", .waiting), ("b", .waiting), ("c", .waiting)]

        let steps = await Policy.uploadPass(queue, send: { id in
            events.append("send \(id)")
            return id == "b" ? offline : .success
        }, onStep: { step in
            events.append("step \(step.item)")
        })

        XCTAssertEqual(events, ["send a", "step a", "send b", "step b"])
        XCTAssertEqual(steps, [.init(item: "a", action: .remove), .init(item: "b", action: .keepWaiting)])
    }

    func test_S120_15_afterUncertainLaterItemsAreNeitherSentNorReported() async {
        var events: [String] = []
        let queue: Queue = [("a", .waiting), ("b", .waiting)]

        let steps = await Policy.uploadPass(queue, send: { id in
            events.append("send \(id)")
            return timeout
        }, onStep: { step in
            events.append("step \(step.item)")
        })

        XCTAssertEqual(events, ["send a", "step a"])
        XCTAssertEqual(steps, [.init(item: "a", action: .markUncertain)])
    }

    // MARK: upload passes after reconnecting

    func test_S120_15_afterReconnectEachQueuedItemIsUploadedOnceInOrder() async {
        let server = FakeServer()
        var queue: Queue = [("a", .waiting), ("b", .waiting), ("c", .waiting)]

        let first = await runPass(&queue, on: server)
        XCTAssertEqual(first, [.init(item: "a", action: .remove), .init(item: "b", action: .remove), .init(item: "c", action: .remove)])
        XCTAssertTrue(queue.isEmpty)

        // reconnect fires again (reachability + 30 s monitor): nothing left to send
        let second = await runPass(&queue, on: server)
        XCTAssertTrue(second.isEmpty)
        XCTAssertEqual(server.received, ["a", "b", "c"])
    }

    func test_S120_15_timedOutItemIsMarkedUncertainAndNeverResentAutomatically() async {
        let server = FakeServer()
        server.script["b"] = [timeout]
        var queue: Queue = [("a", .waiting), ("b", .waiting), ("c", .waiting)]

        let first = await runPass(&queue, on: server)
        XCTAssertEqual(first, [.init(item: "a", action: .remove), .init(item: "b", action: .markUncertain)])

        let second = await runPass(&queue, on: server)
        XCTAssertEqual(second, [.init(item: "c", action: .remove)])

        let third = await runPass(&queue, on: server)
        XCTAssertTrue(third.isEmpty)
        XCTAssertEqual(queue.map { $0.item }, ["b"])
        XCTAssertEqual(queue.map { $0.status }, [.uncertain])
        XCTAssertEqual(server.count("b"), 1)
    }

    func test_S120_15_gateway504IsMarkedUncertainAndStopsThePass() async {
        let server = FakeServer()
        server.script["a"] = [.apiError(status: 504, notSent: false)]
        var queue: Queue = [("a", .waiting), ("b", .waiting)]

        let steps = await runPass(&queue, on: server)
        XCTAssertEqual(steps, [.init(item: "a", action: .markUncertain)])
        XCTAssertEqual(server.received, ["a"])
    }

    func test_stillUnreachableStopsThePassSoLaterItemsDoNotJumpAhead() async {
        let server = FakeServer()
        server.script["a"] = [offline]
        var queue: Queue = [("a", .waiting), ("b", .waiting)]

        let first = await runPass(&queue, on: server)
        XCTAssertEqual(first, [.init(item: "a", action: .keepWaiting)])
        XCTAssertEqual(queue.map { $0.status }, [.waiting, .waiting])

        let second = await runPass(&queue, on: server)
        XCTAssertEqual(second, [.init(item: "a", action: .remove), .init(item: "b", action: .remove)])
        XCTAssertEqual(server.received, ["a", "a", "b"])
    }

    func test_rejectedItemIsMarkedFailedAndThePassContinues() async {
        let server = FakeServer()
        server.script["a"] = [.apiError(status: 422, notSent: false)]
        var queue: Queue = [("a", .waiting), ("b", .waiting)]

        let steps = await runPass(&queue, on: server)
        XCTAssertEqual(steps, [.init(item: "a", action: .markFailed), .init(item: "b", action: .remove)])
        XCTAssertEqual(queue.map { $0.status }, [.failed])
    }

    func test_onlyWaitingItemsAreSentAutomatically() async {
        let server = FakeServer()
        var queue: Queue = [("a", .uncertain), ("b", .failed), ("c", .waiting)]

        let steps = await runPass(&queue, on: server)
        XCTAssertEqual(steps, [.init(item: "c", action: .remove)])
        XCTAssertEqual(server.received, ["c"])
    }
}
