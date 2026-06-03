import { errorResponse, json, methodNotAllowed } from "./_shared/http.mjs";
import { buildTeaserFromUploads } from "./_shared/generator.mjs";
import { appendJob, getSkillUpdates, skillUpdatesToMarkdown } from "./_shared/state.mjs";

export default async function handler(request) {
  if (request.method !== "POST") return methodNotAllowed();

  try {
    const form = await request.formData();
    const mode = form.get("mode") === "detailed" ? "detailed" : "brief";
    const messages = parseMessages(form.get("messages"));
    const bpFiles = form.getAll("bpFiles").filter(isFileLike).slice(0, 10);
    const templateFile = form.getAll("templateFile").find(isFileLike) || null;

    if (!bpFiles.length) {
      return json({ error: "请至少上传 1 个 BP 资料文件" }, 400);
    }

    const skillUpdates = await getSkillUpdates();
    const payload = await buildTeaserFromUploads({
      mode,
      bpFiles,
      templateFile,
      messages,
      skillUpdatesMarkdown: skillUpdatesToMarkdown(skillUpdates),
    });

    await appendJob({
      jobId: payload.jobId,
      mode: payload.mode,
      modeLabel: payload.modeLabel,
      createdAt: payload.createdAt,
      outputName: payload.results[0]?.name || "",
    });

    return json(payload);
  } catch (error) {
    return errorResponse(error);
  }
}

function parseMessages(value) {
  if (!value) return [];
  try {
    const messages = JSON.parse(String(value));
    return Array.isArray(messages) ? messages : [];
  } catch {
    return [];
  }
}

function isFileLike(value) {
  return value && typeof value.arrayBuffer === "function" && typeof value.name === "string" && value.size > 0;
}

export const config = {
  path: "/api/generate",
};

