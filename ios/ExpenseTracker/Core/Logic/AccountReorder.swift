import Foundation

/// 帳戶管理的排序模式（v1.6.0，S160-14～18；→ ADR-0011）。只處理 uid 順序與狀態，
/// 畫面（AccountsView）負責把 `finish()` 的結果送 `PUT /accounts/order`，再呼叫 `succeeded`／`failed`。
struct AccountReorder: Equatable {
    enum Mode: Equatable {
        case idle
        /// 排序中：可拖移，停用左滑刪除與長按選單
        case editing
        /// 已按「完成」，等待伺服器回應
        case saving
    }

    static let offlineHint = "需要連線才能排序"

    private(set) var mode: Mode = .idle
    private(set) var original: [UUID] = []
    private(set) var current: [UUID] = []
    private(set) var error: String?
    /// 排序成功後要重抓一次帳戶清單，讓離線快取存的是新順序（S160-18）
    private(set) var needsReload = false

    static func canStart(isOnline: Bool, accountCount: Int) -> Bool {
        isOnline && accountCount >= 2
    }

    var isActive: Bool { mode != .idle }
    var allowsDelete: Bool { mode == .idle }
    var hasChanges: Bool { current != original }

    mutating func start(with uids: [UUID]) {
        mode = .editing
        original = uids
        current = uids
        error = nil
    }

    mutating func move(fromOffsets: IndexSet, toOffset: Int) {
        guard mode == .editing else { return }
        current = Self.move(current, fromOffsets: fromOffsets, toOffset: toOffset)
    }

    /// 按「完成」：順序有變回傳要送出的 uid 清單並進入 saving；沒變回 nil 並直接結束。
    mutating func finish() -> [UUID]? {
        guard mode == .editing else { return nil }
        guard hasChanges else {
            mode = .idle
            return nil
        }
        mode = .saving
        return current
    }

    mutating func cancel() {
        current = original
        mode = .idle
        error = nil
    }

    mutating func succeeded(serverOrder: [UUID]) {
        original = serverOrder
        current = serverOrder
        mode = .idle
        error = nil
        needsReload = true
    }

    mutating func failed(message: String) {
        current = original
        mode = .idle
        error = message
    }

    mutating func didReload() { needsReload = false }

    mutating func clearError() { error = nil }

    /// 與 SwiftUI `Array.move(fromOffsets:toOffset:)` 相同語意：`toOffset` 是移動前清單中的插入位置。
    static func move<T>(_ items: [T], fromOffsets: IndexSet, toOffset: Int) -> [T] {
        let valid = fromOffsets.filter { items.indices.contains($0) }
        let moving = valid.map { items[$0] }
        var result = items
        for index in valid.reversed() { result.remove(at: index) }
        let target = min(max(0, toOffset - valid.filter { $0 < toOffset }.count), result.count)
        result.insert(contentsOf: moving, at: target)
        return result
    }
}
