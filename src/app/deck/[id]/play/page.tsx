import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { speakerNotesForViewer, viewerCanSeeAnswers } from "@/lib/deck-access";
import { getDeckRecord } from "@/lib/deck-store";
import { SlideRenderer } from "@/renderer/SlideRenderer";
import { flattenSlides } from "@/renderer/flatten";
import { getTemplate } from "@/templates/registry";
import { buildThemeVars } from "@/templates/theme";
import { Player } from "@/player/Player";

// 同 /deck/[id]：运行时课件按请求动态渲染（见 deck-store 的过渡实现说明）。
export const dynamic = "force-dynamic";

export default async function PlayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [session, rec] = await Promise.all([auth(), getDeckRecord(id)]);
  if (!rec) notFound();
  const deck = rec.deck;

  const flat = flattenSlides(deck);
  const showNotes = viewerCanSeeAnswers(session?.user?.id, rec.ownerId);

  // 幻灯片在服务端预渲染；投屏授课默认不揭示答案（reveal=false）。
  // 备注数组只在所有者时传入，学生的播放页载荷里没有讲解稿。
  const slides = flat.map((f) => <SlideRenderer key={f.slide.id} slide={f.slide} reveal={false} />);
  const notes = speakerNotesForViewer(
    flat.map((f) => f.slide.speakerNotes),
    session?.user?.id,
    rec.ownerId,
  );
  const sectionTitles = flat.map((f) => f.sectionTitle);
  const themeVars = buildThemeVars(getTemplate(deck.templateId), deck.theme);

  return (
    <Player
      title={deck.meta.title}
      deckId={deck.id}
      themeVars={themeVars}
      slides={slides}
      notes={notes}
      notesEnabled={showNotes}
      sectionTitles={sectionTitles}
      logoUrl={deck.theme?.logoUrl}
    />
  );
}
