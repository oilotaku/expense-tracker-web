'use client'

import type { ReactNode } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip, type PieLabelRenderProps } from 'recharts'
import { formatMoney } from '@/utils/format'

export interface CategorySlice {
  id: string
  label: string
  amount: number
}

export interface FoldedCategorySlice extends CategorySlice {
  color: string
}

const MAX_VISIBLE_CATEGORIES = 8
const OTHER_SLICE_ID = '__other__'

/**
 * design-spec §2.3/§2.3.1 圖表色票：CSS variable（非寫死 hex）讓圓餅/長條圖隨 Light/Dark 主題
 * 自動改值，元件本身不寫任何 dark 專屬條件邏輯（→ §2.7 元件無感知）。
 */
export const CATEGORY_CHART_COLOR_VARS: readonly string[] = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
  'var(--color-chart-5)',
  'var(--color-chart-6)',
  'var(--color-chart-7)',
  'var(--color-chart-8)',
]

export const CATEGORY_CHART_OTHER_COLOR = 'var(--color-chart-other)'

/**
 * 依金額由大到小排序並配色：前 8 類用固定順序的圖表色，第 9 類以上一律中性灰（不生新色，
 * design-spec §2.3）。寬版圖例列出全部分類時用這份（`CategoryLegend` 的 `tail`）。
 */
export function rankCategorySlices(data: readonly CategorySlice[]): FoldedCategorySlice[] {
  return [...data]
    .sort((a, b) => b.amount - a.amount)
    .map((slice, index) => ({ ...slice, color: CATEGORY_CHART_COLOR_VARS[index] ?? CATEGORY_CHART_OTHER_COLOR }))
}

/**
 * design-spec §2.3 Pie/Bar 折疊規則：超過 8 類時取金額前 8 大分類 + 其餘全部併為「其餘 N 類」（固定
 * 中性灰，非生成色），最多 9 段。≤8 類則全部個別上色，不折疊。`CategoryBarChart` 共用本函式，
 * 確保兩種圖表類型的折疊結果與配色順序一致。
 */
export function foldCategorySlices(data: readonly CategorySlice[]): FoldedCategorySlice[] {
  const ranked = rankCategorySlices(data)

  if (ranked.length <= MAX_VISIBLE_CATEGORIES) {
    return ranked
  }

  const visible = ranked.slice(0, MAX_VISIBLE_CATEGORIES)
  const rest = ranked.slice(MAX_VISIBLE_CATEGORIES)
  const otherAmount = rest.reduce((sum, slice) => sum + slice.amount, 0)

  return [
    ...visible,
    // 不叫「其他」：系統預設分類就有「其他」（design-spec A17），同名會出現兩個「其他」
    { id: OTHER_SLICE_ID, label: `其餘 ${rest.length} 類`, amount: otherAmount, color: CATEGORY_CHART_OTHER_COLOR },
  ]
}

export type CategoryLegendLayout = 'inline' | 'side'

export interface CategoryLegendProps {
  slices: readonly FoldedCategorySlice[]
  formatValue: (amount: number) => string
  /**
   * `inline`：圖下方置中換行（長條圖）。`side`：容器夠寬（`@md`）時改成圖右側的直式清單，
   * 一行一類、金額與占比靠右，窄容器時同 inline（圓餅圖）。
   */
  layout?: CategoryLegendLayout
  /**
   * 被併入「其餘 N 類」的各分類（`rankCategorySlices(data).slice(8)`）。只在 `side` 版面使用：
   * 寬容器（直式清單、空間夠）改列出這些分類並隱藏「其餘 N 類」，窄容器維持折疊
   * （使用者 2026-11-18：空間夠不用顯示其餘）。以 container query 切換，讀屏只讀得到顯示中的那一版。
   */
  tail?: readonly FoldedCategorySlice[]
}

const LEGEND_LIST_CLASS: Record<CategoryLegendLayout, string> = {
  inline: 'flex flex-wrap justify-center gap-x-4 gap-y-1.5 pt-3 text-sm text-text-secondary',
  side: 'flex flex-wrap justify-center gap-x-4 gap-y-1.5 pt-3 text-sm text-text-secondary @md:min-w-0 @md:max-w-xs @md:flex-1 @md:flex-col @md:flex-nowrap @md:gap-y-2 @md:pt-0 @md:text-base',
}
const LEGEND_NAME_CLASS: Record<CategoryLegendLayout, string> = {
  inline: '',
  side: '@md:min-w-0 @md:flex-1 @md:truncate',
}
const LEGEND_SHARE_CLASS: Record<CategoryLegendLayout, string> = {
  inline: 'tabular-nums',
  side: 'tabular-nums @md:w-12 @md:text-right',
}

/**
 * 圖表下方恆常顯示的圖例（非 hover-only）：色塊 + 分類名 + 直接數值標籤。design-spec §2.3 要求
 * 8 色調色盤對白底 contrast 為 WARN，**必**搭配這個 relief channel；文字一律走
 * `--color-text-*` token，不用圖表色當文字色。Pie/Bar 共用同一份，folded slices 已含配色，
 * 不用重繞 recharts 內建 Legend payload。
 */
function formatShare(amount: number, total: number): string {
  if (total <= 0) return '0%'
  const percent = (amount / total) * 100
  return percent > 0 && percent < 0.5 ? '<1%' : `${Math.round(percent)}%`
}

const LEGEND_ITEM_CLASS = 'flex items-center gap-1.5'
// 寬容器才展開：「其餘 N 類」只在窄容器顯示，被併入的各分類只在寬容器顯示
const FOLDED_BUCKET_ITEM_CLASS = `${LEGEND_ITEM_CLASS} @md:hidden`
const EXPANDED_TAIL_ITEM_CLASS = 'hidden items-center gap-1.5 @md:flex'

