import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { canEditDeck } from "@/lib/deck-access";
import { CREATED_DECKS_COOKIE, LEGACY_CREATED_DECKS_COOKIE, mergedCreatedDeckIds } from "@/lib/created-decks";
import { getDeckRecord } from "@/lib/deck-store";
import { listTemplates } from "@/templates/registry";
import { SlideRenderer } from "@/renderer/SlideRenderer";
import { flattenSlides } from "@/renderer/flatten";
import { DeckEditor } from "@/components/edit/DeckEditor";

// 课件来自运行时存储，按请求动态渲染。
export const dynamic = "force-dynamic";

export default async function EditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // 写入口：未登录先去登录。已归属仅所有者；未归属仅创建它的浏览器会话可认领。
  const [session, rec, jar] = await Promise.all([auth(), getDeckRecord(id), cookies()]);
  if (!rec) notFound();
  if (!session?.user?.id) redirect(`/login?next=/deck/${id}/edit`);
  const creatorCookieOwnsDeck = mergedCreatedDeckIds(
    jar.get(CREATED_DECKS_COOKIE)?.value,
    jar.get(LEGACY_CREATED_DECKS_COOKIE)?.value,
    process.env.AUTH_SECRET,
  ).includes(id);
  if (!canEditDeck({ userId: session.user.id, ownerId: rec.ownerId, creatorCookieOwnsDeck })) {
    notFound();
  }
  const deck = rec.deck;

  // 幻灯片服务端预渲染传入（同播放器），避免把 KaTeX/渲染器打进编辑页客户端包。
  const flat = flattenSlides(deck);
  const slides = flat.map((f) => <SlideRenderer key={f.slide.id} slide={f.slide} reveal />);
  const sectionTitles = flat.map((f) => f.sectionTitle);

  return (
    <DeckEditor
      deck={deck}
      templates={listTemplates()}
      slides={slides}
      sectionTitles={sectionTitles}
    />
  );
}
