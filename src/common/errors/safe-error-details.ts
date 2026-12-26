export interface SafeErrorDetails {
  errorName: string;
  errorCode?: string;
  stackFrames?: string;
}

/**
 * Describes an error for logs without its message: Prisma puts query arguments
 * (hashes, emails) into the message, and `stack` repeats the message.
 */
export function getSafeErrorDetails(err: unknown): SafeErrorDetails {
  if (!(err instanceof Error)) return { errorName: 'UnknownError' };

  const { code } = err as { code?: unknown };
  const stackFrames = err.stack
    ?.split('\n')
    .filter((line) => line.startsWith('    at '))
    .join('\n');

  return {
    errorName: err.name,
    ...(typeof code === 'string' && { errorCode: code }),
    ...(stackFrames && { stackFrames }),
  };
}
