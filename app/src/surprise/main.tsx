import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Reader } from "./Reader";
import { Custom } from "./Custom";
import { WINDOWS, examples, scaleCeiling, type Measurement } from "./data";
import measurements from "./examples.json";
import "./style.css";

const samples: Measurement[] = measurements;
const order = [0, 1, 2, 3, 4];
const targets = [".\n\n", " porter", " apr", " counted", " freezer"];
const exampleCeiling = Math.max(...samples.map((s) => scaleCeiling(s.tokens)));

function Method() {
  return (
    <section className="method" id="paper">
      <h2>What the paper used</h2>
      <p>
        EM-LLM treats a spike as a possible start of a new episode. The authors tested several
        thresholds and chose one per model in Appendix D.1.
      </p>
      <dl className="published">
        <div>
          <dt>Mean + 1σ</dt>
          <dd>Mistral, Llama 3.1, Phi-3 and Phi-3.5</dd>
        </div>
        <div>
          <dt>Mean + 2σ</dt>
          <dd>Llama 3</dd>
        </div>
      </dl>
      <p>
        <strong>Experimental on Qwen.</strong> The paper reports no chosen threshold for Qwen3-0.6B. You
        can try the most common paper setting first, then add the stricter cutoff with “Compare +2σ.”
      </p>
      <details>
        <summary>How the scores are calculated</summary>
        <p>
          For each token, Qwen sees the text before it. If it gave the token probability <i>p</i>, its
          surprise is <code>−ln(p)</code>, measured in nats. A 10% chance gives 2.30 nats. A 1% chance
          gives 4.61. A dotted band means the value is unavailable. The first token has no score because
          it has no preceding text.
        </p>
        <p>
          The two thresholds are <code>mean + γ × σ</code>, with γ set to 1 or 2. Here σ is the sample
          standard deviation of earlier scores. A token must strictly exceed the threshold to count. The
          default window uses up to 16 previous scores and starts after two. The window control changes
          both cutoffs without rescoring the passage. The examples share a scale. If your text needs a
          higher maximum, the scale expands for all passages in this tab.
        </p>
        <p>
          This is a token-by-token illustration of Equation 1. The released EM-LLM code updates its
          threshold in chunks. Its{" "}
          <a href="https://github.com/em-llm/EM-LLM-model/blob/edb2e4a6988c0c2a15637d380e81f04f1a1a531a/config/llama3.yaml#L26">
            public Llama 3 configuration
          </a>{" "}
          sets γ to 1, while the published appendix reports 2. The table above follows the paper.
        </p>
        <p>
          For each eligible crossing, the model compares nearby ways to divide the text into two groups.
          It uses dot products between attention keys from all eight KV heads in Qwen layers 20–27
          (zero-based, before position rotation). A higher modularity score means more similarity falls
          within groups than expected from their total connections. The winning split starts a new
          episode.
        </p>
        <p>
          This Qwen adaptation uses the paper’s inclusive search. This means a split can stay on the
          original token or move earlier. The released implementation generally stops one token before
          the crossing. Here the passage start anchors the first search. We skip crossings less than
          eight tokens after the previous crossing or passage start. Each search leaves at least eight
          tokens after the previous split. Skipped crossings keep their dots. Changing the cutoff can
          change which crossings meet the spacing rule. For the gap from the previous split to
          this crossing, the graph starts half a gap before the previous split and ends half a gap after
          the crossing. We limit that graph to 256 tokens before the crossing and 128 from it onward.
          Ties with the original position keep it. These episodes describe this model’s segmentation.
          Memory retrieval is a separate stage.
        </p>
        <p>
          Scores come from Rewire’s 4-bit Qwen3-0.6B, with plain text and no chat prompt. The examples
          were measured with the same browser engine. For long inputs, Qwen reads up to 512 tokens of
          context and carries 256 across each restart. The threshold window continues across restarts.
          Qwen’s tokenizer normalizes Unicode text to NFC. Token inspection uses a middle dot for a
          space and ↵ for a line break. A character split across tokens shares a label, with one band
          column per token.
        </p>
      </details>
      <nav aria-label="Sources and related material">
        <a href="https://arxiv.org/html/2407.09450#S3.SS2">Paper · Equation 1</a>
        <a href="https://arxiv.org/html/2407.09450#S3.SS3">Boundary refinement · Algorithm 1</a>
        <a href="https://arxiv.org/html/2407.09450#A4.SS1">Appendix D.1</a>
        <a href="https://em-llm.github.io/">Authors’ walkthrough</a>
        <a href="https://github.com/em-llm/EM-LLM-model">EM-LLM code</a>
        <a href="https://huggingface.co/carloslfu/Qwen3-0.6B-Rewire-4bit">Qwen weights</a>
      </nav>
    </section>
  );
}

function App() {
  const [choice, choose] = useState(0);
  const [window, setWindow] = useState(16);
  const [compare, setCompare] = useState(false);
  const [ceiling, setCeiling] = useState(exampleCeiling);
  const [gamma, setGamma] = useState(1);
  const [view, setView] = useState<"tokens" | "episodes">("tokens");
  const settings = { window, compare, ceiling, gamma: compare ? gamma : 1, view, setView };
  const custom = choice === -1;
  return (
    <>
      <nav className="crumb" aria-label="Breadcrumb">
        <a href="https://www.carlosgalarza.com/">Carlos Galarza</a>
        <span>/</span>
        <a href="/rewire">Rewire</a>
      </nav>
      <header>
        <h1>Token surprise</h1>
        <p>
          Where would you split a story into episodes? Compare the tokens that surprise Qwen with the
          episode boundaries it finds from its attention keys.
        </p>
      </header>
      <div className="choices" role="group" aria-label="Choose a passage">
        {[...order, -1].map((i) => (
          <button key={i} aria-pressed={choice === i} onClick={() => choose(i)}>
            {i === -1 ? "Your text" : examples[i].name}
          </button>
        ))}
      </div>
      <div className="reader-options" role="group" aria-label="Reading settings">
        <label>
          Look back{" "}
          <select
            aria-label="Baseline window"
            value={window}
            onChange={(e) => setWindow(Number(e.target.value))}
          >
            {WINDOWS.map((n) => (
              <option key={n} value={n}>
                {n} tokens
              </option>
            ))}
          </select>
        </label>
        <label className="compare-option">
          <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
          Compare +2σ
        </label>
        {compare && (
          <label>
            Split with{" "}
            <select
              aria-label="Episode cutoff"
              value={gamma}
              onChange={(e) => setGamma(Number(e.target.value))}
            >
              <option value={1}>+1σ</option>
              <option value={2}>+2σ</option>
            </select>
          </label>
        )}
        <a href="#paper">Experimental on Qwen</a>
      </div>
      {!custom && (
        <Reader
          key={choice}
          measurement={samples[choice]}
          settings={settings}
          hint={examples[choice].hint}
          source="Measured example"
          initial={Math.max(
            0,
            samples[choice].tokens.findIndex((t) => t.text === targets[choice]),
          )}
        />
      )}
      <Custom
        shown={custom}
        settings={settings}
        onMeasured={(m) => {
          const value = scaleCeiling(m.tokens);
          setCeiling((previous) => Math.max(previous, value));
        }}
      />
      <Method />
      <footer>
        <a href="https://www.carlosgalarza.com/">Carlos Galarza</a>
        <a href="/rewire">Rewire model lab</a>
      </footer>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
