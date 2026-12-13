import Foundation

/// 文字欄位與 SwiftUI 綁定之間的同步規則。注音、倉頡等輸入法組字時欄位裡是暫時的 marked text，
/// 這時回寫欄位或截斷內容會讓輸入法直接把組到一半的注音上屏，所以組字中一律不同步。
public enum ComposingTextPolicy {
    /// 欄位內容要寫回綁定的值；組字中回傳 nil（不寫）。長度上限在選完字後才套用。
    public static func valueToCommit(fieldText: String, isComposing: Bool, maxLength: Int?) -> String? {
        if isComposing { return nil }
        if let maxLength, fieldText.count > maxLength { return String(fieldText.prefix(maxLength)) }
        return fieldText
    }

    /// 綁定從外部改變（例如帶入舊資料、選單選了建議值）時才覆寫欄位；組字中不碰欄位。
    public static func shouldOverwriteField(fieldText: String, bindingText: String, isComposing: Bool) -> Bool {
        !isComposing && fieldText != bindingText
    }
}
