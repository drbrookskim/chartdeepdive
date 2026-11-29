"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import dynamic from "next/dynamic";
import ThemeToggle from "@/components/ThemeToggle";
import UserChip from "@/components/UserChip";
import AuthPromptModal from "@/components/AuthPromptModal";
import LayerControls from "@/components/LayerControls";
import SignalPopover from "@/components/SignalPopover";
import SearchBox from "@/components/SearchBox";
import RefineSignnithButton from "@/components/RefineSignnithButton";
import type { LayerState } from "@/components/ChartStack";
import type { Pattern } from "@/lib/analysis/patterns";
import {
  fetchOhlcv,
  fetchAnalysis,
  ApiCallError,
  type OhlcvResponse,
  type AnalysisResult,
  type Market,
  type SearchResult,
} from "@/lib/api";
import { useRecent } from "@/lib/recent";
import { formatPrice, formatSigned } from "@/lib/format";
import { readSuiteContextFromParams, buildSignnithFeedbackUrl } from "@/lib/suiteBridge";

// lightweight-charts touches the DOM/window; load the chart client-side only.
const ChartStack = dynamic(() => import("@/components/ChartStack"), {
  ssr: false,
});

// The period selector is gone: the main chart always fetches 10 years of
// history so panning back in time never dead-ends, while ChartStack.tsx sets
// the initial *visible* viewport to the most recent 3 months.
const FETCH_PERIOD = "10y";

// Layer/pattern-section toggles survive a reload (localStorage) — a global
// preference, not per-symbol (unlike the drawn horizontal/trend lines, which
// ChartStack.tsx persists per-symbol since price levels only make sense for
// that one instrument).
const LAYERS_KEY = "cdd-layers";
const SHOW_PATTERNS_KEY = "cdd-show-patterns";
const DEFAULT_LAYERS: LayerState = {
  ma: true,
  ema: false,
  bollinger: true,
  volume: true,
  volumeProfile: false,
  rsi: true,
  macd: false,
  obv: false,
  ichimoku: false,
  elliott: false,
  inflection: false,
};

function loadLayers(): LayerState {
  if (typeof window === "undefined") return DEFAULT_LAYERS;
  try {
    const raw = localStorage.getItem(LAYERS_KEY);
    if (!raw) return DEFAULT_LAYERS;
    return { ...DEFAULT_LAYERS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_LAYERS;
  }
}

function loadShowPatterns(): boolean {
  if (typeof window === "undefined") return true;
  const v = localStorage.getItem(SHOW_PATTERNS_KEY);
  return v == null ? true : v === "1";
}

// Which patterns are checked survives a reload too, per-symbol (like the
// drawn lines — a pattern key only means something for that symbol's data).
function patternSelStorageKey(market: string, symbol: string): string {
  return `cdd-pattern-sel:${market}:${symbol}`;
}
function loadSelectedPatternKeys(market: string, symbol: string): Set<string> {
  if (typeof window === "undefined" || !symbol) return new Set();
  try {
    const raw = localStorage.getItem(patternSelStorageKey(market, symbol));
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}
function saveSelectedPatternKeys(market: string, symbol: string, keys: Set<string>) {
  if (typeof window === "undefined" || !symbol) return;
  try {
    localStorage.setItem(patternSelStorageKey(market, symbol), JSON.stringify([...keys]));
  } catch {
    /* quota/full — ignore, non-critical */
  }
}

/** Observe data-theme mutations so charts rebuild with the right palette. */
function useThemeVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const obs = new MutationObserver(() => setV((n) => n + 1));
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => obs.disconnect();
  }, []);
  return v;
}

