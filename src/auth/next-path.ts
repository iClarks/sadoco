/**
 * 登录成功后的回跳地址。只接受本站相对路径，拒绝协议相对和外部 URL。
 */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw) return "/";
  const value = raw.trim();
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.includes("://")) {
    return "/";
  }
  if (/[\u0000-\u001F\u007F]/.test(value)) return "/";

  let url: URL;
  try {
    url = new URL(value, "http://localhost");
  } catch {
    return "/";
  }
  if (url.origin !== "http://localhost") return "/";
  if (!url.pathname.startsWith("/") || url.pathname.startsWith("//")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
