import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertCircle, ArrowRight, AudioLines, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clipboard, Code2, Download, FileImage, FileText,
  GitBranch, ImagePlus, LoaderCircle, Mic, Monitor, Pause, Play, Plus,
  Radio, RefreshCw, Send, ShieldCheck, Sparkles, Square, Trash2, Upload,
  Volume2, X
} from "lucide-react";
import "./App.css";

const initialReport = {
  title: "",
  summary: "",
  steps: "",
  expected: "",
  actual: "",
  environment: "Browser-based web application",
  severity: "Medium",
  category: "Functional",
};

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function makeId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export default function App() {
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState([]);
  const [logs, setLogs] = useState([]);
  const [monitoring, setMonitoring] = useState(false);
  const [recording, setRecording] = useState(false);
  const [audioRecording, setAudioRecording] = useState(false);
  const [report, setReport] = useState(initialReport);
  const [generated, setGenerated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("Ready to capture your first bug.");
  const [showEvidence, setShowEvidence] = useState(true);
  const [showRawJson, setShowRawJson] = useState(false);
  const [approved, setApproved] = useState(false);

  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const audioStreamRef = useRef(null);
  const chunksRef = useRef([]);
  const audioChunksRef = useRef([]);

  const observedCount = logs.length + files.length;
  const inferredConfidence = useMemo(() => {
    const evidence = logs.length + files.length + (description.trim() ? 1 : 0);
    return Math.min(95, 35 + evidence * 10);
  }, [description, files.length, logs.length]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (!monitoring) return undefined;

    const addLog = (type, message) => {
      setLogs((current) => [
        ...current.slice(-49),
        { id: makeId(), type, message: String(message).slice(0, 500), time: new Date().toLocaleTimeString() },
      ]);
    };

    const onError = (event) => addLog("error", event.message || "Browser runtime error");
    const onRejection = (event) => addLog("error", event.reason?.message || event.reason || "Unhandled promise rejection");

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);

    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "unknown request";
      try {
        const response = await originalFetch(...args);
        if (!response.ok) addLog("network", `${response.status} ${response.statusText} — ${url}`);
        return response;
      } catch (error) {
        addLog("network", `Request failed — ${url}: ${error.message}`);
        throw error;
      }
    };

    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      window.fetch = originalFetch;
    };
  }, [monitoring]);

  const addFiles = (selected) => {
    const incoming = Array.from(selected || []).map((file) => ({
      id: makeId(),
      file,
      name: file.name,
      size: file.size,
      type: file.type || "Unknown file",
      url: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
    }));
    setFiles((current) => [...current, ...incoming]);
    if (incoming.length) {
      setNotice(`${incoming.length} evidence file${incoming.length > 1 ? "s" : ""} added.`);
      setGenerated(false);
      setApproved(false);
    }
  };

  const removeFile = (id) => {
    setFiles((current) => {
      const target = current.find((item) => item.id === id);
      if (target?.url) URL.revokeObjectURL(target.url);
      return current.filter((item) => item.id !== id);
    });
  };

  const startScreenRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "video/webm" });
        const file = new File([blob], `bugless-screen-recording-${Date.now()}.webm`, { type: blob.type });
        addFiles([file]);
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      };
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (recorder.state !== "inactive") recorder.stop();
        setRecording(false);
      });
      recorder.start();
      setRecording(true);
      setNotice("Screen recording is active. Reproduce the bug, then stop recording.");
    } catch (error) {
      setNotice(`Screen capture was not started: ${error.message}`);
    }
  };

  const stopScreenRecording = () => {
    if (mediaRecorderRef.current?.state && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const startAudioRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      audioRecorderRef.current = recorder;
      audioChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) audioChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const file = new File([blob], `bugless-voice-${Date.now()}.webm`, { type: blob.type });
        addFiles([file]);
        stream.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
      };
      recorder.start();
      setAudioRecording(true);
      setNotice("Voice recording is active. Describe what happened, then stop.");
    } catch (error) {
      setNotice(`Microphone was not started: ${error.message}`);
    }
  };

  const stopAudioRecording = () => {
    if (audioRecorderRef.current?.state && audioRecorderRef.current.state !== "inactive") {
      audioRecorderRef.current.stop();
    }
    setAudioRecording(false);
  };

  const generateReport = () => {
    if (!description.trim() && files.length === 0 && logs.length === 0) {
      setNotice("Add a description, evidence file, or captured browser log before generating a report.");
      return;
    }

    setBusy(true);
    setGenerated(false);
    setApproved(false);

    window.setTimeout(() => {
      const firstSentence = description.trim().split(/[.!?]/)[0] || "A bug was reported with attached evidence";
      const title = firstSentence.length > 72 ? `${firstSentence.slice(0, 69)}...` : firstSentence;
      const logSummary = logs.length
        ? `${logs.length} browser error/network event(s) captured during this session.`
        : "No browser error or network events were captured.";
      const evidenceSummary = files.length
        ? `${files.length} evidence file(s) attached: ${files.map((item) => item.name).join(", ")}.`
        : "No media or document evidence attached.";

      setReport({
        title: title.charAt(0).toUpperCase() + title.slice(1),
        summary: description.trim() || "The reporter supplied evidence but no written description.",
        steps: description.trim()
          ? "1. Open the affected page or workflow.\n2. Follow the action described by the reporter.\n3. Observe the reported behaviour."
          : "Steps to reproduce have not yet been supplied. Ask the reporter to add exact actions.",
        expected: "The action should complete successfully and provide clear feedback to the user.",
        actual: description.trim() || "Actual behaviour needs confirmation from the reporter.",
        environment: "Browser-based web application; exact browser and operating system not yet captured.",
        severity: logs.some((log) => /5\\d\\d|failed|error/i.test(log.message)) ? "High" : "Medium",
        category: "Functional",
        evidenceSummary,
        logSummary,
      });
      setGenerated(true);
      setBusy(false);
      setNotice("Draft generated. Review every field and confirm that the evidence is accurate.");
    }, 650);
  };

  const updateReport = (field, value) => {
    setReport((current) => ({ ...current, [field]: value }));
    setApproved(false);
  };

  const reportJson = useMemo(() => ({
    title: report.title,
    summary: report.summary,
    reproduction_steps: report.steps.split("\n").filter(Boolean),
    expected_result: report.expected,
    actual_result: report.actual,
    environment: report.environment,
    suggested_severity: report.severity,
    category: report.category,
    evidence: [
      ...files.map((item) => ({ name: item.name, type: item.type, size: item.size, classification: "Observed — file attached by reporter" })),
      ...logs.map((log) => ({ type: log.type, message: log.message, time: log.time, classification: "Observed — captured by browser monitor" })),
      ...(description.trim() ? [{ description: description.trim(), classification: "User-Stated — supplied by reporter" }] : []),
    ],
    ai_inference: "The title, summary structure, reproduction outline, category and severity are draft suggestions. Verify them before submission.",
    approval_status: approved ? "Human approved locally" : "Awaiting human approval",
  }), [report, files, logs, description, approved]);

  const downloadJson = () => {
    const blob = new Blob([JSON.stringify(reportJson, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "bugless-bug-story.json";
    anchor.click();
    URL.revokeObjectURL(url);
    setNotice("BugStory JSON downloaded.");
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(reportJson, null, 2));
      setNotice("BugStory JSON copied to clipboard.");
    } catch {
      setNotice("Clipboard access is unavailable. Use Download JSON instead.");
    }
  };

  const approveReport = () => {
    if (!report.title.trim() || !report.summary.trim()) {
      setNotice("A report title and summary are required before approval.");
      return;
    }
    setApproved(true);
    setNotice("Report approved locally. GitHub submission is not connected yet.");
  };

  const clearSession = () => {
    files.forEach((item) => item.url && URL.revokeObjectURL(item.url));
    setFiles([]);
    setLogs([]);
    setDescription("");
    setReport(initialReport);
    setGenerated(false);
    setApproved(false);
    setNotice("Session cleared. Ready for a new bug report.");
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="BugLess AI home">
          <span className="brand-mark"><Code2 size={20} /></span>
          <span>BugLess<span className="brand-ai">AI</span></span>
        </a>
        <div className="topbar-right">
          <span className="status-pill"><span className="status-dot" /> Local workspace</span>
          <button className="icon-button" title="Clear current session" onClick={clearSession}><RefreshCw size={17} /></button>
          <div className="avatar">BN</div>
        </div>
      </header>

      <main className="main-wrap">
        <section className="hero">
          <div>
            <div className="eyebrow"><Sparkles size={14} /> INTELLIGENT BUG REPORTING</div>
            <h1>Show the bug.<br /><span>Speak the story.</span></h1>
            <p className="hero-copy">Turn messy bug evidence into a clear, reviewable report your development team can act on.</p>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="orbit orbit-one" /><div className="orbit orbit-two" />
            <div className="art-window">
              <div className="art-window-top"><i /><i /><i /></div>
              <div className="art-lines"><b /><b /><b /><b /></div>
              <div className="art-alert"><AlertCircle size={21} /><span>Something went wrong</span></div>
            </div>
            <div className="art-spark"><Sparkles size={19} /></div>
          </div>
        </section>

        <div className="workspace-grid">
          <section className="panel capture-panel">
            <div className="panel-heading">
              <div><span className="step-label">STEP 01</span><h2>Capture the bug</h2></div>
              <span className="panel-icon"><Monitor size={19} /></span>
            </div>
            <p className="muted">Show us what happened. Add a recording, screenshot, file, or your own description.</p>

            <div className="capture-actions">
              <button className={`capture-card ${recording ? "active" : ""}`} onClick={recording ? stopScreenRecording : startScreenRecording}>
                <span className="capture-icon purple">{recording ? <Square size={20} /> : <Monitor size={20} />}</span>
                <strong>{recording ? "Stop recording" : "Record screen"}</strong>
                <small>{recording ? "Recording in progress" : "Capture the issue live"}</small>
                {recording && <span className="recording-indicator"><i /> REC</span>}
              </button>
              <button className={`capture-card ${audioRecording ? "active" : ""}`} onClick={audioRecording ? stopAudioRecording : startAudioRecording}>
                <span className="capture-icon orange">{audioRecording ? <Square size={20} /> : <Mic size={20} />}</span>
                <strong>{audioRecording ? "Stop voice note" : "Record voice"}</strong>
                <small>{audioRecording ? "Microphone is active" : "Explain in your own words"}</small>
                {audioRecording && <span className="recording-indicator"><i /> REC</span>}
              </button>
              <button className="capture-card" onClick={() => fileInputRef.current?.click()}>
                <span className="capture-icon blue"><ImagePlus size={20} /></span>
                <strong>Upload evidence</strong>
                <small>Images, video, audio, logs</small>
              </button>
              <input ref={fileInputRef} type="file" multiple accept="image/*,video/*,audio/*,.txt,.log,.json,.pdf" hidden onChange={(event) => addFiles(event.target.files)} />
            </div>

            <label className="field-label" htmlFor="description">Describe what happened</label>
            <textarea
              id="description"
              className="description-input"
              value={description}
              onChange={(event) => { setDescription(event.target.value); setGenerated(false); setApproved(false); }}
              placeholder="Example: When I click the Pay button, the page keeps loading and nothing happens. I expected the payment confirmation page to open..."
              rows={5}
            />
            <div className="input-footer"><span>Plain language is fine. Include what you expected and what actually happened.</span><span>{description.length} characters</span></div>

            <div className="monitor-row">
              <div className="monitor-copy">
                <span className="monitor-icon"><Activity size={17} /></span>
                <div><strong>Browser evidence monitor</strong><small>Collect runtime errors and failed fetch requests on this page.</small></div>
              </div>
              <button className={`toggle ${monitoring ? "on" : ""}`} onClick={() => { setMonitoring((value) => !value); setNotice(monitoring ? "Browser monitoring stopped." : "Browser monitoring started for this page."); }} aria-label="Toggle browser evidence monitor"><span /></button>
            </div>

            {files.length > 0 && (
              <div className="evidence-list">
                <div className="subheading"><span>Attached evidence</span><span>{files.length} file(s)</span></div>
                {files.map((item) => (
                  <div className="file-row" key={item.id}>
                    {item.url ? <img className="file-thumb" src={item.url} alt="" /> : <span className="file-thumb file-placeholder"><FileText size={17} /></span>}
                    <div className="file-info"><strong>{item.name}</strong><small>{item.type} · {formatBytes(item.size)}</small></div>
                    <span className="observed-tag">Observed</span>
                    <button className="remove-button" onClick={() => removeFile(item.id)} aria-label={`Remove ${item.name}`}><X size={16} /></button>
                  </div>
                ))}
              </div>
            )}

            {logs.length > 0 && (
              <div className="evidence-list">
                <div className="subheading"><span>Captured browser events</span><span>{logs.length}</span></div>
                {logs.slice(-5).map((log) => (
                  <div className="log-row" key={log.id}><span className={`log-type ${log.type}`}>{log.type}</span><span>{log.message}</span><time>{log.time}</time></div>
                ))}
              </div>
            )}

            <div className="notice"><CircleHelp size={16} /><span>{notice}</span></div>
            <button className="primary-button generate-button" disabled={busy} onClick={generateReport}>
              {busy ? <><LoaderCircle className="spin" size={18} /> Building BugStory...</> : <><Sparkles size={18} /> Generate BugStory <ArrowRight size={17} /></>}
            </button>
          </section>

          <section className="panel report-panel">
            <div className="panel-heading">
              <div><span className="step-label">STEP 02</span><h2>Review your BugStory</h2></div>
              <span className="draft-badge">{generated ? "DRAFT READY" : "AWAITING INPUT"}</span>
            </div>
            {!generated ? (
              <div className="empty-report">
                <div className="empty-illustration"><FileText size={34} /><Sparkles size={18} /></div>
                <h3>Your report will appear here</h3>
                <p>Add a description or evidence, then generate a structured BugStory. You can edit every field before approval.</p>
                <div className="empty-checks"><span><Check size={14} /> Clear summary</span><span><Check size={14} /> Reproduction steps</span><span><Check size={14} /> Evidence references</span></div>
              </div>
            ) : (
              <div className="report-editor">
                <div className="report-meta"><span><ShieldCheck size={15} /> Human review required</span><span className="confidence">Draft confidence: {inferredConfidence}%</span></div>
                <label className="field-label" htmlFor="report-title">Bug title</label>
                <input id="report-title" className="report-input title-input" value={report.title} onChange={(e) => updateReport("title", e.target.value)} />
                <label className="field-label" htmlFor="report-summary">Summary</label>
                <textarea id="report-summary" className="report-textarea" rows={3} value={report.summary} onChange={(e) => updateReport("summary", e.target.value)} />
                <div className="two-fields">
                  <div><label className="field-label" htmlFor="severity">Suggested severity</label><select id="severity" value={report.severity} onChange={(e) => updateReport("severity", e.target.value)}><option>Low</option><option>Medium</option><option>High</option><option>Critical</option></select></div>
                  <div><label className="field-label" htmlFor="category">Category</label><select id="category" value={report.category} onChange={(e) => updateReport("category", e.target.value)}><option>Functional</option><option>UI / UX</option><option>Performance</option><option>Security</option><option>Compatibility</option></select></div>
                </div>
                <label className="field-label" htmlFor="steps">Steps to reproduce</label>
                <textarea id="steps" className="report-textarea" rows={3} value={report.steps} onChange={(e) => updateReport("steps", e.target.value)} />
                <label className="field-label" htmlFor="expected">Expected result</label>
                <textarea id="expected" className="report-textarea" rows={2} value={report.expected} onChange={(e) => updateReport("expected", e.target.value)} />
                <label className="field-label" htmlFor="actual">Actual result</label>
                <textarea id="actual" className="report-textarea" rows={2} value={report.actual} onChange={(e) => updateReport("actual", e.target.value)} />
                <label className="field-label" htmlFor="environment">Environment</label>
                <input id="environment" className="report-input" value={report.environment} onChange={(e) => updateReport("environment", e.target.value)} />

                <div className="classification-box">
                  <div className="subheading"><span>Evidence classification</span><span className="classification-note">Source transparency</span></div>
                  <div className="classification-row"><span className="class-dot observed" /><div><strong>Observed</strong><small>Files and browser events actually captured in this session.</small></div><span className="class-count">{observedCount}</span></div>
                  <div className="classification-row"><span className="class-dot stated" /><div><strong>User-Stated</strong><small>Your written description and claims.</small></div><span className="class-count">{description.trim() ? "1" : "0"}</span></div>
                  <div className="classification-row"><span className="class-dot inferred" /><div><strong>AI-Inferred / Draft suggestion</strong><small>Generated structure and suggested severity. Must be verified.</small></div><span className="class-count">Draft</span></div>
                </div>

                <div className="report-summary-box"><strong>Evidence notes</strong><p>{report.evidenceSummary}</p><p>{report.logSummary}</p></div>
                <button className="json-toggle" onClick={() => setShowRawJson((value) => !value)}><Code2 size={15} /> {showRawJson ? "Hide" : "View"} structured BugStory JSON <ChevronDown size={15} /></button>
                {showRawJson && <pre className="json-preview">{JSON.stringify(reportJson, null, 2)}</pre>}
                <div className="report-actions">
                  <button className="secondary-button" onClick={copyReport}><Clipboard size={16} /> Copy JSON</button>
                  <button className="secondary-button" onClick={downloadJson}><Download size={16} /> Download</button>
                </div>
                <button className={`primary-button approve-button ${approved ? "approved" : ""}`} onClick={approveReport}>{approved ? <><CheckCircle2 size={18} /> Approved for handoff</> : <><ShieldCheck size={18} /> Approve report</>}</button>
                <div className="github-note"><GitBranch size={16} /><span>GitHub issue creation will be connected after the secure backend and API credentials are configured.</span></div>
              </div>
            )}
          </section>
        </div>

        <section className="workflow-strip">
          <div><span className="workflow-number">01</span><strong>Capture</strong><small>Screen, voice & logs</small></div><ArrowRight size={17} />
          <div><span className="workflow-number">02</span><strong>Understand</strong><small>Organise the evidence</small></div><ArrowRight size={17} />
          <div><span className="workflow-number">03</span><strong>Review</strong><small>Human approval</small></div><ArrowRight size={17} />
          <div><span className="workflow-number">04</span><strong>Ship</strong><small>GitHub issue handoff</small></div>
        </section>
        <footer><span>BugLess AI</span><span>Show the bug. Speak the story. File with confidence.</span><span>Prototype workspace · Evidence-first reporting</span></footer>
      </main>
    </div>
  );
}