function ChartInner() {
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const { push: pushRecent } = useRecent();
  const [showAuthPrompt, setShowAuthPrompt] = useState(false);
  const params = useSearchParams();
  const symbol = params.get("symbol") ?? "";
  const market = (params.get("market") as Market) ?? "US";
  const nameParam = params.get("name") ?? "";
  const exchange = params.get("exchange") ?? "";
  const suiteCtx = useMemo(() => readSuiteContextFromParams(params), [params]);

  const [ohlcv, setOhlcv] = useState<OhlcvResponse | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiCallError | null>(null);
  const [analysisError, setAnalysisError] = useState<ApiCallError | null>(null);

  const [layers, setLayers] = useState<LayerState>(loadLayers);
  // Mirrors the main chart's live rendered height (ChartStack reports it via
  // onMainHeightChange) so the pattern list can be capped/scrolled to match
  // instead of stretching the whole page.
  const [mainHeight, setMainHeight] = useState<number | null>(null);
  // Patterns default to hidden — the user opts in per-pattern (or "전체
  // 선택"). `selectedKeys` is reset to "none" whenever a fresh pattern list
  // arrives (new symbol/analysis), not on every render.
  const [showPatterns, setShowPatterns] = useState(loadShowPatterns);
  useEffect(() => {
    try {
      localStorage.setItem(LAYERS_KEY, JSON.stringify(layers));
    } catch {
      /* quota/full — ignore, non-critical */
    }
  }, [layers]);
  useEffect(() => {
    try {
      localStorage.setItem(SHOW_PATTERNS_KEY, showPatterns ? "1" : "0");
    } catch {
      /* quota/full — ignore, non-critical */
    }
  }, [showPatterns]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [showSignals, setShowSignals] = useState(false);
  const [sheetCollapsed, setSheetCollapsed] = useState(true);

  // Anonymous users only get the free MA-only chart — every other layer
  // (and patterns) requires signing in, prompted via toggleLayer/
  // togglePatterns below. Force those defaults off once we know for sure
  // there's no session (not just still loading).
  const isSuiteAuthed = Boolean(suiteCtx.user?.name);
  useEffect(() => {
    if (sessionStatus === "loading" || session || isSuiteAuthed) return;
    setLayers((prev) => ({
      ...prev,
      ema: false,
      bollinger: false,
      volume: false,
      volumeProfile: false,
      rsi: false,
      macd: false,
      obv: false,
      ichimoku: false,
      elliott: false,
      inflection: false,
    }));
    setShowPatterns(false);
  }, [session, sessionStatus, isSuiteAuthed]);
  const [reloadKey, setReloadKey] = useState(0);
  const [markets, setMarkets] = useState<{ KR: boolean; US: boolean }>({
    KR: true,
    US: true,
  });
  const themeVersion = useThemeVersion();

  function toggleMarket(m: Market) {
    setMarkets((prev) => {
      // Never allow both off — that would hide every result silently.
      const next = { ...prev, [m]: !prev[m] };
      if (!next.KR && !next.US) return prev;
      return next;
    });
  }

  // Persist to recent searches on first successful load.
  useEffect(() => {
    if (symbol && ohlcv) {
      pushRecent({
        symbol,
        name: ohlcv.name ?? nameParam ?? symbol,
        market,
        exchange: exchange || null,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, ohlcv]);

  // Fetch OHLCV + analysis in parallel when the target or period changes.
  useEffect(() => {
    if (!symbol) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setAnalysisError(null);
    // Without this, switching symbols left the PREVIOUS stock's ohlcv/analysis
    // sitting in state while the new fetch was in flight — the render in
    // between showed the old stock's stale chart (loading&&!ohlcv was false
    // since ohlcv was still truthy), and if that stale response then failed
    // to overwrite in time, `candles.length` could momentarily read from
    // in-between/inconsistent state and fall through to EmptyState instead
    // of the loading skeleton. Clearing both up front makes every symbol
    // change behave like a fresh mount.
    setOhlcv(null);
    setAnalysis(null);

    fetchOhlcv({ symbol, market, period: FETCH_PERIOD }, ctrl.signal)
      .then((data) => setOhlcv(data))
      .catch((e) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setOhlcv(null);
        setError(e instanceof ApiCallError ? e : new ApiCallError("SOURCE_ERROR", String(e), 0));
      })
      .finally(() => {
        // React 18 StrictMode (dev only) double-invokes this effect: the
        // first invocation's request gets aborted by its own cleanup almost
        // immediately, rejecting near-instantly with AbortError — but
        // .finally() still runs for a rejected promise regardless of *why*
        // it rejected. Without this guard, that phantom aborted request's
        // finally fired setLoading(false) while the REAL (second) request
        // was still in flight, briefly showing EmptyState (loading=false,
        // ohlcv=null) until the real one resolved. Only the request that
        // actually owns this ctrl (i.e. wasn't the one aborted) may flip it.
        if (!ctrl.signal.aborted) setLoading(false);
      });

    fetchAnalysis({ symbol, market, period: FETCH_PERIOD }, ctrl.signal)
      .then((data) => setAnalysis(data))
      .catch((e) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setAnalysis(null);
        setAnalysisError(e instanceof ApiCallError ? e : null);
      });

    return () => ctrl.abort();
  }, [symbol, market, reloadKey]);

  const patterns = useMemo<Pattern[]>(() => {
    if (!analysis) return [];
    // Most recent pattern first (by where it ends), confidence as tiebreak.
    return [...analysis.patterns.structural, ...analysis.patterns.harmonic].sort(
      (a, b) => b.range.end.localeCompare(a.range.end) || b.confidence - a.confidence,
    );
  }, [analysis]);

  const patternsWithKeys = useMemo(
    () => patterns.map((p, i) => ({ p, key: `${p.type}-${p.range.start}-${i}` })),
    [patterns],
  );

  // A fresh pattern list (new symbol/analysis) restores whatever was saved
  // for THIS symbol last time (filtered to keys that still exist in the new
  // list — stale keys from a since-changed analysis are dropped silently)
  // instead of always defaulting to "none selected". Guarded on `analysis`
  // being loaded: patternsWithKeys is `[]` for one render before the fetch
  // resolves, and without the guard that transient empty list looked
  // (post-filter) indistinguishable from "nothing to restore" — the save
  // effect below then wrote that empty set straight over the real saved
  // data before the real analysis even arrived. patternSelHydratedRef gates
  // the save effect so it can't fire until a real restore has happened for
  // the CURRENT symbol.
  const patternSelHydratedRef = useRef(false);
  useEffect(() => {
    patternSelHydratedRef.current = false;
    if (!analysis) return;
    const stored = loadSelectedPatternKeys(market, symbol);
    const valid = new Set(patternsWithKeys.map((x) => x.key));
    setSelectedKeys(new Set([...stored].filter((k) => valid.has(k))));
    patternSelHydratedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patternsWithKeys, analysis]);

  useEffect(() => {
    if (!patternSelHydratedRef.current) return;
    saveSelectedPatternKeys(market, symbol, selectedKeys);
  }, [selectedKeys, market, symbol]);

  const selectedPatterns = useMemo(
    () => (showPatterns ? patternsWithKeys.filter((x) => selectedKeys.has(x.key)) : []),
    [showPatterns, patternsWithKeys, selectedKeys],
  );

  // "신호요약" wants the highest-confidence pattern, independent of the
  // recency order the sidebar list uses.
  const topPattern = useMemo(
    () => [...patterns].sort((a, b) => b.confidence - a.confidence)[0] ?? null,
    [patterns],
  );

  // "신호요약" pill wants a buy/sell verdict at a glance, not just a neutral
  // label — sums the two indicators that already carry a directional
  // 1/-1/0 signal (일목균형표, 엘리엇 파동; patterns/변곡점 don't have one).
  // Net > 0 = buy, < 0 = sell, 0 (agree-to-disagree, or neither available) =
  // no verdict, keep the plain neutral label.
  const overallSignal = useMemo((): 1 | -1 | 0 => {
    const ichSignal = analysis?.advanced.ichimoku?.signal ?? 0;
    const ellSignal = analysis?.advanced.elliottWave?.impulse ? analysis.advanced.elliottWave.signal : 0;
    const sum = ichSignal + ellSignal;
    return sum > 0 ? 1 : sum < 0 ? -1 : 0;
  }, [analysis]);

  const summary = useMemo(() => {
    const cs = ohlcv?.candles ?? [];
    if (cs.length < 1) return null;
    const last = cs[cs.length - 1];
    const prev = cs.length > 1 ? cs[cs.length - 2] : last;
    const delta = last.close - prev.close;
    const pct = prev.close ? (delta / prev.close) * 100 : 0;
    return { close: last.close, delta, pct, up: delta >= 0 };
  }, [ohlcv]);

  function toggleLayer(key: keyof LayerState) {
    if (false && !session && key !== "ma") {
      setShowAuthPrompt(true);
      return;
    }
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }
  function togglePatterns() {
    if (false && !session) {
      setShowAuthPrompt(true);
      return;
    }
    setShowPatterns((s) => !s);
  }
  function togglePatternKey(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }
  function selectAllPatterns() {
    setSelectedKeys(new Set(patternsWithKeys.map((x) => x.key)));
  }
  function deselectAllPatterns() {
    setSelectedKeys(new Set());
  }
  function selectSearch(r: SearchResult) {
    pushRecent(r);
    const qs = new URLSearchParams({
      symbol: r.symbol,
      market: r.market,
      name: r.name ?? "",
      exchange: r.exchange ?? "",
    });
    router.push(`/chart?${qs}`);
  }

  const displayName = ohlcv?.name ?? nameParam ?? symbol;
  const currency = ohlcv?.currency ?? (market === "KR" ? "KRW" : "USD");

  return (
    <>
      <header className="appbar">
        <button className="appbar__back" onClick={() => router.push("/")}>
          <span className="appbar__back-full">Chart Deep Dive</span>
          <span className="appbar__back-short" aria-hidden="true">‹</span>
        </button>
        <div className="appbar__center">
          <SearchBox
            onSelect={selectSearch}
            placeholder="종목명 또는 티커 검색..."
            markets={markets}
            commandMode
          />
        </div>
        <div className="marketchip" role="group" aria-label="시장 필터">
          <button
            className={markets.KR ? "on" : ""}
            onClick={() => toggleMarket("KR")}
            aria-pressed={markets.KR}
          >
            KR
          </button>
          <button
            className={markets.US ? "on" : ""}
            onClick={() => toggleMarket("US")}
            aria-pressed={markets.US}
          >
            US
          </button>
        </div>
        <UserChip suiteUser={suiteCtx.user} />
        <ThemeToggle />
      </header>

      <div className="summarybar">
        <span className="summarybar__name">{displayName}</span>
        <span className="summarybar__meta">
          {symbol} · {exchange || market} · {currency}
        </span>
        {market === "KR" && <span className="delaybadge">지연 시세 · 15~20분</span>}
        {summary && (
          <>
            <span className="summarybar__price">
              {formatPrice(summary.close, currency)}
            </span>
            <span className={`summarybar__delta ${summary.up ? "up" : "down"}`}>
              {summary.up ? "▲" : "▼"} {formatSigned(summary.pct)}% (
              {formatSigned(summary.delta, currency === "KRW" ? 0 : 2)})
            </span>
            <span className="signalwrap">
              <button
                className={`signalbtn ${overallSignal === 1 ? "up" : overallSignal === -1 ? "down" : ""}`}
                onClick={() => setShowSignals((s) => !s)}
              >
                {overallSignal === 1 ? "매수신호요약" : overallSignal === -1 ? "매도신호요약" : "신호요약"} →
              </button>
              {showSignals && (
                <SignalPopover
                  analysis={analysis}
                  topPattern={topPattern}
                  onClose={() => setShowSignals(false)}
                />
              )}
            </span>
          </>
        )}
      </div>

      {(suiteCtx.from === "signnith" || suiteCtx.signal) && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
            padding: "8px 20px",
            margin: "18px 18px 0",
            borderRadius: "9999px",
            border: "1px solid rgba(255,255,255,0.18)",
            background: "#084653",
            color: "#ffffff",
            fontSize: "0.82rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            {suiteCtx.signal ? (
              <>
                <strong>Signnith 기준 신호</strong>
                <span>{suiteCtx.signal.action || "HOLD"}</span>
                <span>
                  · 신뢰도{" "}
                  {suiteCtx.signal.confidence != null
                    ? `${Math.round(suiteCtx.signal.confidence * 100)}%`
                    : "-"}
                </span>
                <span>
                  · 점수{" "}
                  {suiteCtx.signal.combined != null ? suiteCtx.signal.combined.toFixed(2) : "-"}
                </span>
              </>
            ) : (
              <strong>Signnith에서 전달된 종목 컨텍스트</strong>
            )}
          </div>
          <RefineSignnithButton
            isDark={
              typeof document !== "undefined"
                ? (document.documentElement.getAttribute("data-theme") || suiteCtx.theme || "dark") !== "light"
                : true
            }
            onClick={() => {
              const fbScore =
                overallSignal === 1 ? 0.6 : overallSignal === -1 ? -0.6 : 0;
              const pat = topPattern ? `${topPattern.type}(${Math.round(topPattern.confidence * 100)}%)` : "none";
              const curTheme =
                typeof document !== "undefined"
                  ? document.documentElement.getAttribute("data-theme") || suiteCtx.theme || "dark"
                  : "dark";
              const url = buildSignnithFeedbackUrl({
                ticker: symbol,
                theme: curTheme,
                signalId: suiteCtx.signal?.signalId,
                feedbackScore: fbScore,
                feedbackSummary: `signal=${overallSignal},top_pattern=${pat}`,
              });
              const win = window.open(url, "_blank");
              if (!win) window.location.href = url;
            }}
          />
        </div>
      )}

      {/* main body */}
      {loading && !ohlcv ? (
        <LoadingState />
      ) : error ? (
        <ErrorState error={error} symbol={symbol} onBack={() => router.push("/")} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : ohlcv && ohlcv.candles.length > 0 ? (
        <div className="layoutgrid">
          <div className="chartcol">
            {analysisError && (
              <div className="note-line" style={{ paddingBottom: 10 }}>
                분석 결과를 불러오지 못했습니다({analysisError.code}). 캔들은 정상
                표시되며 지표/패턴/고급 기법만 일시적으로 비활성입니다.
              </div>
            )}
            <ChartStack
              symbol={symbol}
              market={market}
              currency={currency}
              candles={ohlcv.candles}
              analysis={analysis}
              layers={layers}
              selectedPatterns={selectedPatterns}
              themeVersion={themeVersion}
              onMainHeightChange={setMainHeight}
            />
          </div>

          <aside className={`sidecol ${sheetCollapsed ? "collapsed" : ""}`}>
            <button
              className="sheet-handle"
              onClick={() => setSheetCollapsed((c) => !c)}
            >
              <span>⚙ 차트 기능 보기</span>
            </button>
            <LayerControls
              analysis={analysis}
              layers={layers}
              onLayer={toggleLayer}
              showPatterns={showPatterns}
              onTogglePatterns={togglePatterns}
              patternsWithKeys={patternsWithKeys}
              selectedKeys={selectedKeys}
              onTogglePatternKey={togglePatternKey}
              onSelectAllPatterns={selectAllPatterns}
              onDeselectAllPatterns={deselectAllPatterns}
              patternListMaxHeight={mainHeight}
            />
          </aside>
        </div>
      ) : (
        <EmptyState symbol={symbol} onBack={() => router.push("/")} />
      )}
      <AuthPromptModal open={showAuthPrompt} onClose={() => setShowAuthPrompt(false)} />
    </>
  );
}

