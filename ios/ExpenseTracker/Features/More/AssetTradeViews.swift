import SwiftUI

// Buy / sell forms, realized gains and trade history (v1.3.0, /asset-trades). Validation, the sell estimate
// and the texts live in Core/Logic/TradeInput.swift; trades need the server, so every write is disabled offline.

// MARK: - Shared pieces

/// TWD accounts only: the API refuses trades on other currencies (422). `state.accounts` holds no deleted accounts.
struct TradeAccountPicker: View {
    @Environment(AppState.self) private var state
    let label: String
    @Binding var selection: UUID?

    var body: some View {
        Picker(label, selection: $selection) {
            Text("請選擇").tag(UUID?.none)
            ForEach(Self.accounts(state.accounts)) { a in
                Text("\(a.name)（\(MoneyFormat.number(a.balance.value))）").tag(UUID?.some(a.account_uid))
            }
        }
    }

    static func accounts(_ all: [Account]) -> [Account] { all.filter { $0.currency == .TWD } }
}

/// Quantity field with the unit choice for the asset type.
struct TradeQuantityRow: View {
    let label: String
    @Binding var quantity: String
    @Binding var unit: String
    let units: [String]

    var body: some View {
        HStack {
            TextField(label, text: $quantity).keyboardType(.decimalPad)
            if units.count > 1 {
                Picker("單位", selection: $unit) { ForEach(units, id: \.self) { Text($0).tag($0) } }
                    .pickerStyle(.segmented).frame(width: 110)
            } else {
                Text(units.first ?? "").foregroundStyle(Theme.textSecondary)
            }
        }
    }
}

/// Signed gain; colours follow GainBadge (Taiwan convention: red = profit, green = loss). "—" when unknown.
struct GainText: View {
    let value: Decimal?

    var body: some View {
        Group {
            if let value {
                Text(TradeInput.signedText(value)).monospacedDigit().foregroundStyle(Self.color(TradeInput.tone(value)))
            } else {
                Text("—").foregroundStyle(Theme.textSecondary)
            }
        }
        .accessibilityLabel(TradeInput.spokenGain(value))
    }

    static func color(_ tone: TradeInput.Tone) -> Color {
        switch tone {
        case .gain: Theme.expense
        case .loss: Theme.income
        case .even: Theme.textPrimary
        }
    }
}

/// "買賣需要連線", shown next to every disabled trade control.
struct TradeOfflineNote: View {
    var body: some View {
        Label(TradeInput.offlineNotice, systemImage: "icloud.slash")
            .font(.footnote)
            .foregroundStyle(Theme.warning)
    }
}

// MARK: - Buy

