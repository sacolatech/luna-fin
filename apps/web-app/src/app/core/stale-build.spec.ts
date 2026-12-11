import { isStaleChunkError } from './stale-build';

describe('isStaleChunkError', () => {
  it('reconhece os erros de pedaço do site que sumiu depois de uma publicação', () => {
    expect(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-AB12.js'))).toBe(true);
    expect(isStaleChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleChunkError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isStaleChunkError(new TypeError("Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of \"text/html\"."))).toBe(true);
  });

  it('ignora outros erros', () => {
    expect(isStaleChunkError(new Error('Http failure response for /api/v1/accounts: 500'))).toBe(false);
    expect(isStaleChunkError(undefined)).toBe(false);
  });
});
