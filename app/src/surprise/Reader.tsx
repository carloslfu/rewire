import { Fragment, useMemo, useRef, useState, type CSSProperties } from "react";
import { textSegments, type TextSegment } from "@rewire/engine/src/token-text.ts";
import { crossing, thresholds, type Measurement, type ReadingSettings, type Stats } from "./data";

import { runKey, type Boundary } from "./episodes";
import { BoundaryNote, EpisodeList } from "./EpisodeReader";
import { NatsHint } from "./NatsHint";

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
  description,
  cuts,
}: {
  series: (number | null)[][];
  active: number;
  pick: (i: number) => void;
  ceiling: number;
  start: number;
  description: string;
  cuts: Boundary[];
}) {
  const width = 720,
    height = 126,
    pad = 3,
    count = series[0].length;
  const x = (i: number) => (count === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (count - 1));
  const y = (v: number) => height - pad - (v / ceiling) * (height - 2 * pad);
  const ticks = Array.from({ length: 6 }, (_, i) => ceiling - (i * ceiling) / 5);
  return (
    <div className="plot">
      <div className="tick-labels">
        {ticks.map((t) => (
          <span key={t} style={{ top: `${(100 * y(t)) / height}%` }}>
            {t}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="slider"
        tabIndex={0}
        aria-label="Inspect tokens on the chart"
        aria-valuemin={start + 1}
        aria-valuemax={start + count}
        aria-valuenow={active + 1}
        aria-valuetext={description}
        onKeyDown={(e) => {
          const keys: Record<string, number> = {
            ArrowLeft: active - 1,
            ArrowDown: active - 1,
            ArrowRight: active + 1,
            ArrowUp: active + 1,
            Home: start,
            End: start + count - 1,
          };
          if (Object.hasOwn(keys, e.key)) {
            e.preventDefault();
            pick(Math.min(start + count - 1, Math.max(start, keys[e.key])));
          }
        }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          pick(
            start +
              Math.max(
                0,
                Math.min(
                  count - 1,
                  Math.round(
                    ((((e.clientX - r.left) / r.width) * width - pad) / (width - 2 * pad)) *
                      (count - 1),
                  ),
                ),
              ),
          );
        }}
      >
        {ticks.map((t) => (
          <line key={t} x1="0" x2={width} y1={y(t)} y2={y(t)} stroke="#dcd9d3" strokeDasharray="2 4" />
        ))}
        {cuts
          .filter((b) => b.start >= start && b.start < start + count)
          .map((b) => {
            const at = x(b.start - start);
            return (
              <g key={b.start} aria-hidden="true" className="plot-boundary" data-token={b.start + 1}>
                <line
                  x1={at}
                  x2={at}
                  y1="7"
                  y2={height - pad}
                  stroke="#bac4cf"
                  strokeDasharray="1 4"
                  vectorEffect="non-scaling-stroke"
                />
                {b.start === b.seed ? (
                  <path d={`M${at} 0 l4 3 -4 3 -4 -3 z`} fill="#334f72" />
                ) : (
                  <path
                    d={`M${at} 7 V2 h7`}
                    fill="none"
                    stroke="#334f72"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            );
          })}
        {series
          .map((_, k) => k)
          .reverse()
          .map((k) => {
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
              <circle
                key={k}
                cx={x(active - start)}
                cy={y(row[active - start]!)}
                r="1.8"
                fill={ink[k]}
                stroke={ink[k]}
                strokeWidth="1.8"
                vectorEffect="non-scaling-stroke"
              />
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

function statusText(s: number | null, b: Stats | null, compare: boolean) {
  if (s === null) return "First token. It provides the starting context.";
  if (!b) return "Collecting the first two scores for the baseline.";
  if (!compare) return s > b.one ? "Crosses the +1σ threshold." : "At or below the +1σ threshold.";
  return [
    "At or below both thresholds.",
    "Crosses the +1σ threshold only.",
    "Crosses both thresholds.",
  ][crossing(s, b)];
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
  settings: { window, compare, ceiling, gamma, view, setView },
}: {
  measurement: Measurement;
  hint: string;
  initial: number;
  source: string;
  settings: ReadingSettings;
}) {
  const { tokens } = measurement;
  const [active, setActive] = useState(initial);
  const area = useRef<HTMLDivElement>(null);
  const stats = useMemo(() => thresholds(tokens, window), [tokens, window]);
  const segments = useMemo(() => textSegments(tokens), [tokens]);
  const pages = useMemo(() => paginate(segments), [segments]);
  const cuts = measurement.episodes[runKey(window, gamma)];
  const starts = useMemo(
    () => new Map(cuts.map((b, i) => [b.start, { ...b, episode: i + 2 }])),
    [cuts],
  );
  const pageIndex = pages.findIndex((p) => p.at(-1)!.to > active);
  const page = pages[pageIndex];
  const start = page[0].from,
    end = page.at(-1)!.to;
  const selected = tokens[active],
    baseline = stats[active];
  const selectedSegment = page.find((g) => g.from <= active && active < g.to)!;
  const groups = useMemo(() => tokens.map((t, i) => crossing(t.surprise, stats[i])), [tokens, stats]);
  const spikes = useMemo(() => groups.flatMap((g, i) => (g ? [i] : [])), [groups]);
  const metrics = compare ? names : names.slice(0, 2);
  const piece = visiblePiece(selected.fragment ? selectedSegment.text : selected.text);
  const values = [selected.surprise, baseline?.one ?? null, baseline?.two ?? null];
  const series = [
    tokens.slice(start, end).map((t) => t.surprise),
    stats.slice(start, end).map((b) => b?.one ?? null),
  ];
  if (compare) series.push(stats.slice(start, end).map((b) => b?.two ?? null));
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
  function inspect(i: number) {
    setView("tokens");
    focusToken(i);
    requestAnimationFrame(() =>
      area.current?.querySelector(".selected")?.scrollIntoView({ block: "nearest" }),
    );
  }
  return (
    <section className="reader" aria-label="Passage measurements">
      <div className="passage-top">
        <div>
          <h2>{view === "episodes" ? "Read by episode" : "Read the passage"}</h2>
          <p>{hint}</p>
        </div>
        <span className="source">
          {source}
          <span>{num(tokens.length)} tokens</span>
        </span>
      </div>
      <div className="view-row">
        <div className="view-switch" role="group" aria-label="Reading view">
          <button aria-pressed={view === "tokens"} onClick={() => setView("tokens")}>
            Token view
          </button>
          <button aria-pressed={view === "episodes"} onClick={() => setView("episodes")}>
            Episode view
          </button>
        </div>
        <span>
          {cuts.length + 1} {cuts.length ? "episodes" : "episode"} at +{gamma}σ
        </span>
      </div>
      {view === "episodes" ? (
        <EpisodeList segments={segments} cuts={cuts} count={tokens.length} inspect={inspect} />
      ) : (
        <>
          <div className="legend" aria-label="Bands below each token, from top to bottom">
            {metrics.map((name, i) => (
              <span key={name}>
                <i style={{ background: ink[i] }} />
                {name}
              </span>
            ))}
            <span className="scale-note">0–{ceiling} <NatsHint /> · shared scale</span>
          </div>
          <div className="marker-key" aria-label="Passage markers">
            <span>
              <b className="key-dot" aria-hidden="true">
                ●
              </b>{" "}
              Threshold crossed
            </span>
            <span>
              <b className="key-start" aria-hidden="true">
                ┌
              </b>{" "}
              Episode start
            </span>
            <span>
              <b className="key-match" aria-hidden="true">
                ◆
              </b>{" "}
              Start and crossing coincide
            </span>
          </div>
          <div
            className="passage"
            ref={area}
            aria-label="Token reader. Use left and right arrow keys to inspect each token."
            onKeyDown={(e) => {
              const next = (
                {
                  ArrowLeft: active - 1,
                  ArrowRight: active + 1,
                  Home: 0,
                  End: tokens.length - 1,
                } as Record<string, number>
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
                    const markers = chunk.flatMap((_, j) => {
                      const b = starts.get(from + j);
                      return b
                        ? [
                            `episode ${b.episode} starts at token ${from + j + 1}${b.seed === b.start ? ", same-token match" : ""}`,
                          ]
                        : [];
                    });
                    const desc = [
                      `Token ${from + 1}${to > from + 1 ? " to " + to : ""}, ${label}`,
                      ...chunk.flatMap((_, j) =>
                        groups[from + j]
                          ? [
                              `token ${from + j + 1} crosses +1σ${compare && groups[from + j] === 2 ? " and +2σ" : ""}`,
                            ]
                          : [],
                      ),
                      ...markers,
                    ].join(". ");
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
                                        Math.floor(
                                          ((e.clientX - rect.left) / rect.width) * chunk.length,
                                        ),
                                      ),
                                  ),
                            );
                          }}
                        >
                          <span className="episode-pins" aria-hidden="true">
                            {chunk.map((_, j) => {
                              const b = starts.get(from + j);
                              return (
                                <span key={j}>
                                  {b && (
                                    <i
                                      data-token={from + j + 1}
                                      className={b.start === b.seed ? "pin matched" : "pin"}
                                    />
                                  )}
                                </span>
                              );
                            })}
                          </span>
                          <span dir="auto">{label}</span>
                          <span className="bands" aria-hidden="true">
                            {chunk.map((t, j) => {
                              const b = stats[from + j];
                              return (
                                <span className="column" key={j}>
                                  {metrics.map((_, k) => {
                                    const v = [t.surprise, b?.one, b?.two][k];
                                    return (
                                      <i
                                        key={k}
                                        className={
                                          v == null
                                            ? "unmeasured"
                                            : k > 0 && groups[from + j] >= k
                                              ? "exceeded"
                                              : ""
                                        }
                                        style={
                                          v == null
                                            ? {}
                                            : {
                                                backgroundColor: `color-mix(in srgb, ${ink[k]} ${100 * (0.1 + 0.9 * Math.sqrt(v / ceiling))}%, #fafaf9)`,
                                                color: ink[k],
                                              }
                                        }
                                      />
                                    );
                                  })}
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
            Darker bands mean larger values. Dots sit below the token. Episode starts sit above it.
            Select a marked token to trace the split.
          </div>
          <section className="inspector" aria-label="Selected token">
            <div className="selection">
              <div>
                <span className="eyebrow">
                  Token {num(active + 1)} of {num(tokens.length)}
                </span>
                <strong className="piece">{piece}</strong>
              </div>
              <div className="stepper">
                <button
                  aria-label="Previous token"
                  disabled={!active}
                  onClick={() => setActive(active - 1)}
                >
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
            <dl className="meters" aria-label="Selected values on the shared scale">
              {metrics.map((name, i) => (
                <div key={name} style={{ "--ink": ink[i] } as CSSProperties}>
                  <dt>{name}</dt>
                  <dd>
                    <span className="meter-track" aria-hidden="true">
                      {values[i] != null && <i style={{ width: `${(100 * values[i]!) / ceiling}%` }} />}
                    </span>
                    <span className="meter-number">
                      {fmt(values[i])}
                      <small> {i === 0 ? <NatsHint /> : "nats"}</small>
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="readout">
              <strong>{statusText(selected.surprise, baseline, compare)}</strong>{" "}
              {probability !== null && <>Qwen gave this token {odds}.</>}
              {baseline && (
                <>
                  {" "}
                  For the previous {baseline.count} scores, the mean was {fmt(baseline.mean)} nats and
                  the standard deviation was {fmt(baseline.sd)}.
                </>
              )}
            </div>
            <BoundaryNote
              active={active}
              cuts={cuts}
              crosses={groups[active] >= gamma}
              gamma={gamma}
              inspect={inspect}
            />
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
                {metrics.map((name, i) => (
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
                  Select a point or use the arrow keys. A token crosses a cutoff whenever its orange
                  point sits above that line. Blue marks above the chart show episode starts.
                </p>
              </div>
            </div>
            <div className="chart-key">
              <strong>
                Token {num(active + 1)} <bdi>{piece}</bdi>
              </strong>
              {metrics.map((name, i) => (
                <span key={name} style={{ "--ink": ink[i] } as CSSProperties}>
                  <i className={`line-key key-${i}`} aria-hidden="true" />
                  {name} <b>{fmt(values[i])}</b>
                </span>
              ))}
            </div>
            <div className="chart-label">Nats</div>
            <AxisPlot
              description={`Token ${active + 1}, ${piece}. ${starts.has(active) ? "Episode start. " : ""}${statusText(selected.surprise, baseline, compare)} ${metrics.map((m, i) => m + " " + (values[i] == null ? "unavailable" : fmt(values[i]) + " nats")).join(", ")}`}
              cuts={cuts}
              series={series}
              ceiling={ceiling}
              active={active}
              start={start}
              pick={setActive}
            />
            <div className="chart-foot">
              <span>
                <b>{spikes.length}</b> above +1σ
                {compare && (
                  <>
                    {" "}
                    <span className="sep">/</span> <b>{groups.filter((g) => g === 2).length}</b> above
                    +2σ
                  </>
                )}{" "}
                across the passage
              </span>
              <div className="jump-buttons">
                <button
                  disabled={!spikes.some((i) => i !== active)}
                  onClick={() => setActive(spikes.find((i) => i > active) ?? spikes[0])}
                >
                  Next crossing
                </button>
                <button
                  disabled={!cuts.some((b) => b.start !== active)}
                  onClick={() => setActive((cuts.find((b) => b.start > active) ?? cuts[0]).start)}
                >
                  Next episode start
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </section>
  );
}
