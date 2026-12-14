export function isRetryableNetworkError(error) {
  return error?.name === 'TimeoutError' ||
    error?.name === 'TypeError' ||
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_SOCKET'].includes(error?.code);
}

export function isRetryableStatus(status) {
  return [408, 425, 429, 500, 502, 503, 504].includes(Number(status));
}

export function retryDelayMs(response, attempt, baseDelayMs = 250) {
  const retryAfter = response?.headers?.get?.('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const dateDelay = Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(dateDelay) && dateDelay >= 0) {
      return Math.min(30000, dateDelay);
    }
  }
  return Math.min(5000, Math.max(0, baseDelayMs) * (2 ** attempt));
}

export function waitForRetry(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}
