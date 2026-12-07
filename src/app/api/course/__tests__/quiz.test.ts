import { describe, expect, it } from "vitest";
import { synthCoursePlan, synthCourseScene } from "@/course/mock";
import { courseDocSchema } from "@/course/schema";
import { newCourseId, saveCourse } from "@/lib/course-store";
import { POST } from "../[id]/quiz/route";

async function savedCourse() {
  const sentence = "给小学生讲水的循环";
  const plan = synthCoursePlan(sentence);
  const doc = courseDocSchema.parse({
    id: newCourseId(),
    title: plan.title,
    theme: "dark",
    slides: plan.scenes.map((_, i) => synthCourseScene(sentence, plan, i)),
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  await saveCourse(doc, { ownerId: "u_quiz" });
  const index = doc.slides.findIndex((s) => s.kind === "quiz");
  const quiz = doc.slides[index];
  if (!quiz || quiz.kind !== "quiz") throw new Error("fixture 缺少测验页");
  return { doc, index, quiz };
}

function post(id: string, body: unknown) {
  return POST(
    new Request(`http://localhost/api/course/${id}/quiz`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("POST /api/course/:id/quiz", () => {
  it("点选后才返回正确项，错误选项标为不正确", async () => {
    const { doc, index, quiz } = await savedCourse();
    const wrong = quiz.answer === 0 ? 1 : 0;
    const res = await post(doc.id, { index, choice: wrong });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { correct: boolean; answer: number; explain: string };
    expect(data.correct).toBe(false);
    expect(data.answer).toBe(quiz.answer);
    expect(data.explain).toBe(quiz.explain);

    const ok = await post(doc.id, { index, choice: quiz.answer });
    expect(((await ok.json()) as { correct: boolean }).correct).toBe(true);
  });

  it("非测验页和不存在的课件不泄露答案", async () => {
    const { doc } = await savedCourse();
    const cover = doc.slides.findIndex((s) => s.kind !== "quiz");
    const badPage = await post(doc.id, { index: cover, choice: 0 });
    expect(badPage.status).toBe(400);

    const missing = await post("crs_does_not_exist", { index: 0, choice: 0 });
    expect(missing.status).toBe(404);
  });
});
