import { getSafeErrorDetails } from './safe-error-details.js';

describe('getSafeErrorDetails', () => {
  it('keeps the name, code and stack frames, drops a multi-line message', () => {
    const err = Object.assign(
      new Error('Invalid create():\n  data: {\n    secretHash: "abc123"\n  }'),
      { code: 'P2002' },
    );

    const details = getSafeErrorDetails(err);

    expect(details).toMatchObject({ errorName: 'Error', errorCode: 'P2002' });
    expect(details.stackFrames).toContain('safe-error-details.spec.ts');
    expect(JSON.stringify(details)).not.toContain('abc123');
  });

  it('omits the code and frames when there are none', () => {
    const err = new TypeError('boom');
    err.stack = undefined;

    expect(getSafeErrorDetails(err)).toEqual({ errorName: 'TypeError' });
  });

  it('handles a non-Error value', () => {
    expect(getSafeErrorDetails('user@mail.test')).toEqual({
      errorName: 'UnknownError',
    });
  });
});
