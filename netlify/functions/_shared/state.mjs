import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";

const STORE_NAME = process.env.NETLIFY_BLOBS_STORE || "bp-to-teaser-web";
const UPDATES_KEY = "skill-updates.json";
const JOBS_KEY = "jobs.json";

function store() {
  return getStore(STORE_NAME);
}

async function readJson(key, fallback) {
  const value = await store().get(key, { type: "json" });
  return value ?? fallback;
}

async function writeJson(key, value) {
  await store().setJSON(key, value);
}

export async function getSkillUpdates() {
  try {
    const updates = await readJson(UPDATES_KEY, []);
    return Array.isArray(updates) ? updates : [];
  } catch {
    return [];
  }
}

export async function appendSkillUpdate(message) {
  const cleanMessage = String(message || "").trim();
  if (!cleanMessage) throw new Error("消息不能为空");

  const updates = await getSkillUpdates();
  const entry = {
    id: crypto.randomBytes(8).toString("hex"),
    at: new Date().toISOString(),
    message: cleanMessage,
  };
  await writeJson(UPDATES_KEY, [...updates, entry].slice(-200));
  return entry;
}

export function skillUpdatesToMarkdown(updates) {
  if (!updates.length) return "暂无记录";
  return updates
    .map((entry) => [`## ${entry.at}`, "", entry.message].join("\n"))
    .join("\n\n");
}

export async function getJobs() {
  try {
    const jobs = await readJson(JOBS_KEY, []);
    return Array.isArray(jobs) ? jobs : [];
  } catch {
    return [];
  }
}

export async function appendJob(job) {
  const jobs = await getJobs();
  await writeJson(JOBS_KEY, [job, ...jobs].slice(0, 50));
}