export function CategoryLegend({ slices, formatValue, layout = 'inline', tail = [] }: CategoryLegendProps): ReactNode {
  const total = slices.reduce((sum, slice) => sum + slice.amount, 0)
  const expandTail = layout === 'side' && tail.length > 0
  const items = expandTail
    ? [
        ...slices.map((slice) => ({ slice, className: slice.id === OTHER_SLICE_ID ? FOLDED_BUCKET_ITEM_CLASS : LEGEND_ITEM_CLASS })),
        ...tail.map((slice) => ({ slice, className: EXPANDED_TAIL_ITEM_CLASS })),
      ]
    : slices.map((slice) => ({ slice, className: LEGEND_ITEM_CLASS }))
  // 圖形本身對讀屏隱藏（見 ChartFrame），這份清單是讀屏唯一的資料來源，所以百分比也放進來
  return (
    <ul className={LEGEND_LIST_CLASS[layout]} role="list" aria-label="支出分類明細">
      {items.map(({ slice, className }) => (
        <li key={slice.id} className={className}>
          <span
            aria-hidden
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: slice.color }}
          />
          <span className={LEGEND_NAME_CLASS[layout]}>{slice.label}</span>
          <span className="tabular-nums text-text-primary">{formatValue(slice.amount)}</span>
          <span className={LEGEND_SHARE_CLASS[layout]}>{formatShare(slice.amount, total)}</span>
        </li>
      ))}
    </ul>
  )
}

export interface ChartFrameProps {
  children: ReactNode
}

/**
 * 圖形區塊對讀屏隱藏：recharts 3 預設的 accessibilityLayer 會把 svg 標成沒有名稱的
 * `role="application"` 並可 Tab 進入，讀屏只聽到一個空的應用程式；資料改由 `CategoryLegend`
 * 提供（名稱、金額、百分比），圖表元件同時設 `accessibilityLayer={false}`。
 */
export function ChartFrame({ children }: ChartFrameProps): ReactNode {
  return <div aria-hidden="true">{children}</div>
}

export interface CategoryPieChartProps {
  data: readonly CategorySlice[]
  formatValue?: (amount: number) => string
}

const defaultFormatValue = (amount: number): string => formatMoney(String(amount), 'TWD')
const RADIAN = Math.PI / 180

export function renderPercentLabel(props: PieLabelRenderProps): ReactNode {
  const { cx, cy, midAngle, innerRadius, outerRadius, percent } = props
  if (
    typeof cx !== 'number' ||
    typeof cy !== 'number' ||
    typeof midAngle !== 'number' ||
    typeof innerRadius !== 'number' ||
    typeof outerRadius !== 'number' ||
    percent === undefined ||
    percent < 0.05
  ) {
    return null
  }
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5
  const x = cx + radius * Math.cos(-midAngle * RADIAN)
  const y = cy + radius * Math.sin(-midAngle * RADIAN)
  return (
    <text
      x={x}
      y={y}
      fill="var(--color-text-inverse)"
      // 標籤疊在切片本身的色塊上（不是白底），`--color-text-secondary` 對飽和的圖表色
      // 對比度不足（使用者回報「%字不明顯」）。改用白字 + 半透明深色描邊做成不受切片顏色
      // 影響的 halo 效果，跟切片本身用哪個 --color-chart-* 色票無關，深/淺色都看得清楚。
      stroke="rgba(0, 0, 0, 0.55)"
      strokeWidth={3}
      strokeLinejoin="round"
      paintOrder="stroke"
      fontSize={12}
      fontWeight={600}
      textAnchor="middle"
      dominantBaseline="central"
    >
      {`${Math.round(percent * 100)}%`}
    </text>
  )
}

/**
 * 分類圓餅圖（design-spec §2.3/§4）：超過 8 類自動折疊為「其餘 N 類」（`foldCategorySlices`），
 * 色票走 CSS variable，切片內文字（百分比標籤）與下方圖例一律用 `--color-text-*` token。
 */
export function CategoryPieChart({ data, formatValue = defaultFormatValue }: CategoryPieChartProps): ReactNode {
  const slices = foldCategorySlices(data)
  const tail = rankCategorySlices(data).slice(MAX_VISIBLE_CATEGORIES)

  if (slices.length === 0) {
    return <p className="py-8 text-center text-sm text-text-muted">尚無分類資料</p>
  }

  // 卡片夠寬（`@md`，內寬 ≥ 448px）時圖在左、圖例在右，避免圓餅只佔中間、左右大片留白
  return (
    <div className="@container">
      <div className="flex flex-col @md:flex-row @md:items-center @md:justify-center @md:gap-6">
        <div className="w-full @md:w-64 @md:shrink-0">
          <ChartFrame>
            <ResponsiveContainer width="100%" height={240}>
              <PieChart accessibilityLayer={false}>
                <Pie
                  data={[...slices]}
                  dataKey="amount"
                  nameKey="label"
                  innerRadius="58%"
                  outerRadius="90%"
                  paddingAngle={2}
                  label={renderPercentLabel}
                  labelLine={false}
                >
                  {slices.map((slice) => (
                    <Cell key={slice.id} fill={slice.color} stroke="var(--color-surface)" />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => formatValue(Number(value))} />
              </PieChart>
            </ResponsiveContainer>
          </ChartFrame>
        </div>
        <CategoryLegend slices={slices} tail={tail} formatValue={formatValue} layout="side" />
      </div>
    </div>
  )
}
