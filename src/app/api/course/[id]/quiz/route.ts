import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/api-error";
import { getCourse } from "@/lib/course-store";
import { JSON_LIMIT, readJson } from "@/lib/http-body";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  index: z.number().int().nonnegative().max(20),
  choice: z.number().int().nonnegative().max(20),
});

/** 学生点选后才返回这一页测验的正确项和解析。分享页初始载荷里没有这些字段。 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (
    !rateLimit(`coursequiz:ip:${clientIp(req)}`, 120, 60_000) ||
    !rateLimit(`coursequiz:${id}`, 300, 60_000)
  ) {
    return NextResponse.json({ error: "请求过于频繁，请稍后再试" }, { status: 429 });
  }
  if (!/^crs_[A-Za-z0-9_-]+$/.test(id)) {
    return NextResponse.json({ error: "课件不存在" }, { status: 404 });
  }
  try {
    const parsed = bodySchema.safeParse(await readJson(req, JSON_LIMIT.quiz));
    if (!parsed.success) {
      return NextResponse.json({ error: "请求数据不合法" }, { status: 400 });
    }
    const doc = await getCourse(id);
    if (!doc) return NextResponse.json({ error: "课件不存在" }, { status: 404 });
    const slide = doc.slides[parsed.data.index];
    if (!slide || slide.kind !== "quiz") {
      return NextResponse.json({ error: "这一页不是测验" }, { status: 400 });
    }
    if (parsed.data.choice >= slide.options.length) {
      return NextResponse.json({ error: "选项不存在" }, { status: 400 });
    }
    return NextResponse.json({
      correct: parsed.data.choice === slide.answer,
      answer: slide.answer,
      explain: slide.explain,
    });
  } catch (e) {
    return errorResponse(e, "暂时无法核对答案");
  }
}
