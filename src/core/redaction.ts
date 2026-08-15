import type { Policy } from "../schemas/policy.js";

const tokenPatterns = [
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*\b/gi,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bproj_[A-Za-z0-9_-]+\b/g,
  /\b\d{3}-\d{2}-\d{4}\b/g,
  /\b\d{12,19}\b/g,
  /\/members\/\d{5}\b/g,
  /\bmemberId=\d{5}\b/gi,
  /\b\d{5}\b/g,
];

export class Redactor {
  readonly #sensitiveKeys: RegExp[];

  constructor(policy: Policy) {
    this.#sensitiveKeys = policy.sensitiveFieldPatterns.map(
      (pattern) => new RegExp(pattern, "i"),
    );
  }

  redact(value: unknown, key = ""): unknown {
    if (this.#sensitiveKeys.some((pattern) => pattern.test(key))) {
      return "[REDACTED]";
    }

    if (typeof value === "string") {
      return tokenPatterns.reduce(
        (redacted, pattern) => redacted.replace(pattern, "[REDACTED]"),
        value,
      );
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.redact(item, key));
    }

    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([childKey, childValue]) => [
          childKey,
          this.redact(childValue, childKey),
        ]),
      );
    }

    return value;
  }
}
