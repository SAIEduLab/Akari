import { AkariError, clamp, compactOutsideString, cpLen, normalizeCharsOutsideString, normalizeSource, splitComment } from './02-language-contracts.ts';
import { formatCondition, isConditionValue, parseCondition, parseExpression } from './04-syntax-expressions.ts';
import { EVERYONE_WORDS, LEAD_WORDS, readSentenceHeading } from './04-syntax-sentences.ts';
import { indentWidth, readBlockHead } from './04-syntax-scripts.ts';
import { formatExpression } from './06-source-formatting.ts';

import type { Symbols } from '../types/compiled.d.ts';
import type { ConditionForm } from '../types/parse.d.ts';
import type { Project } from '../types/project.d.ts';
import type { CompareExpression, Expression, LogicalExpression } from '../types/syntax.d.ts';
import type { CompareOp } from '../types/syntax-base.d.ts';

// 11 — Structured code flow: resilient outline, virtual doc mapper, fade-able tracks,
// line-card surface, inline gate drawer, bottom action dock, AST Enter & 2-stage Backspace.

export type CodeFlowFadeMode = 'full' | 'light' | 'none';
export type CodeFlowPhase = 'ring' | 'tree' | 'else' | 'trigger' | 'plain';
export type CodeFlowSubjectState = 'same' | 'switch' | 'multi';
export type CodeFlowControlKind = 'IfStatement' | 'Else' | 'RepeatCount' | 'RepeatWhile' | 'RepeatUntil' | 'Forever' | 'ForEach' | 'Heading' | 'ContinuousRule';
export type CodeFlowConditionKind = 'if' | 'while' | 'until';
export type CodeFlowSoftType = 'number' | 'text' | 'condition' | 'any';

export interface ResilientRail { readonly phase: 'ring' | 'tree' | 'else' | 'trigger'; readonly lineNo: number; readonly indent: number; readonly depth: 0 | 1 | 2; readonly isForever: boolean }
export interface ResilientClosedBlock { readonly phase: 'ring' | 'tree' | 'else'; readonly lineNo: number; readonly indent: number; readonly depth: 0 | 1 | 2; readonly isForever: boolean }
export interface ResilientOutlineLine {
  readonly index: number; readonly lineNo: number; readonly endLineNo: number; readonly start: number; readonly end: number;
  readonly raw: string; readonly code: string; readonly comment: string;
  readonly indent: number; readonly indentChars: number; readonly hasTab: boolean;
  readonly depth: 0 | 1 | 2; readonly rawDepth: number;
  readonly phase: CodeFlowPhase; readonly enclosingPhase: 'ring' | 'tree' | 'else' | 'trigger' | null;
  readonly controlKind: CodeFlowControlKind | null;
  readonly isForever: boolean; readonly isRepeatPrevious: boolean; readonly isInlineContainer: boolean;
  readonly isForEachBinder: boolean; readonly isEmptyChildDraft: boolean;
  readonly actorName: string | null; readonly subjectState: CodeFlowSubjectState;
  readonly closesLoop: boolean; readonly closesBranch: boolean;
  readonly isConditionLine: boolean; readonly conditionKind: CodeFlowConditionKind | null;
  readonly hasError: boolean; readonly opensBlock: boolean;
  readonly parentLineNo: number | null; readonly repeatCountLiteral: number | null;
  readonly rails: readonly ResilientRail[]; readonly closedBlocks: readonly ResilientClosedBlock[];
}
export interface ResilientOutlineOptions {
  readonly symbols?: Symbols | null; readonly actorNames?: readonly string[];
  readonly meijin?: boolean; readonly errorLines?: ReadonlySet<number>;
}
export interface ResilientOutline {
  readonly lines: readonly ResilientOutlineLine[]; readonly physicalLineCount: number; readonly logicalLineCount: number;
  readonly multiActor: boolean; readonly actorPalette: ReadonlyMap<string, string>;
  readonly exceedsTwoLevels: boolean; readonly overScaleLimit: boolean;
}
export interface VirtualDocCard {
  readonly index: number; readonly lineNo: number; readonly endLineNo: number; readonly start: number; readonly end: number;
  readonly raw: string; readonly separator: string; readonly indentPrefix: string;
  readonly indentChars: number; readonly indentWidth: number; readonly bodyText: string;
}
export interface VirtualDocPoint { readonly cardIndex: number; readonly localOffset: number; readonly bodyOffset: number; readonly lineNo: number }
export interface VirtualDocMapper {
  readonly source: string; readonly newline: string; readonly cardCount: number; readonly cards: readonly VirtualDocCard[];
  toLocal(globalOffset: number): VirtualDocPoint;
  toGlobal(cardIndex: number, localOffset: number): number;
  bodyToGlobal(cardIndex: number, bodyOffset: number): number;
  lineToCard(lineNo: number): number;
  replaceCard(cardIndex: number, text: string, options?: { keepIndent?: boolean }): string;
  replaceRange(fromCard: number, toCard: number, lines: readonly string[]): string;
  insertCardsAfter(cardIndex: number, lines: readonly string[]): string;
  deleteCard(cardIndex: number): string;
}
export interface CodeFlowLineMetric { readonly top: number; readonly height: number }
export interface CodeFlowLineLayout { readonly source: string; readonly key: string; readonly lines: readonly CodeFlowLineMetric[]; readonly height: number }
export interface CodeFlowRuntimeTrace {
  readonly activeLine: number | null; readonly key?: string | null;
  readonly branchOutcomes?: ReadonlyMap<number, boolean>;
  readonly loopProgress?: ReadonlyMap<number, { readonly iteration: number; readonly total: number | null }>;
  readonly varDeltas?: ReadonlyMap<number, { readonly name: string; readonly beforeText: string; readonly afterText: string }>;
  readonly evalNotes?: ReadonlyMap<number, string>;
}
export interface CodeFlowHost {
  readonly shell: HTMLElement; readonly editor: HTMLTextAreaElement; readonly gutter: HTMLElement;
  readonly getSource: () => string; readonly getOwnerKey: () => string; readonly getLineLayout: () => CodeFlowLineLayout | null;
  readonly getSymbols: () => Symbols | null; readonly getProject: () => Project | null;
  readonly getActorNames: () => readonly string[]; readonly getErrorLines: () => ReadonlySet<number>;
  readonly getLevel: () => string; readonly isMeijin: () => boolean; readonly isLocked: () => boolean; readonly isCodeMode: () => boolean;
  readonly isComposing: (el: Element | null) => boolean; readonly setComposing: (el: Element, composing: boolean) => void;
  readonly commitSource: (nextSource: string, options?: { readonly atomic?: boolean; readonly fromInput?: boolean; readonly selectionStart?: number; readonly selectionEnd?: number }) => void;
  readonly notify: (message: string) => void; readonly undo: () => void; readonly redo: () => void;
}
export interface CodeFlowController {
  refresh(): void; syncScroll(): void; syncLevel(level: string, isMeijin: boolean): void;
  setFadeMode(mode: CodeFlowFadeMode, persist?: boolean): void; getFadeMode(): CodeFlowFadeMode;
  setCardMode(on: boolean): void; isCardMode(): boolean; focusActiveCard(): boolean;
  openGateDrawer(lineNo?: number): boolean; closeGateDrawer(): void;
  scrollToAnchor(lineNo: number, options?: { readonly preferParent?: boolean; readonly viewportOffsetRatio?: number }): void;
  applyRuntimeTrace(trace: CodeFlowRuntimeTrace | null): void;
  getOutline(): ResilientOutline; destroy(): void;
}
export interface CodeFlowGatePredicate {
  readonly id: number; readonly mode: 'compare' | 'raw';
  leftText: string; op: CompareOp; rightText: string; rawText: string; negated: boolean;
}
export interface CodeFlowGateItem {
  readonly id: number; readonly kind: 'predicate' | 'group';
  predicate?: CodeFlowGatePredicate; op?: 'AND' | 'OR'; predicates?: CodeFlowGatePredicate[];
}
export interface CodeFlowGateModel {
  readonly lineNo: number; readonly cardIndex: number; readonly form: CodeFlowConditionKind; readonly waitUntil: boolean;
  readonly indentPrefix: string; readonly actorPrefix: string; readonly inlineSuffix: string;
  readonly trailingStop: boolean; readonly comment: string;
  op: 'AND' | 'OR'; items: CodeFlowGateItem[]; readonly tooDeep: boolean; readonly parseFailed: boolean; readonly rawCondition: string;
}

interface SafeLogicalLine {
  readonly raw: string; readonly start: number; readonly end: number;
  readonly lineNo: number; readonly endLineNo: number; readonly separator: string; readonly code: string; readonly comment: string;
}
interface OutlineStackFrame {
  readonly phase: 'ring' | 'tree' | 'else' | 'trigger'; readonly controlKind: CodeFlowControlKind;
  readonly lineNo: number; readonly indent: number; readonly depth: 0 | 1 | 2; readonly isForever: boolean;
  lastChildIdx: number; hasCodeChild: boolean; actorName: string | null;
}
type MutableOutlineLine = Omit<ResilientOutlineLine, 'closesLoop' | 'closesBranch' | 'rails' | 'closedBlocks'> & {
  closesLoop: boolean; closesBranch: boolean; rails: ResilientRail[]; closedBlocks: ResilientClosedBlock[];
};
interface LineClassification {
  phase: CodeFlowPhase; controlKind: CodeFlowControlKind | null; opensBlock: boolean;
  isForever: boolean; isRepeatPrevious: boolean; isInlineContainer: boolean; isForEachBinder: boolean;
  isConditionLine: boolean; conditionKind: CodeFlowConditionKind | null;
  repeatCountLiteral: number | null; actorName: string | null; multiSubject: boolean; isEveryoneWait: boolean;
}

const CODE_FLOW_VIRTUAL_THRESHOLD = 200;
const CODE_FLOW_DEGRADE_LINES = 1000;
const CODE_FLOW_DEGRADE_CHARS = 85000;
const CODE_FLOW_ACTOR_COLORS: readonly string[] = Object.freeze(['#0f766e', '#b45309', '#1d4ed8', '#9333ea', '#be123c', '#15803d']);
const CODE_FLOW_COMPARE_OPS: readonly { readonly op: CompareOp; readonly label: string }[] = Object.freeze([
  { op: 'GTE', label: '以上' }, { op: 'LTE', label: '以下' }, { op: 'GT', label: 'より大きい' },
  { op: 'LT', label: 'より小さい' }, { op: 'EQ', label: 'と同じ' }, { op: 'NEQ', label: 'とちがう' },
]);
const CODE_FLOW_NUMBER_SENSORS = new Set<string>(['横位置', '縦位置', '方向', '大きさ', '衣装番号', '背景番号', 'タイマー', 'マウスの横位置', 'マウスの縦位置', '音量', '音程', 'DISTANCE_TO']);
const CODE_FLOW_TEXT_SENSORS = new Set<string>(['答え', '押されたキー', '受け取った知らせ', '衣装名', '背景名', '以前の背景名', '新しい背景名', '以前の値', '新しい値', 'INPUT_VALUE']);
const CODE_FLOW_NUMBER_BUILTINS = new Set<string>(['乱数', '余り', '四捨五入', '切り上げ', '切り捨て', '絶対値', '平方根', '正弦', '余弦', '正接', '逆正弦', '逆余弦', '逆正接', '自然対数', '常用対数', '指数', '数', '最小', '最大', 'INDEX_OF', 'LENGTH', 'STRING_LENGTH']);

const CODE_FLOW_LEAD_RE = new RegExp('^(?:' + LEAD_WORDS + ')、?');
const CODE_FLOW_BOUNCE_RE = /^(?:[^、。]+?[はが]、?)?(?:もし、?)?(?:画面の(?:はし|端)|端)に(?:ふれ|触れ)[^、]*、?(?:はね返|跳ね返)(?:る|ります|って)/;
const CODE_FLOW_HEADING_RE = /(?:作品を動かした|おされた|押された|クリックされた|キーがおされた|キーが押された|合図を受けた|知らせを受けた|はいけいが.+に(?:かわった|変わった)|中身が(?:かわった|変わった)|コピーができた|ふれた|触れた|になった)(?:とき|たび|ごとに)、?$/;
const CODE_FLOW_ELSE_RE = /^(?:そうでなければ|でなければ|それ以外なら|そうでないなら|そうでなかったら)(?:、(.*))?$/;
const CODE_FLOW_FOREVER_RE = /^(?:次のことを)?ずっと(?:くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)$/;
const CODE_FLOW_FOREVER_INLINE_RE = /^(?!次のことを).+ことをずっと(?:くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)$/;
const CODE_FLOW_REPEAT_PREV_RE = /^これを(.+?)回(?:くり返す|くり返します|繰り返す|繰り返します|くりかえす)$/;
const CODE_FLOW_REPEAT_INLINE_RE = /^(?!次のことを).+ことを.+回(?:くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)$/;
const CODE_FLOW_REPEAT_COUNT_RE = /^(?:次のことを)?(.+?)回(?:だけ)?(?:、次のことを|、)?(?:くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)$/;
const CODE_FLOW_WHILE_UNTIL_INLINE_RE = /^(.+(?:あいだ|間|まで))、(?!次のことを)(.+)ことを(?:くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)$/;
const CODE_FLOW_WHILE_UNTIL_RE = /^(.+(?:あいだ|間|まで))(?:、(?:次のことを)?(?:くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)?|(?:次のことを)?(?:くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします))$/;
const CODE_FLOW_FOREACH_RE = /^(.+?)(?:(?:の中身)?を(?:先頭から)?(?:一つずつ|1つずつ)見て、次のことを(?:行う|行います)|の各要素を.+として、?(?:次のことを)?(?:くり返す|繰り返す|くりかえす))$/;
const CODE_FLOW_FOREACH_BINDER_RE = /^この中では、?今見ているものを.+?と(?:よぶ|呼ぶ)$/;
const CODE_FLOW_WAIT_RE = /(?:秒(?:間|だけ)?(?:待つ|まつ)|まで(?:待つ|まつ)|終わるまで(?:待つ|まつ))$/;
const CODE_FLOW_CONTINUOUS_RE = /(?:動き続ける|動かし続ける)$/;

let codeFlowGateIdSeq = 1;

export function createEmptyCodeFlowTrace(): CodeFlowRuntimeTrace {
  return {
    activeLine: null, key: null,
    branchOutcomes: new Map<number, boolean>(),
    loopProgress: new Map<number, { readonly iteration: number; readonly total: number | null }>(),
    varDeltas: new Map<number, { readonly name: string; readonly beforeText: string; readonly afterText: string }>(),
    evalNotes: new Map<number, string>(),
  };
}

const codeFlowAsTextArea = (el: EventTarget | null): HTMLTextAreaElement | null => (el instanceof Element && el.tagName === 'TEXTAREA' ? (el as HTMLTextAreaElement) : null);
const codeFlowAsInput = (el: EventTarget | null): HTMLInputElement | null => (el instanceof Element && el.tagName === 'INPUT' ? (el as HTMLInputElement) : null);
const codeFlowAsButton = (el: EventTarget | null): HTMLButtonElement | null => (el instanceof Element && el.tagName === 'BUTTON' ? (el as HTMLButtonElement) : null);
const codeFlowAsElement = (el: EventTarget | null): HTMLElement | null => (el instanceof Element ? (el as HTMLElement) : null);

function codeFlowScanQuotes(text: string, initialQuote = '', maskOut?: string[]): { quote: string; commentAt: number } {
  let quote = initialQuote;
  const stack: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (maskOut) maskOut[i] = '\u0001';
      if ((quote === '」' || quote === '』') && ch === '\\') { if (i + 1 < text.length) { i++; if (maskOut) maskOut[i] = '\u0001'; } continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '※') { if (maskOut) for (let j = i; j < text.length; j++) maskOut[j] = '\u0001'; return { quote: '', commentAt: i }; }
    if (ch === '「' || ch === '『' || ch === '【') { quote = ch === '「' ? '」' : ch === '『' ? '』' : '】'; if (maskOut) maskOut[i] = '\u0001'; continue; }
    if (maskOut) {
      if (ch === '（' || ch === '［') { stack.push(ch === '（' ? '）' : '］'); maskOut[i] = '\u0001'; }
      else if (ch === '）' || ch === '］') { if (stack.length && stack[stack.length - 1] === ch) stack.pop(); maskOut[i] = '\u0001'; }
      else if (stack.length) maskOut[i] = '\u0001';
    }
  }
  return { quote, commentAt: -1 };
}

