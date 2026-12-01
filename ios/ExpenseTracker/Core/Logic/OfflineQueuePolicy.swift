import Foundation

/// Rules for new transactions recorded while offline (S120-15), used by
/// TransactionFormView.postOrQueue and AppState.uploadPending. Foundation-only types:
/// callers translate APIError to `SendResult`.
enum OfflineQueuePolicy {
    /// PendingWrite.Status; the raw strings are what pending.json stores.
    enum Status: String, Codable {
        /// sent automatically once the server is reachable
        case waiting
        /// the last attempt timed out mid-flight: it may already be on the server, so the user decides
        case uncertain
        /// the server rejected it (e.g. the account was deleted meanwhile)
        case failed
    }

    enum SendResult: Equatable {
        case success
        /// APIError's status (-1 transport failure, -2 cancelled, else HTTP) and whether the request never left the phone.
        case apiError(status: Int, notSent: Bool)
        /// Anything else thrown (e.g. the body couldn't be encoded).
        case otherError
    }

    enum Action: Equatable {
        /// Uploaded: drop it from the queue.
        case remove
        /// Still unreachable, logged out, rate-limited or the server is down: leave it waiting.
        case keepWaiting
        /// Timed out or dropped mid-flight (-1, gateway 504): it may already be on the server, so the user decides.
        case markUncertain
        /// The server rejected it (e.g. the account was deleted meanwhile).
        case markFailed
    }

    struct Step<Item> {
        let item: Item
        let action: Action
    }

    /// A new write goes to the offline queue only when the request certainly never reached the server.
    static func shouldQueue(_ result: SendResult) -> Bool {
        if case .apiError(_, notSent: true) = result { return true }
        return false
    }

    static func action(for result: SendResult) -> Action {
        switch result {
        case .success:
            return .remove
        case let .apiError(status, notSent):
            if notSent || status == 401 || status == 429 || [500, 502, 503].contains(status) { return .keepWaiting }
            return status == -1 || status == 504 ? .markUncertain : .markFailed
        case .otherError:
            return .markFailed
        }
    }

    /// One automatic upload pass, oldest first. Only `.waiting` items are sent, so an item that may
    /// already be on the server is never resent automatically. Each result goes to `onStep` before the
    /// next item is sent, so the caller can persist it right away. Stops at the first item that has to
    /// keep waiting (nothing behind it jumps ahead) or turns uncertain.
    static func uploadPass<Item>(_ queue: [(item: Item, status: Status)],
                                 send: (Item) async -> SendResult,
                                 onStep: (Step<Item>) async -> Void) async -> [Step<Item>] {
        var steps: [Step<Item>] = []
        for entry in queue where entry.status == .waiting {
            let step = Step(item: entry.item, action: action(for: await send(entry.item)))
            await onStep(step)
            steps.append(step)
            if step.action == .keepWaiting || step.action == .markUncertain { break }
        }
        return steps
    }
}

extension OfflineQueuePolicy.Step: Equatable where Item: Equatable {}
