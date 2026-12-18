import '@testing-library/jest-dom';

beforeEach(() => {
  window.sessionStorage.clear();
  globalThis.fetch = jest.fn();
});
