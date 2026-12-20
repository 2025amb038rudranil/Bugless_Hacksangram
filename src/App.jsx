
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertCircle, ArrowRight, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clipboard, Code2, Download, FileText,
  GitBranch, ImagePlus, LoaderCircle, Mic, Monitor, RefreshCw,
  ShieldCheck, Sparkles, Square, X, Clock, Fingerprint,
  Search, Volume2, AlertTriangle
} from "lucide-react";
import "./App.css";

const API = "http://localhost:5000";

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

function makeBugDNA(report, logs = []) {
  const source = [
    report.title,
    report.summary,
    report.category,
    report.actual,
    ...logs.map((log) => log.message),
  ]
    .join("|")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let hash = 2166136261;

  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return `BDNA-${(hash >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

function timelineTime(value) {
  if (!value) return Date.now();
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

export default function App() {
  const [description, setDescription] = useState("");
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [files, setFiles] = useState([]);
  const [logs, setLogs] = useState([]);
  const [timeline, setTimeline] = useState([]);

  const [monitoring, setMonitoring] = useState(false);
  const [recording, setRecording] = useState(false);
  const [audioRecording, setAudioRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);

  const [report, setReport] = useState(initialReport);
  const [generated, setGenerated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("Ready to capture your first bug.");
  const [showRawJson, setShowRawJson] = useState(false);
  const [showTimeline, setShowTimeline] = useState(true);
  const [approved, setApproved] = useState(false);

  const [bugDNA, setBugDNA] = useState("");
  const [duplicates, setDuplicates] = useState([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [duplicateChecked, setDuplicateChecked] = useState(false);

  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const audioStreamRef = useRef(null);
  const chunksRef = useRef([]);
  const audioChunksRef = useRef([]);
  const generatingRef = useRef(false);

  const effectiveDescription = useMemo(
    () => [description.trim(), voiceTranscript.trim()]
      .filter(Boolean)
      .join("\n\nVoice description:\n"),
    [description, voiceTranscript]
  );

  const uploadedFiles = useMemo(
    () => files.filter(
      (item) => item.uploadStatus === "uploaded" && item.serverFile?.filename
    ),
    [files]
  );

  const observedCount = logs.length + uploadedFiles.length;

  const inferredConfidence = useMemo(() => {
    const evidence =
      logs.length +
      uploadedFiles.length +
      (effectiveDescription ? 1 : 0);

    return Math.min(95, 35 + evidence * 10);
  }, [effectiveDescription, uploadedFiles.length, logs.length]);

  const currentDNA = useMemo(
    () => makeBugDNA(
      {
        ...report,
        summary: report.summary || effectiveDescription,
      },
      logs
    ),
    [report, effectiveDescription, logs]
  );

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      audioStreamRef.current?.getTracks().forEach((track) => track.stop());

      files.forEach((item) => {
        if (item.url) URL.revokeObjectURL(item.url);
      });
    };
  }, []);

  const addTimelineEvent = (type, title, detail = "") => {
    const event = {
      id: makeId(),
      type,
      title,
      detail,
      timestamp: Date.now(),
    };

    setTimeline((current) => [...current, event]);
  };

  // Browser runtime and failed-network monitoring.
  useEffect(() => {
    if (!monitoring) return undefined;

    const addLog = (type, message) => {
      const event = {
        id: makeId(),
        type,
        message: String(message).slice(0, 500),
        time: new Date().toLocaleTimeString(),
        timestamp: Date.now(),
      };

      setLogs((current) => [...current.slice(-49), event]);

      setTimeline((current) => [
        ...current,
        {
          id: event.id,
          type,
          title: type === "network" ? "Network event" : "Runtime error",
          detail: event.message,
          timestamp: event.timestamp,
        },
      ]);
    };

    const onError = (event) =>
      addLog("error", event.message || "Browser runtime error");

    const onRejection = (event) =>
      addLog(
        "error",
        event.reason?.message ||
          event.reason ||
          "Unhandled promise rejection"
      );

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);

    const originalFetch = window.fetch;

    window.fetch = async (...args) => {
      const url =
        typeof args[0] === "string"
          ? args[0]
          : args[0]?.url || "unknown request";

      try {
        const response = await originalFetch(...args);

        if (!response.ok) {
          addLog(
            "network",
            `${response.status} ${response.statusText} — ${url}`
          );
        }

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

  // Upload files and transcribe audio.
  const addFiles = async (selected) => {
    const incoming = Array.from(selected || []).map((file) => ({
      id: makeId(),
      file,
      name: file.name,
      size: file.size,
      type: file.type || "Unknown file",
      createdAt: Date.now(),
      url: file.type.startsWith("image/")
        ? URL.createObjectURL(file)
        : null,
      uploadStatus: "uploading",
    }));

    if (!incoming.length) return;

    setFiles((current) => [...current, ...incoming]);
    setGenerated(false);
    setApproved(false);
    setDuplicateChecked(false);
    setDuplicates([]);
    setBugDNA("");
    setNotice(`Uploading ${incoming.length} evidence file(s)...`);

    addTimelineEvent(
      "upload",
      "Evidence added",
      `${incoming.length} file(s) selected`
    );

    for (let i = 0; i < incoming.length; i += 5) {
      const batch = incoming.slice(i, i + 5);
      const formData = new FormData();

      batch.forEach((item) => {
        formData.append("evidence", item.file);
      });

      try {
        const response = await fetch(`${API}/api/evidence/upload`, {
          method: "POST",
          body: formData,
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.message || "Upload failed.");
        }

        setFiles((current) =>
          current.map((item) => {
            const index = batch.findIndex((file) => file.id === item.id);
            if (index === -1) return item;

            return {
              ...item,
              uploadStatus: "uploaded",
              serverFile: data.files[index],
            };
          })
        );

        for (let index = 0; index < batch.length; index++) {
          const item = batch[index];

          addTimelineEvent(
            item.type.startsWith("audio/") ? "voice" : "upload",
            item.type.startsWith("audio/")
              ? "Voice recording uploaded"
              : "Evidence uploaded",
            item.name
          );

          if (
            item.type.startsWith("audio/") &&
            data.files[index]?.filename
          ) {
            setTranscribing(true);
            setNotice("Audio uploaded. Transcribing your voice...");

            try {
              const transcriptionResponse = await fetch(
                `${API}/api/voice/transcribe`,
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({
                    filename: data.files[index].filename,
                  }),
                }
              );

              const transcriptionData =
                await transcriptionResponse.json();

              if (
                !transcriptionResponse.ok ||
                !transcriptionData.success
              ) {
                throw new Error(
                  transcriptionData.message || "Transcription failed."
                );
              }

              const transcript =
                transcriptionData.transcript ||
                transcriptionData.text ||
                "";

              if (transcript.trim()) {
                setVoiceTranscript((current) =>
                  [current, transcript.trim()].filter(Boolean).join("\n")
                );

                addTimelineEvent(
                  "transcription",
                  "Voice successfully transcribed",
                  transcript.trim()
                );

                setNotice("Voice transcription complete.");
              } else {
                setNotice("No speech was detected in the recording.");
              }
            } catch (error) {
              console.error("Voice transcription error:", error);
              setNotice(
                `Voice was uploaded, but transcription failed: ${error.message}`
              );
            } finally {
              setTranscribing(false);
            }
          }
        }
      } catch (error) {
        console.error("Evidence upload error:", error);

        setFiles((current) =>
          current.map((item) =>
            batch.some((file) => file.id === item.id)
              ? { ...item, uploadStatus: "failed" }
              : item
          )
        );

        setNotice(`Upload failed: ${error.message}`);
      }
    }

    setNotice((current) =>
      current.startsWith("Voice was uploaded") ||
      current.startsWith("No speech")
        ? current
        : "Evidence upload process finished."
    );
  };

  const removeFile = (id) => {
    setFiles((current) => {
      const target = current.find((item) => item.id === id);
      if (target?.url) URL.revokeObjectURL(target.url);
      return current.filter((item) => item.id !== id);
    });

    setGenerated(false);
    setApproved(false);
    setDuplicateChecked(false);
    setDuplicates([]);
    setBugDNA("");
  };

  // Screen recording.
  const startScreenRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      streamRef.current = stream;

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "video/webm",
        });

        const file = new File(
          [blob],
          `bugless-screen-recording-${Date.now()}.webm`,
          { type: blob.type }
        );

        addFiles([file]);

        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;

        addTimelineEvent(
          "recording",
          "Screen recording completed",
          file.name
        );
      };

      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (recorder.state !== "inactive") recorder.stop();
        setRecording(false);
      });

      recorder.start();
      setRecording(true);

      addTimelineEvent("recording", "Screen recording started");
      setNotice("Recording active. Reproduce the bug, then stop.");
    } catch (error) {
      setNotice(`Screen capture was not started: ${error.message}`);
    }
  };

  const stopScreenRecording = () => {
    if (
      mediaRecorderRef.current?.state &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    }

    setRecording(false);
  };

  // Voice recording.
  const startAudioRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });

      audioStreamRef.current = stream;

      const recorder = new MediaRecorder(stream);
      audioRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size) audioChunksRef.current.push(event.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });

        const file = new File(
          [blob],
          `bugless-voice-${Date.now()}.webm`,
          { type: blob.type }
        );

        addFiles([file]);

        stream.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
      };

      recorder.start();
      setAudioRecording(true);

      addTimelineEvent("voice", "Voice recording started");
      setNotice("Microphone active. Explain the bug, then stop.");
    } catch (error) {
      setNotice(`Microphone was not started: ${error.message}`);
    }
  };

  const stopAudioRecording = () => {
    if (
      audioRecorderRef.current?.state &&
      audioRecorderRef.current.state !== "inactive"
    ) {
      audioRecorderRef.current.stop();
    }

    setAudioRecording(false);
  };

  // Backend duplicate detection. Backend returns the canonical DNA.
  const checkDuplicates = async (reportData) => {
    setCheckingDuplicates(true);
    setDuplicateChecked(false);
    setDuplicates([]);

    try {
      const response = await fetch(`${API}/api/bugs/check-duplicate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: reportData.title,
          summary: reportData.summary,
          category: reportData.category,
          actual: reportData.actual,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Duplicate check unavailable.");
      }

      if (data.dna) {
        setBugDNA(data.dna);
      }

      const matches = Array.isArray(data.duplicates)
        ? data.duplicates
        : [];

      setDuplicates(matches);
      setDuplicateChecked(true);

      addTimelineEvent(
        "duplicate",
        "Duplicate detection completed",
        `${matches.length} possible match(es)`
      );

      return {
        success: true,
        dna: data.dna || "",
        duplicates: matches,
      };
    } catch (error) {
      console.error("Duplicate detection error:", error);

      setNotice(
        `Duplicate checking is unavailable: ${error.message}`
      );

      return {
        success: false,
        duplicates: [],
      };
    } finally {
      setCheckingDuplicates(false);
    }
  };

  // Generate the AI-powered BugStory.
  const generateReport = async () => {
    if (generatingRef.current) return;

    if (!effectiveDescription && files.length === 0 && logs.length === 0) {
      setNotice("Add a description, evidence file, or browser log first.");
      return;
    }

    if (files.some((item) => item.uploadStatus === "uploading")) {
      setNotice("Please wait until evidence uploads finish.");
      return;
    }

    if (transcribing) {
      setNotice("Please wait for voice transcription to finish.");
      return;
    }

    const readyFiles = uploadedFiles;

    const imageFiles = readyFiles.filter((item) =>
      /\.(png|jpe?g|webp)$/i.test(item.serverFile.filename)
    );

    generatingRef.current = true;
    setBusy(true);
    setGenerated(false);
    setApproved(false);
    setDuplicateChecked(false);
    setDuplicates([]);
    setBugDNA("");
    setNotice("Analysing evidence and building BugStory...");

    addTimelineEvent("analysis", "AI bug analysis started");

    try {
      const response = await fetch(`${API}/api/analyze`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          description: effectiveDescription,
          filenames: imageFiles.map(
            (item) => item.serverFile.filename
          ),
          logs: logs.slice(-20),
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "AI analysis failed.");
      }

      const aiReport = data.report;

      if (!aiReport?.title || !aiReport?.summary) {
        throw new Error("AI returned an incomplete report.");
      }

      const stepsValue =
        aiReport.steps ?? aiReport.reproduction_steps ?? "";

      const normalizedSteps = Array.isArray(stepsValue)
        ? stepsValue.map((step, index) => `${index + 1}. ${step}`).join("\n")
        : String(stepsValue);

      const normalizedReport = {
        ...initialReport,
        ...aiReport,
        title: aiReport.title,
        summary: aiReport.summary,
        steps: normalizedSteps,
        expected:
          aiReport.expected ?? aiReport.expected_result ?? "Not provided.",
        actual:
          aiReport.actual ?? aiReport.actual_result ?? "Not provided.",
        environment: aiReport.environment || "Not provided.",
        severity:
          aiReport.severity ?? aiReport.suggested_severity ?? "Medium",
        category:
          aiReport.category === "UI"
            ? "UI / UX"
            : aiReport.category || "Functional",
        evidenceSummary:
          aiReport.evidenceSummary ||
          `${imageFiles.length} screenshot(s) supplied.`,
        logSummary:
          aiReport.logSummary ||
          `${logs.length} browser event(s) supplied.`,
        evidenceClassification:
          aiReport.evidenceClassification ||
          aiReport.evidence_classification ||
          [],
      };

      setReport(normalizedReport);

      // Use the backend fingerprint instead of the frontend hash.
      if (data.dna) {
        setBugDNA(data.dna);
      }

      setGenerated(true);
      setNotice("BugStory generated. Checking for similar bugs...");

      addTimelineEvent(
        "analysis",
        "BugStory generated",
        normalizedReport.title
      );

      const duplicateResult = await checkDuplicates(normalizedReport);

      if (duplicateResult.success) {
        setNotice(
          duplicateResult.duplicates.length > 0
            ? "BugStory ready. Possible duplicates need review."
            : "BugStory ready. No similar saved bugs were found."
        );
      } else {
        setNotice(
          "BugStory generated, but duplicate checking failed. Retry before approval."
        );
      }
    } catch (error) {
      console.error("BugStory generation error:", error);
      setNotice(`AI report generation failed: ${error.message}`);
    } finally {
      generatingRef.current = false;
      setBusy(false);
    }
  };

  const updateReport = (field, value) => {
    setReport((current) => ({
      ...current,
      [field]: value,
    }));

    setApproved(false);
    setDuplicateChecked(false);
    setDuplicates([]);
    setBugDNA("");
  };

  // Evidence Timeline sorted by event timestamp.
  const sortedTimeline = useMemo(
    () => [...timeline].sort(
      (a, b) => timelineTime(a.timestamp) - timelineTime(b.timestamp)
    ),
    [timeline]
  );

  // Structured BugStory JSON.
  const reportJson = useMemo(
    () => ({
      title: report.title,
      summary: report.summary,
      reproduction_steps: report.steps
        .split("\n")
        .filter(Boolean),
      expected_result: report.expected,
      actual_result: report.actual,
      environment: report.environment,
      suggested_severity: report.severity,
      category: report.category,
      bug_dna: bugDNA || currentDNA,

      evidence: [
        ...uploadedFiles.map((item) => ({
          name: item.name,
          type: item.type,
          size: item.size,
          classification: "Observed — file attached by reporter",
        })),

        ...logs.map((log) => ({
          type: log.type,
          message: log.message,
          time: log.time,
          classification: "Observed — captured by browser monitor",
        })),

        ...(effectiveDescription
          ? [{
              description: effectiveDescription,
              classification: "User-Stated — supplied by reporter",
            }]
          : []),
      ],

      evidence_timeline: sortedTimeline,
      possible_duplicates: duplicates,
      evidence_classification: report.evidenceClassification || [],

      ai_inference:
        "AI-generated structure and suggestions require human verification.",

      approval_status: approved
        ? "Human approved"
        : "Awaiting human approval",
    }),
    [
      report,
      bugDNA,
      currentDNA,
      uploadedFiles,
      logs,
      effectiveDescription,
      sortedTimeline,
      duplicates,
      approved,
    ]
  );

  const downloadJson = () => {
    const blob = new Blob(
      [JSON.stringify(reportJson, null, 2)],
      { type: "application/json" }
    );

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
      await navigator.clipboard.writeText(
        JSON.stringify(reportJson, null, 2)
      );
      setNotice("BugStory JSON copied.");
    } catch {
      setNotice("Clipboard unavailable. Use Download JSON.");
    }
  };

  // Recheck the current edited report before saving it.
  const approveReport = async () => {
    if (!report.title.trim() || !report.summary.trim()) {
      setNotice("A title and summary are required before approval.");
      return;
    }

    if (busy || checkingDuplicates) {
      setNotice("Please wait for the current operation to finish.");
      return;
    }

    try {
      setBusy(true);
      setNotice("Checking for duplicates before approval...");

      const duplicateResult = await checkDuplicates(report);

      if (!duplicateResult.success) {
        throw new Error(
          "Duplicate checking failed. Please retry before approving."
        );
      }

      if (duplicateResult.duplicates.length > 0) {
        setNotice(
          "Possible duplicate found. Review the matching reports before approval."
        );
        return;
      }

      setNotice("Saving approved report...");

      const response = await fetch(`${API}/api/bugs/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...report,
          bug_dna: duplicateResult.dna || bugDNA,
          approval_status: "Human approved",
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not save report.");
      }

      setApproved(true);

      addTimelineEvent(
        "approval",
        "BugStory approved and saved",
        data.bug?.id || "Saved to local bug store"
      );

      setNotice("Report approved and saved successfully!");
    } catch (error) {
      console.error("Approval error:", error);
      setNotice(`Could not save report: ${error.message}`);
    } finally {
      setBusy(false);
    }
  };

  const clearSession = () => {
    files.forEach((item) => {
      if (item.url) URL.revokeObjectURL(item.url);
    });

    setFiles([]);
    setLogs([]);
    setTimeline([]);
    setDescription("");
    setVoiceTranscript("");
    setReport(initialReport);
    setGenerated(false);
    setApproved(false);
    setBugDNA("");
    setDuplicates([]);
    setDuplicateChecked(false);
    setShowRawJson(false);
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
          <span className="status-pill">
            <span className="status-dot" /> Local workspace
          </span>
          <button
            className="icon-button"
            title="Clear current session"
            onClick={clearSession}
          >
            <RefreshCw size={17} />
          </button>
          <div className="avatar">BN</div>
        </div>
      </header>

      <main className="main-wrap">
        <section className="hero">
          <div>
            <div className="eyebrow">
              <Sparkles size={14} /> INTELLIGENT BUG REPORTING
            </div>
            <h1>Show the bug.<br /><span>Speak the story.</span></h1>
            <p className="hero-copy">
              Capture, understand and connect bug evidence with intelligent
              Bug DNA and duplicate detection.
            </p>
          </div>

          <div className="hero-art" aria-hidden="true">
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="art-window">
              <div className="art-window-top"><i /><i /><i /></div>
              <div className="art-lines"><b /><b /><b /><b /></div>
              <div className="art-alert">
                <AlertCircle size={21} />
                <span>Something went wrong</span>
              </div>
            </div>
            <div className="art-spark"><Sparkles size={19} /></div>
          </div>
        </section>

        <div className="workspace-grid">
          <section className="panel capture-panel">
            <div className="panel-heading">
              <div>
                <span className="step-label">STEP 01</span>
                <h2>Capture the bug</h2>
              </div>
              <span className="panel-icon"><Monitor size={19} /></span>
            </div>

            <p className="muted">
              Record the screen, explain the problem by voice, or upload evidence.
            </p>

            <div className="capture-actions">
              <button
                className={`capture-card ${recording ? "active" : ""}`}
                onClick={recording ? stopScreenRecording : startScreenRecording}
              >
                <span className="capture-icon purple">
                  {recording ? <Square size={20} /> : <Monitor size={20} />}
                </span>
                <strong>{recording ? "Stop recording" : "Record screen"}</strong>
                <small>{recording ? "Recording in progress" : "Capture the issue live"}</small>
                {recording && <span className="recording-indicator"><i /> REC</span>}
              </button>

              <button
                className={`capture-card ${audioRecording ? "active" : ""}`}
                onClick={audioRecording ? stopAudioRecording : startAudioRecording}
              >
                <span className="capture-icon orange">
                  {audioRecording ? <Square size={20} /> : <Mic size={20} />}
                </span>
                <strong>{audioRecording ? "Stop voice note" : "Record voice"}</strong>
                <small>
                  {audioRecording ? "Microphone is active" : "Speak; BugLess transcribes"}
                </small>
                {audioRecording && <span className="recording-indicator"><i /> REC</span>}
              </button>

              <button
                className="capture-card"
                onClick={() => fileInputRef.current?.click()}
              >
                <span className="capture-icon blue"><ImagePlus size={20} /></span>
                <strong>Upload evidence</strong>
                <small>Images, video, audio, logs</small>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,video/*,audio/*,.txt,.log,.json,.pdf"
                hidden
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
            </div>

            {transcribing && (
              <div className="notice">
                <LoaderCircle className="spin" size={16} />
                <span>Converting your voice into text...</span>
              </div>
            )}

            <label className="field-label" htmlFor="description">
              Describe what happened
            </label>

            <textarea
              id="description"
              className="description-input"
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                setGenerated(false);
                setApproved(false);
                setDuplicateChecked(false);
                setDuplicates([]);
                setBugDNA("");
              }}
              placeholder="Example: When I click Pay Now, the page keeps loading..."
              rows={5}
            />

            {voiceTranscript && (
              <div className="voice-transcript">
                <div className="subheading">
                  <span><Volume2 size={15} /> Voice transcription</span>
                  <button
                    className="remove-button"
                    onClick={() => {
                      setVoiceTranscript("");
                      setGenerated(false);
                      setApproved(false);
                      setDuplicateChecked(false);
                      setDuplicates([]);
                      setBugDNA("");
                    }}
                    aria-label="Clear voice transcript"
                  >
                    <X size={15} />
                  </button>
                </div>
                <p>{voiceTranscript}</p>
              </div>
            )}

            <div className="input-footer">
              <span>Explain the expected and actual behaviour.</span>
              <span>{effectiveDescription.length} characters</span>
            </div>

            <div className="monitor-row">
              <div className="monitor-copy">
                <span className="monitor-icon"><Activity size={17} /></span>
                <div>
                  <strong>Browser evidence monitor</strong>
                  <small>Collect runtime errors and failed fetch requests on this page.</small>
                </div>
              </div>

              <button
                className={`toggle ${monitoring ? "on" : ""}`}
                onClick={() => {
                  setMonitoring((value) => !value);
                  setNotice(
                    monitoring
                      ? "Browser monitoring stopped."
                      : "Browser monitoring started."
                  );
                }}
                aria-label="Toggle browser evidence monitor"
              >
                <span />
              </button>
            </div>

            {files.length > 0 && (
              <div className="evidence-list">
                <div className="subheading">
                  <span>Attached evidence</span>
                  <span>{files.length} file(s)</span>
                </div>

                {files.map((item) => (
                  <div className="file-row" key={item.id}>
                    {item.url ? (
                      <img className="file-thumb" src={item.url} alt="" />
                    ) : (
                      <span className="file-thumb file-placeholder">
                        <FileText size={17} />
                      </span>
                    )}

                    <div className="file-info">
                      <strong>{item.name}</strong>
                      <small>{item.type} · {formatBytes(item.size)}</small>
                      <small>
                        {item.uploadStatus === "uploaded" && "✓ Uploaded"}
                        {item.uploadStatus === "uploading" && "Uploading..."}
                        {item.uploadStatus === "failed" && "✕ Upload failed"}
                      </small>
                    </div>

                    <span className="observed-tag">
                      {item.uploadStatus}
                    </span>

                    <button
                      className="remove-button"
                      onClick={() => removeFile(item.id)}
                      aria-label={`Remove ${item.name}`}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {logs.length > 0 && (
              <div className="evidence-list">
                <div className="subheading">
                  <span>Captured browser events</span>
                  <span>{logs.length}</span>
                </div>

                {logs.slice(-5).map((log) => (
                  <div className="log-row" key={log.id}>
                    <span className={`log-type ${log.type}`}>{log.type}</span>
                    <span>{log.message}</span>
                    <time>{log.time}</time>
                  </div>
                ))}
              </div>
            )}

            <div className="notice">
              <CircleHelp size={16} />
              <span>{notice}</span>
            </div>

            <button
              className="primary-button generate-button"
              disabled={busy || transcribing || recording || audioRecording}
              onClick={generateReport}
            >
              {busy ? (
                <>
                  <LoaderCircle className="spin" size={18} />
                  Building BugStory...
                </>
              ) : (
                <>
                  <Sparkles size={18} />
                  Generate BugStory
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          </section>

          <section className="panel report-panel">
            <div className="panel-heading">
              <div>
                <span className="step-label">STEP 02</span>
                <h2>Review your BugStory</h2>
              </div>
              <span className="draft-badge">
                {generated ? "DRAFT READY" : "AWAITING INPUT"}
              </span>
            </div>

            {!generated ? (
              <div className="empty-report">
                <div className="empty-illustration">
                  <FileText size={34} />
                  <Sparkles size={18} />
                </div>
                <h3>Your report will appear here</h3>
                <p>
                  Capture evidence or describe the issue. BugLess AI will
                  generate an editable, evidence-linked BugStory.
                </p>
                <div className="empty-checks">
                  <span><Check size={14} /> Clear summary</span>
                  <span><Check size={14} /> Evidence timeline</span>
                  <span><Check size={14} /> Bug DNA fingerprint</span>
                </div>
              </div>
            ) : (
              <div className="report-editor">
                <div className="report-meta">
                  <span><ShieldCheck size={15} /> Human review required</span>
                  <span className="confidence">
                    Draft confidence: {inferredConfidence}%
                  </span>
                </div>

                <label className="field-label" htmlFor="report-title">Bug title</label>
                <input
                  id="report-title"
                  className="report-input title-input"
                  value={report.title}
                  onChange={(e) => updateReport("title", e.target.value)}
                />

                <label className="field-label" htmlFor="report-summary">Summary</label>
                <textarea
                  id="report-summary"
                  className="report-textarea"
                  rows={3}
                  value={report.summary}
                  onChange={(e) => updateReport("summary", e.target.value)}
                />

                <div className="two-fields">
                  <div>
                    <label className="field-label" htmlFor="severity">Suggested severity</label>
                    <select
                      id="severity"
                      value={report.severity}
                      onChange={(e) => updateReport("severity", e.target.value)}
                    >
                      <option>Low</option>
                      <option>Medium</option>
                      <option>High</option>
                      <option>Critical</option>
                    </select>
                  </div>

                  <div>
                    <label className="field-label" htmlFor="category">Category</label>
                    <select
                      id="category"
                      value={report.category}
                      onChange={(e) => updateReport("category", e.target.value)}
                    >
                      <option>Functional</option>
                      <option>UI / UX</option>
                      <option>Performance</option>
                      <option>Security</option>
                      <option>Compatibility</option>
                    </select>
                  </div>
                </div>

                <label className="field-label" htmlFor="steps">Steps to reproduce</label>
                <textarea
                  id="steps"
                  className="report-textarea"
                  rows={3}
                  value={report.steps}
                  onChange={(e) => updateReport("steps", e.target.value)}
                />

                <label className="field-label" htmlFor="expected">Expected result</label>
                <textarea
                  id="expected"
                  className="report-textarea"
                  rows={2}
                  value={report.expected}
                  onChange={(e) => updateReport("expected", e.target.value)}
                />

                <label className="field-label" htmlFor="actual">Actual result</label>
                <textarea
                  id="actual"
                  className="report-textarea"
                  rows={2}
                  value={report.actual}
                  onChange={(e) => updateReport("actual", e.target.value)}
                />

                <label className="field-label" htmlFor="environment">Environment</label>
                <input
                  id="environment"
                  className="report-input"
                  value={report.environment}
                  onChange={(e) => updateReport("environment", e.target.value)}
                />

                <div className="bug-dna-card">
                  <div className="subheading">
                    <span><Fingerprint size={16} /> Bug DNA</span>
                    <span className="classification-note">Unique fingerprint</span>
                  </div>
                  <strong className="dna-value">{bugDNA || currentDNA}</strong>
                  <p>
                    A repeatable fingerprint based on the bug description,
                    category and captured technical evidence.
                  </p>
                </div>

                <div className="duplicate-card">
                  <div className="subheading">
                    <span><Search size={16} /> Duplicate Bug Detection</span>
                    {checkingDuplicates && <LoaderCircle className="spin" size={15} />}
                  </div>

                  {!duplicateChecked && !checkingDuplicates && (
                    <p>Duplicate checking has not completed for the current report.</p>
                  )}

                  {checkingDuplicates && (
                    <p>Checking previously stored bug reports...</p>
                  )}

                  {duplicateChecked && duplicates.length === 0 && (
                    <p className="duplicate-clear">
                      <CheckCircle2 size={16} />
                      No similar bugs were returned by the duplicate checker.
                    </p>
                  )}

                  {duplicates.length > 0 && (
                    <div className="duplicate-warning">
                      <AlertTriangle size={17} />
                      <div>
                        <strong>{duplicates.length} possible duplicate(s) found</strong>
                        {duplicates.map((item, index) => (
                          <p key={item.id || index}>
                            {item.title || "Previously reported bug"}
                            {item.similarity != null
                              ? ` · ${item.similarity}% similar`
                              : ""}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="timeline-card">
                  <button
                    className="json-toggle"
                    onClick={() => setShowTimeline((value) => !value)}
                  >
                    <Clock size={16} />
                    Evidence Timeline ({sortedTimeline.length})
                    <ChevronDown size={15} />
                  </button>

                  {showTimeline && (
                    <div className="evidence-timeline">
                      {sortedTimeline.length === 0 ? (
                        <p>No timeline events recorded yet.</p>
                      ) : (
                        sortedTimeline.map((event) => (
                          <div className="timeline-event" key={event.id}>
                            <span className={`timeline-dot ${event.type}`} />
                            <div>
                              <strong>{event.title}</strong>
                              {event.detail && <p>{event.detail}</p>}
                              <time>
                                {new Date(event.timestamp).toLocaleTimeString()}
                              </time>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                <div className="classification-box">
                  <div className="subheading">
                    <span>Evidence classification</span>
                    <span className="classification-note">Source transparency</span>
                  </div>

                  <div className="classification-row">
                    <span className="class-dot observed" />
                    <div>
                      <strong>Observed</strong>
                      <small>Successfully uploaded files and captured browser events.</small>
                    </div>
                    <span className="class-count">{observedCount}</span>
                  </div>

                  <div className="classification-row">
                    <span className="class-dot stated" />
                    <div>
                      <strong>User-Stated</strong>
                      <small>Written description and voice transcription.</small>
                    </div>
                    <span className="class-count">
                      {effectiveDescription ? "1+" : "0"}
                    </span>
                  </div>

                  <div className="classification-row">
                    <span className="class-dot inferred" />
                    <div>
                      <strong>AI-Inferred / Draft suggestion</strong>
                      <small>Generated structure and suggested severity; verify them.</small>
                    </div>
                    <span className="class-count">Draft</span>
                  </div>
                </div>

                <div className="report-summary-box">
                  <strong>Evidence notes</strong>
                  <p>{report.evidenceSummary}</p>
                  <p>{report.logSummary}</p>
                </div>

                <button
                  className="json-toggle"
                  onClick={() => setShowRawJson((value) => !value)}
                >
                  <Code2 size={15} />
                  {showRawJson ? "Hide" : "View"} structured BugStory JSON
                  <ChevronDown size={15} />
                </button>

                {showRawJson && (
                  <pre className="json-preview">
                    {JSON.stringify(reportJson, null, 2)}
                  </pre>
                )}

                <div className="report-actions">
                  <button className="secondary-button" onClick={copyReport}>
                    <Clipboard size={16} /> Copy JSON
                  </button>
                  <button className="secondary-button" onClick={downloadJson}>
                    <Download size={16} /> Download
                  </button>
                </div>

                <button
                  className={`primary-button approve-button ${approved ? "approved" : ""}`}
                  onClick={approveReport}
                  disabled={busy || checkingDuplicates || approved}
                >
                  {approved ? (
                    <><CheckCircle2 size={18} /> Approved and saved</>
                  ) : busy || checkingDuplicates ? (
                    <><LoaderCircle className="spin" size={18} /> Checking and saving...</>
                  ) : (
                    <><ShieldCheck size={18} /> Approve report</>
                  )}
                </button>

                <div className="github-note">
                  <GitBranch size={16} />
                  <span>
                    GitHub issue creation will be connected after secure
                    backend integration.
                  </span>
                </div>
              </div>
            )}
          </section>
        </div>

        <section className="workflow-strip">
          <div>
            <span className="workflow-number">01</span>
            <strong>Capture</strong>
            <small>Screen, voice & logs</small>
          </div>
          <ArrowRight size={17} />
          <div>
            <span className="workflow-number">02</span>
            <strong>Understand</strong>
            <small>AI + Bug DNA</small>
          </div>
          <ArrowRight size={17} />
          <div>
            <span className="workflow-number">03</span>
            <strong>Compare</strong>
            <small>Find duplicates</small>
          </div>
          <ArrowRight size={17} />
          <div>
            <span className="workflow-number">04</span>
            <strong>Review</strong>
            <small>Human approval</small>
          </div>
        </section>

        <footer>
          <span>BugLess AI</span>
          <span>Show the bug. Speak the story. File with confidence.</span>
          <span>Evidence-first reporting workspace</span>
        </footer>
      </main>
    </div>
  );
}
