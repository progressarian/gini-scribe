import express from "express";

const isPrimitive = (body) => body !== undefined && typeof body !== "object";

export function jsonBody(options) {
  const parse = express.json({ ...options, strict: false });
  return (req, res, next) =>
    parse(req, res, (error) => {
      if (error) return next(error);
      if (req.body === null) req.body = {};
      if (isPrimitive(req.body)) {
        return next(
          Object.assign(new Error("Body must be an object or array"), {
            type: "entity.parse.failed",
            status: 400,
          }),
        );
      }
      next();
    });
}
