import { describe, expect, it } from "vitest";
import { synthCoursePlan, synthCourseScene } from "@/course/mock";
import { courseDocSchema, type CourseDoc } from "@/course/schema";
import { slidesForShare } from "@/course/share";

function makeDoc(): CourseDoc {
  const sentence = "给小学生讲水的循环";
  const plan = synthCoursePlan(sentence);
  return courseDocSchema.parse({
    id: "crs_share_test",
    title: plan.title,
    theme: "dark",
    slides: plan.scenes.map((_, i) => synthCourseScene(sentence, plan, i)),
    createdAt: "2026-12-01T00:00:00.000Z",
  });
}

describe("slidesForShare", () => {
  it("去掉测验答案和解析，其它页原样保留", () => {
    const doc = makeDoc();
    const originalQuiz = doc.slides.find((s) => s.kind === "quiz");
    expect(originalQuiz?.kind).toBe("quiz");

    const shared = slidesForShare(doc.slides);
    expect(shared).toHaveLength(doc.slides.length);
    const quiz = shared.find((s) => s.kind === "quiz");
    expect(quiz?.kind).toBe("quiz");
    if (quiz?.kind === "quiz") {
      expect(quiz).not.toHaveProperty("answer");
      expect(quiz).not.toHaveProperty("explain");
      expect(quiz.options.length).toBeGreaterThan(1);
    }
    if (originalQuiz?.kind === "quiz") {
      expect(originalQuiz.answer).toEqual(expect.any(Number));
      expect(originalQuiz.explain.length).toBeGreaterThan(0);
    }
  });
});
