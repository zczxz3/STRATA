export const desktopPort = 5173;
export const apiPrefix = '/api/foobar/';
export const streamPrefix = '/api/strata-stream/';
export const beefwebApi = 'http://127.0.0.1:' +
  (typeof process === 'undefined' ? '8880' : process.env.STRATA_BEEFWEB_PORT || '8880') + '/api/';
