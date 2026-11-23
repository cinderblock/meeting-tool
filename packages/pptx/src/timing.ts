// PresentationML timing (<p:timing>) → the animation-node JSON that Collabora Online's
// browser slideshow engine consumes (browser/src/slideshow/engine/animationnodes/
// AnimationNodeInfo.ts). Collabora gets that JSON from LibreOffice core
// (sd/source/ui/unoidl/unomodel.cxx, AnimationsExporter) after oox has imported the PPTX
// (oox/source/ppt/timenode*.cxx, pptfilterhelpers.cxx). This does both steps directly.
//
// Portions follow LibreOffice's oox/source/ppt/pptfilterhelpers.cxx and timenode.cxx
// (MPL-2.0): the attribute-name and filter tables, and the main/interactive sequence
// fix-ups.
import { children, elements, num, path } from "./ooxml.ts";

export interface NodeInfo {
  id: string;
  nodeName: string;
  begin?: string;
  dur?: string;
  end?: string;
  fill?: string;
  restart?: string;
  accelerate?: string;
  decelerate?: string;
  autoreverse?: string;
  repeatCount?: string;
  nodeType?: string;
  presetId?: string;
  presetClass?: string;
  presetSubType?: string;
  groupId?: number;
  initVisible?: boolean;
  children?: NodeInfo[];
  targetElement?: string;
  subItem?: string;
  attributeName?: string;
  values?: string;
  keyTimes?: string;
  formula?: string;
  calcMode?: string;
  from?: string;
  to?: string;
  by?: string;
  additive?: string;
  path?: string;
  transformType?: string;
  colorInterpolation?: string;
  colorInterpolationDirection?: string;
  transitionType?: string;
  transitionSubType?: string;
  transitionMode?: string;
  transitionDirection?: string;
  command?: string;
  /** Things the engine has no field for, kept so nothing is silently dropped. */
  unsupported?: string[];
}

/** One "next" on the clicker: the effects that start together on that click. */
export interface Step {
  effects: {
    presetClass: string;
    presetId: string;
    target: string;
    start: string;
  }[];
}

export interface SlideTiming {
  root: NodeInfo;
  /** Main sequence: steps[0] is what plays when the slide appears, if it starts on its own. */
  autoStart: boolean;
  steps: Step[];
  /** Interactive sequences: click a shape to play. */
  triggers: { shape: string; effects: number }[];
  warnings: string[];
}

const nodeTypes: Record<string, string> = {
  clickEffect: "OnClick",
  withEffect: "WithPrevious",
  afterEffect: "AfterPrevious",
  mainSeq: "MainSequence",
  tmRoot: "TimingRoot",
  interactiveSeq: "InteractiveSequence",
  clickPar: "Default",
  withGroup: "Default",
  afterGroup: "Default",
};

const presetClasses: Record<string, string> = {
  entr: "Entrance",
  exit: "Exit",
  emph: "Emphasis",
  path: "MotionPath",
  verb: "OleAction",
  mediacall: "MediaCall",
};

// pptfilterhelpers.cxx: getAttributeConversionList()
const attributeNames: Record<string, string> = {
  ppt_x: "X",
  ppt_y: "Y",
  ppt_w: "Width",
  ppt_h: "Height",
  ppt_c: "DimColor",
  r: "Rotate",
  xshear: "SkewX",
  fillcolor: "FillColor",
  fillColor: "FillColor",
  "fill.type": "FillStyle",
  "fill.on": "FillOn",
  "stroke.color": "LineColor",
  "stroke.on": "LineStyle",
  "style.color": "CharColor",
  "style.rotation": "Rotate",
  "style.fontWeight": "CharWeight",
  "style.textDecorationUnderline": "CharUnderline",
  "style.fontFamily": "CharFontName",
  "style.fontSize": "CharHeight",
  "style.fontStyle": "CharPosture",
  "style.visibility": "Visibility",
  "style.opacity": "Opacity",
};

