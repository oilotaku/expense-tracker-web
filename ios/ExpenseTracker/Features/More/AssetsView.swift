import SwiftUI

extension AssetType {
    var label: String {
        switch self {
        case .stock: "台股"
        case .us_stock: "美股"
        case .metal: "貴金屬"
        case .fund: "基金"
        }
    }

    var namePlaceholder: String {
        switch self {
        case .stock: "股票代號，例：2330"
        case .us_stock: "代號，例：AAPL"
        case .metal: "品項，例：黃金"
        case .fund: "鉅亨網代號，例：A16003"
        }
    }
}

struct AssetsView: View {
    @Environment(AppState.self) private var state
    @State private var assets: [FinancialAsset] = []
    @State private var liabilities: [Liability] = []
    @State private var rules: [RecurringRule] = []
    @State private var gains: [UUID: Decimal] = [:]
    /// Bumped when a sheet's reload showed kept quotes and left the refresh to the view's own task.
    @State private var gainsFollowUp = 0
    @AppStorage("quoteSource") private var quoteSource = "device"
    @State private var error: String?
    @State private var busy = false

    @State private var showAddAsset = false
    @State private var editingAsset: FinancialAsset?
    @State private var showAddLiability = false
    @State private var editingLiability: Liability?
    @State private var repaying: Liability?
    @State private var planning: Liability?
    @State private var showBuy = false
    @State private var selling: FinancialAsset?
    /// Set by 賣出 in the edit sheet; the sell sheet opens once the edit sheet has gone.
    @State private var sellAfterEdit: FinancialAsset?
    /// Confirmation after a buy or sell, with the server's realized gain.
    @State private var tradeNote: String?
    @State private var tradeBlocked: String?

    var body: some View {
        List {
            if let error { Section { ErrorBanner(message: error) } }
            if let tradeNote {
                Section {
                    Label(tradeNote, systemImage: "checkmark.circle")
                        .font(.footnote).foregroundStyle(Theme.income)
                }
            }
            Section {
                Button { showBuy = true } label: { Label("買入", systemImage: "cart.badge.plus") }
                    .disabled(state.isOffline)
                if state.isOffline { TradeOfflineNote() }
                if assets.isEmpty { Text("尚無金融資產").foregroundStyle(Theme.textMuted) }
                ForEach(assets) { a in assetRow(a) }
            } header: {
                HStack {
                    Text("金融資產")
                    Spacer()
                    Button { showAddAsset = true } label: { Label("登錄已持有的部位", systemImage: "plus.circle") }
                        .labelStyle(.titleAndIcon)
                }
            } footer: {
                if !assets.isEmpty { Text("點持股可編輯；向左滑可賣出或刪除。") }
            }

            Section {
                NavigationLink { RealizedGainsView() } label: { Label("已實現損益", systemImage: "chart.bar.xaxis") }
                NavigationLink { TradeHistoryView() } label: { Label("成交紀錄", systemImage: "list.bullet.rectangle") }
            } header: {
                Text("買賣紀錄")
            }

            Section {
                if liabilities.isEmpty { Text("尚無負債").foregroundStyle(Theme.textMuted) }
                ForEach(liabilities) { l in liabilityRow(l) }
            } header: {
                HStack {
                    Text("負債")
                    Spacer()
                    Button { showAddLiability = true } label: { Image(systemName: "plus.circle") }
                }
            }
        }
        .navigationTitle("資產 / 負債")
        .refreshable { await load() }
        .task(id: state.revision) { await load() }
        .task(id: gainsFollowUp) { if gainsFollowUp > 0 { await loadGains() } }
        .onDisappear { tradeNote = nil }
        .sheet(isPresented: $showAddAsset) { AssetFormView(asset: nil, existing: assets, onSell: nil) { await load(followUp: false) } }
        .sheet(item: $editingAsset, onDismiss: {
            if let a = sellAfterEdit {
                sellAfterEdit = nil
                sell(a)
            }
        }) { a in
            AssetFormView(asset: a, existing: assets, onSell: { sellAfterEdit = $0 }) { await load(followUp: false) }
        }
        .sheet(isPresented: $showBuy) { BuyTradeFormView(existing: assets) { tradeNote = $0 } }
        .sheet(item: $selling) { a in SellTradeFormView(asset: a) { tradeNote = $0 } }
        .alert(
            "無法賣出",
            isPresented: Binding(get: { tradeBlocked != nil }, set: { if !$0 { tradeBlocked = nil } }),
            presenting: tradeBlocked
        ) { _ in
            Button("好", role: .cancel) {}
        } message: { message in
            Text(message)
        }
        .sheet(isPresented: $showAddLiability) { LiabilityFormView(liability: nil) { await load(followUp: false) } }
        .sheet(item: $editingLiability) { LiabilityFormView(liability: $0) { await load(followUp: false) } }
        .sheet(item: $repaying) { RepayFormView(liability: $0) { await load(followUp: false) } }
        .sheet(item: $planning) { l in RecurringFormView(rule: nil, liability: l) { await load(followUp: false) } }
    }

