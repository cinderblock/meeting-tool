// The player: one compiled deck on one <canvas>, driven by (slide, step) positions.
//
// It stands in for Collabora Online's SlideShowPresenter, which owns the engine there:
// the engine's handler, navigator and compositor call back into it through the members
// below, which mirror SlideShowPresenter's names on purpose.
/// <reference path="./engine.d.ts" />
import { createSlideShow } from "virtual:collabora-slideshow";
import type { CompiledDeck } from "./format.ts";
import { createHost, type Host } from "./host.ts";
import { LayerServer, type FileSource } from "./layers.ts";

const EMU_PER_TWIP = 635;

export interface Position {
  slide: number;
  /** Clicks taken on this slide: 0 when it has just appeared. */
  step: number;
}

export interface PlayerOptions {
  /** Where the canvas goes; it fills this element, letterboxed. */
  container: HTMLElement;
  deck: CompiledDeck;
  /** Fetches deck files (layers, media) by their path in the deck. */
  files: FileSource;
  /** Told whenever the engine reaches a new position, including on its own (auto-advance). */
  onPosition?: (p: Position) => void;
  onEnd?: () => void;
  onError?: (e: unknown) => void;
  debug?: boolean;
}

export class Player {
  private host: Host;
  private engine: ReturnType<typeof createSlideShow>;
  private layers: LayerServer;
  private presenter: DeckPresenter;
  private position: Position = { slide: -1, step: 0 };

  constructor(private opts: PlayerOptions) {
    const onError = opts.onError ?? ((e) => console.error("slideshow:", e));
    this.host = createHost({
      send: (m) => this.layers.handle(m),
      debug: opts.debug,
    });
    this.engine = createSlideShow(this.host);
    this.layers = new LayerServer(
      opts.deck,
      opts.files,
      this.host.app.map,
      onError,
    );
    this.presenter = new DeckPresenter(
      this.engine,
      this.host,
      opts.container,
      (msg) => this.onEngineMessage(msg),
    );
    this.host.app.map.slideShowPresenter = this.presenter;
    this.presenter.onEnd = () => opts.onEnd?.();
  }

  /** Starts at a position: the first call, and after a reload. */
  start(at: Position = { slide: 0, step: 0 }) {
    this.presenter.start(presentationInfo(this.opts.deck), at);
  }

  get current(): Position {
    return { ...this.position };
  }

  /** Advance one click: the next build step, or the next slide with its transition. */
  next() {
    this.presenter.navigator().dispatchEffect(false);
  }

  /** Undo one click, or go back to the previous slide's end. */
  prev() {
    this.presenter.navigator().rewindEffect();
  }

  /**
   * Show a position, as the meeting says it is. The player converges on it: one step
   * forward animates (once the engine has finished what it's playing), one step back
   * rewinds, anything else jumps straight there, which is how a screen catches up (late
   * join, reconnect, the chair jumping). Called again before it gets there, it simply
   * aims at the newer position.
   */
  show(to: Position) {
    this.target = { ...to };
    this.reconcile();
  }

  private target: Position | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;

  private reconcile() {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    const to = this.target;
    if (!to) return;
    const nav = this.presenter.navigator();
    const handler = this.presenter._slideShowHandler;
    const again = (ms: number) =>
      (this.retry = setTimeout(() => this.reconcile(), ms));
    if (nav.isSlideLoading) return again(50);
    const at: Position = {
      slide: nav.currentSlideIndex ?? -1,
      step: handler.nCurrentEffect ?? 0,
    };
    if (at.slide === to.slide && at.step === to.step) {
      this.target = null;
      return;
    }
    const busy =
      handler.isTransitionPlaying?.() ||
      handler.isAnyEffectPlaying?.() ||
      handler.isFirstAutoEffectRunning?.();
    const steps = this.opts.deck.slides[at.slide]?.steps ?? 0;
    const forwardOne =
      (to.slide === at.slide && to.step === at.step + 1) ||
      (to.step === 0 &&
        at.step >= steps &&
        to.slide === this.nextShown(at.slide));
    const backOne = to.slide === at.slide && to.step === at.step - 1;
    if (forwardOne) {
      // A click on a busy engine only finishes what's playing; wait for it to end instead.
      if (busy) return again(50);
      nav.dispatchEffect(false);
    } else if (backOne && !busy) {
      nav.rewindEffect();
    } else {
      nav.displaySlide(to.slide, true, to.step || undefined);
    }
    again(100);
  }

