"use client";

import { useEffect, useState } from "react";
import { useSession, signOut } from "next-auth/react";
import { clearStoredSuiteUser, getStoredSuiteUser, type SuiteUserContext } from "@/lib/suiteBridge";

/** Avatar+name chip shown when logged in (NextAuth or Signnith suite handoff);
 * clicking opens a confirm dialog instead of signing out immediately. */
export default function UserChip({ suiteUser }: { suiteUser?: SuiteUserContext | null }) {
  const { data: session } = useSession();
  const [confirming, setConfirming] = useState(false);
  const [storedUser, setStoredUser] = useState<SuiteUserContext | null>(null);

  useEffect(() => {
    setStoredUser(getStoredSuiteUser());
  }, [suiteUser]);

  const activeSuiteUser = suiteUser ?? storedUser;
  const displayName = session?.user?.name || activeSuiteUser?.name || "";
  const displayImage = session?.user?.image || activeSuiteUser?.avatar || "";
  const isSuiteOnly = !session && Boolean(activeSuiteUser?.name);

  if (!displayName) return null;

  const initial = displayName.slice(0, 1) || "?";

  return (
    <>
      <button
        className="useridchip"
        onClick={() => setConfirming(true)}
        title={isSuiteOnly ? "Signnith 로그인 연동" : "로그아웃"}
      >
        {displayImage ? (
          <img src={displayImage} alt="" referrerPolicy="no-referrer" />
        ) : (
          <span className="useridchip__fallback">{initial}</span>
        )}
        <span className="useridchip__name">{displayName}</span>
      </button>
      {confirming && (
        <div className="logoutmodal__overlay" onClick={() => setConfirming(false)}>
          <div className="logoutmodal" onClick={(e) => e.stopPropagation()}>
            <button
              className="logoutmodal__close"
              onClick={() => setConfirming(false)}
              aria-label="닫기"
            >
              ×
            </button>
            {displayImage ? (
              <img className="logoutmodal__avatar" src={displayImage} alt="" referrerPolicy="no-referrer" />
            ) : (
              <span className="logoutmodal__avatar logoutmodal__avatar--fallback">{initial}</span>
            )}
            <div className="logoutmodal__name">{displayName}</div>
            <div className="logoutmodal__question">
              {isSuiteOnly ? "Signnith 로그인 연동을 해제하시겠습니까?" : "로그아웃 하시겠습니까?"}
            </div>
            <div className="logoutmodal__actions">
              <button className="logoutmodal__cancel" onClick={() => setConfirming(false)}>
                취소
              </button>
              <button
                className="logoutmodal__confirm"
                onClick={() => {
                  if (isSuiteOnly) {
                    clearStoredSuiteUser();
                    setStoredUser(null);
                    setConfirming(false);
                  } else {
                    signOut();
                  }
                }}
              >
                {isSuiteOnly ? "연동 해제" : "로그아웃"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
