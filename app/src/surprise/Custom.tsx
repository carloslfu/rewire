import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_CHARS, MAX_TOKENS, type Measurement, type ReadingSettings, type Update } from "./data";
import { Reader } from "./Reader";

type Doc = { name: string; text: string; measured?: Measurement };
const empty: Doc = { name: "Pasted text", text: "" };

export function Custom({
  shown,
  settings,
  onMeasured,
}: {
  shown: boolean;
  settings: ReadingSettings;
  onMeasured: (m: Measurement) => void;
}) {
  const [docs, setDocs] = useState<Doc[]>([empty]);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const worker = useRef<Worker | null>(null);
  const filesEpoch = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const doc = docs[index];
  const stop = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setStatus("");
  }, []);
  useEffect(() => {
    if (!shown) {
      stop();
      filesEpoch.current++;
      setOpening(false);
    }
    return () => {
      worker.current?.terminate();
      worker.current = null;
      filesEpoch.current++;
    };
  }, [shown, stop]);

  function edit(text: string) {
    setDocs((all) => all.map((d, i) => (i === index ? { name: d.name, text } : d)));
    setError("");
    setStatus("");
  }
  async function openFiles(list: FileList | null) {
    if (!list?.length) return;
    setError("");
    setStatus("");
    const request = ++filesEpoch.current;
    const files = Array.from(list);
    if (fileInput.current) fileInput.current.value = "";
    if (docs.length + files.length > 33) return setError("This tab can hold up to 32 text files.");
    setOpening(true);
    try {
      const loaded = await Promise.all(
        files.map(async (f) => {
          if (f.size > 4 * MAX_CHARS)
            throw new Error(`${f.name} is too large. Choose a shorter passage.`);
          const text = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
          if (!text.trim() || text.length > MAX_CHARS)
            throw new Error(
              `${f.name} needs 1 to ${MAX_CHARS.toLocaleString("en-US")} characters of text.`,
            );
          return { name: f.name, text };
        }),
      );
      if (request !== filesEpoch.current) return;
      setIndex(docs.length);
      setDocs((all) => [...all, ...loaded]);
    } catch (e) {
      if (request === filesEpoch.current)
        setError(e instanceof TypeError ? "Choose a plain UTF-8 text file." : (e as Error).message);
    } finally {
      if (request === filesEpoch.current) setOpening(false);
    }
  }
  function run() {
    if (!doc.text.trim() || doc.text.length > MAX_CHARS || busy) return;
    setError("");
    if (!navigator.gpu) {
      setError(
        "Scoring your text needs WebGPU. Use a browser with WebGPU enabled, or explore the three measured examples.",
      );
      return;
    }
    setBusy(true);
    setStatus("Starting the local scorer…");
    try {
      const w = (worker.current ??= new Worker(new URL("./score.worker.ts", import.meta.url), {
        type: "module",
      }));
      const fail = (message: string) => {
        if (worker.current !== w) return;
        stop();
        setError(`Couldn’t score this passage. ${message}`);
      };
      w.onerror = (e) => fail(e.message || "The model worker stopped. Try again.");
      w.onmessageerror = () => fail("The browser could not read the result.");
      w.onmessage = ({ data }: MessageEvent<Update>) => {
        if (worker.current !== w) return;
        if (data.kind === "error") return fail(data.message);
        if (data.kind === "status") return setStatus(data.message);
        onMeasured(data.measurement);
        setDocs((all) => all.map((d, i) => (i === index ? { ...d, measured: data.measurement } : d)));
        setBusy(false);
        setStatus("Scored on this device.");
      };
      w.postMessage(doc.text);
    } catch (e) {
      stop();
      setError((e as Error).message);
    }
  }
  return (
    <section hidden={!shown} aria-label="Custom text">
      <div className="editor">
        <div className="edit-head">
          <label htmlFor="corpus">Your passage</label>
          <button disabled={busy || opening} onClick={() => fileInput.current?.click()}>
            Open text files
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".txt,text/plain"
            hidden
            onChange={(e) => void openFiles(e.target.files)}
          />
        </div>
        {docs.length > 1 && (
          <label className="doc-select">
            Passage{" "}
            <select
              value={index}
              disabled={busy || opening}
              onChange={(e) => {
                setIndex(Number(e.target.value));
                setError("");
                setStatus("");
              }}
            >
              {docs.map((d, i) => (
                <option value={i} key={i}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <textarea
          id="corpus"
          disabled={busy || opening}
          value={doc.text}
          onChange={(e) => edit(e.target.value)}
          placeholder="Paste a story, a list, or two unrelated paragraphs…"
          rows={5}
        />
        <p>
          Qwen scores your text in this browser using WebGPU. The first run downloads about 385 MB. Each
          passage starts fresh.
        </p>
        <div className="edit-actions">
          <button
            className="primary"
            disabled={!doc.text.trim() || doc.text.length > MAX_CHARS || busy || opening}
            onClick={run}
          >
            Score passage
          </button>
          {busy && (
            <button
              onClick={() => {
                stop();
                setStatus("Scoring cancelled.");
              }}
            >
              Cancel
            </button>
          )}
          <small>{doc.text.length.toLocaleString("en-US")} / 50,000 characters</small>
        </div>
        <p role="status">{status}</p>
        {(error || doc.text.length > MAX_CHARS) && (
          <p role="alert">{error || "Shorten this passage to 50,000 characters."}</p>
        )}
      </div>
      {doc.measured && (
        <Reader
          key={index + doc.measured.text}
          measurement={doc.measured}
          source="Scored on device"
          settings={settings}
          initial={Math.min(3, doc.measured.tokens.length - 1)}
          hint="Select a token to see how its score compares with the recent baseline."
        />
      )}
      {!doc.measured && (
        <p className="custom-limit">
          Up to {MAX_TOKENS.toLocaleString("en-US")} tokens per passage. Open several .txt files to
          compare them one at a time.
        </p>
      )}
    </section>
  );
}
