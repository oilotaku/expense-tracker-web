import Foundation

/// How to reach the server when the phone's own resolver is slow to answer (fixed v1.8.0 §1).
/// Seen in the field: with Tailscale DNS on, the first lookup after the app opens can take
/// 20–30 s although the server itself answers at once. The app then asks a public resolver
/// by IP address, and only as a last resort uses the address that worked last time.
enum ServerRoute {
    enum Source: String, Equatable { case doh, remembered }

    enum Target: Equatable {
        /// connect by name, exactly as before
        case hostname
        /// connect to this address and send the name in the Host header
        case ip(String, Source)
    }

    /// How long the phone's resolver gets before the app looks the name up itself.
    static let systemDNSWait: TimeInterval = 2
    /// How long each public resolver gets.
    static let dohWait: TimeInterval = 3
    /// A decision is reused this long, so a burst of requests pays for one check.
    static let verdictLifetime: TimeInterval = 60

    /// Only plain http to a DNS name: an https certificate is tied to the name, and an IP
    /// literal has nothing to look up.
    static func canBypassDNS(scheme: String?, host: String?) -> Bool {
        guard let scheme, scheme.lowercased() == "http", let host, !host.isEmpty else { return false }
        return !isIPv4(host) && !host.contains(":")
    }

    static func isIPv4(_ s: String) -> Bool {
        let parts = s.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return false }
        return parts.allSatisfy { p in
            guard !p.isEmpty, p.count <= 3, p.allSatisfy({ $0.isASCII && $0.isNumber }), let n = Int(p) else { return false }
            return n <= 255
        }
    }

    /// First A record of a DNS-over-HTTPS JSON answer (the shape Cloudflare and Google share).
    /// Anything but a clean answer (non-zero Status, no A record, not JSON) gives nil.
    static func ipv4(fromDoHJSON data: Data) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (obj["Status"] as? Int) == 0,
              let answers = obj["Answer"] as? [[String: Any]] else { return nil }
        for a in answers where (a["type"] as? Int) == 1 {
            if let ip = a["data"] as? String, isIPv4(ip) { return ip }
        }
        return nil
    }

    /// The phone's resolver answered → nothing changes. Otherwise a fresh public lookup wins
    /// over the remembered address (the home IP changes every few days). With neither, keep
    /// the name and let the request wait as it always did.
    static func choose(systemResolved: Bool, doh: String?, remembered: String?) -> Target {
        if systemResolved { return .hostname }
        if let doh, isIPv4(doh) { return .ip(doh, .doh) }
        if let remembered, isIPv4(remembered) { return .ip(remembered, .remembered) }
        return .hostname
    }

    /// Same request aimed at `ip`; the original host (with port) goes in the Host header.
    /// The query is kept byte for byte (the API needs `%2B` in time zone offsets to stay encoded).
    static func rewrite(_ url: URL, toIP ip: String) -> (url: URL, hostHeader: String)? {
        guard isIPv4(ip), var comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let host = comps.host, !host.isEmpty else { return nil }
        let query = comps.percentEncodedQuery
        comps.host = ip
        comps.percentEncodedQuery = query
        guard let out = comps.url else { return nil }
        return (out, comps.port.map { "\(host):\($0)" } ?? host)
    }
}

/// Giving up and trying again (fixed v1.8.0 §1).
enum RetryPolicy {
    /// Reads fail fast so a retry can follow; writes keep the long wait because a write that
    /// timed out may still have been saved.
    static func timeout(method: String) -> TimeInterval {
        method.uppercased() == "GET" ? 10 : 20
    }

    /// One automatic second try, reads only. The backend has no idempotency key, so a resent
    /// write could be saved twice.
    static func shouldRetry(method: String, attempt: Int, cancelled: Bool) -> Bool {
        method.uppercased() == "GET" && attempt == 1 && !cancelled
    }

    /// Seconds to the next reachability check after `failures` failed ones in a row: 3, 6, 12, 24, then every 30.
    static func probeDelay(failures: Int) -> TimeInterval {
        let n = min(max(failures, 0), 4)
        return min(3 * Double(1 << n), 30)
    }
}
