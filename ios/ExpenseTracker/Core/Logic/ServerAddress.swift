import Foundation

enum ServerAddress {
    /// What the user typed on the server setup screen → the stored base URL.
    /// No scheme → https; http is kept (ADR-0008, the server must not set Secure cookies then);
    /// trailing slashes are dropped so paths can be appended.
    static func normalize(_ input: String) -> String {
        var u = input.trimmingCharacters(in: .whitespaces)
        let lower = u.lowercased()
        if !lower.hasPrefix("https://") && !lower.hasPrefix("http://") { u = "https://" + u }
        while u.hasSuffix("/") { u.removeLast() }
        return u
    }
}
