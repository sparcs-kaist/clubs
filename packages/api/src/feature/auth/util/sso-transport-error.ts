import type { AxiosError } from "axios";
import { isIP } from "node:net";

export const SSO_TIMEOUT_MESSAGE = "SSO HTTP client timeout";

const nativeNetworkCodes = [
  "ECONNABORTED",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EADDRNOTAVAIL",
  "EPIPE",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_TLS_HANDSHAKE_TIMEOUT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
];
const transportCodes = [
  ...nativeNetworkCodes,
  "ERR_BAD_REQUEST",
  "ERR_BAD_RESPONSE",
  "ERR_NETWORK",
  "ERR_CANCELED",
  "ERR_FR_TOO_MANY_REDIRECTS",
];

// SPARCS SSO /api/v2/token/info/ signature checks and token validation.
const ssoErrorCodes = [
  "INVALID_SERVICE",
  "INVALID_TIMESTAMP",
  "INVALID_SIGN",
  "INVALID_CODE",
  "TOKEN_SERVICE_MISMATCH",
  "TOKEN_EXPIRED",
];
const syscalls = ["connect", "getaddrinfo", "read", "write"];
const maxAttempts = 4;

export function safeTransportCode(code: unknown): string {
  return transportCodes.find(known => known === code) ?? "UNRECOGNIZED";
}

// Only read the named own data property. Never walk or stringify the error.
function ownValue(input: unknown, key: string): unknown {
  return Object.getOwnPropertyDescriptor(input ?? {}, key)?.value;
}

interface NativeCause {
  code: string;
  syscall?: string;
  addressFamily?: "IPv4" | "IPv6";
}

function describeNativeCause(cause: unknown): NativeCause {
  const result: NativeCause = {
    code: safeTransportCode(ownValue(cause, "code")),
  };
  const syscall = ownValue(cause, "syscall");
  const knownSyscall = syscalls.find(known => known === syscall);
  if (knownSyscall) result.syscall = knownSyscall;
  const address = ownValue(cause, "address");
  const family = typeof address === "string" ? isIP(address) : 0;
  if (family === 4) result.addressFamily = "IPv4";
  if (family === 6) result.addressFamily = "IPv6";
  return result;
}

function isNetworkCause(cause: NativeCause) {
  const knownCode = nativeNetworkCodes.includes(cause.code);
  const knownSyscall = cause.syscall !== undefined;
  return knownCode || knownSyscall;
}

type SsoTransportError =
  | { kind: "http_response"; ssoErrorCode?: string }
  | { kind: "client_timeout" | "unknown" }
  | {
      kind: "network_error";
      cause: NativeCause;
      attempts?: NativeCause[];
      omittedAttempts?: number;
    };

export function describeSsoTransportError(
  error: AxiosError,
): SsoTransportError {
  if (error.response) {
    const { status, data } = error.response;
    // Axios can attach successful response headers to a later body read failure.
    if (status < 200 || status >= 300) {
      const code = ownValue(data, "code");
      const ssoErrorCode = ssoErrorCodes.find(known => known === code);
      return ssoErrorCode
        ? { kind: "http_response", ssoErrorCode }
        : { kind: "http_response" };
    }
  }
  const hasTimeoutMarker = error.message === SSO_TIMEOUT_MESSAGE;
  const timeoutCode = ["ECONNABORTED", "ETIMEDOUT"].includes(error.code);
  if (hasTimeoutMarker && timeoutCode) return { kind: "client_timeout" };

  const cause = describeNativeCause(error.cause);
  const errors = ownValue(error.cause, "errors");
  const isAggregate = Array.isArray(errors);
  const attempts = isAggregate
    ? errors.slice(0, maxAttempts).map(describeNativeCause)
    : [];
  const nativeNetworkError = isNetworkCause(cause);
  const hasNetworkAttempt = attempts.some(isNetworkCause);
  if (!nativeNetworkError && !hasNetworkAttempt) return { kind: "unknown" };
  if (!isAggregate) return { kind: "network_error", cause };
  return {
    kind: "network_error",
    cause,
    attempts,
    omittedAttempts: Math.max(0, errors.length - maxAttempts),
  };
}
