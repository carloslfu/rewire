import type { TextSegment } from "@rewire/engine/src/token-text.ts";
import type { Boundary } from "./episodes";

export function EpisodeList({
  segments,
  cuts,
  count,
  inspect,
}: {
  segments: TextSegment[];
  cuts: Boundary[];
  count: number;
  inspect: (i: number) => void;
}) {
  let segment = 0;
  return (
    <ol className="episode-list">
      {[0, ...cuts.map((c) => c.start)].map((start, i) => {
        const end = cuts[i]?.start ?? count;
        const b = cuts[i - 1];
        const pieces: string[] = [];
        // If a split is inside a grapheme, print it once with its first token and preserve exact ranges.
        const continued = segment > 0 && segments[segment - 1].to > start;
        while (segment < segments.length && segments[segment].from < end)
          pieces.push(segments[segment++].text);
        return (
          <li key={start}>
            <div className="episode-title">
              <h3>Episode {i + 1}</h3>
              <span>
                Tokens {start + 1}–{end}
              </span>
            </div>
            {continued && <small>The opening character continues from the previous episode.</small>}
            <p className="episode-text">{pieces.join("")}</p>
            <div className="episode-origin">
              {!b ? (
                "The passage begins here."
              ) : b.start === b.seed ? (
                <>
                  <span className="key-match" aria-hidden="true">
                    ◆
                  </span>{" "}
                  Crossing and episode start at{" "}
                  <button onClick={() => inspect(start)}>token {start + 1}</button>.
                </>
              ) : (
                <>
                  The crossing at <button onClick={() => inspect(b.seed)}>token {b.seed + 1}</button>{" "}
                  moved the start to <button onClick={() => inspect(start)}>token {start + 1}</button>.
                </>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function BoundaryNote({
  active,
  cuts,
  crosses,
  gamma,
  inspect,
}: {
  active: number;
  cuts: Boundary[];
  crosses: boolean;
  gamma: number;
  inspect: (i: number) => void;
}) {
  const seed = cuts.find((b) => b.seed === active);
  const cut = cuts.find((b) => b.start === active);
  const episode = cuts.filter((b) => b.start <= active).length + 1;
  const evidence = cut ?? seed;
  return (
    <div className="boundary-note">
      <strong>
        Episode {episode} · +{gamma}σ
      </strong>
      {active === 0 && <span>The passage begins here.</span>}
      {cut &&
        (cut.start === cut.seed ? (
          <span>◆ The crossing and refined start coincide here.</span>
        ) : (
          <span>
            This episode starts here. Its surprise crossing is at{" "}
            <button onClick={() => inspect(cut.seed)}>token {cut.seed + 1}</button>.
          </span>
        ))}
      {seed && seed !== cut && (
        <span>
          This crossing places an episode start at{" "}
          <button onClick={() => inspect(seed.start)}>token {seed.start + 1}</button>,{" "}
          {seed.seed - seed.start} tokens earlier.
        </span>
      )}
      {crosses && !seed && (
        <span>
          This crossing is too close to the preceding crossing or the passage start (fewer than eight
          tokens).
        </span>
      )}
      {!crosses && !cut && active > 0 && <span>This token falls inside the episode.</span>}
      {evidence && (
        <details>
          <summary>Why this position?</summary>
          <p>
            {evidence.q === null ? (
              "The key graph has zero total weight, so the original position is kept."
            ) : (
              <>
                The search considered {evidence.choices} possible{" "}
                {evidence.choices === 1 ? "position" : "positions"}. Modularity at the crossing was{" "}
                {evidence.seedQ!.toFixed(6)} and at the chosen start it was {evidence.q.toFixed(6)}.
                Higher values favor a split.
              </>
            )}
          </p>
        </details>
      )}
    </div>
  );
}
