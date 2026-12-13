import SwiftUI
import UIKit

/// 可安全輸入注音的單行文字欄位。SwiftUI `TextField` 會在組字中把 marked text 同步回綁定，
/// 「明細」等欄位第一個注音因此被直接上屏；這裡改用 UITextField，只在選完字後才寫回綁定。
struct ComposingTextField: UIViewRepresentable {
    let placeholder: String
    @Binding var text: String
    var maxLength: Int?
    var autocapitalization: UITextAutocapitalizationType = .sentences
    var autocorrection: UITextAutocorrectionType = .default

    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.placeholder = placeholder
        field.text = text
        field.autocapitalizationType = autocapitalization
        field.autocorrectionType = autocorrection
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.clearButtonMode = .never
        field.returnKeyType = .done
        field.delegate = context.coordinator
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.addTarget(context.coordinator, action: #selector(Coordinator.editingChanged(_:)), for: .editingChanged)
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.parent = self
        if field.placeholder != placeholder { field.placeholder = placeholder }
        if field.autocapitalizationType != autocapitalization {
            field.autocapitalizationType = autocapitalization
            if field.isFirstResponder { field.reloadInputViews() }
        }
        field.autocorrectionType = autocorrection
        if ComposingTextPolicy.shouldOverwriteField(fieldText: field.text ?? "", bindingText: text, isComposing: field.markedTextRange != nil) {
            field.text = text
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextField, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? uiView.intrinsicContentSize.width, height: uiView.intrinsicContentSize.height)
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: ComposingTextField
        init(_ parent: ComposingTextField) { self.parent = parent }

        @objc func editingChanged(_ field: UITextField) {
            guard let value = ComposingTextPolicy.valueToCommit(
                fieldText: field.text ?? "", isComposing: field.markedTextRange != nil, maxLength: parent.maxLength
            ) else { return }
            if field.text != value { field.text = value }
            if parent.text != value { parent.text = value }
        }

        func textFieldShouldReturn(_ field: UITextField) -> Bool {
            field.resignFirstResponder()
            return true
        }
    }
}
