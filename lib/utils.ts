import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
  }).format(amount)
}

// Builds a short, URL-friendly slug from a job title or address so share links
// read as legitimate (e.g. /p/roof-clean-12-high-street/<token>) rather than a
// bare random string, which improves open rates.
export function slugify(text: string, maxWords = 3): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .filter(Boolean)
    .slice(0, maxWords)
    .join("-")
  return slug || "proposal"
}

export function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date)
}

export type PricingItem = {
  quantity: number
  unitPrice: number
  vat: number // percentage per line
  discount: number // percentage per line
  isOptional: boolean
  // null/undefined = one-off; "weekly" | "monthly" | "annual" = recurring
  // contract service priced per that period (see contractTotals).
  billingPeriod?: string | null
}

export type BillingPeriod = "weekly" | "monthly" | "annual"

export const BILLING_PERIOD_LABELS: Record<BillingPeriod, string> = {
  weekly: "per week",
  monthly: "per month",
  annual: "per year",
}

export function isContractLine(item: PricingItem): boolean {
  return item.billingPeriod === "weekly" || item.billingPeriod === "monthly" || item.billingPeriod === "annual"
}

export function lineNet(item: PricingItem): number {
  const gross = item.quantity * item.unitPrice
  return gross - (gross * item.discount) / 100
}

// Line total including its own VAT - used when a client adds an optional extra
// to their agreed total at sign time.
export function lineGross(item: PricingItem): number {
  const net = lineNet(item)
  return net + (net * item.vat) / 100
}

// Optional items are shown but excluded from totals until accepted. Contract
// (per-period) lines are also excluded — they're a running cost, not part of
// the one-off job total that deposits and invoices are based on.
export function calculateProposalTotals(items: PricingItem[]) {
  const included = items.filter((i) => !i.isOptional && !isContractLine(i))
  const subtotal = included.reduce((sum, i) => sum + lineNet(i), 0)
  const vat = included.reduce((sum, i) => sum + (lineNet(i) * i.vat) / 100, 0)
  return { subtotal, vat, total: subtotal + vat }
}

// Contract services summed and normalised to weekly / monthly / annual cost.
// Weeks↔months use 52 weeks and 12 months a year (the standard contract-
// cleaning convention: weekly × 52 ÷ 12 = monthly).
export function contractTotals(items: PricingItem[]) {
  const lines = items.filter(isContractLine)
  let weeklyNet = 0
  let weeklyVat = 0
  for (const line of lines) {
    const net = lineNet(line)
    const perWeek =
      line.billingPeriod === "weekly" ? net : line.billingPeriod === "monthly" ? (net * 12) / 52 : net / 52
    weeklyNet += perWeek
    weeklyVat += (perWeek * line.vat) / 100
  }
  const mk = (n: number, v: number) => ({ subtotal: n, vat: v, total: n + v })
  return {
    hasContract: lines.length > 0,
    weekly: mk(weeklyNet, weeklyVat),
    monthly: mk((weeklyNet * 52) / 12, (weeklyVat * 52) / 12),
    annual: mk(weeklyNet * 52, weeklyVat * 52),
  }
}

// Unambiguous money label for lists: "£1,000 + VAT = £1,200" — or just the
// figure when no VAT applies, where net and gross are the same number.
export function formatNetPlusVat(t: { subtotal: number; vat: number; total: number }): string {
  if (t.vat <= 0.005) return formatCurrency(t.total)
  return `${formatCurrency(t.subtotal)} + VAT = ${formatCurrency(t.total)}`
}

// --- Contractor markup ---------------------------------------------------------
// A non-destructive markup a user (e.g. a sub-contractor) adds on top of THEIR
// price so the end client sees a higher price with no sign of a markup. The
// original line prices are never changed — the markup is applied at display/output
// time by scaling unit prices by a single factor (so no separate "markup" line
// appears). PERCENT scales by (1 + value%); FIXED spreads a flat £ amount across
// the included lines.
export type MarkupType = "NONE" | "PERCENT" | "FIXED"

export function markupFactor(
  items: PricingItem[],
  type: string | null | undefined,
  value: number | null | undefined
): number {
  if (!type || type === "NONE" || !value || value <= 0) return 1
  if (type === "PERCENT") return 1 + value / 100
  if (type === "FIXED") {
    const base = items.filter((i) => !i.isOptional).reduce((sum, i) => sum + lineNet(i), 0)
    if (base > 0) return (base + value) / base
  }
  return 1
}

// Returns the items with unit prices scaled by the markup (or the same array when
// there's no markup). Keeps every other field intact.
export function applyMarkup<T extends PricingItem>(
  items: T[],
  type: string | null | undefined,
  value: number | null | undefined
): T[] {
  const f = markupFactor(items, type, value)
  if (f === 1) return items
  return items.map((i) => ({ ...i, unitPrice: i.unitPrice * f }))
}

// Survey media can be photos or videos (same SurveyPhoto records — videos are
// told apart by file extension). Used to pick <video> vs <img> renders.
export function isVideoFile(nameOrUrl: string): boolean {
  return /\.(mp4|webm|mov|m4v|3gpp?|avi|mkv)([?#]|$)/i.test(nameOrUrl)
}