function codeFlowSafeMask(text: string): string {
  if (!text) return '';
  const out = text.split('');
  codeFlowScanQuotes(text, '', out);
  return out.join('');
}
const codeFlowHasOpenQuote = (text: string): boolean => codeFlowScanQuotes(text).quote !== '';

function codeFlowSplitCommentSafe(raw: string): { code: string; comment: string } {
  try { return splitComment(raw); } catch (error) {
    if (!(error instanceof AkariError)) throw error;
    const { commentAt } = codeFlowScanQuotes(raw);
    return commentAt >= 0 ? { code: raw.slice(0, commentAt), comment: raw.slice(commentAt) } : { code: raw, comment: '' };
  }
}
function codeFlowNormalizeSafe(text: string): string {
  try { return normalizeCharsOutsideString(text).trim().replace(/。$/, ''); } catch (error) {
    if (!(error instanceof AkariError)) throw error;
    return text.trim().replace(/。$/, '');
  }
}
function codeFlowCompactSafe(code: string): string {
  try { return compactOutsideString(code); } catch (error) {
    if (!(error instanceof AkariError)) throw error;
    return code.replace(/[ \t]/g, '');
  }
}

function codeFlowSafeSplitLines(source: string): { lines: SafeLogicalLine[]; physicalCount: number; newline: string } {
  const text = String(source ?? '');
  const newline = text.includes('\r\n') ? '\r\n' : text.includes('\r') ? '\r' : '\n';
  const physical: { raw: string; start: number; end: number; lineNo: number; separator: string }[] = [];
  let pos = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === '\r' || text[i] === '\n') {
      let sep = '';
      if (i < text.length) {
        if (text[i] === '\r' && text[i + 1] === '\n') { sep = '\r\n'; i++; }
        else sep = text[i];
      }
      const lineEnd = i - (sep.length === 2 ? 1 : 0);
      physical.push({ raw: text.slice(pos, lineEnd), start: pos, end: lineEnd, lineNo: physical.length + 1, separator: sep });
      pos = i + 1;
    }
  }
  try {
    const out: SafeLogicalLine[] = [];
    for (const row of normalizeSource(text).lines) {
      if (row.continuation) continue;
      const endLineNo = row.endLine ?? row.lineNo;
      out.push({ raw: row.raw, start: row.start, end: row.end, lineNo: row.lineNo, endLineNo, separator: physical[endLineNo - 1]?.separator || '', code: row.code, comment: row.comment });
    }
    return { lines: out, physicalCount: physical.length, newline };
  } catch (error) {
    if (!(error instanceof AkariError)) throw error;
  }
  const out: SafeLogicalLine[] = [];
  let quote = '', first = 0;
  for (let i = 0; i < physical.length; i++) {
    const row = physical[i];
    quote = codeFlowScanQuotes(row.raw, quote).quote;
    if (quote && i + 1 < physical.length) continue;
    const startRow = physical[first];
    const raw = text.slice(startRow.start, row.end);
    const parts = codeFlowSplitCommentSafe(raw);
    out.push({ raw, start: startRow.start, end: row.end, lineNo: startRow.lineNo, endLineNo: row.lineNo, separator: row.separator, code: codeFlowNormalizeSafe(parts.code), comment: parts.comment });
    first = i + 1;
  }
  return { lines: out, physicalCount: physical.length, newline };
}

function codeFlowExtractActor(compact: string, mask: string, actorNames: readonly string[]): { actorName: string | null; restCode: string; restMask: string; multi: boolean } {
  if (!compact) return { actorName: null, restCode: compact, restMask: mask, multi: false };
  if (/^(?:次のことを同時に始める|みんな(?:は|が|で|も)、?)/.test(mask)) return { actorName: null, restCode: compact, restMask: mask, multi: /^次のことを同時に始める/.test(mask) };
  const sortedNames = actorNames.length > 1 ? [...actorNames].sort((a, b) => b.length - a.length) : actorNames;
  for (const name of sortedNames) {
    if (!name) continue;
    for (const prefix of [name, '【' + name + '】']) {
      if (compact.startsWith(prefix + 'は')) {
        const after = prefix.length + 1 + (compact[prefix.length + 1] === '、' ? 1 : 0);
        if (after < compact.length) return { actorName: name, restCode: compact.slice(after), restMask: mask.slice(after), multi: false };
      }
      if (compact.startsWith(prefix + 'と')) {
        const rest = compact.slice(prefix.length + 1);
        if (sortedNames.some(o => o && o !== name && (rest.startsWith(o + 'は') || rest.startsWith('【' + o + '】は')))) {
          return { actorName: name, restCode: compact, restMask: mask, multi: true };
        }
      }
    }
  }
  const explicit = /^(【([^】]+)】|([^、。「」【】\s]{1,16}))は、(.+)$/.exec(compact);
  if (explicit) {
    const candidate = explicit[2] || explicit[3];
    if (candidate && candidate !== 'この中で' && !EVERYONE_WORDS.includes(candidate)) {
      const rest = explicit[4], offset = compact.length - rest.length;
      if (actorNames.includes(candidate) || candidate === '自分' || /^(?:もし|ずっと|\d+回|.+?(?:あいだ|間|まで)|.+?くり返す)/.test(mask.slice(offset))) {
        return { actorName: candidate, restCode: rest, restMask: mask.slice(offset), multi: false };
      }
    }
  }
  return { actorName: null, restCode: compact, restMask: mask, multi: false };
}

function codeFlowClassifyLine(rawCode: string, indent: number, options: ResilientOutlineOptions, actorNames: readonly string[]): LineClassification {
  const base: LineClassification = {
    phase: 'plain', controlKind: null, opensBlock: false, isForever: false, isRepeatPrevious: false, isInlineContainer: false,
    isForEachBinder: false, isConditionLine: false, conditionKind: null, repeatCountLiteral: null, actorName: null, multiSubject: false, isEveryoneWait: false,
  };
  if (!rawCode) return base;
  const compact = codeFlowCompactSafe(rawCode), fullMask = codeFlowSafeMask(compact);
  if (!compact) return base;

  const lead = CODE_FLOW_LEAD_RE.exec(fullMask);
  const extracted = codeFlowExtractActor(lead ? compact.slice(lead[0].length) : compact, lead ? fullMask.slice(lead[0].length) : fullMask, actorNames);
  const code = extracted.restCode, mask = extracted.restMask;
  base.actorName = extracted.actorName;
  base.multiSubject = extracted.multi;
  base.isEveryoneWait = CODE_FLOW_WAIT_RE.test(mask) && !extracted.actorName;

  if (CODE_FLOW_FOREACH_BINDER_RE.test(mask)) return { ...base, isForEachBinder: true };
  if (indent === 0) {
    let headingRead: ReturnType<typeof readSentenceHeading> = null;
    try { headingRead = readSentenceHeading(compact, options.symbols || null, null, { meijin: options.meijin }); }
    catch (error) { if (!(error instanceof AkariError)) throw error; }
    if (headingRead) return { ...base, phase: 'trigger', controlKind: 'Heading', opensBlock: !headingRead.body?.text, isInlineContainer: !!headingRead.body?.text };
    if (CODE_FLOW_HEADING_RE.test(fullMask) || /(?:とき|たびに|ごとに)、$/.test(fullMask)) return { ...base, phase: 'trigger', controlKind: 'Heading', opensBlock: true };
  }
  if (CODE_FLOW_CONTINUOUS_RE.test(mask)) return { ...base, phase: 'trigger', controlKind: 'ContinuousRule' };
  if (CODE_FLOW_REPEAT_PREV_RE.test(mask)) {
    const m = /^[0-9]+$/.exec(code.slice(3, code.indexOf('回')));
    return { ...base, phase: 'ring', controlKind: 'RepeatCount', isRepeatPrevious: true, repeatCountLiteral: m ? Number(m[0]) : null };
  }
  const elseMatch = CODE_FLOW_ELSE_RE.exec(mask);
  if (elseMatch) {
    const tail = (elseMatch[1] || '').trim(), inline = tail.length > 0 && tail !== '次のことをする';
    return { ...base, phase: 'else', controlKind: 'Else', opensBlock: !inline, isInlineContainer: inline };
  }
  if (!CODE_FLOW_BOUNCE_RE.test(mask)) {
    if (mask.startsWith('もし')) {
      const comma = mask.indexOf('、');
      if (comma >= 0 || /(?:なら(?:ば)?|れば|えば|てば|たら|とき|ときは)$/.test(mask)) {
        const tail = comma >= 0 ? code.slice(comma + 1).trim() : '', inline = tail.length > 0 && tail !== '次のことをする';
        return { ...base, phase: 'tree', controlKind: 'IfStatement', opensBlock: !inline, isInlineContainer: inline, isConditionLine: true, conditionKind: 'if' };
      }
    }
    const implicitIf = /^(.+?(?:なら(?:ば)?|れば|えば|てば))(?:、(.*))?$/.exec(mask);
    if (implicitIf && !CODE_FLOW_HEADING_RE.test(mask)) {
      const tail = (implicitIf[2] || '').trim(), inline = tail.length > 0 && tail !== '次のことをする';
      return { ...base, phase: 'tree', controlKind: 'IfStatement', opensBlock: !inline, isInlineContainer: inline, isConditionLine: true, conditionKind: 'if' };
    }
  }
  if (CODE_FLOW_FOREVER_RE.test(mask)) return { ...base, phase: 'ring', controlKind: 'Forever', opensBlock: true, isForever: true };
  if (CODE_FLOW_FOREVER_INLINE_RE.test(mask)) return { ...base, phase: 'ring', controlKind: 'Forever', isForever: true, isInlineContainer: true };
  if (CODE_FLOW_FOREACH_RE.test(mask)) return { ...base, phase: 'ring', controlKind: 'ForEach', opensBlock: true };
  const wuInline = CODE_FLOW_WHILE_UNTIL_INLINE_RE.exec(mask);
  if (wuInline) { const u = wuInline[1].endsWith('まで'); return { ...base, phase: 'ring', controlKind: u ? 'RepeatUntil' : 'RepeatWhile', isInlineContainer: true, isConditionLine: true, conditionKind: u ? 'until' : 'while' }; }
  const wu = CODE_FLOW_WHILE_UNTIL_RE.exec(mask);
  if (wu) { const u = wu[1].endsWith('まで'); return { ...base, phase: 'ring', controlKind: u ? 'RepeatUntil' : 'RepeatWhile', opensBlock: true, isConditionLine: true, conditionKind: u ? 'until' : 'while' }; }
  if (CODE_FLOW_REPEAT_INLINE_RE.test(mask)) {
    const m = /ことを([0-9]+)回/.exec(code);
    return { ...base, phase: 'ring', controlKind: 'RepeatCount', isInlineContainer: true, repeatCountLiteral: m ? Number(m[1]) : null };
  }
  if (CODE_FLOW_REPEAT_COUNT_RE.test(mask)) {
    const m = /^[0-9]+$/.exec(code.slice(code.startsWith('次のことを') ? 5 : 0, code.indexOf('回')));
    return { ...base, phase: 'ring', controlKind: 'RepeatCount', opensBlock: true, repeatCountLiteral: m ? Number(m[0]) : null };
  }
  if (/まで(?:待つ|まつ)$/.test(mask)) return { ...base, isConditionLine: true, conditionKind: 'until' };
  return base;
}

export function buildResilientOutline(source: string, options: ResilientOutlineOptions = {}): ResilientOutline {
  const split = codeFlowSafeSplitLines(source);
  const rawLines = split.lines;
  const actorNames = options.actorNames || options.symbols?.project?.components?.map(c => c.name) || [];
  const errorLines = options.errorLines || new Set<number>();

  const nextCodeIndent = new Int32Array(rawLines.length);
  let upcomingIndent = -1;
  for (let i = rawLines.length - 1; i >= 0; i--) {
    nextCodeIndent[i] = upcomingIndent;
    if (rawLines[i].code) upcomingIndent = indentWidth(/^[ \t\u3000]*/u.exec(rawLines[i].raw)![0].replace(/\t/g, '  '));
  }

  const out: MutableOutlineLine[] = [], stack: OutlineStackFrame[] = [], actorOrder: string[] = [];
  const registerActor = (name: string | null) => { if (name && !actorOrder.includes(name)) actorOrder.push(name); };
  let currentActor: string | null = null, exceedsTwoLevels = false;
  const snapRails = (): ResilientRail[] => stack.map(f => ({ phase: f.phase, lineNo: f.lineNo, indent: f.indent, depth: f.depth, isForever: f.isForever }));

  const popFrame = (closingForElse: boolean) => {
    const frame = stack.pop();
    if (!frame || frame.phase === 'trigger' || (closingForElse && frame.phase === 'tree')) return;
    const target = frame.lastChildIdx >= 0 ? out[frame.lastChildIdx] : undefined;
    if (target) {
      target.closedBlocks.push({ phase: frame.phase, lineNo: frame.lineNo, indent: frame.indent, depth: frame.depth, isForever: frame.isForever });
      if (frame.phase === 'ring') target.closesLoop = true;
      else target.closesBranch = true;
    }
  };

  for (let i = 0; i < rawLines.length; i++) {
    const row = rawLines[i];
    const leadText = /^[ \t\u3000]*/u.exec(row.raw)![0];
    const indent = indentWidth(leadText.replace(/\t/g, '  '));
    const isBlank = !row.code && !row.comment, isCommentOnly = !row.code && !!row.comment;

    if (isBlank || isCommentOnly) {
      const top = stack[stack.length - 1] || null;
      const isEmptyDraft = isBlank && !!top && top.phase !== 'trigger' && !top.hasCodeChild && indent > top.indent;
      if (!isEmptyDraft) {
        while (stack.length) {
          const topIndent = stack[stack.length - 1].indent;
          if (nextCodeIndent[i] > topIndent || (isCommentOnly && indent > topIndent)) break;
          popFrame(false);
        }
      }
      const activeTop = stack[stack.length - 1] || null;
      const rawDepth = stack.filter(f => f.phase !== 'trigger').length;
      out.push({
        index: i, lineNo: row.lineNo, endLineNo: row.endLineNo, start: row.start, end: row.end, raw: row.raw, code: row.code, comment: row.comment,
        indent, indentChars: leadText.length, hasTab: leadText.includes('\t'), depth: clamp(rawDepth, 0, 2) as 0 | 1 | 2, rawDepth, phase: 'plain',
        enclosingPhase: activeTop ? activeTop.phase : null, controlKind: null, isForever: false, isRepeatPrevious: false, isInlineContainer: false,
        isForEachBinder: false, isEmptyChildDraft: isEmptyDraft, actorName: currentActor, subjectState: 'same', closesLoop: false, closesBranch: false,
        isConditionLine: false, conditionKind: null, hasError: errorLines.has(row.lineNo), opensBlock: false, parentLineNo: activeTop ? activeTop.lineNo : null,
        repeatCountLiteral: null, rails: snapRails(), closedBlocks: [],
      });
      if (isEmptyDraft) for (const frame of stack) frame.lastChildIdx = i;
      continue;
    }

    const info = codeFlowClassifyLine(row.code, indent, options, actorNames);
    while (stack.length && indent <= stack[stack.length - 1].indent) {
      const pairingElse = info.phase === 'else' && stack[stack.length - 1].phase === 'tree' && indent === stack[stack.length - 1].indent;
      popFrame(pairingElse);
      if (pairingElse) break;
    }

    const parent = stack[stack.length - 1] || null;
    if (parent?.actorName && !info.actorName) currentActor = parent.actorName;

    let subjectState: CodeFlowSubjectState = 'same', resolvedActor = currentActor;
    if (info.multiSubject) { subjectState = 'multi'; registerActor(info.actorName); }
    else if (!info.isEveryoneWait && info.actorName) {
      registerActor(info.actorName);
      if ((currentActor && info.actorName !== currentActor) || (!currentActor && actorOrder.length > 1)) subjectState = 'switch';
      resolvedActor = info.actorName; currentActor = info.actorName;
    } else registerActor(resolvedActor);

    const opensControl = info.opensBlock && info.phase !== 'trigger';
    const rawDepth = stack.filter(f => f.phase !== 'trigger').length + (opensControl || info.isInlineContainer ? 1 : 0);
    if (rawDepth > 2) exceedsTwoLevels = true;
    const depth = clamp(rawDepth, 0, 2) as 0 | 1 | 2;
    for (const frame of stack) { frame.lastChildIdx = i; frame.hasCodeChild = true; }

    const rails = snapRails();
    const stackPhase = info.opensBlock && info.phase !== 'plain' ? info.phase : null;
    if (stackPhase) rails.push({ phase: stackPhase, lineNo: row.lineNo, indent, depth, isForever: info.isForever });

    out.push({
      index: i, lineNo: row.lineNo, endLineNo: row.endLineNo, start: row.start, end: row.end, raw: row.raw, code: row.code, comment: row.comment,
      indent, indentChars: leadText.length, hasTab: leadText.includes('\t'), depth, rawDepth, phase: info.phase, enclosingPhase: parent ? parent.phase : null,
      controlKind: info.controlKind, isForever: info.isForever, isRepeatPrevious: info.isRepeatPrevious, isInlineContainer: info.isInlineContainer,
      isForEachBinder: info.isForEachBinder, isEmptyChildDraft: false, actorName: resolvedActor, subjectState, closesLoop: false, closesBranch: false,
      isConditionLine: info.isConditionLine, conditionKind: info.conditionKind, hasError: errorLines.has(row.lineNo), opensBlock: info.opensBlock,
      parentLineNo: parent ? parent.lineNo : null, repeatCountLiteral: info.repeatCountLiteral, rails, closedBlocks: [],
    });
    if (stackPhase) stack.push({ phase: stackPhase, controlKind: info.controlKind!, lineNo: row.lineNo, indent, depth, isForever: info.isForever, lastChildIdx: -1, hasCodeChild: false, actorName: resolvedActor });
  }

  while (stack.length) popFrame(false);
  const actorPalette = new Map<string, string>();
  actorOrder.forEach((name, idx) => actorPalette.set(name, CODE_FLOW_ACTOR_COLORS[idx % CODE_FLOW_ACTOR_COLORS.length]));
  return {
    lines: out, physicalLineCount: split.physicalCount, logicalLineCount: out.length,
    multiActor: actorOrder.length >= 2, actorPalette, exceedsTwoLevels,
    overScaleLimit: out.length >= CODE_FLOW_DEGRADE_LINES || cpLen(source) > CODE_FLOW_DEGRADE_CHARS,
  };
}