    private func assetRow(_ a: FinancialAsset) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(a.asset_type.label).font(.caption2).padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Theme.primarySoft, in: Capsule()).foregroundStyle(Theme.primary)
                    Text(a.name).font(.headline).lineLimit(1)
                }
                Text("\(MoneyFormat.plain(a.input_quantity.value)) \(a.input_unit)・本金 \(a.principal_amount.map { MoneyFormat.number($0.value) } ?? "—")")
                    .font(.caption).foregroundStyle(Theme.textSecondary)
            }
            Spacer()
            GainBadge(percent: gains[a.financial_asset_uid])
        }
        .contentShape(Rectangle())
        .onTapGesture { editingAsset = a }
        .swipeActions(allowsFullSwipe: false) {
            Button(role: .destructive) { Task { await run { try await APIClient.shared.delete("/financial-assets/\(a.financial_asset_uid.uuidString)") } } } label: {
                Label("刪除", systemImage: "trash")
            }
            Button { sell(a) } label: { Label("賣出", systemImage: "arrow.up.right.circle") }
                .tint(Theme.primary)
                .disabled(state.isOffline)
        }
        // VoiceOver: the actions rotor names the holding, and works without finding the swipe
        .accessibilityAction(named: Text("賣出 \(a.name)")) { sell(a) }
    }

    /// Opens the sell form, or explains why it can't while offline.
    private func sell(_ a: FinancialAsset) {
        if state.isOffline {
            tradeBlocked = TradeInput.offlineNotice
        } else {
            selling = a
        }
    }

    private func liabilityRow(_ l: Liability) -> some View {
        let plan = rules.first { $0.liability_uid == l.liability_uid }
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(l.name).font(.headline).lineLimit(1)
                Text("年利率 \(l.interest_rate.map { MoneyFormat.plain($0.value) + "%" } ?? "—")")
                    .font(.caption).foregroundStyle(Theme.textSecondary)
                Spacer()
                if l.amount.value <= 0 {
                    Text("已還清").font(.caption.weight(.semibold)).foregroundStyle(Theme.income)
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .background(Theme.income.opacity(0.15), in: Capsule())
                } else {
                    Text(MoneyFormat.number(l.amount.value)).font(.body.monospacedDigit()).foregroundStyle(Theme.expense).lineLimit(1).layoutPriority(1)
                }
            }
            if let p = plan {
                HStack {
                    Text("\(p.is_active ? "定期還款中" : "定期還款（已暫停）")：\(MoneyFormat.number(p.amount.value))・\(state.account(p.account_uid)?.name ?? "")・\(RecurringText.interval(p.interval_unit, p.interval_count, anchor: p.anchor_date))")
                        .font(.caption)
                    Spacer()
                    Button("取消", role: .destructive) {
                        Task { await run { try await APIClient.shared.delete("/recurring-rules/\(p.recurring_rule_uid.uuidString)") } }
                    }
                    .font(.caption)
                    .buttonStyle(.borderless)
                }
                .padding(8)
                .background(Theme.primarySoft, in: RoundedRectangle(cornerRadius: 10))
            }
            HStack(spacing: 16) {
                if l.amount.value > 0 {
                    Button("還款") { repaying = l }
                    if plan == nil { Button("定期還款") { planning = l } }
                }
                Button("編輯") { editingLiability = l }
                Spacer()
            }
            .font(.footnote)
            .buttonStyle(.borderless)
        }
        .swipeActions(allowsFullSwipe: false) {
            Button(role: .destructive) { Task { await run { try await APIClient.shared.delete("/liabilities/\(l.liability_uid.uuidString)") } } } label: {
                Label("刪除", systemImage: "trash")
            }
        }
    }

    private func run(_ op: () async throws -> Void) async {
        do {
            try await op()
            state.didChange()
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The sheets wait for this before closing, so they pass `followUp: false`: kept quotes are shown
    /// and the wait for newer ones moves to the view's own task.
    private func load(followUp: Bool = true) async {
        do {
            async let a: ListResponse<FinancialAsset> = APIClient.shared.get("/financial-assets")
            async let l: ListResponse<Liability> = APIClient.shared.get("/liabilities")
            async let r: ListResponse<RecurringRule> = APIClient.shared.get("/recurring-rules")
            assets = try await a.items
            liabilities = try await l.items
            rules = (try? await r.items) ?? []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        if await loadGains(followUp: followUp) { gainsFollowUp += 1 }
    }

    private func showGains(_ nw: NetWorth) {
        var g: [UUID: Decimal] = [:]
        for item in nw.assets { if let p = item.gain_percent { g[item.financial_asset_uid] = p.value } }
        gains = g
    }

    /// Gains from quotes kept from last time first (up to 7 days old), replaced once the background
    /// refresh, or the server's own, is done (S180-20, S180-21). Without `followUp` it stops after
    /// the first result and returns whether newer quotes are still to come.
    @discardableResult
    private func loadGains(followUp: Bool = true) async -> Bool {
        if quoteSource == "device" {
            let accounts = state.accounts
            let holdings = assets
            let debts = liabilities
            if let first = try? await QuoteService.shared.netWorth(accounts: accounts, assets: holdings, liabilities: debts, allowStale: true) {
                // the view went away or a newer load took over: leave the state to it
                guard !Task.isCancelled else { return false }
                showGains(first.netWorth)
                guard first.needsRefresh else { return false }
                guard followUp else { return true }
                let refreshed = try? await QuoteService.shared.refreshNetWorth(accounts: accounts, assets: holdings, liabilities: debts)
                guard !Task.isCancelled else { return false }
                if let refreshed { showGains(refreshed.netWorth) }
                return false
            }
            guard !Task.isCancelled else { return false }
        }
        let fetched: NetWorth? = try? await APIClient.shared.get("/net-worth")
        guard !Task.isCancelled, var latest = fetched else { return false }
        showGains(latest)
        var rechecks = 0
        while QuoteFreshness.shouldRecheckServer(pricesStale: latest.prices_stale, rechecksDone: rechecks) {
            guard followUp else { return true }
            try? await Task.sleep(nanoseconds: UInt64(QuoteFreshness.serverRecheckInterval * 1_000_000_000))
            guard !Task.isCancelled else { return false }
            rechecks += 1
            let next: NetWorth? = try? await APIClient.shared.get("/net-worth")
            // a failed re-query keeps what is on screen and stops asking
            guard !Task.isCancelled, let next else { return false }
            latest = next
            showGains(next)
        }
        return false
    }
}

/// Add: 登錄已持有的部位 (holding and principal only, no account involved). Edit: manual correction of
/// quantity and principal, plus the way into 賣出 from the row's tap.
private struct AssetFormView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let asset: FinancialAsset?
    let existing: [FinancialAsset]
    /// Edit only: hands the holding back so the parent opens the sell form after this sheet closes.
    let onSell: ((FinancialAsset) -> Void)?
    let onSaved: () async -> Void

    @State private var type: AssetType = .stock
    @State private var name = ""
    @State private var quantity = ""
    @State private var unit = "張"
    @State private var principal = ""
    @State private var error: String?
    @State private var busy = false

    private var normalizedName: String {
        let n = name.trimmingCharacters(in: .whitespaces)
        return type == .us_stock ? n.uppercased() : n
    }

    private var mergeTarget: FinancialAsset? {
        guard asset == nil, !normalizedName.isEmpty else { return nil }
        return existing.first { $0.asset_type == type && $0.name.lowercased() == normalizedName.lowercased() }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if asset == nil {
                        Picker("類型", selection: $type) {
                            ForEach(AssetType.allCases) { Text($0.label).tag($0) }
                        }
                        .onChange(of: type) { _, t in if !t.units.contains(unit) { unit = t.units[0] } }
                    } else {
                        LabeledContent("類型", value: type.label)
                    }
                    ComposingTextField(
                        placeholder: type.namePlaceholder, text: $name,
                        autocapitalization: type == .us_stock ? .allCharacters : .none, autocorrection: .no
                    )
                    HStack {
                        TextField("數量", text: $quantity).keyboardType(.decimalPad)
                        if type.units.count > 1 {
                            Picker("", selection: $unit) { ForEach(type.units, id: \.self) { Text($0).tag($0) } }
                                .pickerStyle(.segmented).frame(width: 110)
                        } else {
                            Text(type.units[0]).foregroundStyle(Theme.textSecondary)
                        }
                    }
                    TextField("本金（新台幣）", text: $principal).keyboardType(.decimalPad)
                } footer: {
                    VStack(alignment: .leading, spacing: 4) {
                        if let m = mergeTarget {
                            Text("已有「\(m.name)」\(MoneyFormat.plain(m.input_quantity.value)) \(m.input_unit)，送出後會合併數量與本金，不會另開一筆")
                        }
                        if asset == nil {
                            Text("只登錄已經持有的部位，不會動到帳戶餘額；要從帳戶付款請用「買入」。")
                        } else {
                            Text("這裡只手動更正數量與本金，不會動到帳戶餘額。")
                        }
                    }
                }
                if let a = asset, let onSell {
                    Section {
                        Button {
                            onSell(a)
                            dismiss()
                        } label: {
                            Label("賣出 \(a.name)", systemImage: "arrow.up.right.circle")
                        }
                        .disabled(state.isOffline)
                        if state.isOffline { TradeOfflineNote() }
                    } footer: {
                        Text("賣出會把實收金額存回帳戶並記錄損益。")
                    }
                }
                if let error { Text(error).foregroundStyle(Theme.danger) }
            }
            .navigationTitle(asset == nil ? "登錄已持有的部位" : "編輯資產")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("儲存") { Task { await save() } }.disabled(busy) }
            }
            .onAppear {
                if let a = asset {
                    type = a.asset_type
                    name = a.name
                    quantity = MoneyFormat.plain(a.input_quantity.value)
                    unit = a.input_unit
                    principal = a.principal_amount.map { MoneyFormat.plain($0.value) } ?? ""
                }
            }
        }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard !normalizedName.isEmpty else { error = "請輸入名稱或代號"; return }
        guard let q = MoneyFormat.parse(quantity), q > 0 else { error = "數量需大於 0"; return }
        let p = MoneyFormat.parseAmount(principal)
        do {
            if let a = asset {
                let body = FinancialAssetUpdateRequest(name: normalizedName, input_quantity: Money(q), input_unit: unit, principal_amount: p.map(Money.init))
                let _: FinancialAsset = try await APIClient.shared.patch("/financial-assets/\(a.financial_asset_uid.uuidString)", body)
            } else {
                guard let p, p > 0 else { error = "本金需大於 0"; return }
                let body = FinancialAssetCreateRequest(asset_type: type, name: normalizedName, input_quantity: Money(q), input_unit: unit, principal_amount: Money(p))
                let _: FinancialAsset = try await APIClient.shared.post("/financial-assets", body)
            }
            await onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct LiabilityFormView: View {
    @Environment(\.dismiss) private var dismiss
    let liability: Liability?
    let onSaved: () async -> Void

    @State private var name = ""
    @State private var amount = ""
    @State private var rate = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                ComposingTextField(placeholder: "名稱", text: $name)
                if let l = liability, LiabilityEditing.isPaidOff(l.amount.value) {
                    LabeledContent("金額", value: "已還清")
                } else {
                    TextField("金額", text: $amount).keyboardType(.decimalPad)
                }
                TextField("年利率 %（選填）", text: $rate).keyboardType(.decimalPad)
                if let error { Text(error).foregroundStyle(Theme.danger) }
            }
            .navigationTitle(liability == nil ? "新增負債" : "編輯負債")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("儲存") { Task { await save() } }.disabled(busy) }
            }
            .onAppear {
                if let l = liability {
                    name = l.name
                    amount = MoneyFormat.plain(l.amount.value)
                    rate = l.interest_rate.map { MoneyFormat.plain($0.value) } ?? ""
                }
            }
        }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let body: LiabilityWrite
        switch LiabilityEditing.body(name: name, amount: amount, rate: rate, original: liability?.amount.value) {
        case let .success(b): body = b
        case let .failure(p): error = p.message; return
        }
        do {
            if let l = liability {
                let _: Liability = try await APIClient.shared.patch("/liabilities/\(l.liability_uid.uuidString)", body)
            } else {
                let _: Liability = try await APIClient.shared.post("/liabilities", body)
            }
            await onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct RepayFormView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let liability: Liability
    let onSaved: () async -> Void

    @State private var amount = ""
    @State private var accountUID: UUID?
    @State private var categoryUID: UUID?
    @State private var paymentMethod = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("目前金額", value: MoneyFormat.number(liability.amount.value))
                    TextField("還款金額", text: $amount).keyboardType(.decimalPad)
                    AccountPicker(selection: $accountUID)
                    CategoryPicker(label: "分類（選填）", noneLabel: "不選（記到其他）", selection: $categoryUID)
                    PaymentMethodField(text: $paymentMethod)
                } footer: {
                    Text("可輸入剩餘金額全額還清（之後顯示「已還清」）。分類、支付方式選填。會同時記一筆支出。")
                }
                if let error { Text(error).foregroundStyle(Theme.danger) }
            }
            .navigationTitle("還款：\(liability.name)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("還款") { Task { await save() } }.disabled(busy) }
            }
        }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let a = RepaymentValidation.validAmount(amount, remaining: liability.amount.value) else {
            error = "還款金額須大於 0 且不能超過剩餘金額"
            return
        }
        guard let accountUID else { error = "請選擇扣款帳戶"; return }
        do {
            let _: Liability = try await APIClient.shared.post(
                "/liabilities/\(liability.liability_uid.uuidString)/repay",
                LiabilityRepayRequest(amount: Money(a), account_uid: accountUID, category_uid: categoryUID, payment_method: paymentMethod.trimmingCharacters(in: .whitespaces)))
            state.didChange()
            await onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
