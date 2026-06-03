import { errorResponse, json, methodNotAllowed, readJsonRequest } from "./_shared/http.mjs";
import { appendSkillUpdate } from "./_shared/state.mjs";

export default async function handler(request) {
  if (request.method !== "POST") return methodNotAllowed();

  try {
    const payload = await readJsonRequest(request);
    const entry = await appendSkillUpdate(payload.message);
    return json({
      updatedAt: entry.at,
      reply: `已记录：${entry.message}\n该补充已保存到 Netlify Blobs，并会在下一次生成任务中带入。`,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export const config = {
  path: "/api/chat",
};

