// Text imports with Vite's `?raw` suffix, which Bun honours too.
declare module "*?raw" {
  const text: string;
  export default text;
}
