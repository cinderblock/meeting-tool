// What Collabora's slideshow code expects to find around it: Collabora Online's `app`
// (console, map events, socket, timers), Leaflet's `L`, the gettext `_`, and the `cool`
// namespace. Only the parts the vendored files use are here; anything else they touch
// is a bug to fix here, not in vendor/.

/** A tiny event bus with Leaflet's on/off/fire signature, standing in for `app.map`. */
export class EventBus {
  private handlers = new Map<
    string,
    { fn: (e: any) => void; ctx: unknown }[]
  >();

  on(type: string, fn: (e: any) => void, ctx?: unknown) {
    for (const t of type.split(/\s+/)) {
      const list = this.handlers.get(t) ?? [];
      list.push({ fn, ctx });
      this.handlers.set(t, list);
    }
    return this;
  }

  off(type: string, fn?: (e: any) => void, ctx?: unknown) {
    for (const t of type.split(/\s+/)) {
      const list = this.handlers.get(t);
      if (!list) continue;
      this.handlers.set(
        t,
        fn
          ? list.filter(
              (h) => h.fn !== fn || (ctx !== undefined && h.ctx !== ctx),
            )
          : [],
      );
    }
    return this;
  }

  fire(type: string, data: Record<string, unknown> = {}) {
    for (const h of [...(this.handlers.get(type) ?? [])])
      h.fn.call(h.ctx, { type, ...data });
    return this;
  }
}

export interface Host {
  app: {
    console: Pick<Console, "log" | "debug" | "error" | "warn">;
    map: EventBus & { slideShowPresenter: unknown };
    socket: { sendMessage(msg: string): void };
    twipsToPixels: number;
    /** Set by the vendored core/TimerRegistry.ts when the engine is created. */
    timerRegistry?: unknown;
    LOUtil: { sanitize(s: string): string };
  };
  L: {
    Browser: { mobile: boolean };
    DomUtil: {
      create(tag: string, className: string, parent?: Element): HTMLElement;
      remove(el: Element | null): void;
    };
    bind<F extends (...args: any[]) => any>(fn: F, ctx: unknown): F;
  };
  _: (s: string) => string;
  cool: Record<string, unknown>;
  /** Hammer.js's swipe direction constants; the navigator maps swipes with them. */
  Hammer: Record<string, number>;
}

export interface HostOptions {
  /** Receives every message the engine would send to the document server. */
  send(message: string): void;
  /** Engine debug output; off unless asked for. */
  debug?: boolean;
}

export function createHost(opts: HostOptions): Host {
  const map = Object.assign(new EventBus(), {
    slideShowPresenter: null as unknown,
  });
  const quiet = () => {};
  return {
    app: {
      console: {
        log: opts.debug ? console.log.bind(console) : quiet,
        debug: opts.debug ? console.debug.bind(console) : quiet,
        warn: console.warn.bind(console),
        error: console.error.bind(console),
      },
      map,
      socket: { sendMessage: opts.send },
      // Collabora's document unit is the twip (1/1440 in); 15 twips per CSS pixel.
      twipsToPixels: 1 / 15,
      LOUtil: {
        sanitize: (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
      },
    },
    L: {
      Browser: { mobile: matchMedia("(pointer: coarse)").matches },
      DomUtil: {
        create(tag, className, parent) {
          const el = document.createElement(tag);
          el.className = className;
          parent?.appendChild(el);
          return el;
        },
        remove(el) {
          el?.remove();
        },
      },
      bind: (fn, ctx) => fn.bind(ctx) as typeof fn,
    },
    _: (s) => s,
    cool: {},
    Hammer: {
      DIRECTION_LEFT: 2,
      DIRECTION_RIGHT: 4,
      DIRECTION_UP: 8,
      DIRECTION_DOWN: 16,
      DIRECTION_ALL: 30,
    },
  };
}