struct BuyTradeFormView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let existing: [FinancialAsset]
    /// Called with the confirmation text after the server accepted the trade.
    let onDone: (String) -> Void

    @State private var accountUID: UUID?
    @State private var type: AssetType = .stock
    @State private var name = ""
    @State private var quantity = ""
    @State private var unit = AssetType.stock.units[0]
    @State private var amount = ""
    @State private var date = Date()
    @State private var error: String?
    @State private var busy = false

    /// Same matching as the API: same type, name ignoring case and surrounding spaces.
    private var mergeTarget: FinancialAsset? {
        let n = name.trimmingCharacters(in: .whitespaces).lowercased()
        guard !n.isEmpty else { return nil }
        return existing.first { $0.asset_type == type && $0.name.lowercased() == n }
    }

    var body: some View {
        NavigationStack {
            Form {
                if state.isOffline { Section { TradeOfflineNote() } }
                Section {
                    TradeAccountPicker(label: "付款帳戶", selection: $accountUID)
                    Picker("類型", selection: $type) {
                        ForEach(AssetType.allCases) { Text($0.label).tag($0) }
                    }
                    .onChange(of: type) { _, t in if !t.units.contains(unit) { unit = t.units[0] } }
                    ComposingTextField(
                        placeholder: type.namePlaceholder, text: $name,
                        autocapitalization: type == .us_stock ? .allCharacters : .none, autocorrection: .no
                    )
                    TradeQuantityRow(label: "數量", quantity: $quantity, unit: $unit, units: type.units)
                    TextField("實付金額（含手續費）", text: $amount).keyboardType(.decimalPad)
                    DatePicker("成交日期", selection: $date, in: ...Date(), displayedComponents: .date)
                } footer: {
                    VStack(alignment: .leading, spacing: 4) {
                        if let m = mergeTarget {
                            Text("已有「\(m.name)」\(TradeInput.quantityText(m.input_quantity.value, unit: m.input_unit))，買入後會合併數量與本金")
                        }
                        Text("從帳戶扣款並記一筆買賣交易，不算進支出。只能用新台幣帳戶。")
                    }
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
            }
            .navigationTitle("買入")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("買入") { Task { await save() } }.disabled(busy || state.isOffline)
                }
            }
            .onAppear {
                if accountUID == nil { accountUID = TradeAccountPicker.accounts(state.accounts).first?.account_uid }
            }
        }
    }

    private func save() async {
        guard !busy else { return }
        guard !state.isOffline else { error = TradeInput.offlineNotice; return }
        busy = true
        defer { busy = false }
        let body: AssetTradeBuyRequest
        switch TradeInput.buyRequest(accountUID: accountUID, type: type, name: name, quantity: quantity, unit: unit,
                                     amount: amount, tradeDate: DateCoding.dayString(date),
                                     today: DateCoding.dayString(Date())) {
        case let .success(b): body = b
        case let .failure(p): error = p.message; return
        }
        do {
            let result: AssetTradeResult = try await APIClient.shared.post("/asset-trades/buy", body)
            // holdings, accounts and net worth all reload from the revision bump
            state.didChange()
            onDone(TradeInput.buyDoneMessage(name: result.trade.asset_name, quantity: result.trade.input_quantity.value,
                                             unit: result.trade.input_unit))
            dismiss()
        } catch {
            // 422 / 404 detail from the API as-is (e.g. 外幣帳戶, 成交日期早於這檔最近一筆成交)
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Sell

struct SellTradeFormView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    let asset: FinancialAsset
    /// Called with the confirmation text after the server accepted the trade.
    let onDone: (String) -> Void

    @State private var accountUID: UUID?
    @State private var quantity = ""
    @State private var unit = ""
    @State private var amount = ""
    @State private var date = Date()
    @State private var error: String?
    @State private var busy = false

    private var estimate: TradeInput.SellEstimate? {
        TradeInput.estimateSell(type: asset.asset_type, heldBase: asset.base_quantity.value,
                                principal: asset.principal_amount?.value, quantity: quantity, unit: unit, amount: amount)
    }

    private var quantityProblem: TradeInput.Problem? {
        TradeInput.sellQuantityProblem(type: asset.asset_type, heldBase: asset.base_quantity.value,
                                       quantity: quantity, unit: unit)
    }

    var body: some View {
        NavigationStack {
            Form {
                if state.isOffline { Section { TradeOfflineNote() } }
                Section("持股") {
                    LabeledContent("持有", value: TradeInput.quantityText(asset.input_quantity.value, unit: asset.input_unit))
                    LabeledContent("本金", value: asset.principal_amount.map { MoneyFormat.number($0.value) } ?? "—")
                }
                Section {
                    TradeAccountPicker(label: "入帳帳戶", selection: $accountUID)
                    TradeQuantityRow(label: "賣出數量", quantity: $quantity, unit: $unit, units: asset.asset_type.units)
                    if let p = quantityProblem {
                        Text(p.message).font(.footnote).foregroundStyle(Theme.danger)
                    }
                    TextField("實收金額（已扣手續費與稅）", text: $amount).keyboardType(.decimalPad)
                    DatePicker("成交日期", selection: $date, in: ...Date(), displayedComponents: .date)
                }
                Section {
                    if let e = estimate {
                        LabeledContent("預估成本（平均成本）", value: MoneyFormat.number(e.cost))
                        LabeledContent("預估損益") { GainText(value: e.gain) }
                        if e.soldAll {
                            Text("這次會賣出全部持股，成交後會從清單移除").font(.footnote).foregroundStyle(Theme.textSecondary)
                        }
                    } else if asset.principal_amount == nil {
                        Text("這檔持股沒有本金，無法預估損益").foregroundStyle(Theme.textSecondary)
                    } else {
                        Text("輸入賣出數量後顯示預估成本與損益").foregroundStyle(Theme.textSecondary)
                    }
                } header: {
                    Text("預估")
                } footer: {
                    Text("實際損益以送出後的結果為準。")
                }
                if let error { Section { Text(error).foregroundStyle(Theme.danger) } }
            }
            .navigationTitle("賣出 \(asset.name)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("賣出") { Task { await save() } }.disabled(busy || state.isOffline)
                }
            }
            .onAppear {
                if accountUID == nil { accountUID = TradeAccountPicker.accounts(state.accounts).first?.account_uid }
                if unit.isEmpty {
                    let units = asset.asset_type.units
                    unit = units.contains(asset.input_unit) ? asset.input_unit : units[0]
                }
            }
        }
    }

    private func save() async {
        guard !busy else { return }
        guard !state.isOffline else { error = TradeInput.offlineNotice; return }
        busy = true
        defer { busy = false }
        let body: AssetTradeSellRequest
        switch TradeInput.sellRequest(accountUID: accountUID, assetUID: asset.financial_asset_uid, type: asset.asset_type,
                                      heldBase: asset.base_quantity.value, quantity: quantity, unit: unit, amount: amount,
                                      tradeDate: DateCoding.dayString(date), today: DateCoding.dayString(Date())) {
        case let .success(b): body = b
        case let .failure(p): error = p.message; return
        }
        do {
            let result: AssetTradeResult = try await APIClient.shared.post("/asset-trades/sell", body)
            state.didChange()
            onDone(TradeInput.sellDoneMessage(name: result.trade.asset_name, quantity: result.trade.input_quantity.value,
                                              unit: result.trade.input_unit, gain: result.trade.realized_gain?.value,
                                              removed: result.removed))
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Realized gains

struct RealizedGainsView: View {
    @Environment(AppState.self) private var state
    @State private var year = DateCoding.calendar.component(.year, from: Date())
    @State private var years: [Int] = []
    @State private var summary: RealizedSummary?
    @State private var sells: [AssetTrade] = []
    @State private var loading = true
    @State private var error: String?

    /// Months that had a sell this year, from the server's 12-month summary.
    private var months: [RealizedMonth] {
        let withSells = TradeInput.monthsWithTrades(sells.map(\.trade_date))
        return (summary?.months ?? []).filter { withSells.contains($0.month) }
    }

    var body: some View {
        List {
            if let error { Section { ErrorBanner(message: error) } }
            Section {
                Picker("年度", selection: $year) {
                    ForEach(years.isEmpty ? [year] : years, id: \.self) { Text(String($0)).tag($0) }
                }
                LabeledContent("\(String(year)) 全年合計") {
                    GainText(value: summary?.total.value ?? 0).font(.headline)
                }
            }
            if !loading && sells.isEmpty {
                Section { Text("這一年沒有賣出紀錄").foregroundStyle(Theme.textMuted) }
            } else if !sells.isEmpty {
                Section("每月合計") {
                    ForEach(months, id: \.month) { m in
                        LabeledContent("\(m.month) 月") { GainText(value: m.total.value) }
                    }
                }
                Section("賣出明細") {
                    ForEach(sells) { RealizedSellRow(trade: $0) }
                }
            }
        }
        .navigationTitle("已實現損益")
        .refreshable { await load() }
        .task(id: "\(year)-\(state.revision)") { await load() }
    }

    private func load() async {
        let y = String(year)
        do {
            async let s: RealizedSummary = APIClient.shared.get("/asset-trades/realized-summary", query: ["year": y])
            async let list: ListResponse<AssetTrade> = APIClient.shared.get("/asset-trades", query: ["side": "sell", "year": y])
            async let all: ListResponse<AssetTrade> = APIClient.shared.get("/asset-trades", query: ["side": "sell"])
            summary = try await s
            sells = try await list.items
            let dates = ((try? await all.items) ?? sells).map(\.trade_date)
            years = TradeInput.yearOptions(current: DateCoding.calendar.component(.year, from: Date()), tradeDates: dates)
            error = nil
        } catch let e as APIError where e.status == -2 {
            return // year changed mid-load; the next load takes over
        } catch {
            self.error = error.localizedDescription
        }
        loading = false
    }
}

private struct RealizedSellRow: View {
    let trade: AssetTrade

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(trade.asset_name).font(.headline).lineLimit(1)
                Spacer()
                GainText(value: trade.realized_gain?.value)
            }
            Text("\(trade.trade_date)・\(TradeInput.quantityText(trade.input_quantity.value, unit: trade.input_unit))")
                .font(.caption).foregroundStyle(Theme.textSecondary)
            Text("實收 \(MoneyFormat.number(trade.amount.value))・成本 \(trade.cost.map { MoneyFormat.number($0.value) } ?? "—")")
                .font(.caption).foregroundStyle(Theme.textSecondary)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Trade history

struct TradeHistoryView: View {
    @Environment(AppState.self) private var state
    @State private var items: [AssetTrade] = []
    @State private var loading = true
    @State private var error: String?
    @State private var deleting: AssetTrade?
    @State private var deleteError: String?

    var body: some View {
        List {
            if state.isOffline { Section { TradeOfflineNote() } }
            if let error { Section { ErrorBanner(message: error) } }
            Section {
                if !loading && items.isEmpty {
                    Text("還沒有成交紀錄").foregroundStyle(Theme.textMuted)
                }
                ForEach(items) { t in
                    TradeHistoryRow(trade: t)
                        .swipeActions(allowsFullSwipe: false) {
                            // only each holding's most recent trade can be undone (the API answers 409 otherwise)
                            if t.deletable {
                                Button(role: .destructive) { requestDelete(t) } label: {
                                    Label("刪除", systemImage: "trash")
                                }
                                .disabled(state.isOffline)
                            }
                        }
                }
            } footer: {
                if !items.isEmpty {
                    Text("只能刪除每檔持股最近一筆成交（標「可刪除」的列，向左滑刪除）；刪除後帳戶餘額、持股與損益會一起還原。")
                }
            }
        }
        .navigationTitle("成交紀錄")
        .refreshable { await load() }
        .task(id: state.revision) { await load() }
        .confirmationDialog(
            "刪除 \(deleting?.trade_date ?? "") \(deleting?.asset_name ?? "") 的\(TradeInput.sideLabel(deleting?.side ?? ""))紀錄？",
            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
            titleVisibility: .visible,
            presenting: deleting
        ) { t in
            Button("刪除", role: .destructive) { Task { await delete(t) } }
        } message: { _ in
            Text("會還原持股、帳戶餘額與對應的交易紀錄。")
        }
        .alert(
            "無法刪除",
            isPresented: Binding(get: { deleteError != nil }, set: { if !$0 { deleteError = nil } }),
            presenting: deleteError
        ) { _ in
            Button("好", role: .cancel) {}
        } message: { message in
            Text(message)
        }
    }

    private func requestDelete(_ t: AssetTrade) {
        if state.isOffline {
            deleteError = TradeInput.offlineNotice
        } else {
            deleting = t
        }
    }

    private func delete(_ t: AssetTrade) async {
        guard !state.isOffline else { deleteError = TradeInput.offlineNotice; return }
        do {
            try await APIClient.shared.delete("/asset-trades/\(t.asset_trade_uid.uuidString)")
            // reloads this list, holdings, accounts and net worth
            state.didChange()
        } catch let e as APIError {
            deleteError = TradeInput.deleteFailureMessage(status: e.status, detail: e.message)
        } catch {
            deleteError = error.localizedDescription
        }
    }

    private func load() async {
        do {
            let page: ListResponse<AssetTrade> = try await APIClient.shared.get("/asset-trades")
            items = page.items
            error = nil
        } catch let e as APIError where e.status == -2 {
            return
        } catch {
            self.error = error.localizedDescription
        }
        loading = false
    }
}

private struct TradeHistoryRow: View {
    let trade: AssetTrade

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(trade.trade_date)・\(TradeInput.sideLabel(trade.side))")
                    .font(.caption).foregroundStyle(Theme.textSecondary)
                Text(trade.asset_name).font(.headline).lineLimit(1)
                Text(TradeInput.quantityText(trade.input_quantity.value, unit: trade.input_unit)
                     + (trade.has_removed_holding ? "・已全部賣出" : ""))
                    .font(.caption).foregroundStyle(Theme.textSecondary)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text((trade.isBuy ? "-" : trade.isSell ? "+" : "") + MoneyFormat.number(trade.amount.value))
                    .font(.body.monospacedDigit())
                    .foregroundStyle(Theme.textSecondary)
                if trade.isSell { GainText(value: trade.realized_gain?.value).font(.caption) }
                if trade.deletable {
                    Text("可刪除").font(.caption2).foregroundStyle(Theme.textMuted)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}