  private nextShown(slide: number): number {
    for (let s = slide + 1; s < this.opts.deck.slides.length; s++)
      if (!this.opts.deck.slides[s]!.hidden) return s;
    return -1;
  }

  /** Click a trigger shape: plays its interactive sequence. */
  trigger(shape: string) {
    this.presenter.trigger(shape);
  }

  resize() {
    this.presenter.centerCanvas();
  }

  destroy() {
    if (this.retry) clearTimeout(this.retry);
    this.target = null;
    this.presenter.destroy();
    this.layers.dispose();
  }

  private onEngineMessage(msg: string) {
    const kind = msg.split(" ", 1)[0];
    if (kind !== "displayslide" && kind !== "effect") return;
    // Read the engine's own state, not the message: after a rewind the engine reports one
    // less than the effects still shown (SlideShowHandler.rewindEffect), and a slide is
    // announced before it has loaded.
    queueMicrotask(() => {
      const nav = this.presenter.navigator();
      const at: Position = {
        slide:
          kind === "displayslide"
            ? JSON.parse(msg.slice(msg.indexOf(" ") + 1)).currentSlide
            : nav.currentSlideIndex,
        step:
          kind === "displayslide"
            ? 0
            : this.presenter._slideShowHandler.nCurrentEffect,
      };
      if (at.slide === this.position.slide && at.step === this.position.step)
        return;
      this.position = at;
      this.opts.onPosition?.(this.current);
    });
  }
}

/** The engine's view of the deck (Collabora's PresentationInfo, from getpresentationinfo). */
function presentationInfo(deck: CompiledDeck) {
  const twips = (emu: number) => emu / EMU_PER_TWIP;
  return {
    docWidth: twips(deck.width),
    docHeight: twips(deck.height),
    isEndless: false,
    loopAndRepeatDuration: undefined,
    slides: deck.slides.map((s, index) => ({
      hash: s.id,
      index,
      name: s.name,
      notes: s.notes,
      empty: s.layers.length === 0,
      hidden: s.hidden,
      masterPage: s.master,
      masterPageObjectsVisibility:
        s.showMasterShapes && (deck.masters[s.master]?.layers.length ?? 0) > 0,
      videos: [],
      gifs: [],
      interactions: [],
      transitionDuration: s.transition?.durationMs ?? 0,
      nextSlideDuration: s.advanceAfterMs,
      transitionDirection: s.transition?.forward ?? true,
      transitionType: s.transition?.type,
      transitionSubtype: s.transition?.subtype,
      transitionLabel: s.transition?.label,
      transitionFadeColor: s.transition?.fadeColor,
      background:
        "color" in s.background
          ? {
              isCustom: true,
              fillColor: s.background.color.replace("#", "").toUpperCase(),
            }
          : { isCustom: true, fillColor: "" },
      animations: s.animations ? { root: s.animations } : undefined,
      triggers: s.triggers.map((t) => ({
        hash: t.shape,
        bounds: new DOMRect(
          twips(t.bounds.x),
          twips(t.bounds.y),
          twips(t.bounds.width),
          twips(t.bounds.height),
        ),
      })),
      next: deck.slides[index + 1]?.id,
      prev: deck.slides[index - 1]?.id,
      part: s.id,
      slideWidth: twips(deck.width),
      slideHeight: twips(deck.height),
    })),
  };
}

type Engine = ReturnType<typeof createSlideShow>;

/**
 * The members the engine calls on Collabora's SlideShowPresenter, with the same names.
 * Follow-me mode is off: in the meeting tool every screen is driven from our server.
 */
class DeckPresenter {
  _map: Host["app"]["map"];
  _slideShowHandler: any;
  _slideShowNavigator: any;
  _slideCompositor: any = null;
  _metaPresentation: any = null;
  _slideRenderer: any;
  _slideShowCanvas: HTMLCanvasElement;
  _presentationInfo: any = null;
  _enableA11y = false;
  _isWelcomePresentation = false;
  slideMirrors = new Map();
  onEnd: () => void = () => {};
  private presenting = false;
  private resizeObserver: ResizeObserver;