// pptfilterhelpers.cxx: transition::getList(). [type, subtype, forward]
const filters: Record<string, [string, string, boolean]> = {
  "wipe(up)": ["BarWipe", "TopToBottom", true],
  "wipe(right)": ["BarWipe", "LeftToRight", false],
  "wipe(left)": ["BarWipe", "LeftToRight", true],
  "wipe(down)": ["BarWipe", "TopToBottom", false],
  "wheel(1)": ["PineWheelWipe", "1Blade", true],
  "wheel(2)": ["PineWheelWipe", "2BladeVertical", true],
  "wheel(3)": ["PineWheelWipe", "3Blade", true],
  "wheel(4)": ["PineWheelWipe", "4Blade", true],
  "wheel(8)": ["PineWheelWipe", "8Blade", true],
  "strips(downLeft)": ["WaterfallWipe", "HorizontalRight", true],
  "strips(upLeft)": ["WaterfallWipe", "HorizontalLeft", false],
  "strips(downRight)": ["WaterfallWipe", "HorizontalLeft", true],
  "strips(upRight)": ["WaterfallWipe", "HorizontalRight", false],
  "barn(inVertical)": ["BarnDoorWipe", "Vertical", false],
  "barn(outVertical)": ["BarnDoorWipe", "Vertical", true],
  "barn(inHorizontal)": ["BarnDoorWipe", "Horizontal", false],
  "barn(outHorizontal)": ["BarnDoorWipe", "Horizontal", true],
  "randombar(vertical)": ["RandomBarWipe", "Vertical", true],
  "randombar(horizontal)": ["RandomBarWipe", "Horizontal", true],
  "checkerboard(down)": ["CheckerBoardWipe", "Down", true],
  "checkerboard(across)": ["CheckerBoardWipe", "Across", true],
  "plus(out)": ["FourBoxWipe", "CornersIn", false],
  "plus(in)": ["FourBoxWipe", "CornersIn", true],
  "diamond(out)": ["IrisWipe", "Diamond", true],
  "diamond(in)": ["IrisWipe", "Diamond", false],
  "circle(out)": ["EllipseWipe", "Horizontal", true],
  "circle(in)": ["EllipseWipe", "Horizontal", false],
  "box(out)": ["IrisWipe", "Rectangle", true],
  "box(in)": ["IrisWipe", "Rectangle", false],
  wedge: ["FanWipe", "CenterTop", true],
  "blinds(vertical)": ["BlindWipe", "Vertical", true],
  "blinds(horizontal)": ["BlindWipe", "Horizontal", true],
  fade: ["Fade", "CrossFade", true],
  "slide(fromTop)": ["SlideWipe", "FromTop", true],
  "slide(fromRight)": ["SlideWipe", "FromRight", true],
  "slide(fromLeft)": ["SlideWipe", "FromLeft", true],
  "slide(fromBottom)": ["SlideWipe", "FromBottom", true],
  dissolve: ["Dissolve", "Default", true],
  image: ["Dissolve", "Default", true],
};

const seconds = (ms: number) => `${ms / 1000}s`;
let unknownNodes = 0;

export function convertTiming(
  timing: Element,
  colors?: (el: Element) => string | undefined,
): SlideTiming {
  resolveColor = colors;
  try {
    return convertTimingImpl(timing);
  } finally {
    resolveColor = undefined;
  }
}

function convertTimingImpl(timing: Element): SlideTiming {
  const warnings: string[] = [];
  const top = [...elements(path(timing, "p:tnLst")!)][0]!;
  const root = convertNode(top, warnings);
  const mainSeq = find(root, (n) => n.nodeType === "MainSequence");
  let autoStart = false;
  const steps: Step[] = [];
  if (mainSeq?.children) {
    // timenode.cxx fixMainSequenceTiming(): each click group starts on "next"; the
    // first starts at 0s when its first effect isn't on-click.
    mainSeq.children.forEach((click, i) => {
      click.begin = "OnNext";
      const first = click.children?.[0]?.children?.[0];
      if (i === 0 && first && first.nodeType !== "OnClick") {
        click.begin = "0s";
        autoStart = true;
      }
      steps.push({ effects: effectsOf(click) });
    });
  }
  const triggers: SlideTiming["triggers"] = [];
  walk(root, (n) => {
    if (n.nodeType !== "InteractiveSequence") return;
    // timenode.cxx fixInteractiveSequenceTiming(): the sequence's begin moves to each child.
    const begin = n.begin;
    delete n.begin;
    for (const c of n.children ?? []) c.begin = begin;
    triggers.push({
      shape: begin?.split(".")[0] ?? "?",
      effects: (n.children ?? []).flatMap(effectsOf).length,
    });
  });
  return { root, autoStart, steps, triggers, warnings };
}

