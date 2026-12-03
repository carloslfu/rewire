// The lab: freeform inference beside an always-on instrument, plus real training from noise.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { applyChips, backToQwen, clearSamples, freshStart, onPieces, stepData, stopReply } from "../state/actions.ts";
import { store, useStore } from "../state/store.ts";
import { S } from "../strings.ts";
import { Conversation, FinishedReplies } from "./Conversation.tsx";
import { Chips, Composer, PathList, StepCard } from "./Panels.tsx";
import { Inspector } from "./Inspector.tsx";
import { Modal } from "./Modal.tsx";
import { LabScope } from "./Lab.tsx";
import { ModelWorkspace } from "./ModelWorkspace.tsx";
import { ExampleSelector } from "./Examples.tsx";

const Tiny = lazy(() => import("../tiny/TinyView.tsx"));
const Teach = lazy(() => import("../teach/TeachView.tsx"));

export function App() {
  const header = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!header.current) return;
    const element = header.current;
    const resize = () => document.documentElement.style.setProperty("--app-header-height", `${element.offsetHeight}px`);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => { observer.disconnect(); document.documentElement.style.removeProperty("--app-header-height"); };
  }, []);
  const tiny = useStore((s) => s.tiny);
  const teach = useStore((s) => s.teach);
  const teachingBusy = useStore((s) => s.teachingBusy);
  const announce = useStore((s) => s.announce);
  const busy = useStore((s) => s.busy);
  const model = useStore((s) => s.model);
  const turns = useStore((s) => s.turns);
  const step = useStore((s) => s.step);
  const error = useStore((s) => s.error);
  const [, setTick] = useState(0);
  const [about, setAbout] = useState(false);
  const [trainingVisited, setTrainingVisited] = useState(false);
  const [teachVisited, setTeachVisited] = useState(false);
  useEffect(() => onPieces(() => setTick((t) => t + 1)), []);
  useEffect(() => { if (tiny) setTrainingVisited(true); }, [tiny]);
  useEffect(() => { if (teach) setTeachVisited(true); }, [teach]);
  useEffect(() => {
    if (teach || tiny) history.replaceState(null, "", teach ? "#teach" : "#grow");
    else if (["#teach", "#grow"].includes(location.hash)) history.replaceState(null, "", location.pathname + location.search);
  }, [teach, tiny]);
  const train = () => { if(store.get().busy) stopReply(); store.set({ tiny: true, teach: false, sheet: false, pathOpen: false }); };
  const teaching = async () => {
    if(store.get().busy) stopReply();
    if (store.get().model.id === "tiny") await backToQwen();
    store.set({ teach: true, tiny: false, sheet: false, pathOpen: false });
  };

  const skipId = teach ? "teaching" : tiny ? "training" : "composer";
  return (
    <>
      <a className="skip" href={`#${skipId}`} onClick={event => {
        const field = document.getElementById(skipId);
        if (!field) return;
        event.preventDefault();
        field.closest(".model-workspace")?.querySelector<HTMLButtonElement>(".work-tab-work")?.click();
        requestAnimationFrame(() => field.focus());
      }}>{teach || tiny ? "Skip to training" : "Skip to questions"}</a>
      <header className="top" ref={header}>
        <span className="name">{S.title}</span>
        <span className="orient">A language model laboratory</span>
        <nav className="top-actions" aria-label="Main">
          <button type="button" disabled={teachingBusy} className={`btn quiet${!tiny && !teach ? " active-tab" : ""}`} onClick={() => {
            store.set({ teach: false });
            if (model.id === "tiny") void backToQwen();
            else {
              store.set({ tiny: false });
              const s = store.get();
              if (s.chips.lesson && s.chips.lesson !== s.lessonRevision) void applyChips({ ...s.chips, lesson: s.lessonRevision });
            }
          }}>Dismantle</button>
          <button type="button" disabled={teachingBusy} className={`btn quiet${teach ? " active-tab" : ""}`} onClick={() => void teaching()}>Teach</button>
          <button type="button" disabled={teachingBusy} className={`btn quiet${tiny ? " active-tab" : ""}`} onClick={train}>Grow</button>
          <button type="button" className="btn quiet" onClick={() => setAbout(true)}>About</button>
        </nav>
      </header>
      <div className="sr-only" aria-live="polite">{busy ? "" : announce}</div>
      {!tiny && !teach && <FinishedReplies />}
      <div hidden={tiny || teach}>
        <ModelWorkspace id="chat-scope" label="Live model visualizer" workLabel="Questions" stage={<LabScope />}>
          <main className="workspace" id="conversation" aria-label="Independent samples">
            {stepData(step)?.guide && <StepCard />}
            {!turns.length && !busy && !stepData(step)?.guide && <div className="lab-heading">
              <h1>{model.id === "tiny" ? "Try the model you grew" : "Ask the model"}</h1>
              <p>{model.id === "tiny" ? "Enter a few letters to see what it learned." : "Compare questions here. Select a word to follow it through the model."}</p>
            </div>}
            {!turns.length && busy && <p className="opening" role="status">Reading your question…</p>}
            <section className="chat-entry" aria-label={model.id === "tiny" ? "Continue your text" : "Test a question"}>
              <Chips />
              <Composer />
            </section>
            {model.id === "qwen" && <div className="work-examples">
              <details>
                <summary>Guided experiments</summary>
                <ExampleSelector />
                <button type="button" className="linkish" onClick={() => store.set({ pathOpen: true })}>Explore all experiments</button>
              </details>
              <a className="linkish" href={import.meta.env.DEV ? "/surprise/" : "/rewire/surprise"}>Explore token surprise</a>
            </div>}
            {turns.length > 0 && <div className="conversation-tools">
              <strong>{model.id === "tiny" ? "Generated text" : `${turns.length} ${turns.length === 1 ? "sample" : "samples"}`}</strong>
              <button type="button" className="btn quiet" onClick={() => {
                if (model.id === "tiny") freshStart(); else clearSamples();
              }}>{model.id === "tiny" ? "New text" : "Clear samples"}</button>
            </div>}
            <Conversation />
            {error && <div className="error-message" role="alert"><p>{error}</p><button type="button" className="btn quiet" onClick={() => store.set({ error: null })}>Dismiss</button></div>}
            {step !== null && !stepData(step)?.guide && <StepCard />}
            <div className="lab-onramp">{model.id === "tiny" && <button className="linkish" onClick={() => store.set({ pathOpen: true })}>Explore experiments</button>}<button className="linkish" onClick={() => void teaching()}>Teach this model something new</button><button className="linkish" onClick={train}>Grow your own model</button></div>
          </main>
        </ModelWorkspace>
      </div>
      {(teach || teachVisited) && <div hidden={!teach}><Suspense fallback={<p className="workspace opening" role="status">Opening Teach…</p>}><Teach /></Suspense></div>}
      {(tiny || trainingVisited) && <div hidden={!tiny}>
        <Suspense fallback={<p className="workspace opening" role="status">Opening training…</p>}><Tiny /></Suspense>
      </div>}
      <PathList />
      <Inspector />
      <Modal open={about} onClose={() => setAbout(false)} title="About Rewire" className="about-modal">
        <p className="about-intro">I built Rewire’s inference engine from scratch so you can ask Qwen a question,
          switch off one attention head, and watch it answer again.</p>
        <h3>From prompt to reply</h3>
        <p>I converted Qwen3-0.6B’s pretrained weights to a 4-bit format. Hugging Face’s tokenizer splits
          your prompt into tokens, the pieces of text the model reads.</p>
        <p>I wrote the engine in TypeScript and its GPU programs in WGSL. A browser worker runs them
          through WebGPU to unpack the weights, compute all 28 layers, and score the possible next tokens.
          The engine samples one and feeds it back in, reusing attention keys and values from earlier tokens.</p>
        <h3>Try it in the lab</h3>
        <p>In <strong>Dismantle</strong>, choose <strong>Replay answer</strong> to follow a token through
          the layers that produced it. <strong>Teach</strong> adapts Qwen to your examples. <strong>Grow</strong> trains
          a separate tiny model from random weights.</p>
        <p className="note">Your prompts and experiments stay on your device for this visit.</p>
        <details className="about-measurements">
          <summary>What the visualizer measures</summary>
          <p>In Push view, each color shows a part’s direct contribution to the selected token’s score,
            with the final normalization scale held fixed. A faint part can still matter through later
            layers. Replay uses values measured as the model wrote the reply.</p>
          <p>Head and layer controls change activations. Weight edits change the values used for that run.
            The 4-bit model can answer differently from the original, and changes can produce false or offensive replies.</p>
        </details>
        <p className="about-credits">Built by <a href="https://www.carlosgalarza.com">Carlos Galarza</a>.
          {" "}<a href="https://github.com/carloslfu/rewire/tree/main/engine/src" target="_blank" rel="noreferrer">Read the engine source</a> (MIT).</p>
      </Modal>
    </>
  );
}
