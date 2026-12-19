import SwiftUI

struct MoreView: View {
    @Environment(AppState.self) private var state

    var body: some View {
        List {
            Section {
                NavigationLink { AccountsView() } label: { Label("帳戶管理", systemImage: "building.columns") }
                NavigationLink { CategoriesView() } label: { Label("分類管理", systemImage: "square.grid.2x2") }
                NavigationLink { IconsView() } label: { Label("我的圖示", systemImage: "photo.on.rectangle") }
                NavigationLink { RecurringView() } label: { Label("固定收支", systemImage: "arrow.triangle.2.circlepath") }
                NavigationLink { AssetsView() } label: { Label("資產 / 負債", systemImage: "chart.line.uptrend.xyaxis") }
            }
            Section {
                NavigationLink { SettingsView() } label: { Label("設定", systemImage: "gearshape") }
            } footer: {
                if let email = state.user?.email { Text("登入身分：\(email)") }
            }
        }
        .navigationTitle("更多")
    }
}

// MARK: - Accounts

struct AccountsView: View {
    @Environment(AppState.self) private var state
    @State private var editing: Account?
    @State private var showCreate = false
    @State private var deleting: Account?
    @State private var error: String?
    @State private var busy = false
    @State private var reorder = AccountReorder()

    /// 排序模式顯示本地拖移中的順序；平常照 API 回傳順序（ADR-0011）。
    private var rows: [Account] {
        guard reorder.isActive else { return state.accounts }
        let byID = Dictionary(uniqueKeysWithValues: state.accounts.map { ($0.account_uid, $0) })
        return reorder.current.compactMap { byID[$0] }
    }

    private var canReorder: Bool {
        AccountReorder.canStart(isOnline: !state.isOffline, accountCount: state.accounts.count)
    }

    var body: some View {
        List {
            if let message = error ?? reorder.error { Section { ErrorBanner(message: message) } }
            ForEach(rows) { a in
                row(a)
                    .modifier(AccountRowActions(enabled: reorder.allowsDelete,
                                                onEdit: { editing = a }, onDelete: { deleting = a }))
            }
            .onMove(perform: reorder.mode == .editing ? { from, to in reorder.move(fromOffsets: from, toOffset: to) } : nil)
        }
        .environment(\.editMode, .constant(reorder.isActive ? .active : .inactive))
        .navigationTitle("帳戶管理")
        .safeAreaInset(edge: .bottom) {
            if !state.accounts.isEmpty {
                Text(footerText)
                    .font(.caption).foregroundStyle(Theme.textMuted)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity).padding(.vertical, 6).padding(.horizontal)
                    .background(.bar)
            }
        }
        .toolbar { toolbar }
        .navigationBarBackButtonHidden(reorder.isActive)
        .refreshable { if !reorder.isActive { await state.reloadReferenceData() } }
        .sheet(isPresented: $showCreate) { AccountFormView(account: nil) }
        .sheet(item: $editing) { AccountFormView(account: $0) }
        .confirmationDialog("刪除帳戶「\(deleting?.name ?? "")」？", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { a in
            Button("刪除", role: .destructive) { Task { await delete(a) } }
        } message: { _ in
            Text("綁定這個帳戶的固定收支會一起暫停。")
        }
    }

    private var footerText: String {
        if reorder.isActive { return "拖移右側把手調整順序，按「完成」儲存" }
        if state.isOffline && state.accounts.count >= 2 { return "點帳戶可編輯或刪除，也可向左滑或長按刪除。\(AccountReorder.offlineHint)" }
        if state.accounts.count >= 2 { return "點帳戶可編輯或刪除，也可向左滑或長按刪除；按右上「排序」可調整順序" }
        return "點帳戶可編輯或刪除，也可向左滑或長按刪除"
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if reorder.isActive {
            ToolbarItem(placement: .cancellationAction) {
                Button("取消") { reorder.cancel() }.disabled(reorder.mode == .saving)
            }
            ToolbarItem(placement: .confirmationAction) {
                if reorder.mode == .saving {
                    ProgressView()
                } else {
                    Button("完成") { Task { await saveOrder() } }.bold()
                }
            }
        } else {
            ToolbarItemGroup(placement: .primaryAction) {
                if state.accounts.count >= 2 {
                    Button("排序") {
                        error = nil
                        reorder.start(with: state.accounts.map(\.account_uid))
                    }
                    .disabled(!canReorder)
                    .accessibilityHint(state.isOffline ? AccountReorder.offlineHint : "")
                }
                Button { showCreate = true } label: { Image(systemName: "plus") }
                    .accessibilityLabel("新增帳戶")
            }
        }
    }

