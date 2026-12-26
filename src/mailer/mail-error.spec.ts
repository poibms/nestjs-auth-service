import { getMailErrorDetails } from './mail-error.js';

describe('getMailErrorDetails', () => {
  it('keeps the codes and drops the message with the address', () => {
    const err = Object.assign(new Error('550 <user@mail.test> rejected'), {
      code: 'EENVELOPE',
      responseCode: 550,
      rejected: ['user@mail.test'],
    });

    expect(getMailErrorDetails(err)).toEqual({
      errorName: 'Error',
      errorCode: 'EENVELOPE',
      responseCode: 550,
    });
  });

  it('returns only the name when there are no codes', () => {
    expect(getMailErrorDetails(new TypeError('boom'))).toEqual({
      errorName: 'TypeError',
    });
  });

  it('handles a non-Error value', () => {
    expect(getMailErrorDetails('user@mail.test')).toEqual({
      errorName: 'UnknownError',
    });
  });
});
