import { NextRequest, NextResponse } from "next/server"
import { hash } from "bcryptjs"
import { z } from "zod"
import { db } from "@/lib/db"

const registerSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  companyName: z.string().trim().min(1, "Company name is required"),
  name: z.string().trim().optional(),
  referredByCode: z.string().trim().max(30).optional(),
})

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const parsed = registerSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.errors[0].message },
        { status: 400 }
      )
    }

    const { email, password, companyName, name } = parsed.data

    const existingUser = await db.user.findUnique({ where: { email } })
    if (existingUser) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 }
      )
    }

    const hashedPassword = await hash(password, 12)

    // Only honour a referral code that matches a real org.
    let referredByCode: string | undefined
    if (parsed.data.referredByCode) {
      const referrer = await db.organization.findUnique({
        where: { referralCode: parsed.data.referredByCode },
        select: { id: true },
      })
      if (referrer) referredByCode = parsed.data.referredByCode
    }

    // Create organization and owner user together
    const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
    const organization = await db.organization.create({
      data: {
        name: companyName,
        // Card-free trial starts the moment the account exists.
        trialEndsAt,
        ...(referredByCode ? { referredByCode } : {}),
        users: {
          create: {
            email,
            password: hashedPassword,
            name: name || null,
            role: "OWNER",
          },
        },
      },
      include: { users: { select: { id: true }, take: 1 } },
    })

    // Seed a sample survey so the first session has something to open and a
    // one-tap route to generating a first proposal. Best-effort.
    try {
      const owner = await db.user.findUnique({ where: { email }, select: { id: true } })
      await db.siteSurvey.create({
        data: {
          organizationId: organization.id,
          createdById: owner?.id ?? null,
          title: "Sample job — try me",
          clientName: "Sam Sample",
          clientAddress: "10 Example Street, Your Town",
          serviceType: "Example job",
          isResidential: true,
          clientPriorities: "Wants it done before the end of the month; tidy finish matters.",
          accessNotes: "Side gate access — park on the drive.",
          measurements: "Approx. 90 m\u00b2 of work area.",
          exclusions: "Rear outbuilding not included.",
          writtenDescription:
            "This is a sample survey so you can see how SurvAIPro works. Open it, look around, " +
            "then tap Open proposal to generate your first AI proposal from it. Delete it whenever you like.",
        },
      })
    } catch (err) {
      console.error("Sample survey seed failed:", err)
    }

    // Card-free trial = the trial starts NOW: fire the GHL lifecycle event here
    // (checkout completion later fires subscription_active via the webhook).
    try {
      const { ghlEnabled, sendGhlEvent } = await import("@/lib/ghl")
      if (ghlEnabled()) {
        await sendGhlEvent({
          event: "trial_started",
          email,
          name: name || null,
          company: companyName,
          organizationId: organization.id,
          userId: organization.users[0]?.id,
          trialEndsAt: trialEndsAt.toISOString(),
          signedUpAt: new Date().toISOString(),
        })
      }
    } catch (err) {
      console.error("GHL trial_started failed:", err)
    }

    // Tell the admins the moment an account exists — the trial-started alert
    // only fires at checkout, which misses everyone who stalls at the plan
    // picker (exactly who's worth a follow-up). Best-effort, never blocks.
    try {
      const { adminEmails } = await import("@/lib/admin")
      const { sendEmail, emailEnabled } = await import("@/lib/email")
      const admins = adminEmails()
      if (admins.length && emailEnabled()) {
        await sendEmail({
          to: admins,
          fromName: "SurvAIPro",
          subject: `👋 New SurvAIPro signup — ${companyName}`,
          html: `<div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#111827;max-width:520px">
            <p><strong>${companyName}</strong> just created a SurvAIPro account.</p>
            <p>Email: ${email}${name ? `<br/>Name: ${name}` : ""}</p>
            <p style="color:#6b7280;font-size:13px">Their 14-day card-free trial has started. A separate alert follows if they add a card and subscribe. See Admin &rarr; Usage for detail.</p>
          </div>`,
          text: `${companyName} just created a SurvAIPro account.\nEmail: ${email}${name ? `\nName: ${name}` : ""}\n\nTheir 14-day card-free trial has started. A separate alert follows if they subscribe.`,
        })
      }
    } catch (err) {
      console.error("Signup admin alert failed:", err)
    }

    return NextResponse.json({ success: true, organizationId: organization.id })
  } catch (error) {
    console.error("Registration error:", error)
    return NextResponse.json(
      { error: "Something went wrong. Please try again." },
      { status: 500 }
    )
  }
}
