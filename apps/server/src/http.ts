import * as v from "valibot";

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status });
export const fail = (error: string, status: number) => json({ error }, status);

/** A failure with an HTTP status, turned into a JSON error response. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function body<T>(
  req: Request,
  schema: v.GenericSchema<unknown, T>,
): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Expected a JSON body.");
  }
  const result = v.safeParse(schema, raw);
  if (!result.success)
    throw new HttpError(400, result.issues[0]?.message ?? "Invalid request.");
  return result.output;
}