function effectsOf(n: NodeInfo): Step["effects"] {
  const out: Step["effects"] = [];
  walk(n, (e) => {
    if (!e.presetClass) return;
    let target = "";
    walk(e, (b) => void (target ||= b.targetElement ?? ""));
    out.push({
      presetClass: e.presetClass,
      presetId: e.presetId ?? "",
      target,
      start: e.nodeType ?? "",
    });
  });
  return out;
}

function walk(n: NodeInfo, f: (n: NodeInfo) => void) {
  f(n);
  for (const c of n.children ?? []) walk(c, f);
}

function find(n: NodeInfo, f: (n: NodeInfo) => boolean): NodeInfo | undefined {
  if (f(n)) return n;
  for (const c of n.children ?? []) {
    const r = find(c, f);
    if (r) return r;
  }
  return undefined;
}

function convertNode(el: Element, warnings: string[]): NodeInfo {
  switch (el.localName) {
    case "par":
    case "excl": // exclusive: LibreOffice imports it as a parallel container too
    case "seq": {
      const cTn = path(el, "p:cTn")!;
      const node = common(
        cTn,
        el.localName === "seq" ? "Seq" : "Par",
        warnings,
      );
      const list = path(cTn, "p:childTnLst");
      node.children = list
        ? [...elements(list)].map((c) => convertNode(c, warnings))
        : [];
      if (path(cTn, "p:iterate")) {
        const it = path(cTn, "p:iterate")!;
        node.nodeName = "Iterate";
        (node.unsupported ??= []).push(
          `iterate type=${it.getAttribute("type") ?? "el"}`,
        );
      }
      if (node.presetClass) {
        // initVisible: entrances start hidden, exits start shown (what LibreOffice
        // derives from the first Set of visibility).
        if (node.presetClass === "Entrance") node.initVisible = false;
        else if (node.presetClass === "Exit") node.initVisible = true;
      }
      return node;
    }
    case "set":
    case "anim":
    case "animEffect":
    case "animMotion":
    case "animRot":
    case "animScale":
    case "animClr":
    case "cmd":
      return behaviour(el, warnings);
    case "audio":
    case "video": {
      const media = path(el, "p:cMediaNode")!;
      const node = common(
        path(media, "p:cTn")!,
        el.localName === "audio" ? "Audio" : "Command",
        warnings,
      );
      node.targetElement = target(path(media, "p:tgtEl"));
      if (el.localName === "video") node.command = "Play";
      return node;
    }
    default:
      warnings.push(`unknown time node <p:${el.localName}>`);
      return {
        id: `unknown-${++unknownNodes}`,
        nodeName: "Par",
        unsupported: [el.localName ?? "?"],
      };
  }
}

function common(cTn: Element, nodeName: string, warnings: string[]): NodeInfo {
  const node: NodeInfo = { id: `n${cTn.getAttribute("id")}`, nodeName };
  const dur = cTn.getAttribute("dur");
  if (dur)
    node.dur = dur === "indefinite" ? "indefinite" : seconds(Number(dur));
  const fill = cTn.getAttribute("fill");
  if (fill) node.fill = fill;
  const restart = cTn.getAttribute("restart");
  if (restart) node.restart = restart;
  // accel/decel are in thousandths of a percent.
  const accel = num(cTn, "accel");
  if (accel) node.accelerate = String(accel / 100000);
  const decel = num(cTn, "decel");
  if (decel) node.decelerate = String(decel / 100000);
  if (cTn.getAttribute("autoRev") === "1") node.autoreverse = "true";
  const repeat = cTn.getAttribute("repeatCount");
  if (repeat)
    node.repeatCount =
      repeat === "indefinite" ? "indefinite" : String(Number(repeat) / 1000);
  const nodeType = cTn.getAttribute("nodeType");
  if (nodeType) node.nodeType = nodeTypes[nodeType] ?? nodeType;
  const presetClass = cTn.getAttribute("presetClass");
  if (presetClass) {
    node.presetClass = presetClasses[presetClass] ?? presetClass;
    // LibreOffice maps PowerPoint preset numbers to its own effect names
    // (sd's effects.xml). The engine needs only the class; the number is metadata.
    node.presetId = `ppt-${presetClass}-${cTn.getAttribute("presetID")}`;
    node.presetSubType = cTn.getAttribute("presetSubtype") ?? undefined;
  }
  const grp = num(cTn, "grpId");
  if (grp !== undefined) node.groupId = grp;
  const begin = conditions(path(cTn, "p:stCondLst"), warnings);
  if (begin) node.begin = begin;
  const end = conditions(path(cTn, "p:endCondLst"), warnings);
  if (end) node.end = end;
  if (path(cTn, "p:subTnLst"))
    (node.unsupported ??= []).push(
      "subTnLst (sub-time-nodes, e.g. after-effect dim)",
    );
  return node;
}

