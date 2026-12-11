import "server-only"
import { db } from "./db"

// Pricing version history: a snapshot of the whole table is appended to
// Proposal.pricingHistory (JSON) BEFORE every pricing change, so any earlier
// version can be restored from the editor — including the state just before
// a restore, which makes restores themselves undoable.

export type SnapshotItem = {
  description: string
  quantity: number
  unit: string
  unitPrice: number
  vat: number
  discount: number
  isOptional: boolean
  billingPeriod?: string | null
  subcontractorName?: string | null
  subcontractorCost?: number | null
  order: number
}

export type PricingSnapshot = { at: string; by: string | null; items: SnapshotItem[] }

const MAX_SNAPSHOTS = 20

export function parsePricingHistory(json: string | null | undefined): PricingSnapshot[] {
  if (!json) return []
  try {
    const arr = JSON.parse(json)
    return Array.isArray(arr)
      ? arr.filter((s): s is PricingSnapshot => s && typeof s.at === "string" && Array.isArray(s.items))
      : []
  } catch {
    return []
  }
}

export async function snapshotPricing(proposalId: string, by: string | null): Promise<void> {
  const proposal = await db.proposal.findUnique({
    where: { id: proposalId },
    select: { pricingHistory: true },
  })
  if (!proposal) return
  const lines = await db.pricingLineItem.findMany({
    where: { proposalId },
    orderBy: { order: "asc" },
  })
  if (!lines.length) return // nothing worth preserving

  const items: SnapshotItem[] = lines.map((l) => ({
    description: l.description,
    quantity: l.quantity,
    unit: l.unit,
    unitPrice: l.unitPrice,
    vat: l.vat,
    discount: l.discount,
    isOptional: l.isOptional,
    billingPeriod: l.billingPeriod ?? null,
    subcontractorName: l.subcontractorName ?? null,
    subcontractorCost: l.subcontractorCost ?? null,
    order: l.order,
  }))

  const history = parsePricingHistory(proposal.pricingHistory)
  // Identical to the latest snapshot → the table didn't really change.
  if (history[0] && JSON.stringify(history[0].items) === JSON.stringify(items)) return

  history.unshift({ at: new Date().toISOString(), by, items })
  await db.proposal.update({
    where: { id: proposalId },
    data: { pricingHistory: JSON.stringify(history.slice(0, MAX_SNAPSHOTS)) },
  })
}