function LoadingState() {
  return (
    <div style={{ padding: 18 }}>
      <div className="skeleton" style={{ height: 320, marginBottom: 14 }} />
      <div className="loading-hint">시세·분석을 불러오는 중…</div>
    </div>
  );
}

function EmptyState({ symbol, onBack }: { symbol: string; onBack: () => void }) {
  return (
    <div className="centerbox">
      <h2>표시할 시세 데이터가 없습니다</h2>
      <p>‘{symbol}’ 종목의 캔들 데이터가 없습니다.</p>
      <button className="btn" onClick={onBack}>
        검색으로
      </button>
    </div>
  );
}

function ErrorState({
  error,
  symbol,
  onBack,
  onRetry,
}: {
  error: ApiCallError;
  symbol: string;
  onBack: () => void;
  onRetry: () => void;
}) {
  if (error.code === "NOT_FOUND") {
    return (
      <div className="centerbox">
        <h2>데이터를 찾을 수 없습니다</h2>
        <p>
          ‘{symbol}’ 종목의 데이터를 찾을 수 없습니다 (미상장·상장폐지 가능).
        </p>
        <button className="btn primary" onClick={onBack}>
          검색으로 돌아가기
        </button>
      </div>
    );
  }
  if (error.code === "BAD_REQUEST") {
    return (
      <div className="centerbox">
        <h2>요청이 올바르지 않습니다</h2>
        <p>요청 파라미터를 확인해 주세요.</p>
        <button className="btn" onClick={onBack}>
          검색으로
        </button>
      </div>
    );
  }
  // SOURCE_ERROR / NETWORK / etc.
  return (
    <div className="centerbox">
      <h2>데이터 소스 오류</h2>
      <p>데이터 소스 오류로 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>
      <button className="btn primary" onClick={onRetry}>
        다시 시도
      </button>
      {error.cause && (
        <details className="details-cause">
          <summary>상세</summary>
          <pre>{error.cause}</pre>
        </details>
      )}
    </div>
  );
}

export default function ChartPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <ChartInner />
    </Suspense>
  );
}
