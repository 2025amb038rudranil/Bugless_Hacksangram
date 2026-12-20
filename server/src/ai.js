
import { GoogleGenAI } from "@google/genai";
import fs from "fs/promises";
import path from "path";

const imageTypes = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

// Wait before retrying a temporary API failure.
function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Convert Gemini's response into a JavaScript object.
function parseAIResponse(text) {
  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }

  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    throw new Error("Gemini returned invalid JSON. Please try again.");
  }
}

// Call Gemini with retries and an optional fallback model.
async function generateWithRetry(ai, parts) {
  const primaryModel =
    process.env.GEMINI_MODEL || "gemini-3.8-flash";

  const fallbackModel =
    process.env.GEMINI_FALLBACK_MODEL || "";

  const models = [...new Set(
    [primaryModel, fallbackModel].filter(Boolean)
  )];

  let lastError;

  for (const model of models) {
    console.log(`\nUsing Gemini model: ${model}`);

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        console.log(`Gemini attempt ${attempt + 1}/3`);

        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts
            }
          ],
          config: {
            responseMimeType: "application/json"
          }
        });

        return parseAIResponse(response.text);
      } catch (error) {
        lastError = error;

        const errorText = [
          error?.status,
          error?.code,
          error?.message,
          error
        ].join(" ");

        const retryable =
          /503|UNAVAILABLE|429|RESOURCE_EXHAUSTED|500|502|504|INTERNAL|DEADLINE_EXCEEDED/i.test(
            errorText
          );

        console.error(
          `Gemini error with ${model}:`,
          error?.message || error
        );

        if (!retryable) {
          throw error;
        }

        if (attempt < 2) {
          const delay = 2000 * (2 ** attempt);

          console.log(
            `Temporary Gemini failure. Retrying in ${delay / 1000} seconds...`
          );

          await wait(delay);
        }
      }
    }

    console.log(`Model ${model} failed. Checking fallback model...`);
  }

  throw new Error(
    `All configured Gemini models failed. Last error: ${
      lastError?.message || "Unknown API error"
    }`
  );
}

