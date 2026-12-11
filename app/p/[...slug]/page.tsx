import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import { ProposalDocument } from "@/components/proposal-document"
import { AcceptanceBlock } from "@/components/signature-pad"
import { DepositCard } from "@/components/deposit-card"
import { computeDepositFor, retrieveCheckoutSession } from "@/lib/stripe"
import { calculateProposalTotals, formatCurrency, lineGross } from "@/lib/utils"
import { ReadTracker } from "@/components/read-tracker"
import { markDepositPaid } from "@/lib/deposit"

export const dynamic = "force-dynamic"

export default async function SharedProposalPage({
  params,
  searchParams,
}: {
  params: { slug: string[] }
  searchParams: { session_id?: string }
}) {
  // Links are /p/<readable-slug>/<token>, but old links are /p/<token>. Either
  // way the secure token is the last path segment.
  const token = params.slug[params.slug.length - 1]

  const link = await db.shareLink.findUnique({
    where: { token },
    include: {
      proposal: {
        include: {
          sections: { orderBy: { order: "asc" } },
          pricingLineItems: { orderBy: { order: "asc" } },
          survey: {
            include: {
              photos: {
                where: { includeInProposal: true, internalOnly: false },
                orderBy: { order: "asc" },
              },
            },
          },
          organization: {
            select: {
              id: true, name: true, logoUrl: true, brandColor: true, secondaryColor: true,
              email: true, phone: true, website: true, depositRules: true, showCoordinatesOnProposal: true,
              signOffName: true, headshotUrl: true, signatureImageUrl: true,
              proposalIdentityMode: true, proposalIdentityUserId: true,
              stripeAccountId: true, stripeChargesEnabled: true,
            },
          },
          createdBy: {
            select: { id: true, name: true, email: true, signOffName: true, headshotUrl: true, signatureImageUrl: true },
          },
        },
      },
    },
  })

  // Expiry is off (2026-08-22) — old links keep working, including ones minted
  // with the previous 30-day expiresAt. Revoking a link still kills it.
  if (!link || link.revoked) {
    notFound()
  }

  // Fire-and-forget view tracking
  db.shareLink
    .update({
      where: { id: link.id },
      data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
    })
    .catch(() => {})

  let p = link.proposal
  // Internal subcontractor cost fields must NEVER reach the client-facing
  // page (props are serialised into the HTML) — strip them before anything
  // else touches the line items.
  p = {
    ...p,
    pricingLineItems: p.pricingLineItems.map(
      ({ subcontractorName: _sn, subcontractorCost: _sc, ...item }) => item
    ) as typeof p.pricingLineItems,
  }

  // Returning from Stripe Checkout: verify payment server-side and record it
  if (
    searchParams.session_id &&
    p.stripeSessionId === searchParams.session_id &&
    !p.depositPaidAt
  ) {
    try {
      const connectedAccountId =
        p.organization.stripeChargesEnabled && p.organization.stripeAccountId
          ? p.organization.stripeAccountId
          : null
      const session = await retrieveCheckoutSession(searchParams.session_id, connectedAccountId)
      if (session.payment_status === "paid") {
        // Shared with the Stripe webhook — records once, fires Xero + alerts.
        const paid = await markDepositPaid(p.id)
        if (paid) {
          p = { ...p, depositPaidAt: paid.depositPaidAt, status: "DEPOSIT_PAID" as typeof p.status }
        }
      }
    } catch (err) {
      console.error("Deposit verification failed:", err)
    }
  }

  // After signing, the deposit is based on the total the client actually agreed
  // to (base + any optional extras they selected), falling back to the base total
  // for proposals signed before optional-selection existed.
  const agreedTotal = p.agreedTotal ?? calculateProposalTotals(p.pricingLineItems).total
  const depositDue = p.signedAt && !p.depositPaidAt
    ? computeDepositFor(p.depositOverride, p.organization.depositRules, p.survey.isResidential, agreedTotal)
    : 0

  // Whose name/email/headshot/signature represents this proposal (org default
  // or per-proposal override), resolved server-side.
  const { resolveProposalIdentity } = await import("@/lib/proposal-identity")
  const identity = await resolveProposalIdentity(p)

  // Latest recorded video/voice message sent with a nudge — played in a
  // personal banner above the proposal.
  const { parseNudgeHistory } = await import("@/lib/nudge")
  const mediaNote = parseNudgeHistory(p.nudgeHistory)
    .filter((r) => r.mediaUrl && r.mediaType)
    .pop()

  return (
    <main className="min-h-screen bg-brand-gray py-6 px-3 md:py-10">
      <div className="max-w-3xl mx-auto space-y-4">
        {mediaNote && !p.signedAt && (
          <div className="bg-white rounded-xl shadow-sm p-4 md:p-5">
            <div className="flex items-center gap-3 mb-3">
              {identity.headshotUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={identity.headshotUrl} alt={identity.name || p.organization.name}
                  className="w-10 h-10 rounded-full object-cover" />
              ) : null}
              <div>
                <div className="font-semibold text-gray-900">
                  {mediaNote.mediaType === "video" ? "A video message" : "A voice message"} from{" "}
                  {identity.name || p.organization.name}
                </div>
                <div className="text-xs text-gray-400">
                  {/* Server renders in UTC — pin to UK time so BST shows correctly */}
                  Recorded {new Date(mediaNote.at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Europe/London" })} at{" "}
                  {new Date(mediaNote.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}
                </div>
              </div>
            </div>
            {mediaNote.mediaType === "video" ? (
              <video src={mediaNote.mediaUrl} controls playsInline preload="metadata"
                poster={mediaNote.mediaPosterUrl}
                className="w-full max-h-[420px] rounded-lg bg-black" />
            ) : (
              <audio src={mediaNote.mediaUrl} controls preload="metadata" className="w-full" />
            )}
          </div>
        )}
        <div className="bg-white rounded-xl shadow-sm p-4 md:p-10">
        <ProposalDocument
          data={{
            clientName: p.clientName,
            templateName: p.templateName,
            title: p.survey.title,
            clientCompany: p.survey.clientCompany,
            siteAddress: p.survey.clientAddress,
            sections: p.sections,
            pricingLineItems: p.pricingLineItems,
            photos: p.survey.photos,
            latitude: p.survey.latitude,
            longitude: p.survey.longitude,
            what3words: p.survey.what3words,
            showCoordinates: p.organization.showCoordinatesOnProposal,
            organization: p.organization,
            preparer: { name: identity.name, signOffName: identity.name, headshotUrl: identity.headshotUrl, signatureImageUrl: identity.signatureImageUrl },
            contactEmail: identity.email,
            hideOptionalExtras: true,
          }}
        />
        {p.signedAt ? (
          <div className="mt-10 border rounded-xl p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-2">Accepted</h3>
            {p.signatureImage && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.signatureImage} alt="Signature" className="h-16 mb-2" />
            )}
            <p className="text-sm text-gray-600">
              {p.signedName}
              {p.signedPosition ? `, ${p.signedPosition}` : ""}
              {p.signedCompany ? ` — ${p.signedCompany}` : ""}
              {" · "}
              {new Intl.DateTimeFormat("en-GB").format(p.signedAt)}
            </p>
            {(() => {
              let ids: string[] = []
              try {
                ids = p.selectedOptionalIds ? JSON.parse(p.selectedOptionalIds) : []
              } catch {
                ids = []
              }
              const chosen = p.pricingLineItems.filter((i) => ids.includes(i.id))
              if (!chosen.length && p.agreedTotal == null) return null
              return (
                <div className="mt-4 pt-4 border-t">
                  {chosen.length > 0 && (
                    <>
                      <p className="text-sm font-semibold text-gray-700 mb-1">Optional extras included:</p>
                      <ul className="text-sm text-gray-600 list-disc pl-5 mb-2">
                        {chosen.map((i) => (
                          <li key={i.id}>
                            {i.description} — {formatCurrency(lineGross(i))}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {p.agreedTotal != null && (
                    <p className="text-sm text-gray-700">
                      Total agreed:{" "}
                      <span className="font-bold">{formatCurrency(p.agreedTotal)}</span>
                    </p>
                  )}
                </div>
              )
            })()}
          </div>
        ) : (
          <AcceptanceBlock
            token={token}
            clientName={p.clientName}
            clientCompany={p.survey.clientCompany}
            brandColor={p.organization.brandColor}
            baseTotal={calculateProposalTotals(p.pricingLineItems).total}
            optionalItems={p.pricingLineItems
              .filter((i) => i.isOptional && !i.billingPeriod)
              .map((i) => ({ id: i.id, description: i.description, amount: lineGross(i) }))}
          />
        )}
        {p.depositPaidAt && (
          <div className="mt-6 border-2 border-emerald-300 bg-emerald-50 rounded-xl p-6">
            <h3 className="text-lg font-bold text-emerald-800 mb-1">Deposit received ✓</h3>
            <p className="text-sm text-emerald-700">
              {p.depositAmount ? formatCurrency(p.depositAmount) : "Your deposit"} was paid on{" "}
              {new Intl.DateTimeFormat("en-GB").format(p.depositPaidAt)}. The remaining balance
              is due on completion — we&apos;ll be in touch to arrange your start date.
            </p>
          </div>
        )}
        {depositDue > 0 && (
          <DepositCard
            token={token}
            amountLabel={formatCurrency(depositDue)}
            brandColor={p.organization.brandColor}
          />
        )}
        </div>
      </div>
      <p className="text-center text-xs text-gray-400 mt-6">
        Prepared with SurvAIPro®
      </p>
      <ReadTracker token={token} />
    </main>
  )
}