  constructor(
    private engine: Engine,
    host: Host,
    private container: HTMLElement,
    private message: (msg: string) => void,
  ) {
    this._map = host.app.map;
    this._slideShowHandler = new engine.SlideShowHandler(this);
    this._slideShowNavigator = new engine.SlideShowNavigator(
      this._slideShowHandler,
    );
    this._slideShowNavigator.disable();
    this._slideShowHandler.setNavigator(this._slideShowNavigator);
    this._slideShowNavigator.setPresenter(this);

    const canvas = document.createElement("canvas");
    canvas.className = "slideshow-canvas";
    canvas.style.position = "absolute";
    if (getComputedStyle(container).position === "static")
      container.style.position = "relative";
    container.appendChild(canvas);
    this._slideShowCanvas = canvas;
    this._slideShowHandler.getContext()._canvas = canvas;
    try {
      this._slideRenderer = new engine.SlideRendererGl(canvas);
    } catch {
      this._slideRenderer = new engine.SlideRenderer2d(canvas);
    }
    this.resizeObserver = new ResizeObserver(() => this.centerCanvas());
    this.resizeObserver.observe(container);
  }

  navigator() {
    return this._slideShowNavigator;
  }

  start(info: any, at: { slide: number; step: number }) {
    this.presenting = true;
    this._presentationInfo = info;
    this._slideCompositor = new this.engine.SlideShow.LayersCompositor(this);
    this._metaPresentation = new this.engine.MetaPresentation(
      info,
      this._slideShowHandler,
      this._slideShowNavigator,
    );
    this._slideShowHandler.setMetaPresentation(this._metaPresentation);
    this._slideShowNavigator.setMetaPresentation(this._metaPresentation);
    this._slideCompositor.setMetaPresentation(this._metaPresentation);
    this._slideCompositor.onUpdatePresentationInfo();
    const [w, h] = this._slideCompositor.getCanvasSize();
    this._slideShowCanvas.width = w;
    this._slideShowCanvas.height = h;
    this.centerCanvas();
    this._metaPresentation.getMetaSlides().forEach((meta: any) => {
      meta.animationsHandler
        ?.getAnimatedElementMap()
        .forEach((el: any) => el.updateCanvasSize([w, h]));
    });
    this._slideShowNavigator.enable();
    this._slideShowNavigator.startPresentation(
      at.slide,
      true,
      at.step || undefined,
    );
  }

  /** What SourceEventElement.handleClick does when the shape itself is clicked. */
  trigger(shape: string) {
    const multiplexer = this._slideShowHandler.aEventMultiplexer;
    if (!multiplexer) return;
    multiplexer.notifyEvent(this.engine.EventTrigger.OnClick, shape);
    this._slideShowHandler.update();
  }

  /** Letterbox the canvas into the container, keeping the slide's aspect ratio. */
  centerCanvas() {
    const c = this._slideShowCanvas;
    if (!c.width || !c.height) return;
    const box = this.container.getBoundingClientRect();
    const scale = Math.min(box.width / c.width, box.height / c.height);
    const w = c.width * scale;
    const h = c.height * scale;
    Object.assign(c.style, {
      width: `${w}px`,
      height: `${h}px`,
      left: `${(box.width - w) / 2}px`,
      top: `${(box.height - h) / 2}px`,
    });
  }

  // ---- called by the engine ----

  getCanvas() {
    return this._slideShowCanvas;
  }
  _checkAlreadyPresenting() {
    return this.presenting;
  }
  sendSlideShowFollowMessage(msg: string) {
    this.message(msg);
  }
  isFollower() {
    return false;
  }
  isFollowing() {
    return false;
  }
  setFollowing(_: boolean) {}
  startLoader() {}
  stopLoader() {}
  updateControls() {}
  getVideoRenderer(slideHash: string, videoInfo: unknown) {
    return this._slideCompositor.getVideoRenderer(slideHash, videoInfo);
  }
  endPresentation(_force: boolean) {
    this.onEnd();
  }

  destroy() {
    this.presenting = false;
    this.resizeObserver.disconnect();
    this._slideShowNavigator.quit?.();
    this._slideCompositor?.deleteResources?.();
    this._slideShowCanvas.remove();
  }
}
