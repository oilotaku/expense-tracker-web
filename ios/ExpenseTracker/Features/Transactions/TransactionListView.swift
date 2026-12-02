import SwiftUI

struct TransactionRow: View {
    @Environment(AppState.self) private var state
    let transaction: Transaction
    var compact = false

    private var kind: TransactionKind { transaction.transaction_type }
    private var isTransfer: Bool { kind == .transfer }

    private var title: String {
        let date = DateCoding.display(transaction.transaction_date, compact ? "MM/dd" : "yyyy/MM/dd")
        if let headline = kind.headline(trade: transaction.trade) {
            return "\(date)・\(headline)"
        }
        if isTransfer {
            let other = state.account(transaction.transfer_counterpart_account_uid)?.name ?? "?"
            return "\(date)・轉帳 \(transaction.transfer_direction == .out ? "→" : "←") \(other)"
        }
        return "\(date)・\(state.category(transaction.category_uid)?.name ?? "未分類")"
    }

    private var subtitle: String {
        let desc = transaction.description.isEmpty ? "（無明細）" : transaction.description
        let account = state.account(transaction.account_uid)?.name ?? "?"
        return "\(desc)・\(account)"
    }

    private var amountText: String {
        let currency = state.account(transaction.account_uid)?.currency ?? .TWD
        let sign = kind.amountSign(transferOut: transaction.transfer_direction == .out, trade: transaction.trade)
        return "\(sign)\(MoneyFormat.number(transaction.amount.value, fraction: compact ? 0 : 2)) \(currency.rawValue)"
    }

