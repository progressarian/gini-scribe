// Runs an Express handler from inside another route and resolves with its JSON
// body, or rejects with its status and body. Used where an app request is
// applied on /ghm, so it goes through the same handler, and so the same checks,
// change log and side effects, as the desk doing it by hand.
export function runHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        if (this.statusCode >= 400) {
          reject(
            Object.assign(new Error(body?.error || "Could not save it on /ghm"), {
              status: this.statusCode,
              body,
            }),
          );
        } else resolve(body);
        return this;
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}
