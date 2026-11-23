// The module packages/slideshow/vite.ts builds from vendor/collabora. Its classes are
// Collabora's, untyped here: src/player.ts is the only code that touches them.
declare module "virtual:collabora-slideshow" {
  export function createSlideShow(host: import("./host.ts").Host): {
    SlideShow: Record<string, any>;
    [name: string]: any;
  };
}
