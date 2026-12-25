import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import useAuthStore from "../stores/authStore";
import StaffPicker from "../components/login/StaffPicker";
import { PRIVACY_NOTICE_URL } from "../../shared/privacyConsent.js";
import "./LoginPage.css";

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from;
  const {
    currentDoctor,
    authReady,
    initAuth,
    doctorsList,
    doctorsLoading,
    doctorsFailed,
    loginPin,
    loginDoctorId,
    loginError,
    loginLoading,
    handleLogin,
    setLoginPin,
    setLoginDoctorId,
    setLoginError,
    fetchDoctorsList,
  } = useAuthStore();
  const [submitted, setSubmitted] = useState(false);
  const nameRef = useRef(null);
  const pinRef = useRef(null);
  const nameMissing = submitted && !loginDoctorId;
  const pinMissing = submitted && !loginPin;

  // Init auth + fetch doctors list on mount
  useEffect(() => {
    if (!authReady) initAuth();
  }, [authReady, initAuth]);

  useEffect(() => {
    fetchDoctorsList();
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") fetchDoctorsList();
    };
    const timer = setInterval(refreshIfVisible, 60_000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    window.addEventListener("focus", refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.removeEventListener("focus", refreshIfVisible);
    };
  }, [fetchDoctorsList]);

  // Land each role on a page it can actually open under the capability matrix.
  // ("/" and "/find" need no capability, so home is always a safe fallback.)
  const ROLE_LANDING = {
    lab: "/giniflow/station/lab",
    tech: "/giniflow/station/lab",
    reception: "/giniflow/station/reception",
    reception_admin: "/giniflow/station/reception",
    coordinator: "/giniflow/manager",
    pharmacy: "/giniflow/station/pharmacy",
    pharmacy_admin: "/pharmacy/stock",
    rx: "/giniflow/station/rx",
    auditor: "/billing/audit",
  };
  const getDefaultRoute = (role) => ROLE_LANDING[role] || "/";
  const listLoading = doctorsLoading && !doctorsList.length;

  // If already logged in, redirect to intended page or home
  useEffect(() => {
    if (authReady && currentDoctor) {
      navigate(from || getDefaultRoute(currentDoctor.role), { replace: true });
    }
  }, [authReady, currentDoctor, navigate, from]);

  const onSelectStaff = (id) => {
    setLoginDoctorId(id);
    setLoginError("");
    pinRef.current?.focus();
  };

  const onPinChange = (e) => {
    setLoginPin(e.target.value);
    setLoginError("");
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (loginLoading) return;
    if (!loginDoctorId || !loginPin) {
      setSubmitted(true);
      (loginDoctorId ? pinRef : nameRef).current?.focus();
      return;
    }
    setSubmitted(false);
    const doctor = await handleLogin();
    if (doctor) navigate(from || getDefaultRoute(doctor.role), { replace: true });
    else pinRef.current?.focus();
  };

  return (
    <main className="login-page">
      <div className="login-card">
        <header className="login-header">
          <div className="login-logo" aria-hidden="true">
            G
          </div>
          <div>
            <h1 className="login-title">Gini Scribe</h1>
            <p className="login-subtitle">Gini Advanced Care Hospital</p>
          </div>
        </header>
        <form className="login-form" onSubmit={onSubmit} noValidate>
          <div>
            <label className="login-label" htmlFor="login-name">
              Your name
            </label>
            <StaffPicker
              id="login-name"
              staff={doctorsList}
              value={loginDoctorId}
              onChange={onSelectStaff}
              loading={listLoading}
              failed={doctorsFailed}
              onRetry={() => fetchDoctorsList()}
              invalid={nameMissing}
              describedBy={nameMissing ? "login-name-error" : undefined}
              inputRef={nameRef}
            />
            {nameMissing && (
              <p id="login-name-error" className="login-field-error" role="alert">
                Select your name from the list.
              </p>
            )}
          </div>
          <div>
            <label className="login-label" htmlFor="login-pin">
              PIN
            </label>
            <input
              id="login-pin"
              ref={pinRef}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={loginPin}
              onChange={onPinChange}
              placeholder="Enter 4-digit PIN"
              maxLength={4}
              aria-invalid={pinMissing || undefined}
              aria-describedby={pinMissing ? "login-pin-error" : undefined}
              className="login-pin"
            />
            {pinMissing && (
              <p id="login-pin-error" className="login-field-error" role="alert">
                Enter your 4-digit PIN.
              </p>
            )}
          </div>
          {loginError && (
            <p className="login-error" role="alert">
              {loginError}
            </p>
          )}
          <button type="submit" disabled={loginLoading} className="login-btn">
            {loginLoading ? "Logging in..." : "Login"}
          </button>
        </form>
        <footer className="login-footer">
          <span>Forgot your PIN? Contact an administrator.</span>
          <a href={PRIVACY_NOTICE_URL}>Privacy notice</a>
        </footer>
      </div>
    </main>
  );
}