// ── AST-aware Enter auto-indent & two-stage #codeEditor Backspace ──

export function lineOpensBlock(prefix: string): boolean {
  const text = String(prefix ?? '');
  if (!text.trim() || codeFlowHasOpenQuote(text)) return false;
  const normalized = codeFlowNormalizeSafe(codeFlowSplitCommentSafe(text).code);
  if (!normalized) return false;
  const compact = codeFlowCompactSafe(normalized);
  if (!compact) return false;
  const indent = indentWidth(/^[ \t\u3000]*/u.exec(text)![0].replace(/\t/g, '  '));
  try {
    const head = readBlockHead(compact, null, { lineNo: 1 });
    if (head) return !head.inlineBody;
  } catch (error) { if (!(error instanceof AkariError)) throw error; }
  if (codeFlowClassifyLine(normalized, indent, {}, []).opensBlock) return true;
  const mask = codeFlowSafeMask(compact);
  return (/(?:あいだ|間|まで)、$/.test(mask) && !CODE_FLOW_WAIT_RE.test(mask)) || /^次のことを同時に始める$/.test(mask);
}

export function handleCodeFlowBackspace(editor: HTMLTextAreaElement, notify: (msg: string) => void): boolean {
  if (editor.readOnly || editor.disabled || editor.selectionStart !== editor.selectionEnd) return false;
  const pos = editor.selectionStart, value = editor.value;
  const lineStart = value.lastIndexOf('\n', pos - 1) + 1, rawEnd = value.indexOf('\n', pos);
  let lineEnd = rawEnd < 0 ? value.length : rawEnd;
  if (lineEnd > lineStart && value[lineEnd - 1] === '\r') lineEnd--;
  const lineText = value.slice(lineStart, lineEnd), col = pos - lineStart;
  const lead = /^[ \u3000]+/.exec(lineText);
  if (!lead) return false;
  const leadText = lead[0], leadLen = leadText.length;
  const atIndentEdge = col === leadLen, atWhitespaceHead = leadLen === lineText.length && col === 0;
  if (!atIndentEdge && !atWhitespaceHead) return false;

  const removeStart = atWhitespaceHead ? lineStart : lineStart + leadLen - (leadText[leadLen - 1] === '\u3000' ? 1 : Math.min(2, leadLen));
  const removeEnd = atWhitespaceHead ? lineStart + (leadText[0] === '\u3000' ? 1 : Math.min(2, leadLen)) : lineStart + leadLen;
  if (removeEnd <= removeStart) return false;

  editor.setRangeText('', removeStart, removeEnd, 'start');
  const nextPos = atWhitespaceHead ? lineStart : removeStart;
  editor.setSelectionRange(nextPos, nextPos);
  editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  notify('← そとへ だしたよ');
  return true;
}

function codeFlowSplitInlineContainer(raw: string, newline: string): string | null {
  const lead = /^[ \t\u3000]*/u.exec(raw)![0];
  const parts = codeFlowSplitCommentSafe(raw.slice(lead.length));
  const body = parts.code.trim().replace(/。$/, ''), mask = codeFlowSafeMask(body);
  const childIndent = lead + '  ', commentSuffix = parts.comment ? '  ' + parts.comment : '';
  const withStop = (s: string) => (/[。、]$/.test(s) ? s : s + '。');

  const ifMatch = /^(.*?もし.+?、)(.+)$/.exec(body);
  if (ifMatch && mask.indexOf('、') === ifMatch[1].length - 1 && ifMatch[2].trim() && ifMatch[2].trim() !== '次のことをする') {
    return lead + ifMatch[1] + newline + childIndent + withStop(ifMatch[2].trim()) + commentSuffix;
  }
  const elseMatch = /^((?:そうでなければ|でなければ|それ以外なら|そうでないなら|そうでなかったら)、)(.+)$/.exec(body);
  if (elseMatch && elseMatch[2].trim() && elseMatch[2].trim() !== '次のことをする') {
    return lead + elseMatch[1] + newline + childIndent + withStop(elseMatch[2].trim()) + commentSuffix;
  }
  const wu = /^(.+(?:あいだ|間|まで)、)(.+?)ことを(くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)$/.exec(body);
  if (wu) return lead + wu[1] + wu[3] + '。' + newline + childIndent + withStop(wu[2].trim()) + commentSuffix;
  const fi = /^(.+?)ことをずっと(くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)$/.exec(body);
  if (fi) return lead + 'ずっと' + fi[2] + '。' + newline + childIndent + withStop(fi[1].trim()) + commentSuffix;
  const ci = /^(.+?)ことを(.+?)回(くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)$/.exec(body);
  if (ci) return lead + ci[2] + '回' + ci[3] + '。' + newline + childIndent + withStop(ci[1].trim()) + commentSuffix;
  return null;
}

// ── VirtualDocMapper: O(log N) bidirectional coordinate map & byte-safe edits ──

