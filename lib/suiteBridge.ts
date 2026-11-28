export interface SuiteSignalContext {
  signalId: string;
  action: string;
  confidence: number | null;
  combined: number | null;
  style: string;
  period: string;
}

export interface SuiteUserContext {
  name: string;
  avatar: string;
}

export interface SuiteContext {
  from: string;
  theme: string;
  signal: SuiteSignalContext | null;
  user: SuiteUserContext | null;
}

const SUITE_USER_STORAGE_KEY = "cdd_suite_user";

export function getStoredSuiteUser(): SuiteUserContext | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SUITE_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SuiteUserContext;
    return parsed && parsed.name ? parsed : null;
  } catch {
    return null;
  }
}

export function clearStoredSuiteUser(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(SUITE_USER_STORAGE_KEY);
  } catch {}
}

export function readSuiteContextFromParams(params: URLSearchParams): SuiteContext {
  const confRaw = params.get("sig_conf");
  const scoreRaw = params.get("sig_score");
  const hasSignal = Boolean(
    params.get("signal_id") ||
      params.get("sig_action") ||
      confRaw !== null ||
      scoreRaw !== null,
  );
  const uName = params.get("u_name") ?? "";
  const uAvatar = params.get("u_avatar") ?? "";
  let user: SuiteUserContext | null = uName ? { name: uName, avatar: uAvatar } : null;

  if (typeof window !== "undefined") {
    if (user) {
      try {
        window.sessionStorage.setItem(SUITE_USER_STORAGE_KEY, JSON.stringify(user));
      } catch {}
    } else {
      user = getStoredSuiteUser();
    }
  }

  return {
    from: params.get("from") ?? "",
    theme: params.get("theme") ?? "",
    signal: hasSignal
      ? {
          signalId: params.get("signal_id") ?? "",
          action: params.get("sig_action") ?? "",
          confidence: confRaw !== null ? Number(confRaw) : null,
          combined: scoreRaw !== null ? Number(scoreRaw) : null,
          style: params.get("sig_style") ?? "",
          period: params.get("sig_period") ?? "",
        }
      : null,
    user,
  };
}

export function buildSignnithFeedbackUrl(payload: {
  ticker: string;
  theme?: string;
  signalId?: string;
  feedbackScore: number;
  feedbackSummary: string;
}): string {
  const qs = new URLSearchParams();
  if (payload.ticker) qs.set("ticker", payload.ticker.toUpperCase());
  if (payload.theme) qs.set("theme", payload.theme);
  qs.set("from", "chartdeepdive");
  if (payload.signalId) qs.set("signal_id", payload.signalId);
  qs.set("fb_score", String(payload.feedbackScore));
  qs.set("fb_summary", payload.feedbackSummary);
  return `https://drbrookskim.github.io/signnith/?${qs.toString()}`;
}
