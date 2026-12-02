// Errors from our own API routes, read into one shape the screens can show.
// Codes and bodies are the ones in the API's OpenAPI spec (apps/api/src/auth).

const knownCodes = [
  "invalid_request",
  "invalid_credentials",
  "email_taken",
  "rate_limited",
  "forbidden_origin",
  "unauthenticated",
  "demo_unavailable",
] as const;

export type ApiErrorCode = (typeof knownCodes)[number] | "unexpected";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    // The invalid fields of a 400 invalid_request.
    readonly fields: readonly string[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function isKnownCode(value: unknown): value is (typeof knownCodes)[number] {
  return knownCodes.some((code) => code === value);
}

function waitText(retryAfter: string | null): string {
  const seconds = Number(retryAfter);
  if (!Number.isInteger(seconds) || seconds <= 0) return "in a while";
  return seconds === 1 ? "in 1 second" : `in ${String(seconds)} seconds`;
}

function message(code: ApiErrorCode, status: number, retryAfter: string | null): string {
  switch (code) {
    case "invalid_request":
      return "Check the highlighted fields.";
    case "invalid_credentials":
      return "Email or password is wrong.";
    case "email_taken":
      return "An account with this email already exists.";
    case "rate_limited":
      return `Too many attempts. Try again ${waitText(retryAfter)}.`;
    case "forbidden_origin":
      return "The API does not accept requests from this address.";
    case "unauthenticated":
      return "You are signed out.";
    case "demo_unavailable":
      return "The demo is not available right now. Try again shortly.";
    case "unexpected":
      return status >= 500
        ? `The API is not responding (HTTP ${String(status)}). Try again shortly.`
        : `Unexpected response from the API (HTTP ${String(status)}).`;
  }
}

// Reads a response that was not ok. A body that is not one of our error
// bodies, such as the rewrite's error page while the API is down, is
// "unexpected".
export async function readApiError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const status =
    typeof body === "object" && body !== null && "status" in body ? body.status : undefined;
  const code: ApiErrorCode = isKnownCode(status) ? status : "unexpected";
  const fields =
    code === "invalid_request" &&
    typeof body === "object" &&
    body !== null &&
    "fields" in body &&
    Array.isArray(body.fields)
      ? body.fields.filter((field): field is string => typeof field === "string")
      : [];
  return new ApiError(
    response.status,
    code,
    message(code, response.status, response.headers.get("Retry-After")),
    fields,
  );
}

// fetch to the web origin's /api rewrite. A network failure (the web server
// itself is gone) becomes an ApiError too, so screens handle one error type.
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`/api${path}`, { cache: "no-store", ...init });
  } catch {
    throw new ApiError(0, "unexpected", "Cannot reach the server. Check your connection.");
  }
}

export function postJson(path: string, body: unknown): Promise<Response> {
  return apiFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