// Main BugLess AI analysis function.
export async function analyzeBug({
  description = "",
  filenames = [],
  logs = []
}) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      "GEMINI_API_KEY is missing from server/.env"
    );
  }

  if (!Array.isArray(filenames) || !Array.isArray(logs)) {
    throw new Error("Invalid evidence or browser logs.");
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY
  });

  const parts = [];

  const screenshotNames = [];
  let screenshotCount = 0;

  // Prepare screenshots for Gemini.
  for (const filename of filenames) {
    const safeName = path.basename(filename);
    const extension = path.extname(safeName).toLowerCase();
    const mimeType = imageTypes[extension];

    // Only image files are sent to Gemini vision.
    if (!mimeType) {
      console.log(`Skipping unsupported AI image: ${safeName}`);
      continue;
    }

    const filePath = path.resolve(
      "uploads",
      "evidence",
      safeName
    );

    try {
      const buffer = await fs.readFile(filePath);

      parts.push({
        inlineData: {
          mimeType,
          data: buffer.toString("base64")
        }
      });

      screenshotNames.push(safeName);
      screenshotCount++;
    } catch (error) {
      console.error(
        `Could not read evidence file ${safeName}:`,
        error.message
      );
    }
  }

  // Prepare evidence inventory so Gemini knows exactly
  // which inputs were supplied.
  const evidenceInventory = {
    reporterDescriptionProvided: Boolean(description.trim()),
    reporterDescription: description || null,
    screenshotCount,
    screenshotFilenames: screenshotNames,
    browserEventCount: logs.length,
    browserEvents: logs
  };

  const prompt = `
You are BugLess AI, an evidence-first software bug reporting assistant.

Your job is to create an accurate, useful software bug report.

IMPORTANT EVIDENCE RULES:

1. The evidence inventory below is the authoritative record of
   which inputs were supplied.

2. Never claim that a description was missing if
   reporterDescriptionProvided is true.

3. Never claim that screenshots were missing if screenshotCount
   is greater than zero.

4. Never claim that browser events were missing if
   browserEventCount is greater than zero.

5. Inspect the attached screenshots carefully.
   Describe only what is actually visible.

6. Do not invent browser errors, network failures,
   reproduction steps, or user actions.

7. Separate evidence into these categories:

   Observed:
   Directly visible in supplied screenshots or directly
   present in captured browser events.

   User-Stated:
   Information explicitly provided by the reporter.

   AI-Inferred:
   A possible explanation or recommendation generated by AI.
   Never present an inference as a confirmed fact.

8. A screenshot being attached does not prove that an action
   occurred or that a backend operation failed.

9. Severity is only an AI suggestion. Do not present it
   as confirmed.

10. If information is missing, clearly say "Not provided".
    Do not fill missing information with guesses.

11. Keep the report concise and understandable.

12. Return only valid JSON. Do not include Markdown fences
    or explanations outside the JSON.

EVIDENCE INVENTORY:

${JSON.stringify(evidenceInventory, null, 2)}

Create a report using this exact JSON structure:

{
  "title": "Short descriptive bug title",
  "summary": "Clear explanation of the reported issue",
  "steps": [
    "Step 1",
    "Step 2"
  ],
  "expected": "Expected behaviour or Not provided",
  "actual": "Actual behaviour based on available evidence",
  "environment": "Known browser, operating system or device details",
  "severity": "Critical, High, Medium, or Low",
  "category": "Functional, UI / UX, Performance, or Compatibility",
  "evidenceSummary": "What the supplied screenshots actually show",
  "logSummary": "What the supplied browser events actually contain",
  "evidenceClassification": [
    {
      "claim": "A specific factual claim",
      "source": "Observed, User-Stated, or AI-Inferred",
      "confidence": "High, Medium, or Low"
    }
  ]
}
`;

  // Put the instructions before the screenshot data.
  parts.unshift({
    text: prompt
  });

  // Ask Gemini to analyse the evidence.
  const result = await generateWithRetry(ai, parts);

  // Normalize the response so the frontend can use
  // consistent property names.
  const report = {
    title: result.title || "Bug report",
    summary: result.summary || "No summary provided.",

    steps: Array.isArray(result.steps)
      ? result.steps
      : Array.isArray(result.reproduction_steps)
        ? result.reproduction_steps
        : result.steps || result.reproduction_steps || "Not provided",

    expected:
      result.expected ||
      result.expected_result ||
      "Not provided",

    actual:
      result.actual ||
      result.actual_result ||
      "Not provided",

    environment:
      result.environment || "Not provided",

    severity:
      result.severity ||
      result.suggested_severity ||
      "Medium",

    category:
      result.category || "Functional",

    evidenceSummary:
      result.evidenceSummary ||
      result.evidence_summary ||
      `${screenshotCount} screenshot(s) supplied.`,

    logSummary:
      result.logSummary ||
      result.log_summary ||
      `${logs.length} browser event(s) supplied.`,

    evidenceClassification: Array.isArray(
      result.evidenceClassification
    )
      ? result.evidenceClassification
      : Array.isArray(result.evidence_classification)
        ? result.evidence_classification
        : []
  };

  // Ensure the reporter's description is represented
  // as User-Stated evidence.
  if (description.trim()) {
    const alreadyIncluded = report.evidenceClassification.some(
      (item) =>
        item.source === "User-Stated" &&
        item.claim?.includes(description.trim().slice(0, 40))
    );

    if (!alreadyIncluded) {
      report.evidenceClassification.unshift({
        claim: description.trim(),
        source: "User-Stated",
        confidence: "High"
      });
    }
  }

  // Ensure screenshot inventory is not contradicted
  // by a generic AI-generated missing-evidence message.
  if (screenshotCount > 0) {
    report.evidenceSummary =
      `${screenshotCount} screenshot(s) successfully supplied to the AI: ` +
      screenshotNames.join(", ") +
      ". See the attached image(s) for visual details.";
  }

  // Ensure browser event inventory is accurately represented.
  if (logs.length > 0) {
    report.logSummary =
      `${logs.length} browser event(s) supplied for analysis. ` +
      JSON.stringify(logs);
  } else {
    report.logSummary = "No browser events were supplied.";
  }

  return report;
}
