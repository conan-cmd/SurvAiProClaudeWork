import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import OpenAI from "openai"
import { db } from "@/lib/db"
import { getCurrentUser } from "@/lib/session"
import { friendlyAIError } from "@/lib/ai"

export const maxDuration = 60

const schema = z.object({
  substance: z.string().max(200).optional(),
  // An SDS in the org document library to read the assessment from.
  documentId: z.string().optional(),
})

const FIELD_KEYS = [
  "substance", "use", "form", "hazards", "routes", "whoAtRisk",
  "controls", "ppe", "storage", "spill", "firstAid", "disposal",
] as const

const PROMPT = `You are a UK health & safety assessor drafting a COSHH assessment for a site RAMS.
Return ONLY a JSON object with exactly these string keys:
substance (product name & concentration), use (what it's used for on site), form (physical form),
hazards (GHS hazard statements, e.g. "H315 Causes skin irritation"), routes (routes of exposure),
whoAtRisk, controls (exposure controls & safe working practice), ppe (PPE for handling),
storage (storage & transport), spill (spill / accidental release procedure), firstAid, disposal.
Each value: practical, 1–3 short sentences, suitable for operatives on site. UK terminology.
If a detail is genuinely unavailable, give sensible good-practice guidance for this kind of product.`

const MAX_SDS_BYTES = 8 * 1024 * 1024

// Fills a COSHH assessment with AI — from a chosen SDS PDF in the document
// library when given, otherwise from the chemical name alone.
export async function POST(
  request: NextRequest,
  { params }: { params: { ramsId: string } }
) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const rams = await db.rams.findFirst({
    where: { id: params.ramsId, organizationId: user.organizationId },
    select: { id: true },
  })
  if (!rams) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const parsed = schema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success || (!parsed.data.substance?.trim() && !parsed.data.documentId)) {
    return NextResponse.json({ error: "Name the chemical or pick an SDS sheet" }, { status: 400 })
  }
  const { substance, documentId } = parsed.data

  try {
    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
    let raw = ""

    if (documentId) {
      const doc = await db.orgDocument.findFirst({
        where: { id: documentId, organizationId: user.organizationId },
      })
      if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 })
      const res = await fetch(doc.fileUrl, { signal: AbortSignal.timeout(20000) })
      if (!res.ok) throw new Error("Couldn't read the SDS file")
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.byteLength > MAX_SDS_BYTES) {
        return NextResponse.json({ error: "That SDS file is too large (max 8MB)" }, { status: 400 })
      }
      const response = await openai.responses.create({
        model: "gpt-4o",
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_file",
                filename: doc.name.toLowerCase().endsWith(".pdf") ? doc.name : `${doc.name}.pdf`,
                file_data: `data:application/pdf;base64,${buf.toString("base64")}`,
              },
              {
                type: "input_text",
                text: `${PROMPT}\n\nRead the attached manufacturer's Safety Data Sheet and base every field on it (sections 1–14).${substance?.trim() ? ` The chemical as named on this job: ${substance.trim()}.` : ""}`,
              },
            ],
          },
        ],
      })
      raw = response.output_text || ""
    } else {
      const completion = await openai.chat.completions.create({
        model: "gpt-4o",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: PROMPT },
          { role: "user", content: `Chemical/product: ${substance!.trim()}. No SDS available — draft from well-known product knowledge, generic to the product type where needed.` },
        ],
      })
      raw = completion.choices[0]?.message?.content || ""
    }

    const jsonText = raw.replace(/^[\s\S]*?\{/, "{").replace(/\}[^}]*$/, "}")
    const data = JSON.parse(jsonText) as Record<string, unknown>
    const assessment: Record<string, string> = {}
    for (const key of FIELD_KEYS) {
      assessment[key] = typeof data[key] === "string" ? (data[key] as string).trim() : ""
    }
    if (!assessment.substance && substance?.trim()) assessment.substance = substance.trim()
    return NextResponse.json({ assessment })
  } catch (error) {
    console.error("COSHH fill error:", error)
    return NextResponse.json(
      { error: friendlyAIError(error, "Couldn't draft the assessment — please try again.") },
      { status: 500 }
    )
  }
}