/** <p:stCondLst>/<p:endCondLst> → the engine's begin/end string. */
function conditions(
  list: Element | undefined,
  warnings: string[],
): string | undefined {
  if (!list) return undefined;
  const parts = children(list, "p", "cond").map((c) => {
    const delay = c.getAttribute("delay");
    const offset =
      delay === "indefinite"
        ? "indefinite"
        : delay
          ? seconds(Number(delay))
          : "";
    const evt = c.getAttribute("evt");
    const tn = path(c, "p:tn")?.getAttribute("val");
    if (!evt) return offset || "0s";
    const plus = offset && offset !== "indefinite" ? `+${offset}` : "";
    switch (evt) {
      case "onBegin":
      case "begin":
        return tn ? `n${tn}.BeginEvent${plus}` : `OnBegin${plus}`;
      case "onEnd":
      case "end":
        return tn ? `n${tn}.EndEvent${plus}` : `OnEnd${plus}`;
      case "onClick":
        return `${target(path(c, "p:tgtEl"))}.OnClick${plus}`;
      case "onNext":
        return "OnNext";
      case "onPrev":
        return "OnPrev";
      default:
        warnings.push(`condition evt=${evt} not supported`);
        return offset || "0s";
    }
  });
  return parts.join(";");
}

/** <p:tgtEl> → a target id: s<spid>, or s<spid>.p<n> for one paragraph. */
function target(tgtEl: Element | undefined): string {
  const sp = path(tgtEl, "p:spTgt");
  if (!sp) return path(tgtEl, "p:sldTgt") ? "slide" : "?";
  const id = `s${sp.getAttribute("spid")}`;
  const pRg = path(sp, "p:txEl", "p:pRg");
  if (pRg) {
    const [st, end] = [num(pRg, "st")!, num(pRg, "end")!];
    return st === end ? `${id}.p${st}` : `${id}.p${st}-${end}`;
  }
  if (path(sp, "p:bg")) return `${id}.background`;
  return id;
}

function value(v: Element | undefined): string | undefined {
  const inner = v && [...elements(v)][0];
  if (!inner) return undefined;
  if (inner.localName === "clrVal" || inner.localName?.endsWith("Clr"))
    return color(inner);
  return inner.getAttribute("val") ?? undefined;
}

/**
 * Resolves colour elements for the slide being converted; set by convertTiming for the
 * duration of one (synchronous) conversion.
 */
let resolveColor: ((el: Element) => string | undefined) | undefined;

function color(el: Element): string {
  const c = el.localName === "clrVal" ? [...elements(el)][0]! : el;
  const resolved = resolveColor?.(c);
  if (resolved) return resolved;
  if (c.localName === "srgbClr") return `#${c.getAttribute("val")}`;
  return "#000000";
}

