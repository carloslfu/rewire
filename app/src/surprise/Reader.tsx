import { Fragment, useMemo, useRef, useState, type CSSProperties } from "react";
import { textSegments, type TextSegment } from "@rewire/engine/src/token-text.ts";
import { crossing, thresholds, type Measurement, type Stats } from "./data";

const ink = ["#a44313", "#086662", "#554987"];
const names = ["Surprise", "Mean + 1σ", "Mean + 2σ"];
const fmt = (n: number | null | undefined) => (n == null ? "—" : n.toFixed(2));
const num = (n: number) => n.toLocaleString("en-US");

function AxisPlot({
  series,
  active,
  pick,
  ceiling,
  start,
}: {
  series: (number | null)[][];
  active: number;
  pick: (i: number) => void;
  ceiling: number;
  start: number;
}) {
  const width = 720,
    height = 126,
    pad = 3,
    count = series[0].length;
  const x = (i: number) => (count === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (count - 1));
  const y = (v: number) => height - pad - (v / ceiling) * (height - 2 * pad);
  return (
    <div className="plot">
      <div className="tick-labels">
        <span>{ceiling}</span>
        <span>{ceiling / 2}</span>
        <span>0</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Surprise and thresholds for tokens ${start + 1} through ${start + count}. Select tokens in the passage for values.`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          pick(
            start +
              Math.max(
                0,
                Math.min(
                  count - 1,
                  Math.round(
                    ((((e.clientX - r.left) / r.width) * width - pad) / (width - 2 * pad)) * (count - 1),
                  ),
                ),
              ),
          );
        }}
      >
        {[0, ceiling / 2, ceiling].map((t) => (
          <line key={t} x1="0" x2={width} y1={y(t)} y2={y(t)} stroke="#dcd9d3" strokeDasharray="2 4" />
        ))}
        {[2, 1, 0].map((k) => {
          const points = series[k].flatMap((v, i) => (v === null ? [] : [[x(i), y(v)]]));
          return points.length === 1 ? (
            <circle key={k} cx={points[0][0]} cy={points[0][1]} r="2" fill={ink[k]} />
          ) : (
            <polyline
              key={k}
              points={points.map((p) => p.join(",")).join(" ")}
              fill="none"
              stroke={ink[k]}
              strokeWidth={k ? 1.6 : 2.1}
              strokeDasharray={k === 2 ? "3 4" : k === 1 ? "7 3" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        <line
          x1={x(active - start)}
          x2={x(active - start)}
          y1="0"
          y2={height}
          stroke="#59564e"
          strokeWidth="1"
        />
        {series.map(
          (row, k) =>
            row[active - start] != null && (
              <circle key={k} cx={x(active - start)} cy={y(row[active - start]!)} r="3" fill={ink[k]} />
            ),
        )}
      </svg>
      <div className="plot-endpoints">
        <span>Token {num(start + 1)}</span>
        <span>{num(start + count)}</span>
      </div>
    </div>
  );
}

function statusText(s: number | null, b: Stats | null) {
  if (s === null) return "First token. It provides the starting context.";
  if (!b) return "Collecting the first two scores for the baseline.";
  return ["Below or at both thresholds.", "Crosses the +1σ threshold only.", "Crosses both thresholds."][
    crossing(s, b)
  ];
}

function paginate(segments: TextSegment[]) {
  const pages: TextSegment[][] = [[]];
  for (const segment of segments) {
    let page = pages[pages.length - 1];
    if (page.length && segment.to - page[0].from > 96) {
      page = [];
      pages.push(page);
    }
    page.push(segment);
  }
  return pages;
}

// Keep adjacent pieces of a word together while letting exceptionally long strings wrap.
function wordRuns(segments: TextSegment[]) {
  const runs: TextSegment[][] = [];
  for (const segment of segments) {
    const prev = runs.at(-1);
    if (!prev || /^\s/.test(segment.text) || /\s$/.test(prev.at(-1)!.text)) runs.push([segment]);
    else prev.push(segment);
  }
  return runs;
}

function visiblePiece(text: string) {
  return text.replaceAll(" ", "·").replaceAll("\n", "↵").replaceAll("\r", "␍").replaceAll("\t", "⇥");
}

export function Reader({
  measurement,
  hint,
  initial,
  source,
}: {
  measurement: Measurement;
  hint: string;
  initial: number;
  source: string;
}) {
  const { tokens } = measurement;
  const [window, setWindow] = useState(16);
  const [active, setActive] = useState(initial);
  const area = useRef<HTMLDivElement>(null);
  const stats = useMemo(() => thresholds(tokens, window), [tokens, window]);
  const pages = useMemo(() => paginate(textSegments(tokens)), [tokens]);
  const pageIndex = pages.findIndex((p) => p.at(-1)!.to > active);
  const page = pages[pageIndex];
  const start = page[0].from,
    end = page.at(-1)!.to;
  const selected = tokens[active],
    baseline = stats[active];
  const selectedSegment = page.find((g) => g.from <= active && active < g.to)!;
  const groups = useMemo(() => tokens.map((t, i) => crossing(t.surprise, stats[i])), [tokens, stats]);
  const spikes = useMemo(() => groups.flatMap((g, i) => (g ? [i] : [])), [groups]);
  const ceiling = useMemo(
    () =>
      Math.max(
        5,
        Math.ceil(tokens.reduce((v, t, i) => Math.max(v, t.surprise ?? 0, stats[i]?.two ?? 0), 0) / 5) *
          5,
      ),
    [tokens, stats],
  );
  const values = [selected.surprise, baseline?.one ?? null, baseline?.two ?? null];
  const series = [
    tokens.slice(start, end).map((t) => t.surprise),
    ...(["one", "two"] as const).map((key) => stats.slice(start, end).map((s) => s?.[key] ?? null)),
  ];
  const probability = selected.surprise === null ? null : Math.exp(-selected.surprise) * 100;
  const odds =
    probability === null
      ? ""
      : probability < 0.1
        ? `about 1 chance in ${(100 / probability).toLocaleString("en-US", { notation: "compact", compactDisplay: "long", maximumSignificantDigits: 2 })}`
        : `a ${probability.toFixed(2)}% chance`;
  function focusToken(i: number) {
    setActive(i);
    requestAnimationFrame(() =>
      area.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus({ preventScroll: true }),
    );
  }
  return (
    <section className="reader" aria-label="Passage measurements">
      <div className="passage-top">
        <div>
          <h2>Read the passage</h2>
          <p>{hint}</p>
        </div>
        <span className="source">
          {source}
          <span>{num(tokens.length)} tokens</span>
        </span>
      </div>
      <div className="legend" aria-label="Bands below each token, from top to bottom">
        {names.map((name, i) => (
          <span key={name}>
            <i style={{ background: ink[i] }} />
            {name}
          </span>
        ))}
        <a href="#paper">Experimental on Qwen</a>
      </div>
      <div
        className="passage"
        ref={area}
        aria-label="Token reader. Use left and right arrow keys to inspect each token."
        onKeyDown={(e) => {
          const next = (
            { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: tokens.length - 1 } as Record<
              string,
              number
            >
          )[e.key];
          if (next !== undefined) {
            e.preventDefault();
            focusToken(Math.max(0, Math.min(tokens.length - 1, next)));
          }
        }}
      >
        {wordRuns(page).map((run) => (
          <Fragment key={run[0].from}>
            <span className="leading">{run[0].text.match(/^[ \t]+/)?.[0]}</span>
            <span
              className={`word-run${run.reduce((n, s) => n + s.text.length, 0) > 20 || run.length > 8 ? " breakable" : ""}`}
            >
              {run.map(({ text, from, to }) => {
                const leading = text.match(/^[ \t]+/)?.[0] ?? "";
                const body = text.slice(leading.length);
                const label = body.replace(/[\r\n]+/g, "↵") || (leading.includes("\t") ? "⇥" : "␠");
                const selectedHere = active >= from && active < to;
                const chunk = tokens.slice(from, to);
                const desc = `Token ${from + 1}${to > from + 1 ? " to " + to : ""}, ${label}`;
                return (
                  <Fragment key={from}>
                    <button
                      className={`word${selectedHere ? " selected" : ""}${chunk.some((_, j) => groups[from + j]) ? " crossing" : ""}`}
                      tabIndex={selectedHere ? 0 : -1}
                      aria-label={desc}
                      title={desc}
                      aria-pressed={selectedHere}
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setActive(
                          e.detail === 0
                            ? from
                            : Math.min(
                                to - 1,
                                from +
                                  Math.max(
                                    0,
                                    Math.floor(((e.clientX - rect.left) / rect.width) * chunk.length),
                                  ),
                              ),
                        );
                      }}
                    >
                      <span dir="auto">{label}</span>
                      <span className="bands" aria-hidden="true">
                        {chunk.map((t, j) => {
                          const b = stats[from + j];
                          return (
                            <span className="column" key={j}>
                              {[t.surprise, b?.one, b?.two].map((v, k) => (
                                <i
                                  key={k}
                                  className={v == null ? "unmeasured" : ""}
                                  style={
                                    v == null
                                      ? {}
                                      : {
                                          background: ink[k],
                                          opacity: 0.1 + 0.9 * Math.sqrt(v / ceiling),
                                        }
                                  }
                                />
                              ))}
                            </span>
                          );
                        })}
                      </span>
                    </button>
                  </Fragment>
                );
              })}
            </span>
            {Array.from({ length: (run.at(-1)!.text.match(/\n/g) ?? []).length }, (_, i) => (
              <br key={i} />
            ))}
          </Fragment>
        ))}
      </div>
      {pages.length > 1 && (
        <div className="paging">
          <button disabled={!pageIndex} onClick={() => setActive(pages[pageIndex - 1][0].from)}>
            Previous page
          </button>
          <span>
            Page {pageIndex + 1} of {pages.length}
          </span>
          <button
            disabled={pageIndex === pages.length - 1}
            onClick={() => setActive(pages[pageIndex + 1][0].from)}
          >
            Next page
          </button>
        </div>
      )}
      <div className="reading-tip">
        Darker bands mean larger values. Bold pieces cross a threshold. Select any piece for its numbers.
      </div>
      <section className="inspector" aria-label="Selected token">
        <div className="selection">
          <div>
            <span className="eyebrow">
              Token {num(active + 1)} of {num(tokens.length)}
            </span>
            <strong className="piece">
              {visiblePiece(selected.fragment ? selectedSegment.text : selected.text)}
            </strong>
          </div>
          <div className="stepper">
            <button aria-label="Previous token" disabled={!active} onClick={() => setActive(active - 1)}>
              ‹
            </button>
            <button
              aria-label="Next token"
              disabled={active === tokens.length - 1}
              onClick={() => setActive(active + 1)}
            >
              ›
            </button>
          </div>
        </div>
        <dl className="meters">
          {names.map((name, i) => (
            <div key={name} style={{ "--ink": ink[i] } as CSSProperties}>
              <dt>{name}</dt>
              <dd>
                {fmt(values[i])}
                <small> nats</small>
              </dd>
            </div>
          ))}
        </dl>
        <div className="readout">
          <strong>{statusText(selected.surprise, baseline)}</strong>{" "}
          {probability !== null && <>Qwen gave this token {odds}.</>}
          {baseline && (
            <>
              {" "}
              The previous {baseline.count} scores averaged {fmt(baseline.mean)} nats, with σ ={" "}
              {fmt(baseline.sd)}.
            </>
          )}
        </div>
        <details className="precision">
          <summary>Exact values</summary>
          <dl>
            <div>
              <dt>Token ID</dt>
              <dd>{selected.id}</dd>
            </div>
            {selected.fragment && (
              <div>
                <dt>Token bytes</dt>
                <dd>{selected.text}</dd>
              </div>
            )}
            {names.map((name, i) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{values[i] == null ? "Unavailable" : `${values[i]} nats`}</dd>
              </div>
            ))}
          </dl>
        </details>
      </section>
      <section className="chart-section" aria-label="Surprise chart">
        <div className="chart-head">
          <div>
            <h2>How the threshold moves</h2>
            <p>
              The cutoffs sit one and two standard deviations above recent surprise. Change the window to
              see how quickly they adapt.
            </p>
          </div>
          <label>
            Look back{" "}
            <select
              aria-label="Baseline window"
              value={window}
              onChange={(e) => setWindow(Number(e.target.value))}
            >
              {[8, 16, 32, 64, 128].map((n) => (
                <option key={n} value={n}>
                  {n} tokens
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="chart-label">Nats</div>
        <AxisPlot series={series} ceiling={ceiling} active={active} start={start} pick={setActive} />
        <div className="chart-foot">
          <span>
            <b>{spikes.length}</b> above +1σ <span className="sep">/</span>{" "}
            <b>{groups.filter((g) => g === 2).length}</b> above +2σ
          </span>
          <button
            disabled={!spikes.some((i) => i !== active)}
            onClick={() => setActive(spikes.find((i) => i > active) ?? spikes[0])}
          >
            Next crossing
          </button>
        </div>
      </section>
    </section>
  );
}
