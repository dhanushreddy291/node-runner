"use client";

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { DEFAULT_WORKFLOW_EXAMPLE_ID, WORKFLOW_EXAMPLES } from "./examples";

const TICK_MS = 2600;

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduced(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
  return reduced;
}

export function WorkflowStage() {
  const [exampleId, setExampleId] = useState(DEFAULT_WORKFLOW_EXAMPLE_ID);
  const [stepIndex, setStepIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [inView, setInView] = useState(true);
  const reduced = useReducedMotion();
  const staffRef = useRef<HTMLDivElement | null>(null);
  const tickRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const stationRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [mark, setMark] = useState({ x: 0, y: -5 });
  const labelId = useId();

  const example =
    WORKFLOW_EXAMPLES.find((item) => item.id === exampleId) ?? WORKFLOW_EXAMPLES[0];
  const step = example.steps[stepIndex] ?? example.steps[0];

  useEffect(() => {
    if (reduced) setPlaying(false);
  }, [reduced]);

  useEffect(() => {
    const node = staffRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold: 0.35 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || !inView || reduced) return;
    const id = window.setInterval(() => {
      setStepIndex((current) => (current + 1) % example.steps.length);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [playing, inView, reduced, example.steps.length, example.id]);

  useLayoutEffect(() => {
    const root = staffRef.current;
    const tick = tickRefs.current[stepIndex];
    if (!root || !tick) return;
    const place = () => {
      const rootBox = root.getBoundingClientRect();
      const tickBox = tick.getBoundingClientRect();
      const desktop = window.matchMedia("(min-width: 768px)").matches;
      const stationBox = stationRefs.current[stepIndex]?.getBoundingClientRect();
      const anchor = stationBox ?? tickBox;
      const next = desktop
        ? {
            x: tickBox.left - rootBox.left + tickBox.width / 2 - 5,
            y: -5,
          }
        : {
            x: -4.5,
            y: anchor.top - rootBox.top + anchor.height / 2 - 5,
          };
      setMark((prev) => (prev.x === next.x && prev.y === next.y ? prev : next));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(root);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [stepIndex, example.id]);

  function chooseExample(id: string) {
    setExampleId(id);
    setStepIndex(0);
    setPlaying(false);
  }

  function chooseStep(index: number) {
    setStepIndex(index);
    setPlaying(false);
  }

  function togglePlay() {
    if (reduced) {
      setPlaying(false);
      setStepIndex((current) => (current + 1) % example.steps.length);
      return;
    }
    setPlaying((value) => !value);
  }

  function onStationKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = example.steps.length - 1;
    let next = index;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = Math.min(last, index + 1);
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    chooseStep(next);
    stationRefs.current[next]?.focus();
  }

  return (
    <div id="route" aria-labelledby={labelId}>
      <div>
        <p id={labelId} className="text-[1.15rem] leading-snug text-[#101418] sm:text-[1.28rem]">
          {example.steps.map((item, index) => {
            const active = index === stepIndex;
            return (
              <React.Fragment key={item.id}>
                {index > 0 ? (index === example.steps.length - 1 ? ", and " : ", ") : null}
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseStep(index)}
                  className={`cursor-pointer border-b-2 text-left transition-colors duration-150 ${
                    active
                      ? "border-[#C2410C] font-semibold text-[#101418]"
                      : "border-transparent font-medium text-[#243038] hover:border-[#101418]"
                  }`}
                >
                  {item.clause}
                </button>
                {index === example.steps.length - 1 ? "." : null}
              </React.Fragment>
            );
          })}
        </p>
      </div>

      <div ref={staffRef} className="relative mt-[1.15rem] md:mt-[1.35rem]">
        <span aria-hidden className="staff-rule-y" />
        <span aria-hidden className="staff-rule-x" />
        <span
          aria-hidden
          className="staff-mark"
          style={{ transform: `translate(${mark.x}px, ${mark.y}px)` }}
        />
        <ol
          className={`flex flex-col md:grid md:gap-6 ${
            example.steps.length === 4 ? "md:grid-cols-4" : "md:grid-cols-3"
          }`}
        >
          {example.steps.map((item, index) => {
            const active = index === stepIndex;
            return (
              <li key={item.id}>
                <button
                  ref={(node) => {
                    stationRefs.current[index] = node;
                  }}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${item.name}. ${item.detail}`}
                  onClick={() => chooseStep(index)}
                  onKeyDown={(event) => onStationKeyDown(event, index)}
                  className="grid w-full cursor-pointer grid-cols-[16px_minmax(0,1fr)] gap-x-3 py-3 text-left md:grid-cols-1 md:gap-0 md:py-0"
                >
                  <span className="relative mt-2 block h-px w-3 bg-transparent md:mt-0 md:h-3 md:w-px md:bg-[#101418]">
                    <span
                      ref={(node) => {
                        tickRefs.current[index] = node;
                      }}
                      className="absolute top-1/2 left-0 size-px -translate-y-1/2 md:top-0 md:translate-y-0"
                    />
                  </span>
                  <span className="min-w-0 md:mt-4">
                    <span
                      className={`block text-[1.05rem] text-[#101418] ${
                        active ? "font-semibold" : "font-medium"
                      }`}
                    >
                      {item.name}
                    </span>
                    <span className="mt-1 block font-mono text-[0.8125rem] leading-snug text-[#4A5C68]">
                      {item.detail}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="mt-[0.9rem] bg-[#F7F9FB] px-4 py-3.5 sm:px-5" aria-live="polite">
        <p className="text-[0.875rem] font-semibold text-[#101418]">Illustrative output</p>
        <p className="mt-2 font-mono text-[0.875rem] leading-relaxed break-words text-[#243038]">
          {step.trace}
        </p>
        {example.note ? (
          <p className="mt-3 max-w-[62ch] text-[0.9375rem] leading-relaxed text-[#4A5C68]">
            {example.note}
          </p>
        ) : null}
      </div>

      <div className="mt-[0.45rem] flex flex-wrap items-center gap-x-6 gap-y-1">
        <div role="group" aria-label="Choose an example" className="flex flex-wrap gap-x-6 gap-y-1">
          {WORKFLOW_EXAMPLES.map((item) => {
            const selected = item.id === example.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() => chooseExample(item.id)}
                className={`min-h-[44px] cursor-pointer border-b-2 text-[0.9375rem] transition-colors duration-150 ${
                  selected
                    ? "border-[#C2410C] font-semibold text-[#101418]"
                    : "border-transparent font-medium text-[#3A4C58] hover:text-[#101418]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-pressed={playing}
          onClick={togglePlay}
          className="min-h-[44px] cursor-pointer border border-[#101418] bg-transparent px-3 text-[0.9375rem] font-medium text-[#101418] transition-transform duration-100 hover:bg-[#101418] hover:text-[#F4F7F8] active:scale-[0.98] md:ml-auto"
        >
          {playing ? "Pause" : "Play"}
        </button>
      </div>
    </div>
  );
}