    var body: some View {
        HStack(spacing: 12) {
            if isTransfer {
                IconBadge(icon: "bank", color: Theme.chartOther, size: 34)
            } else if kind == .trade {
                BuiltinIconBadge(symbol: "chart.line.uptrend.xyaxis", color: Theme.chartOther, size: 34)
            } else if let c = state.category(transaction.category_uid) {
                IconBadge(icon: c.icon, color: c.color, size: 34)
            } else {
                IconBadge(icon: "other", color: Theme.chartOther, size: 34)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.subheadline.weight(.medium)).foregroundStyle(Theme.textPrimary).lineLimit(1)
                Text(subtitle).font(.caption).foregroundStyle(Theme.textSecondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            Text(amountText)
                .layoutPriority(1)
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .foregroundStyle(Theme.amountColor(kind))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .contentShape(Rectangle())
        // one VoiceOver stop per row: "date・買入 名稱 數量 單位, 明細・帳戶, -金額 幣別"
        .accessibilityElement(children: .combine)
    }
}

struct TransactionListView: View {
    @Environment(AppState.self) private var state

    @State private var items: [Transaction] = []
    @State private var total = 0
    @State private var loading = false
    @State private var error: String?

    @State private var useDateFilter = false
    @State private var dateFrom = DateCoding.monthRange(containing: Date()).0
    @State private var dateTo = Date()
    @State private var categoryUID: UUID?
    @State private var accountUID: UUID?
    @State private var typeFilter: TransactionKind?
    @State private var showFilters = false

    @State private var editing: Transaction?
    @State private var deleting: Transaction?
    @State private var pendingAction: PendingWrite?
    @State private var blockedNotice: String?

    private let pageSize = 100

    private var visible: [Transaction] {
        items.filter { t in
            (accountUID == nil || t.account_uid == accountUID) && (typeFilter == nil || t.transaction_type == typeFilter)
        }
    }

    private var filterKey: String {
        "\(useDateFilter)\(dateFrom)\(dateTo)\(categoryUID?.uuidString ?? "")\(state.revision)"
    }

    var body: some View {
        List {
            if showFilters { filterSection }
            if state.isOffline || state.syncNote != nil || !state.myPending.isEmpty { pendingSection }
            if let error { Section { ErrorBanner(message: error) } }
            Section {
                ForEach(visible) { t in
                    TransactionRow(transaction: t)
                        .onTapGesture {
                            // trade rows are managed on the assets screen (the API answers 409); unknown types can't be sent back
                            if let notice = t.transaction_type.editBlockedNotice {
                                blockedNotice = notice
                                return
                            }
                            // transfer amounts are edited in the source currency, so always open the outbound row
                            if t.transfer_direction == .in,
                               let out = items.first(where: { $0.transfer_group_uid == t.transfer_group_uid && $0.transfer_direction == .out }) {
                                editing = out
                            } else {
                                editing = t
                            }
                        }
                        .swipeActions {
                            if t.transaction_type.isEditable {
                                Button(role: .destructive) { deleting = t } label: { Label("刪除", systemImage: "trash") }
                            }
                        }
                }
                if items.count < total {
                    HStack {
                        Spacer()
                        ProgressView()
                        Spacer()
                    }
                    .task(id: items.count) { await loadMore() }
                }
            } footer: {
                if !loading && visible.isEmpty {
                    Text("沒有符合條件的交易").frame(maxWidth: .infinity)
                } else {
                    Text("已載入 \(items.count) / \(total) 筆").frame(maxWidth: .infinity)
                }
            }
        }
        .navigationTitle("交易")
        .toolbar {
            Button { withAnimation { showFilters.toggle() } } label: {
                Image(systemName: hasFilter ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
            }
        }
        .refreshable { await reload() }
        .task(id: filterKey) { await reload() }
        .sheet(item: $editing) { t in TransactionFormView(mode: .edit(t)) }
        .alert(
            "無法在這裡編輯",
            isPresented: Binding(get: { blockedNotice != nil }, set: { if !$0 { blockedNotice = nil } }),
            presenting: blockedNotice
        ) { _ in
            Button("好", role: .cancel) {}
        } message: { notice in
            Text(notice)
        }
        .confirmationDialog(
            pendingAction?.status == .uncertain ? "上次上傳中途斷線，伺服器可能已經收到這筆" : "這筆離線記帳上傳失敗",
            isPresented: Binding(get: { pendingAction != nil }, set: { if !$0 { pendingAction = nil } }),
            titleVisibility: .visible,
            presenting: pendingAction
        ) { p in
            Button(p.status == .uncertain ? "確認伺服器沒有，重新上傳" : "重新上傳") { Task { await state.retryPending(p.id) } }
            Button("刪除這筆", role: .destructive) { state.discardPending(p.id) }
        } message: { p in
            Text(p.status == .uncertain ? "先下拉重新整理交易清單，確認沒有這筆再重新上傳，避免重複記帳。" : (p.lastError ?? ""))
        }
        .confirmationDialog(
            "刪除「\(deleting?.description.isEmpty == false ? deleting!.description : "這筆交易")」？",
            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
            titleVisibility: .visible,
            presenting: deleting
        ) { t in
            Button("刪除", role: .destructive) { Task { await delete(t) } }
        }
    }

    private var pendingSection: some View {
        Section {
            OfflineBanner()
            ForEach(state.myPending) { p in
                VStack(alignment: .leading, spacing: 4) {
                    TransactionRow(transaction: p.preview)
                    if p.status != .waiting {
                        Text(p.status == .uncertain ? "不確定是否已上傳，點一下處理" : "上傳失敗：\(p.lastError ?? "")，點一下處理")
                            .font(.caption).foregroundStyle(Theme.danger).lineLimit(2)
                    }
                }
                .opacity(p.status == .waiting ? 0.7 : 1)
                .onTapGesture { if p.status != .waiting { pendingAction = p } }
                .swipeActions {
                    Button(role: .destructive) { state.discardPending(p.id) } label: { Label("刪除", systemImage: "trash") }
                }
            }
        } header: {
            if !state.myPending.isEmpty { Text("待上傳") }
        } footer: {
            if !state.myPending.isEmpty { Text("離線時記的帳，連上伺服器後會自動依序上傳；上傳前不能編輯，記錯可左滑刪除後重記。") }
        }
    }

    private var hasFilter: Bool {
        useDateFilter || categoryUID != nil || accountUID != nil || typeFilter != nil
    }

    private var filterSection: some View {
        Section("篩選") {
            Toggle("限定日期", isOn: $useDateFilter)
            if useDateFilter {
                DatePicker("起始日期", selection: $dateFrom, displayedComponents: .date)
                DatePicker("結束日期", selection: $dateTo, in: dateFrom..., displayedComponents: .date)
            }
            Picker("分類", selection: $categoryUID) {
                Text("全部分類").tag(UUID?.none)
                ForEach(state.categories) { Text($0.name).tag(UUID?.some($0.category_uid)) }
            }
            Picker("帳戶", selection: $accountUID) {
                Text("全部帳戶").tag(UUID?.none)
                ForEach(state.accounts) { Text($0.name).tag(UUID?.some($0.account_uid)) }
            }
            Picker("類型", selection: $typeFilter) {
                Text("全部類型").tag(TransactionKind?.none)
                ForEach(TransactionKind.filterable) { Text($0.label).tag(TransactionKind?.some($0)) }
            }
            if hasFilter {
                Button("清除篩選") {
                    useDateFilter = false
                    categoryUID = nil
                    accountUID = nil
                    typeFilter = nil
                }
            }
        }
    }

    private func query(offset: Int) -> [String: String?] {
        var q: [String: String?] = ["limit": String(pageSize), "offset": String(offset)]
        if let categoryUID { q["category_uid"] = categoryUID.uuidString }
        if useDateFilter {
            q["date_from"] = DateCoding.format(DateCoding.startOfDay(dateFrom))
            q["date_to"] = DateCoding.format(DateCoding.endOfDay(dateTo))
        }
        return q
    }

    private func reload() async {
        loading = true
        defer { loading = false }
        do {
            let r: ListResponse<Transaction> = try await APIClient.shared.get("/transactions", query: query(offset: 0))
            items = r.items
            total = r.total
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func loadMore() async {
        guard !loading, items.count < total else { return }
        loading = true
        defer { loading = false }
        do {
            let r: ListResponse<Transaction> = try await APIClient.shared.get("/transactions", query: query(offset: items.count))
            let known = Set(items.map(\.id))
            items.append(contentsOf: r.items.filter { !known.contains($0.id) })
            total = r.items.isEmpty ? items.count : r.total
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func delete(_ t: Transaction) async {
        do {
            if let group = t.transfer_group_uid {
                try await APIClient.shared.delete("/transactions/transfer/\(group.uuidString)")
            } else {
                try await APIClient.shared.delete("/transactions/\(t.transaction_uid.uuidString)")
            }
            deleting = nil
            state.didChange()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
