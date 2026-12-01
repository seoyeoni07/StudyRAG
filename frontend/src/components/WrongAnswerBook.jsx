import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { apiFetch } from "../api";
import { CalendarIcon, SparkleIcon, WarningIcon } from "./Icons.jsx";

const Md = ({ children }) => (
  <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
    {children || ""}
  </ReactMarkdown>
);

const FILTERS = [["all", "전체"], ["pending", "미복습"], ["today", "오늘 복습"]];

export default function WrongAnswerBook({ docId, docName, refreshKey = 0, onCountLoaded, onGoToQuiz, onRetryWrongs, onGoToDoc }) {
  const [items, setItems] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState("wrong");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [expandedSession, setExpandedSession] = useState(null);
  const [sessionDetail, setSessionDetail] = useState({});
  const [detailLoading, setDetailLoading] = useState(false);
  const [explaining, setExplaining] = useState(null); // item id
  const [retrying, setRetrying] = useState(false);
  const [plannerId, setPlannerId] = useState(null);
  const [addedToPlanner, setAddedToPlanner] = useState(new Set()); // item ids
  const [addingToPlanner, setAddingToPlanner] = useState(null); // item id | "batch"

  useEffect(() => {
    setLoading(true);
    Promise.all([
      apiFetch(`/quiz/wrong-answers?doc_id=${docId}`),
      apiFetch(`/quiz/history?doc_id=${docId}`),
    ])
      .then(([w, h]) => { setItems(w); setHistory(h); onCountLoaded?.(w.length); })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [docId, refreshKey]);

  async function rateReview(item, confidence) {
    setItems(prev => prev.map(it => it.id === item.id ? { ...it, reviewed: true } : it));
    try {
      const data = await apiFetch(`/quiz/wrong-answers/${item.id}/reviewed`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confidence }),
      });
      setItems(prev => prev.map(it =>
        it.id === item.id ? { ...it, reviewed: data.reviewed, next_review: data.next_review } : it
      ));
    } catch (err) {
      setItems(prev => prev.map(it => it.id === item.id ? { ...it, reviewed: false } : it));
      setError(err.message);
    }
  }

  async function unmarkReviewed(item) {
    setItems(prev => prev.map(it => it.id === item.id ? { ...it, reviewed: false } : it));
    try {
      await apiFetch(`/quiz/wrong-answers/${item.id}/reviewed`, { method: "PATCH" });
    } catch (err) {
      setItems(prev => prev.map(it => it.id === item.id ? { ...it, reviewed: true } : it));
      setError(err.message);
    }
  }

  async function handleRetryWrongs() {
    if (!onRetryWrongs) return;
    setRetrying(true);
    try {
      const prevScorePct = history.length > 0 ? history[0].score_pct : undefined;
      await onRetryWrongs(prevScorePct);
    } catch (err) {
      setError(err.message);
    } finally {
      setRetrying(false);
    }
  }

  function filteredItems() {
    const todayLocal = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD 로컬 기준
    const nowMs = Date.now();
    let filtered = items;
    if (filter === "pending") filtered = filtered.filter(it => !it.reviewed);
    else if (filter === "today") filtered = filtered.filter(it => {
      // 복습 완료된 항목 중 next_review가 오늘 이하인 것
      if (!it.reviewed || !it.next_review) return false;
      const d = new Date(it.next_review + (it.next_review.endsWith("Z") ? "" : "Z"));
      return d.toLocaleDateString("en-CA") <= todayLocal;
    });
    if (search.trim()) {
      const q = search.toLowerCase();
      filtered = filtered.filter(it =>
        it.question.toLowerCase().includes(q) ||
        it.correct_answer.toLowerCase().includes(q)
      );
    }
    return filtered;
  }

  async function getPlannerId() {
    if (plannerId) return plannerId;
    const data = await apiFetch("/planner/mine");
    setPlannerId(data.id);
    return data.id;
  }

  async function addToPlanner(item) {
    setAddingToPlanner(item.id);
    try {
      const pid = await getPlannerId();
      const dateStr = item.next_review.slice(0, 10);
      const title = `오답 복습: ${item.question.length > 40 ? item.question.slice(0, 40) + "…" : item.question}`;
      await apiFetch(`/planner/${pid}/tasks`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: dateStr, title, minutes: 20, link_type: "doc", link_id: docId, link_label: docName || docId }),
      });
      setAddedToPlanner(prev => new Set([...prev, item.id]));
    } catch (err) { setError(err.message); }
    finally { setAddingToPlanner(null); }
  }

  async function addAllTodayToPlanner(visibleItems) {
    setAddingToPlanner("batch");
    try {
      const pid = await getPlannerId();
      const todayStr = new Date().toLocaleDateString("en-CA");
      for (const item of visibleItems) {
        if (addedToPlanner.has(item.id)) continue;
        const title = `오답 복습: ${item.question.length > 40 ? item.question.slice(0, 40) + "…" : item.question}`;
        await apiFetch(`/planner/${pid}/tasks`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: todayStr, title, minutes: 20, link_type: "doc", link_id: docId, link_label: docName || docId }),
        });
      }
      setAddedToPlanner(prev => new Set([...prev, ...visibleItems.map(i => i.id)]));
    } catch (err) { setError(err.message); }
    finally { setAddingToPlanner(null); }
  }

  async function aiExplain(item) {
    setExplaining(item.id);
    try {
      const data = await apiFetch(`/quiz/wrong-answers/${item.id}/explain`, { method: "POST" });
      setItems(prev => prev.map(it => it.id === item.id ? { ...it, explanation: data.explanation } : it));
    } catch (err) { setError(err.message); }
    finally { setExplaining(null); }
  }

  async function toggleSession(session_id) {
    if (expandedSession === session_id) {
      setExpandedSession(null);
      return;
    }
    setExpandedSession(session_id);
    if (sessionDetail[session_id]) return;
    setDetailLoading(true);
    try {
      const data = await apiFetch(`/quiz/history/${session_id}`);
      setSessionDetail(prev => ({ ...prev, [session_id]: data }));
    } catch {
      setSessionDetail(prev => ({ ...prev, [session_id]: [] }));
    } finally {
      setDetailLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="loading-wrap">
        <div className="spinner" />
        <span className="loading-text">불러오는 중...</span>
      </div>
    );
  }

  return (
    <div>
      <div className="section-header">
        <div className="sub-tabs">
          <button
            className={view === "wrong" ? "btn-primary" : "btn-secondary"}
            onClick={() => setView("wrong")}
          >
            오답노트 ({items.length})
          </button>
          <button
            className={view === "history" ? "btn-primary" : "btn-secondary"}
            onClick={() => setView("history")}
          >
            학습 이력 ({history.length})
          </button>
        </div>
        {items.length > 0 && (() => {
          const reviewed = items.filter(i => i.reviewed).length;
          const pct = Math.round((reviewed / items.length) * 100);
          return (
            <span style={{ fontSize: 12, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
              복습 완료 {reviewed}/{items.length} ({pct}%)
            </span>
          );
        })()}
        {view === "wrong" && items.length > 0 && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {FILTERS.map(([k, l]) => (
              <button key={k} className={filter === k ? "btn-primary" : "btn-secondary"}
                style={{ padding: "4px 10px", fontSize: 13 }}
                onClick={() => setFilter(k)}>{l}</button>
            ))}
            <input className="input wrong-search" placeholder="키워드 검색…"
              value={search} onChange={e => setSearch(e.target.value)}
              style={{ fontSize: 13, padding: "4px 10px", width: 160 }} />
          </div>
        )}
      </div>

      {error && (
        <div className="error-banner">
          <span className="error-icon"><WarningIcon size="15px" /></span>
          <span>{error}</span>
        </div>
      )}

      {view === "wrong" && items.filter(i => !i.reviewed).length > 0 && (
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginBottom: 4, flexWrap: "wrap" }}>
          {onRetryWrongs && (
            <button className="btn-primary" style={{ fontSize: 12, padding: "3px 12px" }}
              disabled={retrying} onClick={handleRetryWrongs}>
              {retrying ? "준비 중…" : "오답만 다시 풀기"}
            </button>
          )}
          {onGoToDoc && (
            <button className="btn-secondary" style={{ fontSize: 12, padding: "3px 12px" }} onClick={onGoToDoc}>
              자료 보기 →
            </button>
          )}
          {onGoToQuiz && (
            <button className="btn-secondary" style={{ fontSize: 12, padding: "3px 12px" }} onClick={onGoToQuiz}>
              새 퀴즈 →
            </button>
          )}
        </div>
      )}
      {view === "wrong" && filter === "today" && (() => {
        const todayItems = filteredItems();
        const notAdded = todayItems.filter(i => !addedToPlanner.has(i.id));
        if (!todayItems.length || !notAdded.length) return null;
        return (
          <div style={{ background: "var(--hover)", borderRadius: 8, padding: "10px 12px", marginBottom: 8, display: "flex", alignItems: "center", gap: 10 }}>
            <CalendarIcon size="1em" />
            <span style={{ fontSize: 13, flex: 1 }}>오늘 복습 예정 <strong>{notAdded.length}개</strong>를 플래너 오늘 할 일로 추가할 수 있어요.</span>
            <button className="btn-primary" style={{ fontSize: 12, padding: "4px 12px", whiteSpace: "nowrap" }}
              disabled={addingToPlanner === "batch"}
              onClick={() => addAllTodayToPlanner(notAdded)}>
              {addingToPlanner === "batch" ? "추가 중…" : "플래너에 일괄 추가"}
            </button>
          </div>
        );
      })()}

      {view === "wrong" && (() => {
        const visible = filteredItems();
        return visible.length === 0
          ? <p className="empty">{items.length === 0 ? "아직 오답이 없습니다. 퀴즈를 풀어보세요!" : "해당 필터에 해당하는 항목이 없습니다."}</p>
          : visible.map((item) => (
            <div key={item.id} className={`wrong-item ${item.reviewed ? "wrong-item--reviewed" : ""}`}>
              <div className="wrong-item-header">
                <div className="q-text" style={{ margin: 0 }}><strong>Q.</strong> <Md>{item.question}</Md></div>
                {item.reviewed ? (
                  <button className="reviewed-btn reviewed-btn--done" onClick={() => unmarkReviewed(item)}
                    title="복습 완료 취소">✓ 복습 완료</button>
                ) : (
                  <div className="review-rate-btns">
                    <button className="review-rate-btn review-rate-btn--hard" onClick={() => rateReview(item, 1)}>✗ 어려워요</button>
                    <button className="review-rate-btn review-rate-btn--mid"  onClick={() => rateReview(item, 2)}>△ 헷갈려요</button>
                    <button className="review-rate-btn review-rate-btn--easy" onClick={() => rateReview(item, 3)}>○ 알겠어요</button>
                  </div>
                )}
              </div>
              <p className="wrong-ans">내 답변: {item.user_answer || "(미입력)"}</p>
              <div className="correct-ans">정답: <Md>{item.correct_answer}</Md></div>
              {item.explanation
                ? <div className="explanation"><Md>{item.explanation}</Md></div>
                : <button className="btn-secondary btn-sm" style={{ marginTop: 4, fontSize: 12 }}
                    disabled={explaining === item.id}
                    onClick={() => aiExplain(item)}>
                    {explaining === item.id ? "AI 해설 생성 중…" : <><SparkleIcon size="0.9em" /> AI 해설 받기</>}
                  </button>
              }
              {item.reviewed && item.next_review && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    <CalendarIcon size="0.85em" /> 다음 복습: {new Date(item.next_review + (item.next_review.endsWith("Z") ? "" : "Z")).toLocaleDateString("ko-KR")}
                  </span>
                  {addedToPlanner.has(item.id) ? (
                    <span style={{ fontSize: 12, color: "var(--green, #2fb67c)", fontWeight: 600 }}>✓ 추가됨</span>
                  ) : (
                    <button className="btn-primary" style={{ fontSize: 12, padding: "3px 10px" }}
                      disabled={addingToPlanner === item.id}
                      onClick={() => addToPlanner(item)}>
                      {addingToPlanner === item.id ? "추가 중…" : <><CalendarIcon size="0.85em" /> 플래너에 추가</>}
                    </button>
                  )}
                </div>
              )}
            </div>
          ));
      })()}

      {view === "history" && (
        history.length === 0
          ? <p className="empty">퀴즈 기록이 없습니다.</p>
          : history.map((h) => {
            const cls = h.score_pct >= 80 ? "good" : h.score_pct >= 50 ? "mid" : "low";
            const isOpen = expandedSession === h.session_id;
            const detail = sessionDetail[h.session_id];
            return (
              <div key={h.session_id}>
                <button className="history-row" onClick={() => toggleSession(h.session_id)}>
                  <span>{new Date(h.created_at).toLocaleString("ko-KR")}</span>
                  <span>{h.correct}/{h.total}문제</span>
                  <span className={`score-badge ${cls}`}>{h.score_pct}%</span>
                  <span className="history-chevron">{isOpen ? "▲" : "▼"}</span>
                </button>
                {isOpen && (
                  <div className="history-detail">
                    {detailLoading && !detail ? (
                      <div className="loading-wrap" style={{ padding: "16px 0" }}>
                        <div className="spinner spinner-sm" />
                      </div>
                    ) : (detail || []).map(r => (
                      <div key={r.id} className={`result-item ${r.correct ? "correct" : "wrong"}`}>
                        <span className={`result-badge ${r.correct ? "badge-correct" : "badge-wrong"}`}>
                          {r.correct ? "✓ 정답" : "✗ 오답"}
                        </span>
                        <div className="q-text"><Md>{r.question}</Md></div>
                        {!r.correct && (
                          <>
                            {r.user_answer && <p>내 답변: <strong>{r.user_answer}</strong></p>}
                            <div className="correct-ans">정답: <Md>{r.correct_answer}</Md></div>
                          </>
                        )}
                        <div className="explanation"><Md>{r.explanation}</Md></div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
      )}
    </div>
  );
}