    private func row(_ a: Account) -> some View {
        HStack(spacing: 12) {
            IconBadge(icon: a.icon, color: a.color, size: 40)
            VStack(alignment: .leading) {
                Text(a.name).font(.headline).lineLimit(1)
                Text(a.currency.rawValue).font(.caption).foregroundStyle(Theme.textMuted)
            }
            Spacer()
            Text(MoneyFormat.number(a.balance.value))
                .font(.body.monospacedDigit())
                .lineLimit(1).layoutPriority(1)
                .foregroundStyle(a.balance.value < 0 ? Theme.expense : Theme.textPrimary)
        }
        .contentShape(Rectangle())
    }

    private func saveOrder() async {
        guard let uids = reorder.finish() else { return }
        do {
            let res: ListResponse<Account> = try await APIClient.shared.put("/accounts/order", AccountReorderRequest(account_uids: uids))
            reorder.succeeded(serverOrder: res.items.map(\.account_uid))
            state.accounts = res.items
            // 重抓一次 GET /accounts，讓離線快取也是新順序（S160-18）
            state.didChange()
            reorder.didReload()
        } catch {
            reorder.failed(message: error.localizedDescription)
        }
    }

    private func delete(_ a: Account) async {
        guard state.accounts.count > 1 else { error = "至少需保留一個帳戶"; return }
        do {
            try await APIClient.shared.delete("/accounts/\(a.account_uid.uuidString)")
            state.didChange()
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// 平常：點擊編輯、左滑刪除、長按選單；排序模式全部停用（S160-15）。
private struct AccountRowActions: ViewModifier {
    let enabled: Bool
    let onEdit: () -> Void
    let onDelete: () -> Void

    func body(content: Content) -> some View {
        if enabled {
            content
                .onTapGesture(perform: onEdit)
                .swipeActions {
                    Button(role: .destructive, action: onDelete) { Label("刪除", systemImage: "trash") }
                }
                .contextMenu {
                    Button(action: onEdit) { Label("編輯", systemImage: "pencil") }
                    Button(role: .destructive, action: onDelete) { Label("刪除", systemImage: "trash") }
                }
        } else {
            content
        }
    }
}

private struct AccountFormView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let account: Account?

    @State private var name = ""
    @State private var balance = "0"
    @State private var currency: Currency = .TWD
    @State private var color = Theme.palette[0]
    @State private var icon = "other"
    @State private var error: String?
    @State private var busy = false
    @State private var confirmDelete = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ComposingTextField(placeholder: "名稱", text: $name)
                    TextField("餘額", text: $balance).keyboardType(.numbersAndPunctuation)
                    if account == nil {
                        Picker("幣別", selection: $currency) {
                            ForEach(Currency.allCases) { Text($0.rawValue).tag($0) }
                        }
                    } else {
                        LabeledContent("幣別", value: currency.rawValue)
                    }
                } footer: {
                    if account == nil { Text("幣別建立後不可變更。") }
                }
                Section("顏色") { SwatchPicker(selection: $color) }
                Section("圖示") { IconPicker(selection: $icon, color: color) }
                if let error { Text(error).foregroundStyle(Theme.danger) }
                if account != nil {
                    Section {
                        Button(role: .destructive) { confirmDelete = true } label: {
                            Label("刪除帳戶", systemImage: "trash").frame(maxWidth: .infinity)
                        }
                        .disabled(busy)
                    }
                }
            }
            .confirmationDialog("刪除帳戶「\(account?.name ?? "")」？", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("刪除", role: .destructive) { Task { await deleteAccount() } }
            } message: {
                Text("綁定這個帳戶的固定收支會一起暫停。")
            }
            .navigationTitle(account == nil ? "新增帳戶" : "編輯帳戶")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("儲存") { Task { await save() } }.disabled(busy) }
            }
            .onAppear(perform: populate)
        }
    }

    private func populate() {
        if let a = account {
            name = a.name
            balance = MoneyFormat.plain(a.balance.value)
            currency = a.currency
            color = a.color
            icon = a.icon
        } else {
            let used = Set(state.accounts.map { $0.color.uppercased() })
            color = Theme.palette.first { !used.contains($0.uppercased()) } ?? Theme.palette[0]
        }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { error = "請輸入名稱"; return }
        guard let b = MoneyFormat.parseAmount(balance) else { error = "餘額格式錯誤"; return }
        do {
            if let a = account {
                let body = AccountUpdateRequest(name: trimmed, balance: Money(b), color: color, icon: icon)
                let _: Account = try await APIClient.shared.patch("/accounts/\(a.account_uid.uuidString)", body)
            } else {
                let body = AccountCreateRequest(name: trimmed, balance: Money(b), currency: currency, color: color, icon: icon)
                let _: Account = try await APIClient.shared.post("/accounts", body)
            }
            state.didChange()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func deleteAccount() async {
        guard let a = account, !busy else { return }
        guard state.accounts.count > 1 else { error = "至少需保留一個帳戶"; return }
        busy = true
        defer { busy = false }
        do {
            try await APIClient.shared.delete("/accounts/\(a.account_uid.uuidString)")
            state.didChange()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Categories

struct CategoriesView: View {
    @Environment(AppState.self) private var state
    @State private var editing: Category?
    @State private var showCreate = false
    @State private var deleting: Category?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        List {
            if let error { Section { ErrorBanner(message: error) } }
            ForEach(state.categories) { c in
                HStack(spacing: 12) {
                    IconBadge(icon: c.icon, color: c.color, size: 34)
                    Text(c.name)
                    Spacer()
                }
                .contentShape(Rectangle())
                .onTapGesture { editing = c }
                .swipeActions {
                    Button(role: .destructive) { deleting = c } label: { Label("刪除", systemImage: "trash") }
                }
            }
        }
        .navigationTitle("分類管理")
        .toolbar { Button { showCreate = true } label: { Image(systemName: "plus") } }
        .refreshable { await state.reloadReferenceData() }
        .sheet(isPresented: $showCreate) { CategoryFormView(category: nil) }
        .sheet(item: $editing) { CategoryFormView(category: $0) }
        .confirmationDialog("刪除分類「\(deleting?.name ?? "")」？", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { c in
            Button("刪除", role: .destructive) { Task { await delete(c) } }
        } message: { _ in
            Text("刪除後不影響既有交易紀錄，但無法用此分類建立新交易。")
        }
    }

    private func delete(_ c: Category) async {
        do {
            try await APIClient.shared.delete("/categories/\(c.category_uid.uuidString)")
            state.didChange()
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct CategoryFormView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let category: Category?

    @State private var name = ""
    @State private var color = Theme.palette[0]
    @State private var icon = "other"
    @State private var error: String?
    @State private var busy = false

    private var duplicate: Bool {
        let n = name.trimmingCharacters(in: .whitespaces)
        return state.categories.contains { $0.name == n && $0.category_uid != category?.category_uid }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ComposingTextField(placeholder: "名稱", text: $name)
                    if duplicate { Text("已存在同名分類").font(.caption).foregroundStyle(Theme.danger) }
                }
                Section("顏色") { SwatchPicker(selection: $color) }
                Section("圖示") { IconPicker(selection: $icon, color: color) }
                if let error { Text(error).foregroundStyle(Theme.danger) }
            }
            .navigationTitle(category == nil ? "新增分類" : "編輯分類")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("儲存") { Task { await save() } }.disabled(busy) }
            }
            .onAppear {
                if let c = category { name = c.name; color = c.color; icon = c.icon }
            }
        }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { error = "請輸入名稱"; return }
        do {
            let body = CategoryWrite(name: trimmed, color: color, icon: icon)
            if let c = category {
                let _: Category = try await APIClient.shared.patch("/categories/\(c.category_uid.uuidString)", body)
            } else {
                let _: Category = try await APIClient.shared.post("/categories", body)
            }
            state.didChange()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
