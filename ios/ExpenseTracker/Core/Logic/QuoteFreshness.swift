import Foundation

/// Rules for showing the last known quote first and refreshing in the background (S180-15～20),
/// used by QuoteService (device quotes) and by DashboardView / AssetsView (server quotes).
enum QuoteFreshness {
    enum State: Equatable {
        /// within the source's TTL: use it, nothing to fetch
        case fresh
        /// past the TTL but not older than `maxStaleAge`: show it now, refresh in the background
        case usableStale
        /// older than `maxStaleAge`: wait for the source instead of showing it first
        case unusable
    }

    /// A quote older than this is never shown ahead of the source's answer.
    static let maxStaleAge: TimeInterval = 7 * 24 * 60 * 60

    /// Seconds between re-queries while the server says its answer used old prices.
    static let serverRecheckInterval: TimeInterval = 2
    static let serverMaxRechecks = 3

    /// `age` is now minus the time the quote was fetched. Exactly `maxStaleAge` is still usable;
    /// anything older is not. A negative age (the phone's clock was set back, so the quote looks
    /// like it comes from the future) is never trusted as fresh: it is shown first and refreshed,
    /// because its real age cannot be known. Having no quote at all is the caller's case to
    /// handle (it must wait for the source); this function is only asked about quotes that exist.
    static func classify(age: TimeInterval, ttl: TimeInterval, maxStaleAge: TimeInterval = QuoteFreshness.maxStaleAge) -> State {
        if age < 0 { return .usableStale }
        if age < ttl { return .fresh }
        return age <= maxStaleAge ? .usableStale : .unusable
    }

    /// Whether to ask the server again: only while it reports old prices (`prices_stale`; nil means
    /// an older backend without the field, treated as not stale) and fewer than
    /// `serverMaxRechecks` re-queries have been made.
    static func shouldRecheckServer(pricesStale: Bool?, rechecksDone: Int) -> Bool {
        pricesStale == true && rechecksDone < serverMaxRechecks
    }
}
