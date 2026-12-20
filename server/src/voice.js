
import { GoogleGenAI } from "@google/genai";
import fs from "fs/promises";
import path from "path";

export async function transcribeVoice(filename) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is missing from server/.env");
  }

  const safeName = path.basename(filename);
  const filePath = path.resolve("uploads/evidence", safeName);

  const audioBuffer = await fs.readFile(filePath);

  const extension = path.extname(safeName).toLowerCase();

  const mimeTypes = {
    ".webm": "audio/webm",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".mp4": "audio/mp4",
    ".m4a": "audio/mp4"
  };

  const mimeType = mimeTypes[extension];

  if (!mimeType) {
    throw new Error("Unsupported audio format.");
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY
  });

  const response = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
    contents: [{
      role: "user",
      parts: [
        {
          text: "Transcribe the spoken audio accurately. Return only the spoken words. Do not summarize or add explanations."
        },
        {
          inlineData: {
            mimeType,
            data: audioBuffer.toString("base64")
          }
        }
      ]
    }]
  });

  return response.text?.trim() || "";
}
