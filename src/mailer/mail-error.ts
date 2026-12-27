export interface MailErrorDetails {
  errorName: string;
  errorCode?: string;
  responseCode?: number;
}

export function getMailErrorDetails(err: unknown): MailErrorDetails {
  if (!(err instanceof Error)) return { errorName: 'UnknownError' };

  const { code, responseCode } = err as {
    code?: unknown;
    responseCode?: unknown;
  };

  return {
    errorName: err.name,
    ...(typeof code === 'string' && { errorCode: code }),
    ...(typeof responseCode === 'number' && { responseCode }),
  };
}
