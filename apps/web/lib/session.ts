import { useQuery } from "@tanstack/react-query";
import { ApiError, apiFetch, postJson, readApiError } from "./api";

// The API's Me schema: public fields only, no ids (invariant 8).
export interface Me {
  user: { name: string; email: string };
  organisation: { name: string };
}

export interface SignInInput {
  email: string;
  password: string;
}

export interface SignUpInput extends SignInInput {
  name: string;
  organisationName: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isMe(body: unknown): body is Me {
  if (!isObject(body) || !isObject(body["user"]) || !isObject(body["organisation"])) return false;
  return (
    typeof body["user"]["name"] === "string" &&
    typeof body["user"]["email"] === "string" &&
    typeof body["organisation"]["name"] === "string"
  );
}

async function readMe(response: Response): Promise<Me> {
  if (!response.ok) throw await readApiError(response);
  const body: unknown = await response.json().catch(() => null);
  if (!isMe(body))
    throw new ApiError(response.status, "unexpected", "Unexpected response from the API.");
  return body;
}

export const meQueryKey = ["me"] as const;

// null means signed out. That is an answer, not an error: only a failure to
// ask (API down, unexpected body) is an error.
async function fetchMe(): Promise<Me | null> {
  const response = await apiFetch("/me");
  if (response.status === 401) return null;
  return readMe(response);
}

export function useMe() {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: fetchMe,
    retry: 1,
    // The header and sidebar mount their own observers after AuthGate does.
    // Refetching on their mount would put an unanswered query back to pending.
    retryOnMount: false,
    // While the API cannot be asked, keep asking, so the app recovers by itself.
    // A refetch with no data resets status to pending, so data decides too.
    refetchInterval: (query) =>
      query.state.status === "error" || query.state.data === undefined ? 5000 : false,
  });
}

export async function signIn(input: SignInInput): Promise<Me> {
  return readMe(await postJson("/auth/sign-in", input));
}

// The shared demo dispatcher. No body: the API holds the demo password.
export async function signInDemo(): Promise<Me> {
  return readMe(await apiFetch("/auth/demo", { method: "POST" }));
}

export async function signUp(input: SignUpInput): Promise<Me> {
  return readMe(await postJson("/auth/sign-up", input));
}

export async function signOut(): Promise<void> {
  const response = await apiFetch("/auth/sign-out", { method: "POST" });
  if (!response.ok) throw await readApiError(response);
}

const base = "http://relay.invalid";
const authPaths = ["/sign-in", "/sign-up"];

// Where to go after signing in. Only a path on this site: anything the URL
// parser would read as another origin (//host, /\host, a scheme, tabs or
// newlines that browsers strip) falls back to "/". router.replace must never
// get an unchecked URL (Next.js useRouter docs).
export function safeNext(value: string | null): string {
  if (value?.startsWith("/") !== true) return "/";
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return "/";
  }
  if (url.origin !== base) return "/";
  // The auth pages send signed-in users on to next, so next to one would loop.
  if (authPaths.includes(url.pathname)) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
