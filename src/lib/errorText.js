const APP_FAULT =
  "This didn't finish because of a fault in the app, not because of anything you entered. Check whether it was saved before trying again.";

const BY_STATUS = {
  401: "Your session has ended. Sign in again.",
  403: "Your role doesn't allow this.",
  404: "This record could not be found. It may have been removed. Reload the page.",
  409: "This record changed while you were working. Reload the page and try again.",
  413: "The file is too large. Choose a smaller one and try again.",
  429: "Too many requests in a short time. Wait a minute and try again.",
  502: "The server is restarting or busy. Wait a minute and try again.",
  503: "The server is restarting or busy. Wait a minute and try again.",
  504: "The server took too long to answer. Wait a minute, check whether it was saved, then try again.",
};

const messageIn = (body) =>
  [body?.error, body?.message].find((text) => typeof text === "string" && text.trim())?.trim();

function unansweredText(err) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "You're offline. Connect to the internet and try again.";
  }
  if (err?.code === "ECONNABORTED" || err?.code === "ETIMEDOUT") return BY_STATUS[504];
  return "Can't reach the server. Check your connection and try again.";
}

export function errorText(err) {
  if (!err?.response) return err && !err.isAxiosError ? APP_FAULT : unansweredText(err);
  const { status, data } = err.response;
  const message = messageIn(data);
  if (status >= 500) {
    if (data?.explained && message) return message;
    return (!message && BY_STATUS[status]) || APP_FAULT;
  }
  return message || BY_STATUS[status] || "The request could not be completed. Please try again.";
}
