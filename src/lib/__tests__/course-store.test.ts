import { describe, expect, it } from "vitest";
import { synthCoursePlan, synthCourseScene } from "@/course/mock";
import { courseDocSchema, type CourseDoc } from "@/course/schema";
import { listCourses, newCourseId, saveCourse } from "../course-store";

function makeDoc(createdAt: string): CourseDoc {
  const sentence = "给小学生讲水的循环";
  const plan = synthCoursePlan(sentence);
  return courseDocSchema.parse({
    id: newCourseId(),
    title: plan.title,
    theme: "dark",
    slides: plan.scenes.map((_, i) => synthCourseScene(sentence, plan, i)),
    createdAt,
  });
}

describe("listCourses", () => {
  it("只返回该用户的课件，新的在前", async () => {
    const older = makeDoc("2026-01-01T00:00:00.000Z");
    const newer = makeDoc("2026-06-01T00:00:00.000Z");
    const other = makeDoc("2026-12-01T00:00:00.000Z");
    await saveCourse(older, { ownerId: "u_course_list" });
    await saveCourse(newer, { ownerId: "u_course_list" });
    await saveCourse(other, { ownerId: "u_someone_else" });

    const list = await listCourses("u_course_list");
    expect(list.map((c) => c.id)).toEqual([newer.id, older.id]);
    expect(list[0]?.title).toBe(newer.title);
  });
});
