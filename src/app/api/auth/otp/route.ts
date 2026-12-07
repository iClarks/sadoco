import { NextResponse } from "next/server";
import { normalizePhone } from "@/auth/phone";
import { generateOtpCode, saveOtp } from "@/lib/user-store";
import { getOtpSender, otpDeliveryIsMock, otpAllowMock } from "@/auth/otp";
import { errorResponse } from "@/lib/api-error";
import { JSON_LIMIT, PayloadTooLargeError, readJson } from "@/lib/http-body";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 下发登录验证码。双桶限流：按手机号（防轰炸）+ 按客户端。 */
export async function POST(req: Request) {
  try {
    const body = (await readJson(req, JSON_LIMIT.otp).catch((e) => {
      if (e instanceof PayloadTooLargeError) throw e;
      return null;
    })) as { phone?: unknown } | null;
    const phone = normalizePhone(String(body?.phone ?? ""));
    if (!phone) {
      return NextResponse.json({ error: "请输入有效的手机号" }, { status: 400 });
    }
    if (!rateLimit(`otp:phone:${phone}`, 5, 10 * 60_000) || !rateLimit(`otp:ip:${clientIp(req)}`, 20, 60_000)) {
      return NextResponse.json({ error: "请求过于频繁，请稍后再试" }, { status: 429 });
    }
    const code = generateOtpCode();
    // 先发送、成功后再落库：发送失败则不残留可用验证码（用户可直接重试）。
    await getOtpSender().send(phone, code);
    await saveOtp(phone, code);

    // mock 渠道下回显验证码方便自测：非生产默认回显；生产仅当显式开启 OTP_ALLOW_MOCK（演示逃生阀）。
    // 真实短信渠道或未开启演示阀时永不回显。
    const devCode =
      otpDeliveryIsMock && (process.env.NODE_ENV !== "production" || otpAllowMock) ? code : undefined;
    return NextResponse.json({ ok: true, ...(devCode ? { devCode } : {}) });
  } catch (e) {
    return errorResponse(e, "验证码下发失败");
  }
}
