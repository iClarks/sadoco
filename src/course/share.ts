/**
 * 分享页给学生看的课件。测验的正确项和解析留在服务端，点选后再核对。
 */
import type { CourseSlide } from "./schema";

export type SharedQuizSlide = Omit<Extract<CourseSlide, { kind: "quiz" }>, "answer" | "explain"> & {
  answer?: number;
  explain?: string;
};

export type PlayerSlide = Exclude<CourseSlide, { kind: "quiz" }> | SharedQuizSlide;

export function slidesForShare(slides: CourseSlide[]): PlayerSlide[] {
  return slides.map((slide) => {
    if (slide.kind !== "quiz") return slide;
    const { answer: _answer, explain: _explain, ...rest } = slide;
    return rest;
  });
}