export function createVirtualDocMapper(source: string): VirtualDocMapper {
  const original = String(source ?? ''), split = codeFlowSafeSplitLines(original);
  const cards: VirtualDocCard[] = split.lines.map((row, index) => {
    const lead = /^[ \t\u3000]*/u.exec(row.raw)![0];
    return {
      index, lineNo: row.lineNo, endLineNo: row.endLineNo, start: row.start, end: row.end,
      raw: row.raw, separator: row.separator, indentPrefix: lead, indentChars: lead.length,
      indentWidth: indentWidth(lead.replace(/\t/g, '  ')), bodyText: row.raw.slice(lead.length),
    };
  });
  const binSearch = (pred: (mid: number) => boolean): number => {
    let lo = 0, hi = cards.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (pred(mid)) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const toLocal = (globalOffset: number): VirtualDocPoint => {
    if (!cards.length) return { cardIndex: 0, localOffset: 0, bodyOffset: 0, lineNo: 1 };
    const offset = clamp(Math.trunc(globalOffset) || 0, 0, original.length);
    const idx = binSearch(mid => cards[mid].start <= offset), card = cards[idx];
    const localOffset = clamp(offset - card.start, 0, card.raw.length);
    return { cardIndex: idx, localOffset, bodyOffset: Math.max(0, localOffset - card.indentChars), lineNo: card.lineNo };
  };
  const toGlobal = (cardIndex: number, localOffset: number): number => {
    if (!cards.length) return 0;
    const card = cards[clamp(cardIndex, 0, cards.length - 1)];
    return clamp(card.start + (Math.trunc(localOffset) || 0), card.start, card.end);
  };
  const bodyToGlobal = (cardIndex: number, bodyOffset: number): number => {
    if (!cards.length) return 0;
    const card = cards[clamp(cardIndex, 0, cards.length - 1)];
    return clamp(card.start + card.indentChars + (Math.trunc(bodyOffset) || 0), card.start, card.end);
  };
  const lineToCard = (lineNo: number): number => (!cards.length ? 0 : binSearch(mid => cards[mid].lineNo <= Math.max(1, Math.trunc(lineNo) || 1)));
  const replaceCard = (cardIndex: number, text: string, options?: { keepIndent?: boolean }): string => {
    if (!cards.length) return text;
    const card = cards[clamp(cardIndex, 0, cards.length - 1)];
    return original.slice(0, card.start) + (options?.keepIndent ? card.indentPrefix + text : text) + original.slice(card.end);
  };
  const replaceRange = (fromCard: number, toCard: number, lines: readonly string[]): string => {
    if (!cards.length) return lines.join(split.newline);
    const a = clamp(Math.min(fromCard, toCard), 0, cards.length - 1), b = clamp(Math.max(fromCard, toCard), 0, cards.length - 1);
    if (!lines.length) {
      if (b < cards.length - 1) return original.slice(0, cards[a].start) + original.slice(cards[b + 1].start);
      if (a > 0) return original.slice(0, cards[a - 1].end) + original.slice(cards[b].end);
      return '';
    }
    return original.slice(0, cards[a].start) + lines.join(split.newline) + original.slice(cards[b].end);
  };
  const insertCardsAfter = (cardIndex: number, lines: readonly string[]): string => {
    if (!lines.length) return original;
    if (!cards.length) return lines.join(split.newline);
    const card = cards[clamp(cardIndex, 0, cards.length - 1)];
    return original.slice(0, card.end) + split.newline + lines.join(split.newline) + original.slice(card.end);
  };
  return {
    source: original, newline: split.newline, cardCount: cards.length, cards,
    toLocal, toGlobal, bodyToGlobal, lineToCard, replaceCard, replaceRange, insertCardsAfter,
    deleteCard: cardIndex => replaceRange(cardIndex, cardIndex, []),
  };
}

// ── Inline Gate Drawer model: 2-level AND/OR tables, soft types, number line ──

function codeFlowInferSoftType(expr: Expression | null, rawText: string): CodeFlowSoftType {
  if (!expr) {
    const trimmed = rawText.trim();
    if (/^[+-−－]?[0-9０-９]+(?:\.[0-9０-９]+)?$/.test(trimmed)) return 'number';
    return /^「[\s\S]*」$/.test(trimmed) ? 'text' : 'any';
  }
  switch (expr.kind) {
    case 'NumberLiteral': case 'QuantityLiteral': case 'BinaryExpression': case 'UnitlessRead': return 'number';
    case 'StringLiteral': return 'text';
    case 'BooleanLiteral': case 'CompareExpression': case 'LogicalExpression': case 'EventCount': return 'condition';
    case 'UnaryExpression': return expr.op === 'NOT' ? 'condition' : 'number';
    case 'SensorRead':
      if (CODE_FLOW_NUMBER_SENSORS.has(expr.sensor)) return 'number';
      if (CODE_FLOW_TEXT_SENSORS.has(expr.sensor)) return 'text';
      return isConditionValue(expr) ? 'condition' : 'any';
    case 'BuiltinCall':
      if (expr.name === 'CONTAINS') return 'condition';
      if (expr.name === '文字' || expr.name === 'つなぐ' || expr.name === 'STRING_CHAR') return 'text';
      return CODE_FLOW_NUMBER_BUILTINS.has(expr.name) ? 'number' : 'any';
    case 'ActorQualifiedRead': return codeFlowInferSoftType(expr.value, rawText);
    default: return 'any';
  }
}

const codeFlowSoftTypeMeta = (t: CodeFlowSoftType): { readonly badge: string; readonly label: string } =>
  t === 'number' ? { badge: '#', label: 'かず' } : t === 'text' ? { badge: '「」', label: 'ことば' } : t === 'condition' ? { badge: '◇', label: 'きまり' } : { badge: '□', label: 'なんでも箱' };

function codeFlowNumberLineInfo(op: CompareOp, rightText: string): { readonly line: string; readonly note: string } | null {
  if (!['GTE', 'LTE', 'GT', 'LT'].includes(op)) return null;
  const normalized = normalizeCharsOutsideString(rightText.trim()).replace(/－/g, '-');
  if (!/^-?[0-9]+(?:\.[0-9]+)?$/.test(normalized)) return null;
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  const step = Number.isInteger(n) ? 1 : 0.5;
  const prev = String(Number((n - step).toFixed(4))), cur = String(n), next = String(Number((n + step).toFixed(4)));
  if (op === 'GTE') return { line: `${prev}✕  ${cur}●━━${next}○→`, note: `※ ${cur}も 入る` };
  if (op === 'GT') return { line: `${prev}✕  ${cur}○━━${next}●→`, note: `※ ${cur}は 入らない` };
  if (op === 'LTE') return { line: `←○${prev}━━●${cur}  ${next}✕`, note: `※ ${cur}も 入る` };
  return { line: `←●${prev}━━○${cur}  ${next}✕`, note: `※ ${cur}は 入らない` };
}

function codeFlowNeedsAnswerToNumber(leftText: string, op: CompareOp, symbols: Symbols | null): boolean {
  if (!['GTE', 'LTE', 'GT', 'LT'].includes(op)) return false;
  if (codeFlowCompactSafe(leftText.trim()) === '答え') return true;
  try { const p = parseExpression(leftText, symbols || undefined); return p.kind === 'SensorRead' && p.sensor === '答え'; }
  catch (error) { if (!(error instanceof AkariError)) throw error; return false; }
}

function codeFlowExtractConditionHeader(rawLine: string, formHint: CodeFlowConditionKind | null, symbols: Symbols | null): {
  readonly indentPrefix: string; readonly actorPrefix: string; readonly condText: string; readonly inlineSuffix: string;
  readonly form: CodeFlowConditionKind; readonly waitUntil: boolean; readonly trailingStop: boolean; readonly comment: string;
} | null {
  const indentPrefix = /^[ \t\u3000]*/u.exec(rawLine)![0];
  const parts = codeFlowSplitCommentSafe(rawLine.slice(indentPrefix.length));
  const rawBody = parts.code.trim(), trailingStop = rawBody.endsWith('。'), clean = rawBody.replace(/。$/, '');
  if (!clean) return null;

  let actorPrefix = '', body = clean;
  const cleanMask = codeFlowSafeMask(clean);
  const actorMatch = /^(【([^】]+)】|([^、。「」【】\s]{1,16}))は、(.+)$/.exec(clean);
  if (actorMatch && !cleanMask.startsWith('もし') && cleanMask[actorMatch[1].length] === 'は') {
    const cand = actorMatch[2] || actorMatch[3], restMask = cleanMask.slice(actorMatch[1].length + 2);
    const knownActors = symbols?.project?.components?.map(c => c.name) || [];
    const isKnownData = !!symbols?.allDataNames?.has?.(cand) || CODE_FLOW_NUMBER_SENSORS.has(cand) || CODE_FLOW_TEXT_SENSORS.has(cand);
    if (cand && cand !== 'この中で' && !EVERYONE_WORDS.includes(cand) && !isKnownData && (actorMatch[2] || cand === '自分' || knownActors.includes(cand) || restMask.startsWith('もし'))) {
      actorPrefix = actorMatch[1] + 'は、'; body = actorMatch[4];
    }
  }
  const mask = codeFlowSafeMask(body);

  if (formHint === 'if' || mask.startsWith('もし')) {
    const m = /^(.+?(?:なら(?:ば)?|れば|えば|てば))(?:、(.*))?$/.exec(mask);
    const condText = m ? body.slice(0, m[1].length) : body.replace(/、$/, '');
    const inlineSuffix = m ? body.slice(m[1].length).replace(/^、/, '').trim() : '';
    return { indentPrefix, actorPrefix, condText, inlineSuffix, form: 'if', waitUntil: false, trailingStop, comment: parts.comment };
  }
  if (/まで(?:待つ|まつ)$/.test(mask)) return { indentPrefix, actorPrefix, condText: body.replace(/(?:待つ|まつ)$/, ''), inlineSuffix: '', form: 'until', waitUntil: true, trailingStop, comment: parts.comment };
  const wuInline = CODE_FLOW_WHILE_UNTIL_INLINE_RE.exec(mask);
  if (wuInline) {
    return { indentPrefix, actorPrefix, condText: body.slice(0, wuInline[1].length), inlineSuffix: body.slice(wuInline[1].length + 1), form: wuInline[1].endsWith('まで') ? 'until' : 'while', waitUntil: false, trailingStop, comment: parts.comment };
  }
  const loopTail = /^(.*(?:あいだ|間|まで))(?:、?(?:次のことを)?(?:くり返す|繰り返す|くりかえす|くり返します|繰り返します|くりかえします)|、)?$/.exec(body);
  if (loopTail) return { indentPrefix, actorPrefix, condText: loopTail[1], inlineSuffix: '', form: codeFlowSafeMask(loopTail[1]).endsWith('まで') ? 'until' : 'while', waitUntil: false, trailingStop, comment: parts.comment };
  return formHint ? { indentPrefix, actorPrefix, condText: body.replace(/、$/, ''), inlineSuffix: '', form: formHint, waitUntil: false, trailingStop, comment: parts.comment } : null;
}

const codeFlowMakeComparePred = (leftText: string, op: CompareOp, rightText: string): CodeFlowGatePredicate => ({ id: codeFlowGateIdSeq++, mode: 'compare', leftText, op, rightText, rawText: '', negated: false });
const codeFlowCollectSameLogical = (node: Expression, op: 'AND' | 'OR'): Expression[] => (node.kind === 'LogicalExpression' && node.op === op ? [...codeFlowCollectSameLogical(node.left, op), ...codeFlowCollectSameLogical(node.right, op)] : [node]);
const codeFlowHasLogical = (node: Expression): boolean => node.kind === 'LogicalExpression' || (node.kind === 'UnaryExpression' && node.op === 'NOT' && codeFlowHasLogical(node.value));

function codeFlowExprToPredicate(node: Expression, symbols: Symbols | null): CodeFlowGatePredicate {
  const negated = node.kind === 'UnaryExpression' && node.op === 'NOT', inner: Expression = negated ? node.value : node;
  if (inner.kind === 'CompareExpression') {
    return { id: codeFlowGateIdSeq++, mode: 'compare', leftText: formatExpression(inner.left, { symbols }), op: inner.op, rightText: formatExpression(inner.right, { symbols }), rawText: '', negated };
  }
  return { id: codeFlowGateIdSeq++, mode: 'raw', leftText: '', op: 'EQ', rightText: '', rawText: formatExpression(inner, { symbols }), negated };
}

export function parseCodeFlowGateModel(rawLine: string, lineNo: number, cardIndex: number, formHint: CodeFlowConditionKind | null, symbols: Symbols | null): CodeFlowGateModel | null {
  const header = codeFlowExtractConditionHeader(rawLine, formHint, symbols);
  if (!header) return null;
  let ast: Expression | null = null;
  try { ast = parseCondition(header.condText, symbols || undefined, { lineNo }, header.form); } catch (error) {
    if (!(error instanceof AkariError)) throw error;
    try {
      const expr = parseExpression(header.condText.replace(/^もし、?/, '').replace(/(?:なら(?:ば)?|あいだ|間|まで)$/, ''), symbols || undefined, { lineNo });
      if (isConditionValue(expr)) ast = expr;
    } catch (inner) { if (!(inner instanceof AkariError)) throw inner; }
  }
  const base = { lineNo, cardIndex, form: header.form, waitUntil: header.waitUntil, indentPrefix: header.indentPrefix, actorPrefix: header.actorPrefix, inlineSuffix: header.inlineSuffix, trailingStop: header.trailingStop, comment: header.comment, rawCondition: header.condText };
  if (!ast) return { ...base, op: 'AND', items: [], tooDeep: false, parseFailed: true };

  const rootOp: 'AND' | 'OR' = ast.kind === 'LogicalExpression' ? ast.op : 'AND';
  const topBranches = ast.kind === 'LogicalExpression' ? codeFlowCollectSameLogical(ast, rootOp) : [ast];
  let tooDeep = false;
  const items: CodeFlowGateItem[] = [];
  for (const branch of topBranches) {
    if (branch.kind === 'LogicalExpression') {
      const subParts = codeFlowCollectSameLogical(branch, branch.op);
      if (subParts.some(codeFlowHasLogical)) { tooDeep = true; break; }
      items.push({ id: codeFlowGateIdSeq++, kind: 'group', op: branch.op, predicates: subParts.map(p => codeFlowExprToPredicate(p, symbols)) });
    } else if (branch.kind === 'UnaryExpression' && branch.op === 'NOT' && branch.value.kind === 'LogicalExpression') {
      tooDeep = true; break;
    } else {
      items.push({ id: codeFlowGateIdSeq++, kind: 'predicate', predicate: codeFlowExprToPredicate(branch, symbols) });
    }
  }
  return { ...base, op: rootOp, items, tooDeep, parseFailed: false };
}

function codeFlowPredicateToAst(pred: CodeFlowGatePredicate, symbols: Symbols | null): Expression {
  let base: Expression;
  if (pred.mode === 'compare') {
    const cmp: CompareExpression = { kind: 'CompareExpression', op: pred.op, left: parseExpression(pred.leftText.trim(), symbols || undefined), right: parseExpression(pred.rightText.trim(), symbols || undefined) };
    base = cmp;
  } else base = parseExpression(pred.rawText.trim(), symbols || undefined);
  return pred.negated ? { kind: 'UnaryExpression', op: 'NOT', value: base } : base;
}

function codeFlowJoinLogical(nodes: readonly Expression[], op: 'AND' | 'OR'): Expression {
  let acc = nodes[0];
  for (let i = 1; i < nodes.length; i++) { const next: LogicalExpression = { kind: 'LogicalExpression', op, left: acc, right: nodes[i] }; acc = next; }
  return acc;
}

export function renderCodeFlowGateLine(model: CodeFlowGateModel, symbols: Symbols | null): { readonly ok: boolean; readonly line: string; readonly preview: string; readonly error: string } {
  if (model.tooDeep) return { ok: false, line: '', preview: '', error: '条件が 3だん いじょう 重なって いるよ。コードの 文字で 直してね' };
  if (model.parseFailed) return { ok: false, line: '', preview: '', error: 'この 条件は うまく 読めないよ。コードの 文字で 直してね' };
  try {
    const branchNodes: Expression[] = [];
    for (const item of model.items) {
      if (item.kind === 'predicate' && item.predicate) branchNodes.push(codeFlowPredicateToAst(item.predicate, symbols));
      else if (item.kind === 'group' && item.predicates?.length) branchNodes.push(codeFlowJoinLogical(item.predicates.map(p => codeFlowPredicateToAst(p, symbols)), item.op || (model.op === 'AND' ? 'OR' : 'AND')));
    }
    if (!branchNodes.length) return { ok: false, line: '', preview: '', error: '条件を 1つ いじょう 入れてね' };
    const condForm: ConditionForm = model.form;
    const formatted = formatCondition(codeFlowJoinLogical(branchNodes, model.op), condForm);
    const stop = model.trailingStop ? '。' : '';
    const statement = model.form === 'if'
      ? `${model.actorPrefix}もし${formatted}、${model.inlineSuffix}${model.inlineSuffix && model.trailingStop && !/[。、]$/.test(model.inlineSuffix) ? '。' : ''}`
      : model.waitUntil ? `${model.actorPrefix}${formatted}待つ${stop}`
        : model.inlineSuffix ? `${model.actorPrefix}${formatted}、${model.inlineSuffix}${stop}`
          : `${model.actorPrefix}${formatted}、くり返す${stop}`;
    parseCondition(model.form === 'if' ? 'もし' + formatted : formatted, symbols || undefined, { lineNo: model.lineNo }, condForm);
    return { ok: true, line: model.indentPrefix + statement + (model.comment ? '  ' + model.comment : ''), preview: statement, error: '' };
  } catch (error) {
    return { ok: false, line: '', preview: '', error: error instanceof AkariError ? error.message : '条件の 書き方を 見直してね' };
  }
}

// ── Structural line operations shared by Dock, Alt+Arrow & Card Surface ──

function codeFlowIndentLine(raw: string, delta: number): string {
  const lead = /^[ \t\u3000]*/u.exec(raw)![0];
  if (delta > 0) return '  ' + raw;
  return !lead ? raw : (lead[0] === '\u3000' ? lead.slice(1) : lead.slice(Math.min(2, lead.length))) + raw.slice(lead.length);
}

function codeFlowFindBlockExtent(outline: ResilientOutline, headerIdx: number): number {
  const header = outline.lines[headerIdx];
  if (!header?.opensBlock) return headerIdx;
  let last = headerIdx;
  for (let i = headerIdx + 1; i < outline.lines.length; i++) {
    const row = outline.lines[i];
    if (!row.code && !row.comment) continue;
    if (row.indent <= header.indent) break;
    last = i;
  }
  return last;
}

function codeFlowRebasePastedLines(pasted: string, targetIndent: string): string[] {
  const logical = codeFlowSafeSplitLines(pasted).lines;
  let minIndent = Infinity;
  for (const row of logical) if (row.raw.trim()) minIndent = Math.min(minIndent, indentWidth(/^[ \t\u3000]*/u.exec(row.raw)![0].replace(/\t/g, '  ')));
  const base = Number.isFinite(minIndent) ? minIndent : 0;
  return logical.map(row => {
    if (!row.raw.trim()) return '';
    const lead = /^[ \t\u3000]*/u.exec(row.raw)![0];
    return targetIndent + ' '.repeat(Math.max(0, indentWidth(lead.replace(/\t/g, '  ')) - base)) + row.raw.slice(lead.length);
  });
}

// ── Main Controller: createCodeFlowController ──

export function createCodeFlowController(host: CodeFlowHost): CodeFlowController {
  const { shell, editor, gutter } = host;
  const codewin = shell.parentElement;

  let fadeMode: CodeFlowFadeMode = 'full';
  const userFadeByLevel = new Map<string, CodeFlowFadeMode>();
  let currentLevel = host.getLevel() || 'basic', currentMeijin = host.isMeijin();
  let cardMode = false, activeCardIndex = 0;
  let selectionAnchorCard: number | null = null, selectionFocusCard: number | null = null, preferredX: number | null = null;
  let lastSource = host.getSource(), mapper: VirtualDocMapper = createVirtualDocMapper(lastSource);
  let outline: ResilientOutline = buildResilientOutline(lastSource, { symbols: host.getSymbols(), actorNames: host.getActorNames(), meijin: currentMeijin, errorLines: host.getErrorLines() });
  let runtimeTrace: CodeFlowRuntimeTrace = createEmptyCodeFlowTrace(), hasRuntimeTrace = false;
  let pulseLineNo: number | null = null, pulseTimer: ReturnType<typeof setTimeout> | 0 = 0, toastTimer: ReturnType<typeof setTimeout> | 0 = 0, traceRaf = 0;
  let gateModel: CodeFlowGateModel | null = null, gateOpen = false, gateOwnerKey = '', gateSourceRaw = '', moreMenuOpen = false;
  let cardMirror: HTMLDivElement | null = null, destroyed = false, switchingSurface = false, refreshDuringSwitch = false;

  const composingCards = new Set<HTMLTextAreaElement>();
  const clearCardComposing = (target?: HTMLTextAreaElement) => {
    if (target) { if (composingCards.delete(target)) host.setComposing(target, false); return; }
    for (const ta of composingCards) host.setComposing(ta, false);
    composingCards.clear();
  };
  const abortController = new AbortController(), { signal } = abortController;

  const cfEl = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '', attrs?: { readonly [k: string]: string }): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    if (attrs) for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const cfBtn = (cls: string, text: string, onClick?: () => void, attrs?: { readonly [k: string]: string }): HTMLButtonElement => {
    const b = cfEl('button', cls, text, attrs); b.type = 'button'; if (onClick) b.onclick = onClick; return b;
  };

  const levelBucket = (level: string, isMeijin: boolean): string => (isMeijin ? 'meijin' : level === 'advanced' ? 'advanced' : 'basic');
  const defaultFadeFor = (isMeijin: boolean): CodeFlowFadeMode => (isMeijin ? 'none' : 'full');

  // Mount DOM elements around #codeEditor without reparenting it
  const flowBar = cfEl('div', 'code-flow-bar', '', { id: 'codeFlowBar', role: 'toolbar', 'aria-label': 'コードの 構造わく' });
  const fadeGroup = cfEl('div', 'code-flow-fade-group', '', { role: 'group', 'aria-label': '構造わくの つよさ' });
  const fadeButtons = new Map<CodeFlowFadeMode, HTMLButtonElement>();
  for (const [mode, label] of [['full', 'しっかり'], ['light', 'うすわく'], ['none', 'なし']] as const) {
    const btn = cfBtn('code-flow-fade-btn', label, undefined, { 'aria-pressed': 'false' });
    btn.dataset.flowFade = mode; fadeButtons.set(mode, btn); fadeGroup.append(btn);
  }
  const cardToggleBtn = cfBtn('code-flow-action-btn', '行カード', undefined, { id: 'codeFlowCardToggle', 'aria-pressed': 'false' });
  cardToggleBtn.dataset.flowSurface = 'cards';
  const barGateBtn = cfBtn('code-flow-action-btn', '◇ 関所', undefined, { id: 'codeFlowGateBtn', 'aria-expanded': 'false' });
  const scaleNote = cfEl('span', 'code-flow-scale-note', '', { id: 'codeFlowScaleNote' }); scaleNote.hidden = true;
  flowBar.append(cfEl('span', 'code-flow-bar-label', '構造わく'), fadeGroup, cardToggleBtn, barGateBtn, scaleNote);
  shell.before(flowBar);

  const backdrop = cfEl('div', 'code-flow-backdrop', '', { id: 'codeFlowBackdrop', 'aria-hidden': 'true' }), backdropInner = cfEl('div', 'code-flow-backdrop-inner');
  backdrop.append(backdropInner);
  const railOverlay = cfEl('div', 'code-flow-rail-layer', '', { id: 'codeFlowRail' }), railInner = cfEl('div', 'code-flow-rail-inner');
  railOverlay.append(railInner);
  const cardSurface = cfEl('div', 'code-card-surface', '', { id: 'codeCardSurface', role: 'region', 'aria-label': '行カード 編集' }); cardSurface.hidden = true;
  const gateDrawer = cfEl('section', 'code-gate-drawer', '', { id: 'codeGateDrawer', 'aria-label': '条件の 関所' }); gateDrawer.dataset.lineno = 'none'; gateDrawer.hidden = true;
  const toastEl = cfEl('div', 'code-flow-toast', '', { id: 'codeFlowToast', role: 'status', 'aria-live': 'polite' }); toastEl.hidden = true;
  shell.insertBefore(backdrop, editor); editor.after(railOverlay, cardSurface, toastEl);
  if (codewin) codewin.append(gateDrawer); else editor.after(gateDrawer);

  // Fixed bottom 44px Code Action Dock (above .code-assist)
  const dock = cfEl('div', 'code-flow-dock', '', { id: 'codeFlowDock', role: 'toolbar', 'aria-label': 'えらんだ 行の 操作' });
  const dockStatus = cfEl('span', 'code-flow-dock-line', '選択: 1行目', { id: 'codeFlowDockLine' }); dockStatus.dataset.shortLine = '1行';
  const makeDockBtn = (action: string, shortText: string, longText: string, aria: string, extraClass = ''): HTMLButtonElement => {
    const b = cfBtn('code-flow-dock-btn' + (extraClass ? ' ' + extraClass : ''), '', undefined, { 'aria-label': aria });
    b.dataset.dockAction = action; b.append(document.createTextNode(shortText));
    if (longText) b.append(cfEl('span', 'code-dock-long', longText));
    return b;
  };
  const btnOutdent = makeDockBtn('outdent', '←', ' そとへ', 'そとへ 出す（Alt+左）');
  const btnIndent = makeDockBtn('indent', '→', ' なかへ', 'なかへ 入れる（Alt+右）');
  const btnMoveUp = makeDockBtn('move-up', '↑', '', '1行 上へ 動かす（Alt+上）');
  const btnMoveDown = makeDockBtn('move-down', '↓', '', '1行 下へ 動かす（Alt+下）');
  const btnDockGate = makeDockBtn('gate', '◇ 関所', '', '条件の 関所を 開く', 'code-flow-dock-wide');
  const btnDockCards = makeDockBtn('cards', '行カード', '', '行カード 表示を 切り替える', 'code-flow-dock-wide');
  const btnMore = makeDockBtn('more', '⋮', '', 'ほかの 操作を 開く'); btnMore.setAttribute('aria-expanded', 'false');

  const moreMenu = cfEl('div', 'code-flow-more-menu', '', { id: 'codeFlowMoreMenu', role: 'menu' });
  moreMenu.hidden = true;
  for (const [action, label, cls] of [
    ['gate', '◇ 関所を 開く', 'code-flow-more-narrow'], ['cards', '行カードを 切り替える', 'code-flow-more-narrow'],
    ['wrap-repeat', 'くり返すで 包む', ''], ['wrap-if', 'もしで 包む', ''], ['unwrap', 'かこいを 外す', ''],
  ] as const) {
    const item = cfBtn('code-flow-more-item' + (cls ? ' ' + cls : ''), label, undefined, { role: 'menuitem' });
    item.dataset.dockAction = action;
    moreMenu.append(item);
  }
  dock.append(dockStatus, btnOutdent, btnIndent, btnMoveUp, btnMoveDown, btnDockGate, btnDockCards, btnMore, moreMenu);
  const codeAssist = codewin?.querySelector('.code-assist');
  if (codeAssist) codeAssist.before(dock);
  else shell.after(dock);

  const showToast = (msg: string) => {
    clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.hidden = false;
    host.notify(msg);
    toastTimer = setTimeout(() => { toastEl.hidden = true; toastTimer = 0; }, 1000);
  };
  const effectiveFade = (): CodeFlowFadeMode => (outline.overScaleLimit ? 'none' : fadeMode);

  const getCurrentCardRange = (): { from: number; to: number } => {
    const maxIdx = Math.max(0, mapper.cardCount - 1);
    if (cardMode) {
      if (selectionAnchorCard !== null && selectionFocusCard !== null) {
        return { from: clamp(Math.min(selectionAnchorCard, selectionFocusCard), 0, maxIdx), to: clamp(Math.max(selectionAnchorCard, selectionFocusCard), 0, maxIdx) };
      }
      const idx = clamp(activeCardIndex, 0, maxIdx);
      return { from: idx, to: idx };
    }
    const startPt = mapper.toLocal(editor.selectionStart);
    const endAdj = editor.selectionEnd > editor.selectionStart && editor.value[editor.selectionEnd - 1] === '\n' ? 1 : 0;
    const endPt = mapper.toLocal(Math.max(editor.selectionStart, editor.selectionEnd - endAdj));
    return { from: startPt.cardIndex, to: Math.max(startPt.cardIndex, endPt.cardIndex) };
  };

  const findConditionCard = (startCard: number): ResilientOutlineLine | null => {
    let line: ResilientOutlineLine | undefined = outline.lines[startCard];
    for (let guard = 0; line && guard < 20; guard++) {
      if (line.isConditionLine) return line;
      if (line.phase === 'else') {
        for (let j = line.index - 1; j >= 0; j--) {
          const prev = outline.lines[j];
          if (!prev.code && !prev.comment) continue;
          if (prev.indent < line.indent) break;
          if (prev.indent === line.indent) { if (prev.controlKind === 'IfStatement' && prev.isConditionLine) return prev; break; }
        }
      }
      if (line.parentLineNo === null) break;
      line = outline.lines[mapper.lineToCard(line.parentLineNo)];
    }
    return null;
  };

  const recomputeModel = () => {
    lastSource = host.getSource();
    mapper = createVirtualDocMapper(lastSource);
    outline = buildResilientOutline(lastSource, { symbols: host.getSymbols(), actorNames: host.getActorNames(), meijin: currentMeijin, errorLines: host.getErrorLines() });
    if (outline.overScaleLimit && cardMode) { clearCardComposing(); cardMode = false; cardSurface.hidden = true; delete shell.dataset.codeCardMode; }
    activeCardIndex = clamp(activeCardIndex, 0, Math.max(0, mapper.cardCount - 1));
  };

  const syncBarAndDock = () => {
    const eff = effectiveFade(), locked = host.isLocked();
    shell.dataset.codeFlowFade = eff;
    shell.dataset.multiActor = outline.multiActor ? 'true' : 'false';
    if (cardMode && !outline.overScaleLimit) shell.dataset.codeCardMode = 'true';
    else delete shell.dataset.codeCardMode;

    for (const [mode, btn] of fadeButtons) { btn.setAttribute('aria-pressed', String(eff === mode)); btn.disabled = outline.overScaleLimit && mode !== 'none'; }
    cardToggleBtn.setAttribute('aria-pressed', String(cardMode));
    cardToggleBtn.disabled = outline.overScaleLimit || locked;
    btnDockCards.setAttribute('aria-pressed', String(cardMode));
    btnDockCards.disabled = outline.overScaleLimit || locked;

    const range = getCurrentCardRange(), curLine = outline.lines[range.from], condTarget = findConditionCard(range.from);
    const lineLabel = curLine ? (range.from === range.to ? `${curLine.lineNo}行目` : `${curLine.lineNo}〜${outline.lines[range.to]?.endLineNo || curLine.endLineNo}行目`) : '1行目';
    dockStatus.textContent = `選択: ${lineLabel}`;
    dockStatus.dataset.shortLine = curLine ? `${curLine.lineNo}行` : '1行';

    barGateBtn.disabled = locked || !condTarget; barGateBtn.setAttribute('aria-expanded', String(gateOpen));
    btnDockGate.disabled = locked || !condTarget; btnDockGate.setAttribute('aria-expanded', String(gateOpen));
    btnOutdent.disabled = locked || !curLine || (curLine.indent === 0 && range.from === range.to);
    btnIndent.disabled = locked || !curLine;
    btnMoveUp.disabled = locked || range.from <= 0;
    btnMoveDown.disabled = locked || range.to >= mapper.cardCount - 1;
    btnMore.disabled = locked;

    if (outline.overScaleLimit) { scaleNote.textContent = '行が 多いので「なし」に しました'; scaleNote.hidden = false; }
    else if (outline.exceedsTwoLevels && currentLevel === 'advanced' && !currentMeijin) { scaleNote.textContent = '「自分で作ったブロック」に まとめると 見やすいよ'; scaleNote.hidden = false; }
    else scaleNote.hidden = true;
  };

  // Synchronized structure track for #codeEditor
  const activeTrace = (): CodeFlowRuntimeTrace | null => (hasRuntimeTrace && (!runtimeTrace.key || runtimeTrace.key === host.getOwnerKey()) ? runtimeTrace : null);

  const buildUntakenLines = (trace: CodeFlowRuntimeTrace | null): Set<number> => {
    const dimmed = new Set<number>();
    if (!trace?.branchOutcomes?.size) return dimmed;
    for (const [ifLineNo, outcome] of trace.branchOutcomes) {
      const ifIdx = mapper.lineToCard(ifLineNo), ifLine = outline.lines[ifIdx];
      if (!ifLine || ifLine.controlKind !== 'IfStatement') continue;
      let inElse = false;
      for (let i = ifIdx + 1; i < outline.lines.length; i++) {
        const row = outline.lines[i];
        if (!row.code && !row.comment) continue;
        if (row.indent < ifLine.indent) break;
        if (row.indent === ifLine.indent) { if (row.phase === 'else') { inElse = true; if (outcome) dimmed.add(row.lineNo); continue; } break; }
        if ((outcome && inElse) || (!outcome && !inElse)) dimmed.add(row.lineNo);
      }
    }
    return dimmed;
  };

  const makeInlineTools = (cardIdx: number, wrapClass = ''): HTMLElement => {
    const box = cfEl('span', wrapClass);
    const splitBtn = cfBtn('code-flow-split-btn', '2行に わける');
    splitBtn.dataset.splitCard = String(cardIdx);
    box.append(cfEl('span', 'code-flow-inline-badge', '1行 まとまり'), splitBtn);
    return box;
  };

  const renderTrack = () => {
    const eff = effectiveFade();
    const layout = eff !== 'none' && !cardMode && host.isCodeMode() ? host.getLineLayout() : null;
    if (!layout || !layout.lines.length || !editor.clientWidth) { backdrop.hidden = true; railOverlay.hidden = true; return; }
    backdrop.hidden = false; railOverlay.hidden = false;

    const padTop = parseFloat(getComputedStyle(editor).paddingTop) || 12, scrollTop = editor.scrollTop;
    const minY = scrollTop - 220, maxY = scrollTop + (editor.clientHeight || 360) + 220;
    const totalH = layout.height + padTop * 2 + 'px', shift = `translate3d(0, ${-scrollTop}px, 0)`;
    backdropInner.style.height = totalH; backdropInner.style.transform = shift;
    railInner.style.height = totalH; railInner.style.transform = shift;

    const backFrag = document.createDocumentFragment(), railFrag = document.createDocumentFragment();
    const range = getCurrentCardRange(), trace = activeTrace(), untaken = buildUntakenLines(trace);

    for (let i = 0; i < outline.lines.length; i++) {
      const line = outline.lines[i];
      const firstM = layout.lines[line.lineNo - 1], lastM = layout.lines[Math.min(line.endLineNo - 1, layout.lines.length - 1)];
      if (!firstM || !lastM) continue;
      const top = firstM.top + padTop, height = Math.max(20, lastM.top + lastM.height - firstM.top);
      if (top + height < minY) continue;
      if (top > maxY) break;

      const row = cfEl('div', 'code-flow-row');
      row.dataset.flowPhase = line.phase !== 'plain' ? line.phase : line.enclosingPhase || 'plain';
      row.dataset.flowDepth = String(line.depth);
      row.dataset.lineNo = String(line.lineNo);
      if (line.opensBlock) row.classList.add('code-flow-row-head');
      if (line.closesLoop) row.classList.add('code-flow-row-close-loop');
      if (line.closesBranch) row.classList.add('code-flow-row-close-branch');
      if (line.isForever) row.dataset.flowClosed = 'true';
      if (line.hasError) row.classList.add('code-flow-row-error');
      if (i >= range.from && i <= range.to) row.classList.add('code-flow-row-current');
      if (pulseLineNo === line.lineNo) row.classList.add('flow-switch-pulse');
      if (trace?.activeLine === line.lineNo) row.classList.add('code-flow-row-live');
      if (untaken.has(line.lineNo)) row.classList.add('code-flow-row-dimmed');
      row.style.top = top + 'px'; row.style.height = height + 'px';

      line.rails.forEach((rail, r) => {
        const stripe = cfEl('span', 'code-flow-rail-bar');
        stripe.dataset.flowPhase = rail.phase; stripe.style.left = 2 + r * 7 + 'px';
        row.append(stripe);
      });
      if (outline.multiActor && line.actorName) {
        const ribbon = cfEl('span', 'code-flow-actor-ribbon');
        ribbon.dataset.subjectState = line.subjectState;
        ribbon.style.setProperty('--flow-actor-color', outline.actorPalette.get(line.actorName) || '#0f766e');
        row.append(ribbon);
      }
      if (eff === 'full' && line.isEmptyChildDraft) {
        const draft = cfEl('span', 'code-flow-draft-hint', '〔なかに 書く〕');
        draft.style.left = 14 + line.indent * 7 + 'px'; row.append(draft);
      }
      if (eff === 'full' && line.isRepeatPrevious) row.append(cfEl('span', 'code-flow-repeat-prev', '↑ 直前を くり返す'));
      if (eff === 'full' && line.closesLoop) {
        const closedLoop = line.closedBlocks.find(b => b.phase === 'ring');
        row.append(cfEl('span', 'code-flow-track-gate', closedLoop?.isForever ? '↺ ずっと 上へ' : '↺ 上へ ┃ ▼ 出る'));
      } else if (eff === 'full' && line.closesBranch) row.append(cfEl('span', 'code-flow-track-merge', '● 1本に もどる'));
      backFrag.append(row);

      const needSplit = eff === 'full' && line.isInlineContainer && !host.isLocked();
      const outcome = trace?.branchOutcomes?.get(line.lineNo), progress = trace?.loopProgress?.get(line.lineNo);
      const delta = trace?.varDeltas?.get(line.lineNo), evalNote = trace?.evalNotes?.get(line.lineNo);
      if (needSplit || outcome !== undefined || progress || delta || evalNote) {
        const chipRow = cfEl('div', 'code-flow-chip-row');
        chipRow.style.top = top + 'px'; chipRow.style.height = height + 'px';
        if (needSplit) chipRow.append(makeInlineTools(i));
        if (outcome !== undefined) { const g = cfEl('span', 'code-flow-trace-chip', outcome ? '○ あてはまる' : '✕ ちがう'); g.dataset.traceOutcome = outcome ? 'true' : 'false'; chipRow.append(g); }
        if (progress) chipRow.append(cfEl('span', 'code-flow-trace-chip code-flow-trace-loop', progress.total !== null ? `[${progress.iteration} / ${progress.total}]` : `[${progress.iteration}回目]`));
        if (delta) chipRow.append(cfEl('span', 'code-flow-trace-chip code-flow-trace-var', `${delta.name}: ${delta.beforeText} → ${delta.afterText}`));
        if (evalNote) chipRow.append(cfEl('span', 'code-flow-trace-chip code-flow-trace-note', evalNote));
        railFrag.append(chipRow);
      }
    }
    backdropInner.replaceChildren(backFrag);
    railInner.replaceChildren(railFrag);
  };

  // Offscreen single mirror for wrapped ArrowUp / ArrowDown in cards
  const measureCaretInTextarea = (ta: HTMLTextAreaElement, offset: number) => {
    if (!cardMirror) { cardMirror = cfEl('div', 'code-card-mirror', '', { 'aria-hidden': 'true' }); document.body.append(cardMirror); }
    const cs = getComputedStyle(ta), lineHeight = parseFloat(cs.lineHeight) || 22;
    Object.assign(cardMirror.style, {
      width: Math.max(20, ta.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)) + 'px',
      font: cs.font, letterSpacing: cs.letterSpacing, lineHeight: cs.lineHeight, tabSize: cs.tabSize, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
    });
    const text = ta.value, clamped = clamp(offset, 0, text.length);
    const startM = cfEl('span', '', '\u200b'), caretM = cfEl('span', '', '\u200b'), endM = cfEl('span', '', '\u200b');
    cardMirror.replaceChildren(startM, document.createTextNode(text.slice(0, clamped)), caretM, document.createTextNode(text.slice(clamped) || '\u200b'), endM);
    const baseR = cardMirror.getBoundingClientRect(), cR = caretM.getBoundingClientRect(), sR = startM.getBoundingClientRect(), eR = endM.getBoundingClientRect();
    return { x: cR.left - baseR.left, y: cR.top - baseR.top, firstLineY: sR.top - baseR.top, lastLineY: eR.top - baseR.top, lineHeight };
  };

  const findOffsetForX = (ta: HTMLTextAreaElement, targetX: number, fromEnd: boolean): number => {
    const text = ta.value;
    if (!text.length) return 0;
    const endInfo = measureCaretInTextarea(ta, fromEnd ? text.length : 0);
    const targetY = fromEnd ? endInfo.lastLineY : endInfo.firstLineY;
    let bestOffset = fromEnd ? text.length : 0, bestDist = Infinity;
    const step = text.length > 120 ? 2 : 1;
    for (let i = 0; i <= text.length; i += step) {
      const m = measureCaretInTextarea(ta, i);
      if (Math.abs(m.y - targetY) > endInfo.lineHeight * 0.6) continue;
      const dist = Math.abs(m.x - targetX);
      if (dist < bestDist) { bestDist = dist; bestOffset = i; }
    }
    return bestOffset;
  };
  const autoSizeCardTextarea = (ta: HTMLTextAreaElement) => { ta.style.height = 'auto'; ta.style.height = Math.max(24, ta.scrollHeight) + 'px'; };

  // Commit helper synced with #codeEditor and unified Undo
  const applySourceChange = (nextSource: string, options: {
    readonly atomic?: boolean; readonly focusCard?: number; readonly bodyOffset?: number;
  } = {}) => {
    if (host.isLocked()) return;
    const nextMapper = createVirtualDocMapper(nextSource);
    const selStart = options.focusCard !== undefined ? nextMapper.bodyToGlobal(options.focusCard, options.bodyOffset ?? 0) : clamp(editor.selectionStart, 0, nextSource.length);

    editor.value = nextSource;
    editor.setSelectionRange(selStart, selStart);
    host.commitSource(nextSource, { atomic: options.atomic, selectionStart: selStart, selectionEnd: selStart });
    recomputeModel();
    activeCardIndex = options.focusCard !== undefined ? clamp(options.focusCard, 0, Math.max(0, mapper.cardCount - 1)) : mapper.toLocal(selStart).cardIndex;
    syncBarAndDock();
    if (cardMode) renderCards(options.focusCard !== undefined ? { cardIndex: activeCardIndex, bodyOffset: options.bodyOffset ?? 0 } : null);
    else renderTrack();
  };

  const focusCardAt = (cardIndex: number, bodyOffset: number) => {
    const idx = clamp(cardIndex, 0, Math.max(0, mapper.cardCount - 1));
    const switchedVirtual = mapper.cardCount >= CODE_FLOW_VIRTUAL_THRESHOLD && activeCardIndex !== idx;
    activeCardIndex = idx;
    if (switchedVirtual) { renderCards({ cardIndex: idx, bodyOffset }); return; }
    const ta = codeFlowAsTextArea(cardSurface.querySelector(`textarea[data-card-index="${idx}"]`));
    if (ta) {
      const clamped = clamp(bodyOffset, 0, ta.value.length);
      ta.focus({ preventScroll: true }); ta.setSelectionRange(clamped, clamped); ta.scrollIntoView({ block: 'nearest' });
      const g = mapper.bodyToGlobal(idx, clamped); editor.setSelectionRange(g, g);
      syncBarAndDock();
      return;
    }
    renderCards({ cardIndex: idx, bodyOffset });
  };

  // Render Line-Card Surface
  const renderCards = (focusTarget: { readonly cardIndex: number; readonly bodyOffset: number } | null = null) => {
    if (!cardMode || outline.overScaleLimit || !host.isCodeMode()) { clearCardComposing(); cardSurface.hidden = true; return; }
    if (!focusTarget && composingCards.size > 0) return;
    const focusedTa = !focusTarget && cardSurface.contains(document.activeElement) ? codeFlowAsTextArea(document.activeElement) : null;
    const savedFocus = focusedTa && Number.isInteger(Number(focusedTa.dataset.cardIndex))
      ? { cardIndex: Number(focusedTa.dataset.cardIndex), start: focusedTa.selectionStart, end: focusedTa.selectionEnd } : null;
    clearCardComposing();
    cardSurface.hidden = false;
    const virtualized = mapper.cardCount >= CODE_FLOW_VIRTUAL_THRESHOLD, locked = host.isLocked(), eff = effectiveFade();
    const trace = activeTrace(), untaken = buildUntakenLines(trace);
    const hasSel = selectionAnchorCard !== null && selectionFocusCard !== null;
    const selMin = hasSel ? Math.min(selectionAnchorCard!, selectionFocusCard!) : -1, selMax = hasSel ? Math.max(selectionAnchorCard!, selectionFocusCard!) : -1;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < mapper.cards.length; i++) {
      const card = mapper.cards[i], line = outline.lines[i], item = cfEl('div', 'code-card');
      item.dataset.cardIndex = String(i); item.dataset.lineNo = String(card.lineNo); item.dataset.endLineNo = String(card.endLineNo);
      item.dataset.flowPhase = line.phase !== 'plain' ? line.phase : line.enclosingPhase || 'plain';
      item.dataset.flowDepth = String(line.depth); item.dataset.flowFade = eff;
      if (line.opensBlock) item.classList.add('code-card-head');
      if (line.isForever) item.dataset.flowClosed = 'true';
      if (line.hasError) item.classList.add('code-card-error');
      if (i === activeCardIndex) item.classList.add('code-card-active');
      if (hasSel && i >= selMin && i <= selMax) item.classList.add('code-card-selected');
      if (pulseLineNo === line.lineNo) item.classList.add('flow-switch-pulse');
      if (trace?.activeLine === line.lineNo) item.classList.add('code-card-live');
      if (untaken.has(line.lineNo)) item.classList.add('code-card-dimmed');
      item.style.setProperty('--card-indent-px', Math.min(line.indent, 12) * 8 + 'px');
      item.append(cfEl('span', 'code-card-lineno', card.endLineNo > card.lineNo ? `${card.lineNo}–${card.endLineNo}` : String(card.lineNo)));
      const railWrap = cfEl('span', 'code-card-rails', '', { 'aria-hidden': 'true' });
      for (const rail of line.rails) { const seg = cfEl('span', 'code-card-rail'); seg.dataset.flowPhase = rail.phase; railWrap.append(seg); }
      if (outline.multiActor && line.actorName) {
        const rib = cfEl('span', 'code-card-actor-ribbon');
        rib.dataset.subjectState = line.subjectState; rib.style.setProperty('--flow-actor-color', outline.actorPalette.get(line.actorName) || '#0f766e');
        railWrap.append(rib);
      }
      item.append(railWrap);
      const bodyWrap = cfEl('div', 'code-card-body');
      if (line.isRepeatPrevious) bodyWrap.append(cfEl('span', 'code-card-tag', '↑ 直前を くり返す'));
      if (line.isForEachBinder) bodyWrap.append(cfEl('span', 'code-card-tag', 'よぶ 名前'));
      if (!virtualized || i === activeCardIndex) {
        const ta = cfEl('textarea', 'code-card-input', '', { 'aria-label': `${card.lineNo}行目の コード` });
        ta.dataset.codeCardInput = 'true'; ta.dataset.cardIndex = String(i);
        ta.rows = Math.max(1, card.endLineNo - card.lineNo + 1); ta.spellcheck = false; ta.readOnly = locked; ta.value = card.bodyText;
        if (line.isEmptyChildDraft) ta.placeholder = '〔なかに 書く〕';
        bodyWrap.append(ta);
      } else {
        const stat = cfEl('div', 'code-card-static', card.bodyText || (line.isEmptyChildDraft ? '〔なかに 書く〕' : '\u200b'));
        stat.dataset.cardStatic = String(i); stat.tabIndex = 0;
        if (line.isEmptyChildDraft && !card.bodyText) stat.classList.add('code-card-static-draft');
        bodyWrap.append(stat);
      }
      if (line.isInlineContainer && !locked) bodyWrap.append(makeInlineTools(i, 'code-card-inline-tools'));
      item.append(bodyWrap); frag.append(item);
      if (eff === 'full' && line.closedBlocks.length) {
        for (const closed of line.closedBlocks) {
          const gate = cfEl('div', closed.phase === 'ring' ? 'code-card-gate code-card-gate-loop' : 'code-card-gate code-card-gate-branch');
          gate.dataset.flowPhase = closed.phase; gate.dataset.flowDepth = String(closed.depth); gate.dataset.lineno = 'none';
          gate.style.setProperty('--card-indent-px', Math.min(closed.indent, 12) * 8 + 'px');
          if (closed.phase === 'ring') {
            if (closed.isForever) { gate.dataset.flowClosed = 'true'; gate.textContent = '↺ ずっと 上へ もどる'; }
            else gate.append(cfEl('span', 'code-gate-wide', '↺ もう1回 上へ ┃ ▼ おわったら ここへ 出る'), cfEl('span', 'code-gate-narrow', '↺ 上へ ┃ ▼ 出る'));
          } else gate.textContent = '● 1本に もどる';
          frag.append(gate);
        }
      }
    }
    const prevScroll = cardSurface.scrollTop;
    cardSurface.replaceChildren(frag); cardSurface.scrollTop = prevScroll;
    for (const node of cardSurface.querySelectorAll('textarea[data-code-card-input="true"]')) { const ta = codeFlowAsTextArea(node); if (ta) autoSizeCardTextarea(ta); }
    const restore = focusTarget ? { cardIndex: focusTarget.cardIndex, start: focusTarget.bodyOffset, end: focusTarget.bodyOffset, scroll: true }
      : savedFocus && savedFocus.cardIndex >= 0 && savedFocus.cardIndex < mapper.cardCount ? { ...savedFocus, scroll: false } : null;
    if (restore) {
      const ta = codeFlowAsTextArea(cardSurface.querySelector(`textarea[data-card-index="${restore.cardIndex}"]`));
      if (ta) {
        const start = clamp(restore.start, 0, ta.value.length), end = clamp(restore.end, 0, ta.value.length);
        ta.setSelectionRange(start, end);
        ta.focus({ preventScroll: true });
        if (ta.isConnected && (ta.selectionStart !== start || ta.selectionEnd !== end)) ta.setSelectionRange(start, end);
        if (restore.scroll && ta.isConnected) ta.scrollIntoView({ block: 'nearest' });
      }
    }
  };

  // Inline Gate Drawer UI
  let gatePreviewTextEl: HTMLElement | null = null, gateErrorEl: HTMLElement | null = null, gateCommitBtn: HTMLButtonElement | null = null;
  const refreshGatePreview = () => {
    if (!gateModel || !gatePreviewTextEl || !gateErrorEl || !gateCommitBtn) return;
    const result = renderCodeFlowGateLine(gateModel, host.getSymbols());
    gatePreviewTextEl.textContent = result.ok ? result.preview : gateModel.rawCondition;
    gateErrorEl.textContent = result.ok ? '' : result.error;
    gateErrorEl.hidden = result.ok;
    gateCommitBtn.disabled = !result.ok || host.isLocked();
  };

  const buildPredicateRowDom = (pred: CodeFlowGatePredicate, allowDelete: boolean, allowGroup: boolean, onDelete: () => void, onWrapGroup?: () => void): HTMLDivElement => {
    const symbols = host.getSymbols();
    const row = cfEl('div', 'code-gate-pred'), controls = cfEl('div', 'code-gate-pred-controls'), extraBar = cfEl('div', 'code-gate-pred-extra');
    const makeTypePill = (exprText: string): HTMLSpanElement => {
      let parsed: Expression | null = null;
      try { if (exprText.trim()) parsed = parseExpression(exprText, symbols || undefined); } catch (error) { if (!(error instanceof AkariError)) throw error; }
      const soft = codeFlowInferSoftType(parsed, exprText), meta = codeFlowSoftTypeMeta(soft);
      const pill = cfEl('span', 'code-gate-type-pill', `${meta.badge} ${meta.label}`);
      pill.dataset.flowType = soft;
      return pill;
    };
    const updateExtras = () => {
      extraBar.replaceChildren();
      if (pred.mode !== 'compare') return;
      if (codeFlowNeedsAnswerToNumber(pred.leftText, pred.op, symbols)) {
        const adapt = cfEl('div', 'code-gate-answer-tip');
        adapt.append(cfEl('span', '', '「答え」は 文字だよ。数として くらべる？'), cfBtn('code-gate-answer-btn', '数（答え）にする', () => { pred.leftText = '数（答え）'; renderGateDrawer(); }));
        extraBar.append(adapt);
      }
      const numLine = codeFlowNumberLineInfo(pred.op, pred.rightText);
      if (numLine) {
        const bar = cfEl('div', 'code-gate-numline');
        bar.append(cfEl('span', 'code-gate-numline-axis', numLine.line), cfEl('span', 'code-gate-numline-note', numLine.note));
        extraBar.append(bar);
      }
    };
    const makeSlotInput = (value: string, aria: string, cls: string, onChange: (val: string) => void): HTMLElement => {
      const wrap = cfEl('span', 'code-gate-slot'), input = cfEl('input', cls, '', { 'aria-label': aria });
      input.type = 'text'; input.value = value;
      let pill = makeTypePill(value);
      input.addEventListener('input', () => { onChange(input.value); const next = makeTypePill(input.value); pill.replaceWith(next); pill = next; updateExtras(); refreshGatePreview(); });
      wrap.append(input, pill);
      return wrap;
    };

    if (pred.mode === 'compare') {
      const opSel = cfEl('select', 'code-gate-op', '', { 'aria-label': 'くらべ方' });
      for (const spec of CODE_FLOW_COMPARE_OPS) { const opt = cfEl('option', '', spec.label); opt.value = spec.op; opSel.append(opt); }
      opSel.value = pred.op;
      opSel.addEventListener('change', () => { const found = CODE_FLOW_COMPARE_OPS.find(c => c.op === opSel.value); if (found) pred.op = found.op; updateExtras(); refreshGatePreview(); });
      controls.append(
        makeSlotInput(pred.leftText, 'くらべる もの（左）', 'code-gate-input', v => { pred.leftText = v; }),
        cfEl('span', 'code-gate-particle', 'が'),
        makeSlotInput(pred.rightText, 'くらべる 相手（右）', 'code-gate-input', v => { pred.rightText = v; }),
        opSel,
      );
    } else controls.append(makeSlotInput(pred.rawText, '条件の 式', 'code-gate-input code-gate-input-wide', v => { pred.rawText = v; }));

    const notBtn = cfBtn('code-gate-mini-btn', 'ではない', () => { pred.negated = !pred.negated; notBtn.setAttribute('aria-pressed', String(pred.negated)); refreshGatePreview(); }, { 'aria-pressed': String(pred.negated) });
    controls.append(notBtn);
    if (allowGroup && onWrapGroup) controls.append(cfBtn('code-gate-mini-btn', 'グループに する', onWrapGroup));
    if (allowDelete) controls.append(cfBtn('code-gate-mini-btn code-gate-del-btn', 'けす', onDelete));
    row.append(controls, extraBar); updateExtras(); return row;
  };
  const positionGateDrawer = (lineNo: number) => {
    const shellTop = codewin ? shell.offsetTop : 0;
    const availTop = shellTop + 4;
    const dockTop = codewin && dock.offsetTop > shellTop ? dock.offsetTop : shellTop + shell.clientHeight;
    const availBottom = Math.max(availTop + 80, dockTop - 6);
    const maxDrawerH = Math.min(260, Math.floor((window.innerHeight || 768) * 0.46), Math.max(80, availBottom - availTop));
    gateDrawer.style.maxHeight = maxDrawerH + 'px';
    const drawerH = Math.min(gateDrawer.offsetHeight || maxDrawerH, maxDrawerH);
    const maxTop = Math.max(availTop, availBottom - drawerH);
    let desired = shellTop + 32;
    if (cardMode) {
      const cardEl = codeFlowAsElement(cardSurface.querySelector(`.code-card[data-line-no="${lineNo}"]`));
      if (cardEl) desired = shellTop + cardEl.offsetTop + cardEl.offsetHeight - cardSurface.scrollTop + 4;
    } else {
      const metric = host.getLineLayout()?.lines[lineNo - 1];
      if (metric) desired = shellTop + metric.top + metric.height + (parseFloat(getComputedStyle(editor).paddingTop) || 12) - editor.scrollTop + 4;
    }
    gateDrawer.style.top = clamp(desired, availTop, maxTop) + 'px';
  };
  const renderGateDrawer = () => {
    if (!gateOpen || !gateModel) { gateDrawer.hidden = true; return; }
    const model = gateModel;
    gateDrawer.hidden = false; gateDrawer.replaceChildren();
    const head = cfEl('div', 'code-gate-head');
    head.append(cfEl('strong', 'code-gate-title', `◇ ${model.lineNo}行目の 関所`), cfBtn('code-gate-close', 'とじる ×', () => closeGateDrawer()));
    gateDrawer.append(head);
    if (model.tooDeep || model.parseFailed) {
      gateDrawer.append(cfEl('p', 'code-gate-deep-note', model.tooDeep ? '条件が 3だん いじょう 重なって いるよ。コードの 文字で そのまま 直してね' : 'この 条件は うまく 読めないよ。コードの 文字で そのまま 直してね'));
      positionGateDrawer(model.lineNo);
      return;
    }

    const opBar = cfEl('div', 'code-gate-op-bar', '', { role: 'group', 'aria-label': '条件の つなぎ方' });
    for (const [op, label] of [['AND', 'どちらも（かつ）'], ['OR', 'どちらか（または：両方でもOK）']] as const) {
      opBar.append(cfBtn('code-gate-op-btn', label, () => { model.op = op; renderGateDrawer(); }, { 'aria-pressed': String(model.op === op) }));
    }
    gateDrawer.append(opBar);

    const list = cfEl('div', 'code-gate-list');
    const totalCount = model.items.reduce((sum, it) => sum + (it.kind === 'group' ? it.predicates?.length || 0 : 1), 0);
    model.items.forEach((item, idx) => {
      if (item.kind === 'predicate' && item.predicate) {
        const pred = item.predicate;
        list.append(buildPredicateRowDom(pred, totalCount > 1, true, () => { model.items.splice(idx, 1); renderGateDrawer(); }, () => {
          model.items[idx] = { id: codeFlowGateIdSeq++, kind: 'group', op: model.op === 'AND' ? 'OR' : 'AND', predicates: [pred, codeFlowMakeComparePred(pred.leftText || '点数', 'EQ', '0')] };
          renderGateDrawer();
        }));
      } else if (item.kind === 'group' && item.predicates) {
        const subBox = cfEl('div', 'code-gate-subgroup'), subHead = cfEl('div', 'code-gate-subhead');
        subHead.append(
          cfEl('span', 'code-gate-subtag', '中の グループ（2だん目）'),
          cfBtn('code-gate-mini-btn', item.op === 'OR' ? 'どちらか（または：両方でもOK）' : 'どちらも（かつ）', () => { item.op = item.op === 'OR' ? 'AND' : 'OR'; renderGateDrawer(); }),
          cfBtn('code-gate-mini-btn', '＋ グループに たす', () => { item.predicates!.push(codeFlowMakeComparePred('点数', 'EQ', '0')); renderGateDrawer(); }),
        );
        subBox.append(subHead);
        item.predicates.forEach((subPred, subIdx) => {
          subBox.append(buildPredicateRowDom(subPred, totalCount > 1, false, () => {
            item.predicates!.splice(subIdx, 1);
            if (item.predicates!.length === 1) model.items[idx] = { id: codeFlowGateIdSeq++, kind: 'predicate', predicate: item.predicates![0] };
            else if (!item.predicates!.length) model.items.splice(idx, 1);
            renderGateDrawer();
          }));
        });
        list.append(subBox);
      }
    });
    gateDrawer.append(list);

    const addBar = cfEl('div', 'code-gate-add-bar');
    addBar.append(
      cfBtn('code-gate-mini-btn', '＋ 条件を たす', () => { model.items.push({ id: codeFlowGateIdSeq++, kind: 'predicate', predicate: codeFlowMakeComparePred('点数', 'GTE', '10') }); renderGateDrawer(); }),
      cfBtn('code-gate-mini-btn', '＋ グループを たす', () => { model.items.push({ id: codeFlowGateIdSeq++, kind: 'group', op: model.op === 'AND' ? 'OR' : 'AND', predicates: [codeFlowMakeComparePred('答え', 'EQ', '「そら」'), codeFlowMakeComparePred('答え', 'EQ', '「ほし」')] }); renderGateDrawer(); }),
    );
    gateDrawer.append(addBar);

    const foot = cfEl('div', 'code-gate-foot'), prevWrap = cfEl('div', 'code-gate-preview');
    gatePreviewTextEl = cfEl('code', 'code-gate-preview-code');
    prevWrap.append(cfEl('span', 'code-gate-preview-label', 'できる 文：'), gatePreviewTextEl);
    gateErrorEl = cfEl('p', 'code-gate-error'); gateErrorEl.hidden = true;
    const btnRow = cfEl('div', 'code-gate-actions');
    gateCommitBtn = cfBtn('code-gate-commit-btn', '✓ この文に もどす', () => {
      recomputeModel();
      if (!gateModel || isGateContextStale()) { closeGateDrawer(false); return; }
      const built = renderCodeFlowGateLine(gateModel, host.getSymbols());
      if (!built.ok) return;
      const targetIdx = gateModel.cardIndex, nextSource = mapper.replaceCard(targetIdx, built.line, { keepIndent: false });
      closeGateDrawer(false);
      applySourceChange(nextSource, { atomic: true, focusCard: targetIdx, bodyOffset: 0 });
      showToast('✓ 条件を 直したよ');
    });
    btnRow.append(cfBtn('code-gate-cancel-btn', 'やめる', () => closeGateDrawer()), gateCommitBtn);
    foot.append(prevWrap, gateErrorEl, btnRow); gateDrawer.append(foot); refreshGatePreview(); positionGateDrawer(model.lineNo); gateDrawer.scrollIntoView({ block: 'nearest' });
  };
  const isGateContextStale = (): boolean =>
    !gateModel || !host.isCodeMode() || host.isLocked() || host.getOwnerKey() !== gateOwnerKey ||
    gateModel.cardIndex >= mapper.cardCount || mapper.cards[gateModel.cardIndex]?.raw !== gateSourceRaw;
  const openGateDrawer = (lineNo?: number): boolean => {
    if (host.isLocked() || !host.isCodeMode()) return false;
    recomputeModel();
    const target = findConditionCard(lineNo !== undefined ? mapper.lineToCard(lineNo) : getCurrentCardRange().from);
    if (!target) { showToast('条件の ある 行を えらんでね'); return false; }
    const model = parseCodeFlowGateModel(target.raw, target.lineNo, target.index, target.conditionKind, host.getSymbols());
    if (!model) return false;
    gateModel = model; gateOpen = true; gateOwnerKey = host.getOwnerKey(); gateSourceRaw = target.raw;
    renderGateDrawer(); syncBarAndDock();
    (codeFlowAsInput(gateDrawer.querySelector('input')) || codeFlowAsButton(gateDrawer.querySelector('button')))?.focus({ preventScroll: true });
    return true;
  };
  const closeGateDrawer = (restoreFocus = true) => {
    if (!gateOpen) return;
    const returnCard = gateModel?.cardIndex ?? activeCardIndex;
    gateOpen = false; gateModel = null; gateOwnerKey = ''; gateSourceRaw = ''; gateDrawer.hidden = true; gateDrawer.replaceChildren();
    syncBarAndDock();
    if (!restoreFocus || !host.isCodeMode() || host.isLocked()) return;
    if (cardMode) focusCardAt(returnCard, 0); else editor.focus({ preventScroll: true });
  };

  // Structural actions (Dock & Alt+Arrow)
  const runStructuralAction = (action: string) => {
    if (host.isLocked()) return;
    moreMenuOpen = false; moreMenu.hidden = true; btnMore.setAttribute('aria-expanded', 'false');
    if (action === 'gate') { if (gateOpen) closeGateDrawer(); else openGateDrawer(); return; }
    if (action === 'cards') { setCardMode(!cardMode); return; }

    recomputeModel();
    const { from, to } = getCurrentCardRange();
    if (from < 0 || from >= mapper.cardCount) return;

    if (action === 'outdent' || action === 'indent') {
      const delta = action === 'indent' ? 2 : -2;
      const updated = mapper.cards.slice(from, to + 1).map(c => codeFlowIndentLine(c.raw, delta));
      if (updated.every((s, idx) => s === mapper.cards[from + idx].raw)) return;
      applySourceChange(mapper.replaceRange(from, to, updated), { atomic: true, focusCard: from, bodyOffset: 0 });
      showToast(delta < 0 ? '← そとへ だしたよ' : '→ なかへ 入れたよ');
    } else if (action === 'move-up' && from > 0) {
      const moving = mapper.cards.slice(from, to + 1).map(c => c.raw);
      if (selectionAnchorCard !== null && selectionFocusCard !== null) { selectionAnchorCard = Math.max(0, selectionAnchorCard - 1); selectionFocusCard = Math.max(0, selectionFocusCard - 1); }
      applySourceChange(mapper.replaceRange(from - 1, to, [...moving, mapper.cards[from - 1].raw]), { atomic: true, focusCard: from - 1, bodyOffset: 0 });
      showToast('↑ 上へ 動かしたよ');
    } else if (action === 'move-down' && to < mapper.cardCount - 1) {
      const moving = mapper.cards.slice(from, to + 1).map(c => c.raw);
      if (selectionAnchorCard !== null && selectionFocusCard !== null) { selectionAnchorCard = Math.min(mapper.cardCount - 1, selectionAnchorCard + 1); selectionFocusCard = Math.min(mapper.cardCount - 1, selectionFocusCard + 1); }
      applySourceChange(mapper.replaceRange(from, to + 1, [mapper.cards[to + 1].raw, ...moving]), { atomic: true, focusCard: from + 1, bodyOffset: 0 });
      showToast('↓ 下へ 動かしたよ');
    } else if (action === 'wrap-repeat' || action === 'wrap-if') {
      const header = mapper.cards[from].indentPrefix + (action === 'wrap-repeat' ? '3回くり返す。' : 'もし点数が10以上なら、');
      const inner = mapper.cards.slice(from, to + 1).map(c => '  ' + c.raw);
      applySourceChange(mapper.replaceRange(from, to, [header, ...inner]), { atomic: true, focusCard: from, bodyOffset: 0 });
      showToast(action === 'wrap-repeat' ? 'くり返すで 包んだよ' : 'もしで 包んだよ');
    } else if (action === 'unwrap') {
      const line = outline.lines[from];
      if (!line.opensBlock || line.phase === 'trigger') { showToast('かこいの 見出し行を えらんでね'); return; }
      const endIdx = codeFlowFindBlockExtent(outline, from);
      applySourceChange(mapper.replaceRange(from, endIdx, mapper.cards.slice(from + 1, endIdx + 1).map(c => codeFlowIndentLine(c.raw, -2))), { atomic: true, focusCard: Math.max(0, from), bodyOffset: 0 });
      showToast('かこいを 外したよ');
    }
  };

  // Mode, Level, Anchor & Trace Control
  const redrawActiveSurface = () => { if (switchingSurface) { refreshDuringSwitch = true; return; } if (cardMode) renderCards(); else renderTrack(); };
  const setFadeMode = (mode: CodeFlowFadeMode, persist = true) => {
    fadeMode = mode;
    if (persist) userFadeByLevel.set(levelBucket(currentLevel, currentMeijin), mode);
    syncBarAndDock(); redrawActiveSurface();
  };
  const syncLevel = (level: string, isMeijin: boolean) => {
    const sameLevel = level === currentLevel && isMeijin === currentMeijin;
    currentLevel = level; currentMeijin = isMeijin;
    const bucket = levelBucket(level, isMeijin);
    const nextFade = userFadeByLevel.get(bucket) ?? defaultFadeFor(isMeijin);
    const fadeChanged = nextFade !== fadeMode; fadeMode = nextFade;
    if (cardMode && sameLevel && !fadeChanged && host.getSource() === lastSource) { if (gateOpen && isGateContextStale()) closeGateDrawer(false); syncBarAndDock(); return; }
    recomputeModel(); if (gateOpen && isGateContextStale()) closeGateDrawer(false);
    syncBarAndDock(); redrawActiveSurface();
  };
  const focusActiveCard = (): boolean => {
    if (!cardMode || outline.overScaleLimit || !host.isCodeMode()) return false;
    const idx = clamp(activeCardIndex, 0, Math.max(0, mapper.cardCount - 1));
    let ta = codeFlowAsTextArea(cardSurface.querySelector(`textarea[data-card-index="${idx}"]`));
    if (!ta) {
      renderCards({ cardIndex: idx, bodyOffset: 0 });
      ta = codeFlowAsTextArea(cardSurface.querySelector(`textarea[data-card-index="${idx}"]`));
    }
    if (!ta) return false;
    ta.focus({ preventScroll: true });
    return document.activeElement === ta;
  };
  const setCardMode = (on: boolean) => {
    if (on && outline.overScaleLimit) { showToast('行が 多いので 行カードは お休み中だよ'); return; }
    if (on === cardMode) return;
    closeGateDrawer(false); selectionAnchorCard = null; selectionFocusCard = null;
    if (on) {
      recomputeModel();
      const pt = mapper.toLocal(editor.selectionStart);
      activeCardIndex = pt.cardIndex; cardMode = true;
      refreshDuringSwitch = false; switchingSurface = true;
      try {
        renderCards({ cardIndex: pt.cardIndex, bodyOffset: pt.bodyOffset });
        syncBarAndDock();
        if (!cardSurface.contains(document.activeElement)) focusActiveCard();
      } finally {
        switchingSurface = false;
      }
      if (refreshDuringSwitch) {
        refreshDuringSwitch = false;
        const nextIdx = clamp(activeCardIndex, 0, Math.max(0, mapper.cardCount - 1));
        renderCards({ cardIndex: nextIdx, bodyOffset: pt.bodyOffset });
        syncBarAndDock();
      }
    } else {
      clearCardComposing();
      const activeTa = codeFlowAsTextArea(cardSurface.querySelector(`textarea[data-card-index="${activeCardIndex}"]`));
      const g = mapper.bodyToGlobal(activeCardIndex, activeTa ? activeTa.selectionStart : 0);
      cardMode = false;
      refreshDuringSwitch = false; switchingSurface = true;
      try {
        syncBarAndDock(); renderTrack();
        editor.setSelectionRange(g, g);
        editor.focus({ preventScroll: true });
        if (editor.selectionStart !== g || editor.selectionEnd !== g) editor.setSelectionRange(g, g);
        cardSurface.hidden = true;
      } finally {
        switchingSurface = false;
      }
      if (refreshDuringSwitch) {
        refreshDuringSwitch = false;
        syncBarAndDock(); renderTrack();
      }
    }
  };

  const scrollToAnchor = (lineNo: number, options: { readonly preferParent?: boolean; readonly viewportOffsetRatio?: number } = {}) => {
    recomputeModel();
    const targetIdx = mapper.lineToCard(lineNo), targetLine = outline.lines[targetIdx];
    if (!targetLine) return;
    const anchorLineNo = options.preferParent !== false && targetLine.parentLineNo ? targetLine.parentLineNo : targetLine.lineNo;
    const ratio = clamp(options.viewportOffsetRatio ?? 0.28, 0.08, 0.6);
    clearTimeout(pulseTimer); pulseLineNo = targetLine.lineNo;
    if (cardMode) {
      activeCardIndex = targetIdx; renderCards();
      const anchorEl = codeFlowAsElement(cardSurface.querySelector(`.code-card[data-line-no="${anchorLineNo}"]`));
      if (anchorEl) cardSurface.scrollTop = Math.max(0, anchorEl.offsetTop - Math.floor(cardSurface.clientHeight * ratio));
    } else {
      const metric = host.getLineLayout()?.lines[anchorLineNo - 1];
      if (metric) { editor.scrollTop = Math.max(0, metric.top + (parseFloat(getComputedStyle(editor).paddingTop) || 12) - Math.floor((editor.clientHeight || 300) * ratio)); gutter.scrollTop = editor.scrollTop; }
      renderTrack();
    }
    pulseTimer = setTimeout(() => { pulseLineNo = null; pulseTimer = 0; redrawActiveSurface(); }, 250);
  };
  const applyRuntimeTrace = (trace: CodeFlowRuntimeTrace | null) => {
    runtimeTrace = trace ?? createEmptyCodeFlowTrace(); hasRuntimeTrace = trace !== null;
    if (hasRuntimeTrace) { if (gateOpen) closeGateDrawer(false); if (moreMenuOpen) { moreMenuOpen = false; moreMenu.hidden = true; btnMore.setAttribute('aria-expanded', 'false'); } }
    if (traceRaf) return;
    traceRaf = requestAnimationFrame(() => { traceRaf = 0; if (!destroyed) redrawActiveSurface(); });
  };
  // Event wiring
  const ALT_ARROW_MAP: { readonly [key: string]: string | undefined } = Object.freeze({ ArrowLeft: 'outdent', ArrowRight: 'indent', ArrowUp: 'move-up', ArrowDown: 'move-down' });
  const keepEditorFocusOnPointer = (event: MouseEvent) => {
    if (event.button !== 0 || !codeFlowAsButton((event.target as Element | null)?.closest('button') || null)) return;
    if (document.activeElement === editor || cardSurface.contains(document.activeElement)) event.preventDefault();
  };
  flowBar.addEventListener('mousedown', keepEditorFocusOnPointer, { signal });
  dock.addEventListener('mousedown', keepEditorFocusOnPointer, { signal });
  railOverlay.addEventListener('mousedown', keepEditorFocusOnPointer, { signal });
  flowBar.addEventListener('click', event => {
    const btn = codeFlowAsButton((event.target as Element | null)?.closest('button') || null);
    if (!btn || btn.disabled) return;
    const mode = btn.dataset.flowFade;
    if (mode === 'full' || mode === 'light' || mode === 'none') { setFadeMode(mode, true); return; }
    if (btn === cardToggleBtn) setCardMode(!cardMode);
    else if (btn === barGateBtn) { if (gateOpen) closeGateDrawer(); else openGateDrawer(); }
  }, { signal });

  dock.addEventListener('click', event => {
    const btn = codeFlowAsButton((event.target as Element | null)?.closest('button') || null);
    if (!btn || btn.disabled) return;
    const action = btn.dataset.dockAction;
    if (!action) return;
    if (action === 'more') { moreMenuOpen = !moreMenuOpen; moreMenu.hidden = !moreMenuOpen; btnMore.setAttribute('aria-expanded', String(moreMenuOpen)); return; }
    runStructuralAction(action);
  }, { signal });

  const onSplitClick = (event: Event) => {
    const btn = codeFlowAsButton((event.target as Element | null)?.closest('button[data-split-card]') || null);
    if (!btn || host.isLocked()) return;
    const idx = Number(btn.dataset.splitCard);
    if (!Number.isInteger(idx) || idx < 0 || idx >= mapper.cardCount) return;
    const splitText = codeFlowSplitInlineContainer(mapper.cards[idx].raw, mapper.newline);
    if (!splitText) return;
    applySourceChange(mapper.replaceCard(idx, splitText, { keepIndent: false }), { atomic: true, focusCard: idx + 1, bodyOffset: 0 });
    showToast('2行に わけたよ');
  };
  railOverlay.addEventListener('click', onSplitClick, { signal });
  cardSurface.addEventListener('click', onSplitClick, { signal });

  editor.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || host.isComposing(editor) || host.isLocked()) return;
    if (event.key === 'Backspace' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && handleCodeFlowBackspace(editor, showToast)) { event.preventDefault(); return; }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const mapped = ALT_ARROW_MAP[event.key];
      if (mapped) { event.preventDefault(); runStructuralAction(mapped); }
    }
  }, { signal });

  for (const ev of ['keyup', 'click', 'select']) editor.addEventListener(ev, () => { if (!host.isComposing(editor)) { syncBarAndDock(); renderTrack(); } }, { signal });

  // Sync card edit to #codeEditor without losing focus if host calls syncLevel synchronously
  const syncCardEditToEditor = (ta: HTMLTextAreaElement) => {
    const idx = Number(ta.dataset.cardIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= mapper.cardCount) return;
    autoSizeCardTextarea(ta);
    const prevCount = mapper.cardCount, card = mapper.cards[idx];
    const nextSource = mapper.replaceCard(idx, ta.value, { keepIndent: true });
    if (nextSource === lastSource) return;
    const nextMap = createVirtualDocMapper(nextSource);
    const localPt = nextMap.toLocal(card.start + card.indentChars + ta.selectionStart);
    const g = nextMap.toGlobal(localPt.cardIndex, localPt.localOffset);
    lastSource = nextSource; mapper = nextMap;
    outline = buildResilientOutline(nextSource, { symbols: host.getSymbols(), actorNames: host.getActorNames(), meijin: currentMeijin, errorLines: host.getErrorLines() });
    editor.value = nextSource; editor.setSelectionRange(g, g);
    host.commitSource(nextSource, { fromInput: true, selectionStart: g, selectionEnd: g });
    if (outline.overScaleLimit) { setCardMode(false); return; }
    if (nextMap.cardCount !== prevCount) { activeCardIndex = localPt.cardIndex; renderCards({ cardIndex: localPt.cardIndex, bodyOffset: localPt.bodyOffset }); }
    syncBarAndDock();
  };

  cardSurface.addEventListener('focusin', event => {
    const staticEl = codeFlowAsElement((event.target as Element | null)?.closest('[data-card-static]') || null);
    if (staticEl) { const idx = Number(staticEl.dataset.cardStatic); if (Number.isInteger(idx)) focusCardAt(idx, mapper.cards[idx]?.bodyText.length || 0); return; }
    const ta = codeFlowAsTextArea(event.target);
    if (!ta) return;
    const idx = Number(ta.dataset.cardIndex);
    if (Number.isInteger(idx) && idx !== activeCardIndex) {
      activeCardIndex = idx;
      for (const c of cardSurface.querySelectorAll('.code-card-active')) c.classList.remove('code-card-active');
      ta.closest('.code-card')?.classList.add('code-card-active');
      syncBarAndDock();
    }
  }, { signal });

  cardSurface.addEventListener('mousedown', event => {
    const cardEl = codeFlowAsElement((event.target as Element | null)?.closest('.code-card') || null);
    if (!cardEl) return;
    const idx = Number(cardEl.dataset.cardIndex);
    if (!Number.isInteger(idx)) return;
    if (event.shiftKey) { event.preventDefault(); if (selectionAnchorCard === null) selectionAnchorCard = activeCardIndex; selectionFocusCard = idx; renderCards(); syncBarAndDock(); return; }
    if (selectionAnchorCard !== null) { selectionAnchorCard = null; selectionFocusCard = null; for (const el of cardSurface.querySelectorAll('.code-card-selected')) el.classList.remove('code-card-selected'); }
    preferredX = null;
  }, { signal });

  cardSurface.addEventListener('compositionstart', event => { const ta = codeFlowAsTextArea(event.target); if (ta) { composingCards.add(ta); host.setComposing(ta, true); } }, { signal });
  cardSurface.addEventListener('compositionend', event => {
    const ta = codeFlowAsTextArea(event.target);
    if (!ta) return;
    composingCards.delete(ta); host.setComposing(ta, false);
    queueMicrotask(() => { if (!destroyed && ta.isConnected && !host.isComposing(ta)) syncCardEditToEditor(ta); });
  }, { signal });
  cardSurface.addEventListener('focusout', event => { const ta = codeFlowAsTextArea(event.target); if (ta) clearCardComposing(ta); }, { signal });

  cardSurface.addEventListener('beforeinput', event => {
    if (!['historyUndo', 'historyRedo'].includes(event.inputType) || event.isComposing) return;
    const ta = codeFlowAsTextArea(event.target);
    if (!ta || host.isComposing(ta)) return;
    event.preventDefault();
    if (event.inputType === 'historyUndo') host.undo(); else host.redo();
  }, { capture: true, signal });

  cardSurface.addEventListener('input', event => {
    const ta = codeFlowAsTextArea(event.target);
    if (!ta || host.isComposing(ta) || (event as InputEvent).isComposing || host.isLocked()) return;
    preferredX = null; syncCardEditToEditor(ta);
  }, { signal });

  cardSurface.addEventListener('keydown', event => {
    const ta = codeFlowAsTextArea(event.target);
    if (!ta || event.isComposing || event.keyCode === 229 || host.isComposing(ta)) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.key.toLowerCase() === 'y' || event.shiftKey) host.redo(); else host.undo();
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const mapped = ALT_ARROW_MAP[event.key];
      if (mapped) { event.preventDefault(); runStructuralAction(mapped); }
      return;
    }
    const idx = Number(ta.dataset.cardIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= mapper.cardCount) return;

    if (event.key === 'Escape' && selectionAnchorCard !== null) {
      selectionAnchorCard = null; selectionFocusCard = null; renderCards({ cardIndex: idx, bodyOffset: ta.selectionStart }); syncBarAndDock(); return;
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && selectionAnchorCard !== null && selectionFocusCard !== null && !host.isLocked()) {
      event.preventDefault();
      const a = Math.min(selectionAnchorCard, selectionFocusCard), b = Math.max(selectionAnchorCard, selectionFocusCard);
      selectionAnchorCard = null; selectionFocusCard = null;
      applySourceChange(mapper.replaceRange(a, b, []), { atomic: true, focusCard: Math.max(0, a - 1), bodyOffset: 0 });
      return;
    }
    if (event.key === 'Enter' && !event.ctrlKey && !event.altKey && !event.metaKey && !host.isLocked()) {
      const before = ta.value.slice(0, ta.selectionStart), after = ta.value.slice(ta.selectionEnd), card = mapper.cards[idx];
      if (codeFlowHasOpenQuote(card.indentPrefix + before)) return;
      event.preventDefault();
      const nextIndent = ' '.repeat(card.indentWidth + (!event.shiftKey && lineOpensBlock(card.indentPrefix + before) ? 2 : 0));
      applySourceChange(mapper.replaceRange(idx, idx, [card.indentPrefix + before, nextIndent + after]), { atomic: true, focusCard: idx + 1, bodyOffset: 0 });
      return;
    }
    if (event.key === 'Backspace' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !host.isLocked() && ta.selectionStart === 0 && ta.selectionEnd === 0) {
      const card = mapper.cards[idx], line = outline.lines[idx];
      if (card.indentWidth > 0) {
        event.preventDefault();
        applySourceChange(mapper.replaceCard(idx, codeFlowIndentLine(card.raw, -2), { keepIndent: false }), { atomic: true, focusCard: idx, bodyOffset: 0 });
        showToast('← そとへ だしたよ');
        return;
      }
      if (idx > 0) {
        event.preventDefault();
        if ((line.opensBlock && codeFlowFindBlockExtent(outline, idx) > idx) || (outline.lines[idx - 1].opensBlock && ta.value.length > 0)) {
          showToast('なかに 文が ある 見出しは 消せないよ。下の「かこいを 外す」を 使ってね');
          return;
        }
        const prevCard = mapper.cards[idx - 1];
        applySourceChange(mapper.replaceRange(idx - 1, idx, [prevCard.raw + ta.value]), { atomic: true, focusCard: idx - 1, bodyOffset: prevCard.bodyText.length });
      }
      return;
    }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const up = event.key === 'ArrowUp', lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 22;
      const wrapped = ta.value.includes('\n') || ta.scrollHeight > lineHeight * 1.45;
      let atBoundary = true;
      if (wrapped) {
        const m = measureCaretInTextarea(ta, ta.selectionStart);
        if (preferredX === null) preferredX = m.x;
        atBoundary = up ? m.y <= m.firstLineY + lineHeight * 0.45 : m.y >= m.lastLineY - lineHeight * 0.45;
      } else if (preferredX === null) preferredX = measureCaretInTextarea(ta, ta.selectionStart).x;
      if (!atBoundary) return;
      const nextIdx = up ? idx - 1 : idx + 1;
      if (nextIdx < 0 || nextIdx >= mapper.cardCount) return;
      event.preventDefault();
      if (event.shiftKey) {
        if (selectionAnchorCard === null) selectionAnchorCard = idx;
        selectionFocusCard = nextIdx; activeCardIndex = nextIdx;
        renderCards({ cardIndex: nextIdx, bodyOffset: up ? 0 : mapper.cards[nextIdx].bodyText.length }); syncBarAndDock();
        return;
      }
      const targetX = preferredX ?? 0;
      selectionAnchorCard = null; selectionFocusCard = null;
      focusCardAt(nextIdx, 0);
      const nextTa = codeFlowAsTextArea(cardSurface.querySelector(`textarea[data-card-index="${nextIdx}"]`));
      if (nextTa) { const off = findOffsetForX(nextTa, targetX, up); nextTa.setSelectionRange(off, off); const g = mapper.bodyToGlobal(nextIdx, off); editor.setSelectionRange(g, g); }
      return;
    }
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) preferredX = null;
  }, { signal });

  const handleCardCopyOrCut = (event: ClipboardEvent, isCut: boolean) => {
    if (selectionAnchorCard === null || selectionFocusCard === null) return;
    const a = Math.min(selectionAnchorCard, selectionFocusCard), b = Math.max(selectionAnchorCard, selectionFocusCard);
    event.clipboardData?.setData('text/plain', mapper.cards.slice(a, b + 1).map(c => c.raw).join(mapper.newline));
    event.preventDefault();
    if (isCut && !host.isLocked()) {
      selectionAnchorCard = null; selectionFocusCard = null;
      applySourceChange(mapper.replaceRange(a, b, []), { atomic: true, focusCard: Math.max(0, a - 1), bodyOffset: 0 });
    }
  };
  cardSurface.addEventListener('copy', event => handleCardCopyOrCut(event, false), { signal });
  cardSurface.addEventListener('cut', event => handleCardCopyOrCut(event, true), { signal });

  cardSurface.addEventListener('paste', event => {
    const ta = codeFlowAsTextArea(event.target);
    if (!ta || host.isLocked() || host.isComposing(ta)) return;
    const pasted = event.clipboardData?.getData('text/plain');
    if (typeof pasted !== 'string' || !pasted) return;
    const hasRange = selectionAnchorCard !== null && selectionFocusCard !== null;
    if (!hasRange && !/[\r\n]/.test(pasted)) return;
    event.preventDefault();
    const idx = Number(ta.dataset.cardIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= mapper.cardCount) return;
    if (hasRange) {
      const a = Math.min(selectionAnchorCard!, selectionFocusCard!), b = Math.max(selectionAnchorCard!, selectionFocusCard!);
      selectionAnchorCard = null; selectionFocusCard = null;
      const rebased = codeFlowRebasePastedLines(pasted, mapper.cards[a].indentPrefix);
      applySourceChange(mapper.replaceRange(a, b, rebased), { atomic: true, focusCard: a + rebased.length - 1, bodyOffset: 0 });
      return;
    }
    const card = mapper.cards[idx], before = ta.value.slice(0, ta.selectionStart), after = ta.value.slice(ta.selectionEnd);
    const rebased = codeFlowRebasePastedLines(pasted, card.indentPrefix);
    const mergedFirst = card.indentPrefix + before + rebased[0].slice(card.indentPrefix.length);
    const lastLine = rebased[rebased.length - 1] + after;
    const inserted = rebased.length === 1 ? [mergedFirst + after] : [mergedFirst, ...rebased.slice(1, -1), lastLine];
    applySourceChange(mapper.replaceRange(idx, idx, inserted), { atomic: true, focusCard: idx + inserted.length - 1, bodyOffset: Math.max(0, lastLine.length - card.indentPrefix.length - after.length) });
  }, { signal });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    const activeSurface = host.isCodeMode() && !host.isLocked();
    if (gateOpen) {
      if (!activeSurface || getComputedStyle(gateDrawer).display === 'none' || isGateContextStale()) { closeGateDrawer(false); return; }
      event.preventDefault(); event.stopPropagation(); closeGateDrawer(true);
    } else if (moreMenuOpen) {
      const visible = activeSurface && getComputedStyle(moreMenu).display !== 'none';
      moreMenuOpen = false; moreMenu.hidden = true; btnMore.setAttribute('aria-expanded', 'false');
      if (!visible) return;
      event.preventDefault(); btnMore.focus({ preventScroll: true });
    }
  }, { capture: true, signal });
  document.addEventListener('pointerdown', event => {
    const target = event.target as Node | null;
    if (moreMenuOpen && target && !moreMenu.contains(target) && target !== btnMore) { moreMenuOpen = false; moreMenu.hidden = true; btnMore.setAttribute('aria-expanded', 'false'); }
  }, { capture: true, signal });
  syncLevel(currentLevel, currentMeijin);
  const refresh = () => {
    if (destroyed) return;
    recomputeModel();
    if (moreMenuOpen && (!host.isCodeMode() || host.isLocked())) { moreMenuOpen = false; moreMenu.hidden = true; btnMore.setAttribute('aria-expanded', 'false'); }
    if (gateOpen) { if (isGateContextStale()) closeGateDrawer(false); else if (gateModel) positionGateDrawer(gateModel.lineNo); }
    syncBarAndDock(); redrawActiveSurface();
  };
  const syncScroll = () => { if (!destroyed && !cardMode) { renderTrack(); if (gateOpen && gateModel) positionGateDrawer(gateModel.lineNo); } };
  const destroy = () => {
    if (destroyed) return;
    destroyed = true; clearCardComposing(); abortController.abort(); clearTimeout(pulseTimer); clearTimeout(toastTimer);
    if (traceRaf) cancelAnimationFrame(traceRaf);
    flowBar.remove(); backdrop.remove(); railOverlay.remove(); cardSurface.remove(); gateDrawer.remove(); toastEl.remove(); dock.remove(); cardMirror?.remove();
    delete shell.dataset.codeFlowFade; delete shell.dataset.multiActor; delete shell.dataset.codeCardMode;
  };
  return {
    refresh, syncScroll, syncLevel, setFadeMode, getFadeMode: () => effectiveFade(),
    setCardMode, isCardMode: () => cardMode, focusActiveCard, openGateDrawer, closeGateDrawer: () => closeGateDrawer(true),
    scrollToAnchor, applyRuntimeTrace, getOutline: () => outline, destroy,
  };
}
