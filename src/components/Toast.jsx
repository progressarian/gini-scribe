import { useState, useCallback, createContext, useContext } from "react";
import { CircleCheck, CircleX, Info, TriangleAlert, X } from "lucide-react";
import "./Toast.css";

const ICONS = { error: CircleX, warn: TriangleAlert, info: Info };

function ToastIcon({ type }) {
  const Icon = ICONS[type] || CircleCheck;
  return <Icon size={18} />;
}

const keepUnderlyingOpen = (e) => e.stopPropagation();

const ToastContext = createContext(null);

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const addToast = useCallback((message, type = "error", duration = 5000, action = null) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-4), { id, message, type, action }]); // keep max 5
    if (duration > 0) {
      setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), duration);
    }
  }, []);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={addToast}>
      {children}
      {toasts.length > 0 && (
        <div
          className="toast-container"
          onPointerDown={keepUnderlyingOpen}
          onMouseDown={keepUnderlyingOpen}
          onClick={keepUnderlyingOpen}
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`toast toast--${ICONS[t.type] ? t.type : "success"}`}
              role={t.type === "error" ? "alert" : "status"}
            >
              <span className="toast__icon" aria-hidden="true">
                <ToastIcon type={t.type} />
              </span>
              <span className="toast__message">
                {t.message}
                {t.action && (
                  <button
                    type="button"
                    className="toast__action"
                    onClick={() => {
                      dismiss(t.id);
                      t.action.onClick();
                    }}
                  >
                    {t.action.label}
                  </button>
                )}
              </span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="toast__dismiss"
                aria-label="Dismiss notification"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}
