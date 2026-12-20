
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";

const dataDirectory = path.resolve("data");
const dataFile = path.join(dataDirectory, "bugs.json");

async function ensureStore() {
  await fs.mkdir(dataDirectory, { recursive: true });

  try {
    await fs.access(dataFile);
  } catch {
    await fs.writeFile(dataFile, "[]", "utf8");
  }
}

async function readBugs() {
  await ensureStore();

  try {
    const content = await fs.readFile(dataFile, "utf8");
    const bugs = JSON.parse(content);
    return Array.isArray(bugs) ? bugs : [];
  } catch {
    return [];
  }
}

async function writeBugs(bugs) {
  await ensureStore();
  await fs.writeFile(dataFile, JSON.stringify(bugs, null, 2), "utf8");
}

function normalize(value = "") {
  return String(value)
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\b(the|a|an|is|are|was|were|when|then|and|or|to|of|in|on|for|with)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function createFingerprint(report) {
  const source = [
    report.title,
    report.summary,
    report.actual,
    report.category
  ].map(normalize).join("|");

  return crypto
    .createHash("sha256")
    .update(source)
    .digest("hex")
    .slice(0, 16)
    .toUpperCase();
}

function getWords(value = "") {
  return new Set(normalize(value).split(" ").filter(word => word.length > 2));
}

function calculateSimilarity(first, second) {
  const a = getWords(first);
  const b = getWords(second);

  if (!a.size || !b.size) return 0;

  const intersection = [...a].filter(word => b.has(word)).length;
  const union = new Set([...a, ...b]).size;

  return Math.round((intersection / union) * 100);
}

export async function getBugDNA(report) {
  return createFingerprint(report);
}

export async function checkDuplicates(report) {
  const bugs = await readBugs();

  const currentDNA = createFingerprint(report);

  const duplicates = bugs.map(bug => {
    const similarity = calculateSimilarity(
      `${report.title} ${report.summary} ${report.actual}`,
      `${bug.title} ${bug.summary} ${bug.actual}`
    );

    const exactMatch = bug.dna === currentDNA;

    return {
      id: bug.id,
      title: bug.title,
      dna: bug.dna,
      similarity: exactMatch ? 100 : similarity,
      reason: exactMatch
        ? "Matching Bug DNA fingerprint"
        : "Similar bug description and behaviour"
    };
  })
  .filter(bug => bug.similarity >= 45)
  .sort((a, b) => b.similarity - a.similarity)
  .slice(0, 5);

  return {
    dna: currentDNA,
    duplicates
  };
}

export async function saveBug(report) {
  const bugs = await readBugs();

  const dna = createFingerprint(report);

  const bug = {
    id: crypto.randomUUID(),
    dna,
    title: report.title || "Untitled bug",
    summary: report.summary || "",
    actual: report.actual || "",
    category: report.category || "Functional",
    createdAt: new Date().toISOString()
  };

  bugs.push(bug);
  await writeBugs(bugs);

  return bug;
}
