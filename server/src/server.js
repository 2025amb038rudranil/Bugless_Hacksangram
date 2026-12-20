
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";

import { upload } from "./upload.js";
import { analyzeBug } from "./ai.js";
import { transcribeVoice } from "./voice.js";

import {
  getBugDNA,
  checkDuplicates,
  saveBug
} from "./bugStore.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors({
  origin: "http://localhost:5173"
}));

app.use(express.json({ limit: "2mb" }));

// Backend health check
app.get("/", (req, res) => {
  res.json({
    message: "BugLess AI Backend is running!"
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    status: "healthy",
    service: "BugLess AI API"
  });
});

// Upload screenshots, videos, audio and logs
app.post(
  "/api/evidence/upload",
  upload.array("evidence", 5),
  (req, res) => {
    const files = (req.files || []).map(file => ({
      id: path.basename(
        file.filename,
        path.extname(file.filename)
      ),
      originalName: file.originalname,
      filename: file.filename,
      size: file.size,
      type: file.mimetype
    }));

    res.status(201).json({
      success: true,
      message: "Evidence uploaded successfully.",
      count: files.length,
      files
    });
  }
);

// Generate AI bug report
app.post("/api/analyze", async (req, res) => {
  try {
    const {
      description = "",
      filenames = [],
      logs = []
    } = req.body;

    if (
      typeof description !== "string" ||
      !Array.isArray(filenames) ||
      !Array.isArray(logs)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid analysis request."
      });
    }

    if (
      !description.trim() &&
      filenames.length === 0 &&
      logs.length === 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide a description, evidence, or browser logs."
      });
    }

    if (filenames.length > 5) {
      return res.status(400).json({
        success: false,
        message: "Maximum 5 evidence files per analysis."
      });
    }

    const report = await analyzeBug({
      description,
      filenames,
      logs
    });

    const dna = await getBugDNA(report);

    res.json({
      success: true,
      report,
      dna
    });

  } catch (error) {
    console.error("AI analysis error:", error);

    res.status(500).json({
      success: false,
      message: error.message || "AI analysis failed."
    });
  }
});

// Voice-to-text transcription using Gemini
app.post("/api/voice/transcribe", async (req, res) => {
  try {
    const { filename } = req.body;

    if (!filename || typeof filename !== "string") {
      return res.status(400).json({
        success: false,
        message: "Audio filename is required."
      });
    }

    const transcript = await transcribeVoice(filename);

    res.json({
      success: true,
      transcript
    });

  } catch (error) {
    console.error("Voice transcription error:", error);

    res.status(500).json({
      success: false,
      message: error.message || "Voice transcription failed."
    });
  }
});

// Check whether a generated bug already exists
app.post("/api/bugs/check-duplicate", async (req, res) => {
  try {
    const report = req.body;

    if (!report || typeof report !== "object" || Array.isArray(report)) {
      return res.status(400).json({
        success: false,
        message: "A valid bug report is required."
      });
    }

    const result = await checkDuplicates(report);

    res.json({
      success: true,
      dna: result.dna,
      duplicates: result.duplicates
    });

  } catch (error) {
    console.error("Duplicate detection error:", error);

    res.status(500).json({
      success: false,
      message: "Could not check duplicate bugs."
    });
  }
});

// Save a report after human approval
app.post("/api/bugs/save", async (req, res) => {
  try {
    const report = req.body;

    if (!report || typeof report !== "object" || Array.isArray(report)) {
      return res.status(400).json({
        success: false,
        message: "A valid bug report is required."
      });
    }

    if (
      typeof report.title !== "string" ||
      !report.title.trim() ||
      typeof report.summary !== "string" ||
      !report.summary.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Bug title and summary are required."
      });
    }

    const bug = await saveBug(report);

    res.status(201).json({
      success: true,
      message: "Approved bug report saved.",
      bug
    });

  } catch (error) {
    console.error("Bug save error:", error);

    res.status(500).json({
      success: false,
      message: "Could not save bug report."
    });
  }
});

// List saved bugs
app.get("/api/bugs", async (req, res) => {
  try {
    const { default: fs } = await import("fs/promises");
    const dataFile = path.resolve("data/bugs.json");

    let bugs = [];

    try {
      bugs = JSON.parse(
        await fs.readFile(dataFile, "utf8")
      );
    } catch {
      bugs = [];
    }

    res.json({
      success: true,
      count: bugs.length,
      bugs
    });

  } catch (error) {
    console.error("Bug listing error:", error);

    res.status(500).json({
      success: false,
      message: "Could not load saved bugs."
    });
  }
});

// Handle upload and API errors
app.use((err, req, res, next) => {
  console.error("Backend error:", err.message);

  res.status(400).json({
    success: false,
    message: err.message || "Something went wrong."
  });
});

app.listen(PORT, () => {
  console.log(
    `BugLess AI backend running at http://localhost:${PORT}`
  );
});
