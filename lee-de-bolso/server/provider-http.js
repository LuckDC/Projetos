export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class ProviderError extends Error {
  constructor(status, code) {
    super('O serviço externo recusou ou não concluiu a solicitação.');
    this.status = status;
    this.code = code;
  }
}

export async function remoteJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(12_000) });
  } catch {
    throw new ProviderError(0, 'network');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const code = typeof data?.error === 'string' ? data.error : data?.code;
    throw new ProviderError(response.status, code);
  }
  return data;
}

export const bearer = token => ({ Authorization: 'Bearer ' + token });
export const basic = provider => 'Basic ' + Buffer.from(provider.id + ':' + provider.secret).toString('base64');
export const json = data => ({ 'Content-Type': 'application/json', ...data });
