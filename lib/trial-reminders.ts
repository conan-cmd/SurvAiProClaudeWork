import "server-only"
import { db } from "./db"
import { emailEnabled, sendEmail } from "./email"
import { publicBaseUrl } from "./public-url"

// Card-free trial reminder emails: "4 days left" and "last day" nudges to the
// account owner, sent by the daily cron. Idempotent by arithmetic — the cron
// runs once a day and each org matches each threshold on exactly one day, so
// no sent-marker column is needed.
const THRESHOLDS = [4, 1]

export async function processTrialReminders(): Promise<number> {
  if (!emailEnabled()) return 0
  const now = Date.now()
  const horizon = new Date(now + 5 * 24 * 60 * 60 * 1000)
  const orgs = await db.organization.findMany({
    where: {
      trialEndsAt: { gt: new Date(now), lt: horizon },
      subscriptionStatus: null,
      billingExempt: false,
      freeAccess: false,
    },
    select: {
      id: true,
      name: true,
      trialEndsAt: true,
      users: { where: { role: "OWNER" }, select: { name: true, email: true }, take: 1 },
    },
    take: 200,
  })

  const base = publicBaseUrl("https://app.survaipro.com")
  let sent = 0
  for (const org of orgs) {
    const daysLeft = Math.ceil((org.trialEndsAt!.getTime() - now) / 86400000)
    if (!THRESHOLDS.includes(daysLeft)) continue
    const owner = org.users[0]
    if (!owner?.email) continue
    const last = daysLeft === 1
    const subject = last
      ? "Your SurvAIPro® trial ends tomorrow"
      : `${daysLeft} days left of your SurvAIPro® trial`
    const url = `${base}/subscribe`
    try {
      await sendEmail({
        to: owner.email,
        fromName: "SurvAIPro",
        subject,
        html: `<div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.7;color:#111827;max-width:520px">
          <p>Hi ${owner.name || "there"},</p>
          <p>${last
            ? "Your free trial ends <strong>tomorrow</strong>. Pick a plan now and there's no interruption — everything you've built stays exactly as you left it."
            : `Your free trial ends in <strong>${daysLeft} days</strong>. Choose a plan any time and the rest of your trial is still free.`}</p>
          <p style="margin:20px 0"><a href="${url}" style="color:#2563EB;font-weight:600">Choose your plan &rarr;</a></p>
          <p style="color:#6b7280;font-size:13px">Questions? Just reply to this email.</p>
        </div>`,
        text: `Hi ${owner.name || "there"},\n\n${last
          ? "Your free trial ends tomorrow. Pick a plan now and there's no interruption."
          : `Your free trial ends in ${daysLeft} days. Choose a plan any time and the rest of your trial is still free.`}\n\nChoose your plan: ${url}\n\nQuestions? Just reply to this email.`,
      })
      sent++
    } catch (err) {
      console.error("Trial reminder failed:", org.id, err)
    }
  }
  return sent
}
