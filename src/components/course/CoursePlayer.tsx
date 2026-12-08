"use client";

/**
 * CoursePlayer —— 网页版课件的「混合幻灯片」播放器（Phase 1）。
 * 全屏一页一主角，键盘/边缘点击/按钮/圆点翻页，方向感知转场，进入时子元素逐个上浮。
 * 数据契约来自 @/course/schema（生成流水线的分镜脚本）；slides 允许在生成期间增长（就绪前缀流式）。
 */
import { useCallback, useEffect, useState } from "react";
import AiPlayground from "@/components/interactive/AiPlayground";
import type { CourseSlide } from "@/course/schema";
import type { PlayerSlide } from "@/course/share";
import styles from "./CoursePlayer.module.css";

export type Slide = CourseSlide;

const LETTERS = ["A", "B", "C", "D", "E"];

function QuizSlide({
  slide,
  courseId,
  index,
}: {
  slide: Extract<PlayerSlide, { kind: "quiz" }>;
  courseId?: string;
  index: number;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const [answer, setAnswer] = useState<number | null>(typeof slide.answer === "number" ? slide.answer : null);
  const [explain, setExplain] = useState<string | null>(slide.explain ?? null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async (choice: number) => {
    if (picked !== null || pending) return;
    if (answer !== null) {
      setPicked(choice);
      return;
    }
    if (!courseId) {
      setPicked(choice);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/course/${encodeURIComponent(courseId)}/quiz`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ index, choice }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        answer?: number;
        explain?: string;
      } | null;
      if (!res.ok || typeof data?.answer !== "number") {
        throw new Error(data?.error || "暂时无法核对答案");
      }
      setAnswer(data.answer);
      setExplain(typeof data.explain === "string" ? data.explain : null);
      setPicked(choice);
    } catch (e) {
      setError(e instanceof Error ? e.message : "暂时无法核对答案");
    } finally {
      setPending(false);
    }
  };

  const revealed = picked !== null && answer !== null;
  return (
    <div className={styles.quiz}>
      <p className={styles.eyebrow}>{slide.eyebrow}</p>
      <h2 className={styles.h2}>{slide.title}</h2>
      <div className={styles.opts}>
        {slide.options.map((opt, i) => {
          const isAnswer = revealed && i === answer;
          const cls = revealed
            ? isAnswer
              ? styles.optCorrect
              : i === picked
                ? styles.optWrong
                : ""
            : "";
          return (
            <button
              key={i}
              className={`${styles.opt} ${cls}`}
              disabled={revealed || pending}
              onClick={() => void choose(i)}
            >
              <span className={styles.optTag}>{isAnswer ? "✓" : LETTERS[i]}</span>
              {opt}
            </button>
          );
        })}
      </div>
      {revealed && explain && <div className={styles.explain}>{explain}</div>}
      {error && <div className={styles.explain}>{error}</div>}
    </div>
  );
}

function SlideView({
  slide,
  courseId,
  index,
}: {
  slide: PlayerSlide;
  courseId?: string;
  index: number;
}) {
  switch (slide.kind) {
    case "cover":
      return (
        <div className={styles.stagger} style={{ display: "contents" }}>
          <p className={styles.eyebrow}>{slide.eyebrow}</p>
          <h1 className={styles.coverTitle}>{slide.title}</h1>
          <p className={styles.coverSub}>{slide.subtitle}</p>
          <span className={styles.hint}>
            <span className={styles.hintKey}>→</span> 按方向键 / 点击翻页开始
          </span>
        </div>
      );
    case "statement":
      return (
        <div className={styles.stagger} style={{ display: "contents" }}>
          <p className={styles.eyebrow}>{slide.eyebrow}</p>
          <h2 className={styles.stmtTitle}>{slide.title}</h2>
          {slide.sub && <p className={styles.lead}>{slide.sub}</p>}
        </div>
      );
    case "cards":
      return (
        <>
          <p className={styles.eyebrow}>{slide.eyebrow}</p>
          <h2 className={styles.h2}>{slide.title}</h2>
          {slide.lead && <p className={styles.lead}>{slide.lead}</p>}
          <div className={`${styles.cards} ${styles.stagger}`}>
            {slide.cards.map((c) => (
              <div key={c.title} className={styles.card}>
                <div className={styles.cardLabel}>{c.label}</div>
                <h3 className={styles.cardTitle}>{c.title}</h3>
                <p className={styles.cardDesc}>{c.desc}</p>
              </div>
            ))}
          </div>
        </>
      );
    case "playground":
      return (
        <>
          <p className={styles.eyebrow}>{slide.eyebrow}</p>
          <h2 className={styles.h2}>{slide.title}</h2>
          {slide.lead && <p className={styles.lead}>{slide.lead}</p>}
          <div className={styles.pg}>
            <AiPlayground scripts={slide.scripts} />
          </div>
        </>
      );
    case "quiz":
      return <QuizSlide slide={slide} courseId={courseId} index={index} />;
    case "summary":
      return (
        <>
          <p className={styles.eyebrow}>{slide.eyebrow}</p>
          <h2 className={styles.h2}>{slide.title}</h2>
          <ul className={`${styles.bullets} ${styles.stagger}`}>
            {slide.bullets.map((b) => (
              <li key={b}>
                <span className={styles.tick}>✓</span>
                {b}
              </li>
            ))}
          </ul>
          <p className={styles.next}>
            下一课 · <b>{slide.next}</b>
          </p>
        </>
      );
  }
}

export default function CoursePlayer({
  slides,
  courseId,
}: {
  slides: PlayerSlide[];
  courseId?: string;
}) {
  const total = slides.length;
  const [{ i, dir }, setS] = useState<{ i: number; dir: "next" | "prev" }>({ i: 0, dir: "next" });

  const go = useCallback(
    (delta: number) => {
      setS((s) => {
        const ni = Math.min(total - 1, Math.max(0, s.i + delta));
        return ni === s.i ? s : { i: ni, dir: delta > 0 ? "next" : "prev" };
      });
    },
    [total],
  );
  const goto = useCallback((n: number) => {
    setS((s) => (n === s.i ? s : { i: n, dir: n > s.i ? "next" : "prev" }));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") {
        e.preventDefault();
        go(1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        go(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  return (
    <div className={styles.stage}>
      <div className={styles.progress}>
        <div className={styles.progressFill} style={{ width: `${((i + 1) / total) * 100}%` }} />
      </div>
      <div className={styles.topbar}>
        <span className={styles.brand}>SayDoCo · AI 编程</span>
        <span>
          {i + 1} / {total}
        </span>
      </div>

      <div className={styles.edge + " " + styles.edgeL} onClick={() => go(-1)} aria-hidden />
      <div className={styles.edge + " " + styles.edgeR} onClick={() => go(1)} aria-hidden />

      <div
        key={i}
        className={`${styles.slide} ${dir === "next" ? styles.enterNext : styles.enterPrev} ${
          slides[i].kind === "playground" ? styles.slideTall : ""
        }`}
      >
        <SlideView slide={slides[i]} courseId={courseId} index={i} />
      </div>

      <div className={styles.nav}>
        <button className={styles.arrow} onClick={() => go(-1)} disabled={i === 0} aria-label="上一页">
          ‹
        </button>
        <div className={styles.dots}>
          {slides.map((_, n) => (
            <button
              key={n}
              className={`${styles.dot} ${n === i ? styles.dotActive : ""}`}
              onClick={() => goto(n)}
              aria-label={`第 ${n + 1} 页`}
            />
          ))}
        </div>
        <button
          className={styles.arrow}
          onClick={() => go(1)}
          disabled={i === total - 1}
          aria-label="下一页"
        >
          ›
        </button>
      </div>
    </div>
  );
}
