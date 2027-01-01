import Foundation

/// Decides, per request, whether to connect by name or straight to an address (fixed v1.8.0 §1).
/// The rules live in `ServerRoute`; this type does the waiting and remembers the outcome.
actor ServerResolver {
    static let shared = ServerResolver()

    private struct Verdict {
        let host: String
        let target: ServerRoute.Target
        let at: Date
    }

    private var verdict: Verdict?
    private var inFlight: (host: String, task: Task<ServerRoute.Target, Never>)?
    private let dohSession: URLSession
    private static let rememberedKey = "serverLastAddress"

    private init() {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = ServerRoute.dohWait
        config.timeoutIntervalForResource = ServerRoute.dohWait
        config.httpCookieStorage = nil
        dohSession = URLSession(configuration: config)
    }

    func target(for url: URL) async -> ServerRoute.Target {
        guard ServerRoute.canBypassDNS(scheme: url.scheme, host: url.host), let host = url.host else { return .hostname }
        if let v = verdict, v.host == host, Date().timeIntervalSince(v.at) < ServerRoute.verdictLifetime { return v.target }
        if let running = inFlight, running.host == host { return await running.task.value }
        let task = Task { await self.decide(host) }
        inFlight = (host, task)
        let target = await task.value
        inFlight = nil
        verdict = Verdict(host: host, target: target, at: Date())
        return target
    }

    /// A request over the current route failed at the transport level: decide again next time.
    func noteFailure() {
        verdict = nil
    }

    private func decide(_ host: String) async -> ServerRoute.Target {
        let system = await Self.systemLookup(host, timeout: ServerRoute.systemDNSWait)
        if system.resolved {
            if let ip = system.ipv4 { Self.remember(host: host, ip: ip) }
            return .hostname
        }
        let fresh = await dohLookup(host)
        if let fresh { Self.remember(host: host, ip: fresh) }
        return ServerRoute.choose(systemResolved: false, doh: fresh, remembered: Self.remembered(for: host))
    }

    // MARK: Remembered address (per host, survives restarts)

    private static func remember(host: String, ip: String) {
        UserDefaults.standard.set("\(host)|\(ip)", forKey: rememberedKey)
    }

    private static func remembered(for host: String) -> String? {
        guard let raw = UserDefaults.standard.string(forKey: rememberedKey) else { return nil }
        let parts = raw.split(separator: "|", maxSplits: 1).map(String.init)
        return parts.count == 2 && parts[0] == host ? parts[1] : nil
    }

    // MARK: The phone's own resolver, with a deadline

    private final class Once: @unchecked Sendable {
        private let lock = NSLock()
        private var cont: CheckedContinuation<(resolved: Bool, ipv4: String?), Never>?
        init(_ cont: CheckedContinuation<(resolved: Bool, ipv4: String?), Never>) { self.cont = cont }
        func finish(_ value: (resolved: Bool, ipv4: String?)) {
            lock.lock()
            let c = cont
            cont = nil
            lock.unlock()
            c?.resume(returning: value)
        }
    }

    /// `getaddrinfo` cannot be cancelled, so it runs on its own thread and is simply no longer
    /// waited for once `timeout` passes (the thread ends whenever the system gives up).
    private static func systemLookup(_ host: String, timeout: TimeInterval) async -> (resolved: Bool, ipv4: String?) {
        await withCheckedContinuation { (cont: CheckedContinuation<(resolved: Bool, ipv4: String?), Never>) in
            let once = Once(cont)
            DispatchQueue.global(qos: .userInitiated).async { once.finish(blockingLookup(host)) }
            DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + timeout) { once.finish((false, nil)) }
        }
    }

    private static func blockingLookup(_ host: String) -> (resolved: Bool, ipv4: String?) {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM
        var result: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, nil, &hints, &result) == 0, let first = result else { return (false, nil) }
        defer { freeaddrinfo(result) }
        var ipv4: String?
        var node: UnsafeMutablePointer<addrinfo>? = first
        while let n = node {
            if n.pointee.ai_family == AF_INET, let addr = n.pointee.ai_addr {
                var buf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                if getnameinfo(addr, n.pointee.ai_addrlen, &buf, socklen_t(buf.count), nil, 0, NI_NUMERICHOST) == 0 {
                    let s = String(cString: buf)
                    if ServerRoute.isIPv4(s) { ipv4 = s; break }
                }
            }
            node = n.pointee.ai_next
        }
        return (true, ipv4)
    }

    // MARK: Public resolvers reached by address (no name lookup needed to ask them)

    private func dohLookup(_ host: String) async -> String? {
        guard let name = host.addingPercentEncoding(withAllowedCharacters: .urlHostAllowed) else { return nil }
        let endpoints = [
            "https://1.1.1.1/dns-query?name=\(name)&type=A",
            "https://8.8.8.8/resolve?name=\(name)&type=A",
        ]
        let session = dohSession
        return await withTaskGroup(of: String?.self, returning: String?.self) { group in
            for endpoint in endpoints {
                group.addTask { await Self.fetchDoH(endpoint, session: session) }
            }
            for await answer in group {
                if let answer {
                    group.cancelAll()
                    return answer
                }
            }
            return nil
        }
    }

    private static func fetchDoH(_ endpoint: String, session: URLSession) async -> String? {
        guard let url = URL(string: endpoint) else { return nil }
        var req = URLRequest(url: url)
        req.setValue("application/dns-json", forHTTPHeaderField: "Accept")
        guard let (data, resp) = try? await session.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return ServerRoute.ipv4(fromDoHJSON: data)
    }
}
