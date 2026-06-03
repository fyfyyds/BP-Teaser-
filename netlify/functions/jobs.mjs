import { errorResponse, json, methodNotAllowed } from "./_shared/http.mjs";
import { getJobs } from "./_shared/state.mjs";

export default async function handler(request) {
  if (request.method !== "GET") return methodNotAllowed();

  try {
    return json({ jobs: await getJobs() });
  } catch (error) {
    return errorResponse(error);
  }
}

export const config = {
  path: "/api/jobs",
};