function behaviour(el: Element, warnings: string[]): NodeInfo {
  const cBhvr = path(el, "p:cBhvr")!;
  const names: Record<string, string> = {
    set: "Set",
    anim: "Animate",
    animEffect: "TransitionFilter",
    animMotion: "AnimateMotion",
    animRot: "AnimateTransform",
    animScale: "AnimateTransform",
    animClr: "AnimateColor",
    cmd: "Command",
  };
  const node = common(
    path(cBhvr, "p:cTn")!,
    names[el.localName ?? ""]!,
    warnings,
  );
  node.targetElement = target(path(cBhvr, "p:tgtEl"));
  if (node.targetElement.includes(".p")) node.subItem = "OnlyText";
  const attr = path(cBhvr, "p:attrNameLst", "p:attrName")?.textContent?.trim();
  if (attr) node.attributeName = attributeNames[attr] ?? attr;
  if (cBhvr.getAttribute("additive"))
    node.additive = cBhvr.getAttribute("additive")!;

  switch (el.localName) {
    case "set":
      node.to = value(path(el, "p:to"));
      break;
    case "anim": {
      node.calcMode =
        el.getAttribute("calcmode") === "fmla"
          ? "linear"
          : (el.getAttribute("calcmode") ?? undefined);
      if (el.getAttribute("from"))
        node.from = convertMeasure(el.getAttribute("from")!);
      if (el.getAttribute("to"))
        node.to = convertMeasure(el.getAttribute("to")!);
      if (el.getAttribute("by"))
        node.by = convertMeasure(el.getAttribute("by")!);
      const tavs = children(path(el, "p:tavLst"), "p", "tav");
      if (tavs.length) {
        node.keyTimes = tavs
          .map((t) => String((num(t, "tm") ?? 0) / 100000))
          .join(";");
        node.values = tavs
          .map((t) => convertMeasure(value(path(t, "p:val")) ?? ""))
          .join(";");
        const fmla = tavs.map((t) => t.getAttribute("fmla")).find(Boolean);
        if (fmla) node.formula = convertMeasure(fmla);
      }
      break;
    }
    case "animEffect": {
      const filter = el.getAttribute("filter") ?? "";
      const f = filters[filter];
      if (!f) warnings.push(`animEffect filter "${filter}" has no mapping`);
      const [type, sub, forward] = f ?? ["Fade", "CrossFade", true];
      node.transitionType = type;
      node.transitionSubType = sub;
      node.transitionMode = el.getAttribute("transition") ?? "in";
      node.transitionDirection = forward ? "forward" : "reverse";
      break;
    }
    case "animMotion":
      // LibreOffice's exporter names no attribute for motion paths.
      delete node.attributeName;
      node.path = convertPath(el.getAttribute("path") ?? "");
      if (el.getAttribute("origin") === "layout")
        (node.unsupported ??= []).push("motion origin=layout");
      break;
    case "animRot":
      // As LibreOffice's exporter (unomodel.cxx exportAnimate): transforms are "transform".
      node.attributeName = "transform";
      node.transformType = "Rotate";
      // angles are in 60000ths of a degree
      for (const k of ["by", "from", "to"] as const)
        if (el.getAttribute(k)) node[k] = String(num(el, k)! / 60000);
      break;
    case "animScale": {
      node.attributeName = "transform";
      node.transformType = "Scale";
      for (const k of ["by", "from", "to"] as const) {
        const pt = path(el, `p:${k}`);
        if (pt) node[k] = `${num(pt, "x")! / 100000},${num(pt, "y")! / 100000}`;
      }
      break;
    }
    case "animClr": {
      node.colorInterpolation = el.getAttribute("clrSpc") ?? "rgb";
      node.colorInterpolationDirection =
        el.getAttribute("dir") === "ccw" ? "counter-clockwise" : "clockwise";
      for (const k of ["by", "from", "to"] as const) {
        const c = path(el, `p:${k}`);
        if (c && [...elements(c)][0]) node[k] = color([...elements(c)][0]!);
      }
      break;
    }
    case "cmd":
      node.command = `${el.getAttribute("type")}:${el.getAttribute("cmd")}`;
      break;
  }
  return node;
}

/** pptfilterhelpers.cxx convertMeasure(): #ppt_x → x, ppt_w → width, ... */
function convertMeasure(s: string): string {
  return s.replace(
    /#?ppt_([xywh])/g,
    (_, c: string) => ({ x: "x", y: "y", w: "width", h: "height" })[c]!,
  );
}

/** PowerPoint motion paths are SVG-like, in slide fractions, ending with "E". */
function convertPath(d: string): string {
  return d.replace(/\bE\b/g, "").trim();
}
