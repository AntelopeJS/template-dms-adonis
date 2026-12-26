import { z } from "zod";

/** What the Antelope host reads, under the names `start/env.ts` gives the AdonisJS one. */
const Environment = z.object({
  DMS_API_PORT: z.coerce.number(),
  DMS_API_BASE_URL: z.string().min(1),
  DMS_CLIENT_BASE_URL: z.string().min(1),
  DMS_JWT_SECRET: z.string().min(1),
  DMS_HTML_RENDER_SECRET: z.string().min(1),
  DMS_BOOTSTRAP_SECRET: z.string().min(1),
  MONGODB_URL: z.string().min(1),
  MONGODB_DATABASE: z.string().min(1),
});

export const readEnvironment = () => Environment.parse(process.env);
