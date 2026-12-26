import { buildSymbols } from './03-default-assets.ts';
import { parseCondition, parseExpression } from './04-syntax-expressions.ts';
import { EVERYONE_WAITS } from './04-syntax-sentences.ts';
import { BLOCK_SCHEMA_BY_ID, blockDecode, blockEncode, createBlock, decimalSource } from './05-command-presentation.ts';
import { formatExpression } from './06-source-formatting.ts';
import type {
  FlowAnchorInfo,
  FlowBranchLayout,
  FlowBranchTrace,
  FlowLoopTrace,
  FlowPhase,
  FlowSoftType,
  BlockFlowTrace,
  ViewBaseCalls,
  ViewEditingCalls,
  ViewFlowCalls,
  ViewPlace,
  ViewRedraw,
  ViewVars,
} from '../types/block-view.d.ts';
import type { BlockIndexEntry, BlockOperation, BlockSchema, BlockTree } from '../types/blocks.d.ts';
import type { Expression } from '../types/syntax.d.ts';

// ────────────────────────────────────────────────────────────────────────
// 10 — Structured flow presentation for blocks: Ring/Tree tracks, beat
// pre-tape, 1-line split gate, adaptive 2-lane branching with focus freeze,
// multi-actor subject ribbon, fixed 44px bottom action dock, inline gate
// drawer, soft type badges, number-line endpoints and runtime trace hooks.
// ────────────────────────────────────────────────────────────────────────
const FLOW_RING_KINDS = new Set<string>(['RepeatCount', 'RepeatWhile', 'RepeatUntil', 'Forever', 'ForEach']);
const FLOW_CONTROL_KINDS = new Set<string>(['RepeatCount', 'RepeatWhile', 'RepeatUntil', 'Forever', 'ForEach', 'IfStatement']);
const FLOW_CONDITION_HOLDER_KINDS = new Set<string>(['IfStatement', 'RepeatWhile', 'RepeatUntil', 'WaitUntil', 'ContinuousRule']);
const FLOW_NUMERIC_COMPARE_OPS = new Set<string>(['GTE', 'LTE', 'GT', 'LT']);
const FLOW_COMPARE_CHOICES: readonly (readonly [string, string, string])[] = Object.freeze([
  ['CompareExpression:GTE', 'GTE', '以上'],
  ['CompareExpression:LTE', 'LTE', '以下'],
  ['CompareExpression:GT', 'GT', 'より大きい'],
  ['CompareExpression:LT', 'LT', 'より小さい'],
  ['CompareExpression:EQ', 'EQ', 'と同じ'],
  ['CompareExpression:NEQ', 'NEQ', 'とちがう'],
]);
const FLOW_LOGICAL_SCHEMAS: readonly (readonly [string, string])[] = Object.freeze([
  ['LogicalExpression:AND', 'AND'],
  ['LogicalExpression:OR', 'OR'],
]);
const FLOW_NUMERIC_SENSORS = new Set<string>([
  '横位置', '縦位置', '方向', '大きさ', 'マウスの横位置', 'マウスの縦位置',
  'タイマー', '音量', '衣装番号', '背景番号', '音程', 'DISTANCE_TO',
]);
const FLOW_TEXT_SENSORS = new Set<string>(['答え', '押されたキー', '衣装名', '背景名', 'INPUT_VALUE']);
const FLOW_CONDITION_SENSORS = new Set<string>(['KEY_DOWN', 'TOUCHING', 'TOUCHING_COLOR', 'マウスが押されている']);
const FLOW_NUMERIC_BUILTINS = new Set<string>([
  '数', '乱数', '余り', '最小', '最大', '四捨五入', '切り上げ', '切り捨て', '絶対値',
  '正弦', '余弦', '正接', '逆正弦', '逆余弦', '逆正接', '平方根', '自然対数', '常用対数',
  '指数', 'LENGTH', 'STRING_LENGTH', 'INDEX_OF',
]);
const FLOW_TEXT_BUILTINS = new Set<string>(['文字', 'つなぐ', 'STRING_CHAR']);
const FLOW_CONDITION_BUILTINS = new Set<string>(['CONTAINS']);
const FLOW_ACTOR_PALETTE: readonly string[] = Object.freeze([
  '#1e6bb8', '#b84a1e', '#0d7a6c', '#7c3fa8', '#945200', '#a82a62',
]);
const FLOW_SOFT_TYPE_LABELS: Readonly<Record<FlowSoftType, readonly [string, string]>> = Object.freeze({
  number: ['#', '# かず'],
  text: ['「」', '「」 ことば'],
  condition: ['◇', '◇ きまり'],
  any: ['なんでも箱', 'なんでも箱'],
});

interface FlowSubjectMark {
  actor: string;
  color: string;
  ribbon: 'same' | 'switch' | 'wait';
}
interface FlowGateRow {
  rowKind: 'compare' | 'expr';
  leftText: string;
  compareOp: string;
  rightText: string;
  exprText: string;
}
interface FlowGateGroup {
  innerOp: 'AND' | 'OR';
  rows: FlowGateRow[];
}
interface FlowGateModel {
  outerOp: 'AND' | 'OR';
  groups: FlowGateGroup[];
  tooDeep: boolean;
  fallbackText: string;
}

interface FlowDockRefs {
  status: HTMLElement;
  buttons: Map<string, HTMLButtonElement>;
  menus: Map<string, HTMLButtonElement>;
  menu: HTMLElement;
  moreBtn: HTMLButtonElement;
}

const FLOW_SUBJECT_MARKS = new WeakMap<ViewVars, Map<string, FlowSubjectMark>>();
const FLOW_GATE_MODELS = new WeakMap<ViewVars, FlowGateModel | null>();
const FLOW_DOCK_REFS = new WeakMap<ViewVars, FlowDockRefs>();
const FLOW_HAS_CLEARANCE = new WeakSet<ViewVars>();

export function flowPhaseOf(kind: string): FlowPhase | null {
  if (FLOW_RING_KINDS.has(kind)) return 'ring';
  if (kind === 'IfStatement') return 'tree';
  if (kind === 'ContinuousRule' || kind === 'Script') return 'trigger';
  return null;
}

export function inferFlowSoftType(node: BlockTree | null | undefined): FlowSoftType {
  if (!node) return 'any';
  const schema = BLOCK_SCHEMA_BY_ID.get(node.schemaId);
  if (!schema) return 'any';
  const kind = schema.kind;
  const disc = schema.discriminator?.value || '';
  if (kind === 'VariableRead' || kind === 'ListRead' || kind === 'UserFunctionCall' || kind === 'ExtensionCalculation' || kind === 'Hole' || kind === 'ListLiteral' || kind === 'ActorQualifiedRead')
    return 'any';
  if (kind === 'NumberLiteral' || kind === 'QuantityLiteral' || kind === 'UnitlessRead' || kind === 'BinaryExpression')
    return 'number';
  if (kind === 'UnaryExpression') return disc === 'NOT' ? 'condition' : 'number';
  if (kind === 'StringLiteral') return 'text';
  if (kind === 'BooleanLiteral' || kind === 'CompareExpression' || kind === 'LogicalExpression' || kind === 'EventCount')
    return 'condition';
  if (kind === 'SensorRead') {
    if (FLOW_NUMERIC_SENSORS.has(disc)) return 'number';
    if (FLOW_TEXT_SENSORS.has(disc)) return 'text';
    if (FLOW_CONDITION_SENSORS.has(disc)) return 'condition';
    return 'any';
  }
  if (kind === 'BuiltinCall') {
    if (FLOW_NUMERIC_BUILTINS.has(disc)) return 'number';
    if (FLOW_TEXT_BUILTINS.has(disc)) return 'text';
    if (FLOW_CONDITION_BUILTINS.has(disc)) return 'condition';
    return 'any';
  }
  return 'any';
}

export function flowNumberLineSummary(op: string, threshold: number): { items: { text: string; mark: string; tone: string }[]; note: string } {
  const k = Number.isFinite(threshold) ? threshold : 10;
  const step = Number.isInteger(k) ? 1 : 0.5;
  const low = decimalSource(Math.round((k - step) * 1000) / 1000);
  const mid = decimalSource(Math.round(k * 1000) / 1000);
  const high = decimalSource(Math.round((k + step) * 1000) / 1000);
  if (op === 'GTE') {
    return {
      items: [
        { text: low, mark: '✕', tone: 'out' },
        { text: mid, mark: '●━━', tone: 'in' },
        { text: high, mark: '●→', tone: 'in' },
      ],
      note: '※' + mid + 'も 入る',
    };
  }
  if (op === 'GT') {
    return {
      items: [
        { text: low, mark: '✕', tone: 'out' },
        { text: mid, mark: '○━━', tone: 'edge' },
        { text: high, mark: '●→', tone: 'in' },
      ],
      note: '※' + mid + 'は 入らない',
    };
  }
  if (op === 'LTE') {
    return {
      items: [
        { text: '←' + low, mark: '●━━', tone: 'in' },
        { text: mid, mark: '●', tone: 'in' },
        { text: high, mark: '✕', tone: 'out' },
      ],
      note: '※' + mid + 'も 入る',
    };
  }
  if (op === 'LT') {
    return {
      items: [
        { text: '←' + low, mark: '●━━', tone: 'in' },
        { text: mid, mark: '○', tone: 'edge' },
        { text: high, mark: '✕', tone: 'out' },
      ],
      note: '※' + mid + 'は 入らない',
    };
  }
  if (op === 'NEQ') {
    return {
      items: [
        { text: '←' + low, mark: '●', tone: 'in' },
        { text: mid, mark: '○', tone: 'edge' },
        { text: high, mark: '●→', tone: 'in' },
      ],
      note: '※' + mid + ' いがい',
    };
  }
  return {
    items: [
      { text: low, mark: '✕', tone: 'out' },
      { text: mid, mark: '●', tone: 'in' },
      { text: high, mark: '✕', tone: 'out' },
    ],
    note: '※' + mid + ' だけ',
  };
}

export function normalizeFlowTrace(trace: BlockFlowTrace | null | undefined): BlockFlowTrace {
  const loops: Record<string, FlowLoopTrace> = {};
  const branches: Record<string, FlowBranchTrace> = {};
  const odometers: Record<string, FlowLoopTrace> = {};
  const lineHits: Record<string, number> = {};
  if (trace?.loops) {
    for (const [key, item] of Object.entries(trace.loops)) {
      loops[key] = {
        iteration: item.iteration,
        total: item.total ?? null,
        outerIteration: item.outerIteration ?? null,
        outerTotal: item.outerTotal ?? null,
      };
    }
  }
  if (trace?.branches) {
    for (const [key, item] of Object.entries(trace.branches)) {
      branches[key] = {
        outcome: item.outcome ?? null,
        thenHits: item.thenHits,
        elseHits: item.elseHits,
        evalShort: item.evalShort || '',
        closedBranch: item.closedBranch ?? null,
      };
    }
  }
  if (trace?.odometers) {
    for (const [key, item] of Object.entries(trace.odometers)) {
      odometers[key] = {
        iteration: item.iteration,
        total: item.total ?? null,
        outerIteration: item.outerIteration ?? null,
        outerTotal: item.outerTotal ?? null,
      };
    }
  }
  if (trace?.lineHits) {
    for (const [key, count] of Object.entries(trace.lineHits)) {
      if (typeof count === 'number' && Number.isFinite(count)) lineHits[key] = count;
    }
  }
  return {
    active: !!trace?.active,
    ownerKey: trace?.ownerKey ?? null,
    activeLine: trace?.activeLine ?? null,
    activeNodeId: trace?.activeNodeId ?? null,
    loops,
    branches,
    odometers,
    lineHits,
    pinnedLabel: trace?.pinnedLabel ?? null,
  };
}

function numericLiteralOf(node: BlockTree | null | undefined): number | null {
  if (!node) return null;
  if (node.schemaId === 'NumberLiteral' && typeof node.fields.value === 'number' && Number.isFinite(node.fields.value))
    return node.fields.value;
  if (node.schemaId === 'QuantityLiteral' || node.schemaId === 'UnitlessRead')
    return numericLiteralOf(node.inputs.value as BlockTree | undefined);
  if (node.schemaId === 'UnaryExpression:NEG') {
    const inner = numericLiteralOf(node.inputs.value as BlockTree | undefined);
    return inner === null ? null : -inner;
  }
  return null;
}

function isAnswerSensor(node: BlockTree | null | undefined): boolean {
  if (!node) return false;
  const schema = BLOCK_SCHEMA_BY_ID.get(node.schemaId);
  return schema?.kind === 'SensorRead' && schema.discriminator?.value === '答え';
}

function branchHasContainer(list: readonly BlockTree[] | undefined): boolean {
  if (!list) return false;
  for (const child of list) {
    const schema = BLOCK_SCHEMA_BY_ID.get(child.schemaId);
    if (schema && schema.bodies.length > 0) return true;
  }
  return false;
}

function estimateBlockChars(node: BlockTree | null | undefined): number {
  if (!node) return 0;
  const schema = BLOCK_SCHEMA_BY_ID.get(node.schemaId);
  let total = schema ? Array.from(schema.label).length : 4;
  for (const value of Object.values(node.fields || {})) {
    if (typeof value === 'string') total += Array.from(value).length;
    else if (typeof value === 'number') total += decimalSource(value).length;
  }
  for (const input of Object.values(node.inputs || {})) {
    if (Array.isArray(input)) {
      for (const item of input) total += estimateBlockChars(item);
    } else if (input) {
      total += estimateBlockChars(input);
    }
  }
  return total;
}

function splitLogicalChildren(node: BlockTree, op: 'AND' | 'OR'): BlockTree[] {
  const schema = BLOCK_SCHEMA_BY_ID.get(node.schemaId);
  if (schema?.kind === 'LogicalExpression' && schema.discriminator?.value === op) {
    return [
      ...splitLogicalChildren(node.inputs.left as BlockTree, op),
      ...splitLogicalChildren(node.inputs.right as BlockTree, op),
    ];
  }
  return [node];
}

function hasLogicalOp(node: BlockTree | null | undefined): 'AND' | 'OR' | null {
  if (!node) return null;
  const schema = BLOCK_SCHEMA_BY_ID.get(node.schemaId);
  if (schema?.kind !== 'LogicalExpression') return null;
  return schema.discriminator?.value === 'OR' ? 'OR' : 'AND';
}

function expressionTextOf(node: BlockTree | null | undefined, symbols: ReturnType<typeof buildSymbols> | null): string {
  if (!node) return '';
  try {
    const decoded = blockDecode(node, { expected: 'expression', allowHoles: true, symbols }) as Expression;
    return formatExpression(decoded, { allowHoles: true, symbols });
  } catch (_) {
    return '';
  }
}

function rowFromConditionNode(node: BlockTree, symbols: ReturnType<typeof buildSymbols> | null): FlowGateRow {
  const schema = BLOCK_SCHEMA_BY_ID.get(node.schemaId);
  if (schema?.kind === 'CompareExpression' && schema.discriminator?.value) {
    return {
      rowKind: 'compare',
      leftText: expressionTextOf(node.inputs.left as BlockTree, symbols),
      compareOp: schema.discriminator.value,
      rightText: expressionTextOf(node.inputs.right as BlockTree, symbols),
      exprText: '',
    };
  }
  return {
    rowKind: 'expr',
    leftText: '',
    compareOp: 'EQ',
    rightText: '',
    exprText: expressionTextOf(node, symbols),
  };
}

function buildGateModel(condition: BlockTree | null | undefined, symbols: ReturnType<typeof buildSymbols> | null): FlowGateModel {
  const fallbackText = expressionTextOf(condition, symbols);
  if (!condition || BLOCK_SCHEMA_BY_ID.get(condition.schemaId)?.kind === 'Hole') {
    return {
      outerOp: 'AND',
      groups: [{ innerOp: 'AND', rows: [{ rowKind: 'compare', leftText: '答え', compareOp: 'EQ', rightText: '「そら」', exprText: '' }] }],
      tooDeep: false,
      fallbackText,
    };
  }
  const outer = hasLogicalOp(condition);
  if (!outer) {
    return {
      outerOp: 'AND',
      groups: [{ innerOp: 'AND', rows: [rowFromConditionNode(condition, symbols)] }],
      tooDeep: false,
      fallbackText,
    };
  }
  const branches = splitLogicalChildren(condition, outer);
  const groups: FlowGateGroup[] = [];
  for (const branch of branches) {
    const inner = hasLogicalOp(branch);
    if (!inner) {
      groups.push({ innerOp: outer === 'AND' ? 'OR' : 'AND', rows: [rowFromConditionNode(branch, symbols)] });
      continue;
    }
    const leaves = splitLogicalChildren(branch, inner);
    if (leaves.some(leaf => hasLogicalOp(leaf) !== null)) {
      return { outerOp: outer, groups: [], tooDeep: true, fallbackText };
    }
    groups.push({ innerOp: inner, rows: leaves.map(leaf => rowFromConditionNode(leaf, symbols)) });
  }
  return { outerOp: outer, groups, tooDeep: false, fallbackText };
}

function parseGateNumber(text: string): number | null {
  const clean = text.trim().replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/[－−]/g, '-');
  const match = /^([+-]?\d+(?:\.\d+)?)/.exec(clean);
  return match ? Number(match[1]) : null;
}

function compareSchemaForOp(op: string): string {
  return FLOW_COMPARE_CHOICES.find(([, code]) => code === op)?.[0] || 'CompareExpression:EQ';
}

function logicalSchemaForOp(op: 'AND' | 'OR'): string {
  return FLOW_LOGICAL_SCHEMAS.find(([, code]) => code === op)?.[0] || 'LogicalExpression:AND';
}

export function createFlowBlocks(
  viewVars: ViewVars,
  viewCalls: ViewBaseCalls & ViewEditingCalls,
  viewRedraw: ViewRedraw,
): asserts viewCalls is ViewBaseCalls & ViewEditingCalls & ViewFlowCalls {
  function controlDepthOf(node: BlockTree, info: BlockIndexEntry | undefined): number {
    let ancestors = 0;
    for (const id of info?.ancestors || []) {
      const ancestor = viewVars.index.get(id)?.node;
      const schema = viewCalls.schemaOf(ancestor);
      if (schema && FLOW_CONTROL_KINDS.has(schema.kind)) ancestors++;
    }
    const ownSchema = viewCalls.schemaOf(node);
    if (ownSchema && FLOW_CONTROL_KINDS.has(ownSchema.kind)) return ancestors + 1;
    return ancestors;
  }

  function statementCharLength(stmt: BlockTree): number {
    const span = viewCalls.session()?.nodeMap?.get?.(stmt.id);
    const source = viewCalls.session()?.sourceText;
    const range = span?.surface?.range || span?.surface?.extent;
    if (range && typeof source === 'string' && range.end >= range.start) {
      return Array.from(source.slice(range.start, range.end).trim()).length;
    }
    return estimateBlockChars(stmt);
  }

  function maxBranchChars(node: BlockTree): number {
    let maxLen = 0;
    for (const list of [node.bodies.thenBody || [], node.bodies.elseBody || []]) {
      for (const child of list) {
        const len = statementCharLength(child);
        if (len > maxLen) maxLen = len;
      }
    }
    return maxLen;
  }

  function computeBranchLayout(node: BlockTree, depth: number): FlowBranchLayout {
    const frozen = viewVars.flowLayoutFreeze.get(node.id);
    if (frozen) return frozen;
    const override = viewVars.flowLayoutOverride.get(node.id);
    if (override) return override;
    const width = viewVars.workspace.clientWidth || 0;
    if (width < 600) return 'stack';
    if (depth > 1) return 'stack';
    if (branchHasContainer(node.bodies.thenBody) || branchHasContainer(node.bodies.elseBody)) return 'stack';
    if (maxBranchChars(node) > 36) return 'stack';
    return 'lanes';
  }

  function isEveryoneWaitNode(node: BlockTree): boolean {
    const schema = viewCalls.schemaOf(node);
    if (!schema || !EVERYONE_WAITS.has(schema.kind)) return false;
    const ref = node.fields.actorRef;
    return !ref || ref.kind === 'all';
  }

  function prepareFlowTree() {
    const marks = new Map<string, FlowSubjectMark>();
    FLOW_SUBJECT_MARKS.set(viewVars, marks);
    viewVars.flowActorColors.clear();
    viewVars.flowMultiActor = false;
    if (!viewVars.tree) return;
    const actors = new Set<string>();
    const collectActors: (list: readonly BlockTree[] | undefined) => void = list => {
      if (!list) return;
      for (const stmt of list) {
        const schema = viewCalls.schemaOf(stmt);
        if (!schema || schema.kind === 'Hole' || schema.kind === 'CommentLine') continue;
        if (!isEveryoneWaitNode(stmt)) actors.add(viewCalls.subjectName(stmt));
        for (const bodySlot of schema.bodies) collectActors(stmt.bodies[bodySlot.key]);
      }
    };
    collectActors(viewVars.tree.bodies.body);
    for (const unit of viewVars.tree.inputs.units || []) collectActors(unit.bodies.body);
    if (actors.size < 2) return;
    viewVars.flowMultiActor = true;
    let colorIndex = 0;
    for (const actorName of actors) {
      viewVars.flowActorColors.set(actorName, FLOW_ACTOR_PALETTE[colorIndex % FLOW_ACTOR_PALETTE.length]);
      colorIndex++;
    }
    const defaultActor = viewCalls.subjectName(viewVars.tree);
    const assignBody: (list: readonly BlockTree[] | undefined, inherited: string) => void = (list, inherited) => {
      if (!list) return;
      let previous = inherited;
      for (const stmt of list) {
        const schema = viewCalls.schemaOf(stmt);
        if (!schema || schema.kind === 'Hole' || schema.kind === 'CommentLine') continue;
        if (isEveryoneWaitNode(stmt)) {
          marks.set(stmt.id, {
            actor: previous,
            color: viewVars.flowActorColors.get(previous) || FLOW_ACTOR_PALETTE[0],
            ribbon: 'wait',
          });
          continue;
        }
        const actor = viewCalls.subjectName(stmt);
        const color = viewVars.flowActorColors.get(actor) || FLOW_ACTOR_PALETTE[0];
        marks.set(stmt.id, { actor, color, ribbon: actor === previous ? 'same' : 'switch' });
        for (const bodySlot of schema.bodies) assignBody(stmt.bodies[bodySlot.key], actor);
        previous = actor;
      }
    };
    assignBody(viewVars.tree.bodies.body, defaultActor);
    for (const unit of viewVars.tree.inputs.units || []) assignBody(unit.bodies.body, viewCalls.subjectName(unit));
  }

  function buildNumberLineElement(op: string, threshold: number): HTMLDivElement {
    const summary = flowNumberLineSummary(op, threshold);
    const bar = viewCalls.E('div', 'flow-number-line', null, { 'aria-hidden': 'true' });
    const track = viewCalls.E('span', 'flow-number-line-track');
    for (const item of summary.items) {
      const chip = viewCalls.E('span', 'flow-number-line-point', null, { 'data-flow-point': item.tone });
      chip.append(viewCalls.E('span', 'flow-number-line-val', item.text), viewCalls.E('span', 'flow-number-line-mark', item.mark));
      track.append(chip);
    }
    bar.append(track, viewCalls.E('span', 'flow-number-line-note', summary.note));
    return bar;
  }

  function wrapAnswerWithNumber(compareNode: BlockTree, sideKey: 'left' | 'right') {
    const sideNode = compareNode.inputs[sideKey] as BlockTree | undefined;
    if (!sideNode || viewVars.options.readOnly) return;
    const wrapped = createBlock('BuiltinCall:数', { idPrefix: viewVars.viewId });
    wrapped.inputs.args = [viewCalls.copy(sideNode)];
    const result = viewCalls.operate({ type: 'expression', parentId: compareNode.id, input: sideKey, node: wrapped });
    if (result.ok) {
      viewCalls.announce('「数（答え）」に かえたよ');
      viewCalls.focus({ id: compareNode.id });
    }
  }

  function enhanceFlowSlot(slotEl: HTMLElement, child: BlockTree | null | undefined) {
    const softType = inferFlowSoftType(child);
    slotEl.dataset.flowType = softType;
    const head = slotEl.querySelector<HTMLElement>(':scope > .blockui-slot-head');
    if (head && !head.querySelector(':scope > .flow-type-badge')) {
      const [, longLabel] = FLOW_SOFT_TYPE_LABELS[softType];
      head.prepend(viewCalls.E('span', 'flow-type-badge', longLabel, { 'data-flow-type': softType }));
    }
  }

  function enhanceFlowNode(
    node: BlockTree,
    schema: BlockSchema,
    info: BlockIndexEntry,
    box: HTMLElement,
    content: HTMLElement,
    main: HTMLElement,
  ) {
    const phase = flowPhaseOf(schema.kind);
    if (phase) box.dataset.flowPhase = phase;
    const actualDepth = controlDepthOf(node, info);
    if (schema.category === 'statement' || schema.category === 'rule') {
      box.dataset.flowDepth = String(Math.min(2, actualDepth));
    }
    if (schema.kind === 'Forever') {
      box.dataset.flowClosed = 'true';
    }
    if (schema.category === 'script') {
      box.dataset.flowMultiActor = viewVars.flowMultiActor ? 'true' : 'false';
      return;
    }
    if (schema.category === 'expression') {
      box.dataset.flowType = inferFlowSoftType(node);
    }
    const mark = FLOW_SUBJECT_MARKS.get(viewVars)?.get(node.id);
    if (mark && viewVars.flowMultiActor) {
      box.dataset.flowSubjectState = mark.ribbon;
      box.style.setProperty('--flow-actor-color', mark.color);
    }
    if (FLOW_RING_KINDS.has(schema.kind)) {
      const statusRow = viewCalls.E('div', 'flow-loop-status', null, { 'aria-hidden': 'true' });
      if (schema.kind === 'RepeatCount') {
        const literalCount = numericLiteralOf(node.inputs.count as BlockTree | undefined);
        if (literalCount !== null && Number.isInteger(literalCount) && literalCount >= 1 && literalCount <= 5) {
          const strip = viewCalls.E('div', 'flow-beat-strip', null, {
            'aria-hidden': 'true',
            'data-flow-beat-total': literalCount,
          });
          for (let i = 1; i <= literalCount; i++) {
            strip.append(viewCalls.E('span', 'flow-beat-chip', String(i), { 'data-flow-beat-index': i }));
          }
          statusRow.append(strip);
        }
      }
      const progress = viewCalls.E('span', 'flow-loop-progress', '');
      progress.hidden = true;
      const odometer = viewCalls.E('span', 'flow-odometer-badge', '');
      odometer.hidden = true;
      statusRow.append(progress, odometer);
      content.append(statusRow);
    }
    if (schema.kind === 'CompareExpression' && schema.discriminator?.value) {
      const op = schema.discriminator.value;
      box.dataset.flowCompareOp = op;
      const rightNum = numericLiteralOf(node.inputs.right as BlockTree | undefined);
      const leftNum = numericLiteralOf(node.inputs.left as BlockTree | undefined);
      const threshold = rightNum !== null ? rightNum : leftNum !== null ? leftNum : null;
      if (FLOW_NUMERIC_COMPARE_OPS.has(op) || threshold !== null) {
        content.append(buildNumberLineElement(op, threshold ?? 10));
      }
      if (!viewVars.options.readOnly && FLOW_NUMERIC_COMPARE_OPS.has(op)) {
        const answerSide: 'left' | 'right' | null = isAnswerSensor(node.inputs.left as BlockTree | undefined)
          ? 'left'
          : isAnswerSensor(node.inputs.right as BlockTree | undefined)
            ? 'right'
            : null;
        if (answerSide) {
          const bar = viewCalls.E('div', 'flow-answer-adapter');
          bar.append(
            viewCalls.E('span', 'flow-answer-adapter-note', '「答え」は 文字だよ。数として くらべる？'),
            viewCalls.button('数（答え）にする', 'flow-wrap-answer-number', () => wrapAnswerWithNumber(node, answerSide), {
              'data-block-id': node.id,
            }),
          );
          content.append(bar);
        }
      }
    }
    if (actualDepth > 2 && schema.bodies.length > 0 && viewVars.doc.body?.dataset.uiLevel === 'advanced') {
      box.dataset.flowDeep = 'true';
      content.append(viewCalls.E('p', 'flow-depth-hint', 'べつの ブロックに まとめると 見やすいよ'));
    }
    void main;
  }

  function makeSplitGate(closed: boolean): HTMLDivElement {
    const gate = viewCalls.E('div', closed ? 'flow-split-gate flow-split-gate-closed' : 'flow-split-gate', null, { 'aria-hidden': 'true' });
    if (closed) {
      gate.append(viewCalls.E('span', 'flow-gate-loop', '↺ ずっと 上へ もどる'));
      return gate;
    }
    const loopPart = viewCalls.E('span', 'flow-gate-loop');
    loopPart.append(
      viewCalls.E('span', 'flow-gate-full', '↺ もう1回 上へ'),
      viewCalls.E('span', 'flow-gate-short', '↺ 上へ'),
    );
    const exitPart = viewCalls.E('span', 'flow-gate-exit');
    exitPart.append(
      viewCalls.E('span', 'flow-gate-full', '▼ おわったら ここへ 出る'),
      viewCalls.E('span', 'flow-gate-short', '▼ 出る'),
    );
    gate.append(loopPart, viewCalls.E('span', 'flow-gate-sep', '┃'), exitPart);
    return gate;
  }

  function decorateBranchLabel(bodyEl: HTMLElement, isElse: boolean) {
    const label = bodyEl.querySelector<HTMLElement>(':scope > .blockui-body-label');
    if (!label) return;
    label.replaceChildren(
      viewCalls.E('span', 'flow-branch-mark', isElse ? '✕' : '✓', { 'aria-hidden': 'true' }),
      viewCalls.E('span', 'flow-branch-title', isElse ? 'そうでなければ' : 'あてはまる 道'),
      viewCalls.E('span', 'flow-branch-gate-badge', '', { 'aria-hidden': 'true' }),
    );
  }

  function enhanceFlowBodies(
    node: BlockTree,
    schema: BlockSchema,
    content: HTMLElement,
    bodies: { key: string; el: HTMLElement }[],
  ) {
    if (!bodies.length) return;
    if (FLOW_RING_KINDS.has(schema.kind)) {
      for (const item of bodies) content.append(item.el);
      content.append(makeSplitGate(schema.kind === 'Forever'));
      return;
    }
    if (schema.kind === 'IfStatement') {
      const thenItem = bodies.find(b => b.key === 'thenBody');
      const elseItem = bodies.find(b => b.key === 'elseBody');
      const controlsBar = viewCalls.E('div', 'flow-branch-controls');
      const evalChip = viewCalls.E('span', 'flow-eval-chip', '', { 'aria-hidden': 'true' });
      evalChip.hidden = true;
      controlsBar.append(evalChip);
      if (thenItem) decorateBranchLabel(thenItem.el, false);
      if (elseItem) decorateBranchLabel(elseItem.el, true);
      if (thenItem && elseItem) {
        const info = viewVars.index.get(node.id);
        const depth = controlDepthOf(node, info);
        const layout = computeBranchLayout(node, depth);
        const pair = viewCalls.E('div', 'flow-branch-pair', null, {
          'data-flow-branch-owner': node.id,
          'data-flow-layout': layout,
        });
        const divider = viewCalls.E('div', 'flow-branch-divider', null, { 'aria-hidden': 'true' });
        divider.append(viewCalls.E('span', 'flow-branch-divider-text', 'どちらか 片方だけ'));
        pair.append(thenItem.el, divider, elseItem.el);
        const toggle = viewCalls.button(
          'ならべる⇄たて',
          'flow-layout-toggle',
          () => {
            const current = pair.dataset.flowLayout === 'lanes' ? 'lanes' : 'stack';
            const next: FlowBranchLayout = current === 'lanes' ? 'stack' : 'lanes';
            viewVars.flowLayoutFreeze.delete(node.id);
            viewVars.flowLayoutOverride.set(node.id, next);
            pair.dataset.flowLayout = next;
            toggle.setAttribute('aria-pressed', String(next === 'lanes'));
            viewCalls.scheduleGeometry();
          },
          {
            'aria-label': 'えだの ならべ方を かえる',
            'aria-pressed': String(layout === 'lanes'),
            'data-block-id': node.id,
          },
        );
        toggle.classList.add('flow-layout-toggle');
        controlsBar.append(toggle);
        content.append(controlsBar, pair);
        const mergeGate = viewCalls.E('div', 'flow-merge-gate', '● 1本に もどる', { 'aria-hidden': 'true' });
        content.append(mergeGate);
        return;
      }
      content.append(controlsBar);
      for (const item of bodies) content.append(item.el);
      content.append(viewCalls.E('div', 'flow-empty-else-hint', '✕ ちがう とき：なにも せず つぎへ', { 'aria-hidden': 'true' }));
      return;
    }
    for (const item of bodies) content.append(item.el);
  }

  function selectedStatementInfo(): BlockIndexEntry | null {
    let id: string | null | undefined = viewVars.selected;
    while (id) {
      const info: BlockIndexEntry | undefined = viewVars.index.get(id);
      if (!info) return null;
      const schema = viewCalls.schemaOf(info.node);
      if (info.body && info.parentId && schema?.category === 'statement' && !schema.draftOnly) return info;
      id = info.parentId;
    }
    return null;
  }

  function conditionTargetForSelection(): BlockIndexEntry | null {
    let id: string | null | undefined = viewVars.selected;
    while (id) {
      const info: BlockIndexEntry | undefined = viewVars.index.get(id);
      if (!info) return null;
      const schema = viewCalls.schemaOf(info.node);
      if (schema && FLOW_CONDITION_HOLDER_KINDS.has(schema.kind) && info.node.inputs.condition) return info;
      id = info.parentId;
    }
    return null;
  }

  function indentTargetFor(info: BlockIndexEntry): { parentId: string; body: string; index: number } | null {
    if (!info.body || !info.parentId || info.index === null) return null;
    const parentNode = viewVars.index.get(info.parentId)?.node;
    const siblings = parentNode?.bodies[info.body] || [];
    const prev = info.index > 0 ? siblings[info.index - 1] : null;
    if (prev) {
      const prevSchema = viewCalls.schemaOf(prev);
      const activeBodies = (prevSchema?.bodies || []).filter(slot => !slot.when || prev.fields[slot.when]);
      const lastSlot = activeBodies.at(-1);
      if (lastSlot) {
        const list = prev.bodies[lastSlot.key] || [];
        return { parentId: prev.id, body: lastSlot.key, index: list.length };
      }
    }
    const next = info.index + 1 < siblings.length ? siblings[info.index + 1] : null;
    if (next) {
      const nextSchema = viewCalls.schemaOf(next);
      const firstSlot = (nextSchema?.bodies || []).find(slot => !slot.when || next.fields[slot.when]);
      if (firstSlot) {
        return { parentId: next.id, body: firstSlot.key, index: 0 };
      }
    }
    return null;
  }

  function outdentTargetFor(info: BlockIndexEntry): { parentId: string; body: string; index: number } | null {
    if (!info.body || !info.parentId) return null;
    const parentInfo = viewVars.index.get(info.parentId);
    if (!parentInfo || !parentInfo.body || !parentInfo.parentId || parentInfo.index === null) return null;
    return { parentId: parentInfo.parentId, body: parentInfo.body, index: parentInfo.index + 1 };
  }

  function canUnwrapNode(info: BlockIndexEntry): boolean {
    const schema = viewCalls.schemaOf(info.node);
    if (!schema || !schema.bodies.length || !info.body || !info.parentId) return false;
    for (const slot of schema.bodies) {
      if (slot.when && !info.node.fields[slot.when]) continue;
      const list = info.node.bodies[slot.key] || [];
      if (list.some(child => BLOCK_SCHEMA_BY_ID.get(child.schemaId)?.kind !== 'Hole')) return true;
    }
    return false;
  }

  function dockOutdent() {
    const info = selectedStatementInfo();
    const target = info ? outdentTargetFor(info) : null;
    if (!info || !target) return;
    const result = viewCalls.operate({ type: 'move', id: info.node.id, ...target });
    if (result.ok) {
      viewCalls.announce('囲いの そとへ 出したよ');
      viewCalls.focus({ id: info.node.id });
    }
  }

  function dockIndent() {
    const info = selectedStatementInfo();
    const target = info ? indentTargetFor(info) : null;
    if (!info || !target) return;
    const result = viewCalls.operate({ type: 'move', id: info.node.id, ...target });
    if (result.ok) {
      viewCalls.announce('囲いの なかへ 入れたよ');
      viewCalls.focus({ id: info.node.id });
    }
  }

  function dockMoveStep(delta: -1 | 1) {
    const info = selectedStatementInfo();
    if (!info || !info.body || !info.parentId || info.index === null) return;
    const siblings = viewVars.index.get(info.parentId)?.node.bodies[info.body] || [];
    if (delta < 0 && info.index <= 0) return;
    if (delta > 0 && info.index >= siblings.length - 1) return;
    const toIndex = delta < 0 ? info.index - 1 : info.index + 2;
    const result = viewCalls.operate({ type: 'move', id: info.node.id, parentId: info.parentId, body: info.body, index: toIndex });
    if (result.ok) viewCalls.focus({ id: info.node.id });
  }

  function dockWrapWith(schemaId: 'RepeatCount' | 'IfStatement') {
    const info = selectedStatementInfo();
    if (!info) return;
    const wrapper = createBlock(schemaId, { idPrefix: viewVars.viewId });
    if (schemaId === 'RepeatCount') {
      const count = createBlock('NumberLiteral', { idPrefix: viewVars.viewId });
      count.fields.value = 3;
      wrapper.inputs.count = count;
      wrapper.bodies.body = [viewCalls.copy(info.node)];
    } else {
      wrapper.bodies.thenBody = [viewCalls.copy(info.node)];
    }
    const result = viewCalls.operate({ type: 'replace', id: info.node.id, node: wrapper });
    if (result.ok) {
      viewCalls.announce('囲いで 包んだよ');
      viewCalls.focus({ id: viewCalls.session()?.blockSelection });
    }
  }

  function dockUnwrap() {
    const info = selectedStatementInfo();
    if (!info || !info.body || !info.parentId || info.index === null || !canUnwrapNode(info)) return;
    const schema = viewCalls.schemaOf(info.node)!;
    const children: BlockTree[] = [];
    for (const slot of schema.bodies) {
      if (slot.when && !info.node.fields[slot.when]) continue;
      for (const child of info.node.bodies[slot.key] || []) {
        if (BLOCK_SCHEMA_BY_ID.get(child.schemaId)?.kind !== 'Hole') children.push(viewCalls.copy(child));
      }
    }
    if (!children.length) return;
    const ops: BlockOperation[] = [];
    for (let i = 0; i < children.length; i++) {
      ops.push({ type: 'insert', parentId: info.parentId, body: info.body, index: info.index + 1 + i, node: children[i] });
    }
    ops.push({ type: 'remove', id: info.node.id });
    const result = viewCalls.operate({ type: 'batch', operations: ops });
    if (result.ok) {
      viewCalls.announce('囲いを 外したよ');
      viewCalls.focus({ id: viewCalls.session()?.blockSelection });
    }
  }

  function dockWrapOrUnwrap() {
    const info = selectedStatementInfo();
    if (!info) return;
    if (canUnwrapNode(info)) dockUnwrap();
    else dockWrapWith('RepeatCount');
  }

  function closeDockMenu() {
    viewVars.flowDockMenuOpen = false;
    const refs = FLOW_DOCK_REFS.get(viewVars);
    if (refs) {
      refs.menu.hidden = true;
      refs.moreBtn.setAttribute('aria-expanded', 'false');
    }
  }

  function closeFlowGateDrawer() {
    viewVars.flowGateNodeId = null;
    FLOW_GATE_MODELS.set(viewVars, null);
    viewVars.flowGateDrawer.hidden = true;
    viewVars.flowGateDrawer.replaceChildren();
    syncFlowSelection();
  }

  function symbolsForGate() {
    const work = viewCalls.project();
    return work ? buildSymbols(work) : null;
  }

  function buildExpressionTreeFromGate(model: FlowGateModel): BlockTree {
    const symbols = symbolsForGate();
    const ctx = viewCalls.context();
    let seq = 0;
    const nextPrefix = () => viewVars.viewId + '-gate-' + ++seq;
    const parseOne: (text: string, asCondition?: boolean) => BlockTree = (text, asCondition = false) => {
      const trimmed = text.trim();
      const ast = asCondition ? parseCondition(trimmed, symbols, ctx) : parseExpression(trimmed, symbols, ctx);
      return blockEncode(ast, { expected: 'expression', idPrefix: nextPrefix(), symbols }).tree;
    };
    const buildRow: (row: FlowGateRow) => BlockTree = row => {
      if (row.rowKind === 'compare') {
        const cmp = createBlock(compareSchemaForOp(row.compareOp), { idPrefix: nextPrefix() });
        cmp.inputs.left = parseOne(row.leftText);
        cmp.inputs.right = parseOne(row.rightText);
        return cmp;
      }
      return parseOne(row.exprText, true);
    };
    const joinList: (nodes: BlockTree[], op: 'AND' | 'OR') => BlockTree = (nodes, op) => {
      let current = nodes[0];
      for (let i = 1; i < nodes.length; i++) {
        const combined = createBlock(logicalSchemaForOp(op), { idPrefix: nextPrefix() });
        combined.inputs.left = current;
        combined.inputs.right = nodes[i];
        current = combined;
      }
      return current;
    };
    const groupNodes: BlockTree[] = [];
    for (const group of model.groups) {
      if (!group.rows.length) continue;
      groupNodes.push(joinList(group.rows.map(buildRow), group.innerOp));
    }
    if (!groupNodes.length) throw Error('きまりを 1つ 以上 入れてね');
    return joinList(groupNodes, model.outerOp);
  }

  function renderFlowGateDrawer() {
    viewVars.flowGateDrawer.replaceChildren();
    const targetId = viewVars.flowGateNodeId;
    const model = FLOW_GATE_MODELS.get(viewVars);
    if (!targetId || !model || !viewVars.index.has(targetId)) {
      viewVars.flowGateDrawer.hidden = true;
      return;
    }
    viewVars.flowGateDrawer.hidden = false;
    const header = viewCalls.E('div', 'flow-gate-head');
    header.append(
      viewCalls.E('strong', 'flow-gate-title', '関所：きまりを 組み立てる'),
      viewCalls.button('とじる', 'flow-gate-close', () => closeFlowGateDrawer(), { 'aria-label': '関所を とじる' }),
    );
    viewVars.flowGateDrawer.append(header);

    const errorLine = viewCalls.E('p', 'flow-gate-error', '', { role: 'alert' });
    errorLine.hidden = true;
    const previewBox = viewCalls.E('div', 'flow-gate-preview');
    const previewLabel = viewCalls.E('span', 'flow-gate-preview-label', 'いまの きまり：');
    const previewValue = viewCalls.E('span', 'flow-gate-preview-text', '');
    previewBox.append(previewLabel, previewValue);

    const refreshPreview = () => {
      try {
        const tree = buildExpressionTreeFromGate(model);
        previewValue.textContent = expressionTextOf(tree, symbolsForGate()) || model.fallbackText;
        errorLine.hidden = true;
      } catch (_) {
        previewValue.textContent = model.fallbackText || '（入力中）';
      }
    };

    if (model.tooDeep) {
      viewVars.flowGateDrawer.append(
        viewCalls.E('p', 'flow-gate-note', 'ふかい きまりだよ。ブロックで なおしてね'),
        viewCalls.E('p', 'flow-gate-fallback', model.fallbackText),
      );
      return;
    }

    if (model.groups.length > 1) {
      const outerBar = viewCalls.E('div', 'flow-gate-combiner');
      outerBar.append(viewCalls.E('span', '', 'グループの つなぎ方：'));
      const outerSelect = viewCalls.E('select', 'flow-gate-op', null, { 'aria-label': 'グループの つなぎ方' });
      outerSelect.append(
        viewCalls.E('option', '', 'どちらも（かつ）', { value: 'AND' }),
        viewCalls.E('option', '', 'どちらか（または：両方でも OK）', { value: 'OR' }),
      );
      outerSelect.value = model.outerOp;
      viewCalls.listen(outerSelect, 'change', () => {
        model.outerOp = outerSelect.value === 'OR' ? 'OR' : 'AND';
        refreshPreview();
      });
      outerBar.append(outerSelect);
      viewVars.flowGateDrawer.append(outerBar);
    }

    const groupsWrap = viewCalls.E('div', 'flow-gate-groups');
    for (let gi = 0; gi < model.groups.length; gi++) {
      const group = model.groups[gi];
      const groupCard = viewCalls.E('div', 'flow-gate-group', null, { 'data-flow-gate-group': gi });
      const groupHead = viewCalls.E('div', 'flow-gate-group-head');
      groupHead.append(viewCalls.E('span', 'flow-gate-group-index', 'グループ ' + (gi + 1)));
      if (group.rows.length > 1) {
        const innerSelect = viewCalls.E('select', 'flow-gate-op', null, { 'aria-label': 'グループの中の つなぎ方' });
        innerSelect.append(
          viewCalls.E('option', '', 'どちらも（かつ）', { value: 'AND' }),
          viewCalls.E('option', '', 'どちらか（または：両方でも OK）', { value: 'OR' }),
        );
        innerSelect.value = group.innerOp;
        viewCalls.listen(innerSelect, 'change', () => {
          group.innerOp = innerSelect.value === 'OR' ? 'OR' : 'AND';
          refreshPreview();
        });
        groupHead.append(innerSelect);
      }
      if (model.groups.length > 1) {
        groupHead.append(viewCalls.button('× 外す', 'flow-gate-group-remove', () => {
          model.groups.splice(gi, 1);
          renderFlowGateDrawer();
        }));
      }
      groupCard.append(groupHead);

      for (let ri = 0; ri < group.rows.length; ri++) {
        const row = group.rows[ri];
        const rowBox = viewCalls.E('div', 'flow-gate-row');
        if (row.rowKind === 'compare') {
          const leftInput = viewCalls.E('input', 'flow-gate-input', null, {
            type: 'text',
            'aria-label': '左の 値',
            value: row.leftText,
          });
          leftInput.value = row.leftText;
          const opSelect = viewCalls.E('select', 'flow-gate-compare', null, { 'aria-label': 'くらべ方' });
          for (const [, code, label] of FLOW_COMPARE_CHOICES) {
            opSelect.append(viewCalls.E('option', '', label, { value: code }));
          }
          opSelect.value = row.compareOp;
          const rightInput = viewCalls.E('input', 'flow-gate-input', null, {
            type: 'text',
            'aria-label': '右の 値',
            value: row.rightText,
          });
          rightInput.value = row.rightText;
          const numLineHost = viewCalls.E('div', 'flow-gate-numline-host');
          const adapterHost = viewCalls.E('div', 'flow-gate-adapter-host');
          const syncRowHelpers = () => {
            const parsedThreshold = parseGateNumber(row.rightText) ?? parseGateNumber(row.leftText);
            if (FLOW_NUMERIC_COMPARE_OPS.has(row.compareOp) || parsedThreshold !== null) {
              numLineHost.replaceChildren(buildNumberLineElement(row.compareOp, parsedThreshold ?? 10));
            } else {
              numLineHost.replaceChildren();
            }
            adapterHost.replaceChildren();
            if (FLOW_NUMERIC_COMPARE_OPS.has(row.compareOp) && (row.leftText.trim() === '答え' || row.rightText.trim() === '答え')) {
              const btn = viewCalls.button('数（答え）にする', 'flow-gate-answer-num', () => {
                if (row.leftText.trim() === '答え') {
                  row.leftText = '数（答え）';
                  leftInput.value = row.leftText;
                } else {
                  row.rightText = '数（答え）';
                  rightInput.value = row.rightText;
                }
                syncRowHelpers();
                refreshPreview();
              });
              adapterHost.append(viewCalls.E('span', 'flow-answer-adapter-note', '「答え」は 文字だよ。数として くらべる？'), btn);
            }
          };
          viewCalls.listen(leftInput, 'input', () => { row.leftText = leftInput.value; syncRowHelpers(); refreshPreview(); });
          viewCalls.listen(opSelect, 'change', () => { row.compareOp = opSelect.value; syncRowHelpers(); refreshPreview(); });
          viewCalls.listen(rightInput, 'input', () => { row.rightText = rightInput.value; syncRowHelpers(); refreshPreview(); });
          const controlsRow = viewCalls.E('div', 'flow-gate-row-controls');
          controlsRow.append(leftInput, viewCalls.E('span', '', 'が'), rightInput, opSelect);
          if (group.rows.length > 1 || model.groups.length > 1) {
            controlsRow.append(viewCalls.button('×', 'flow-gate-row-remove', () => {
              group.rows.splice(ri, 1);
              if (!group.rows.length && model.groups.length > 1) model.groups.splice(gi, 1);
              renderFlowGateDrawer();
            }, { 'aria-label': 'この きまりを 外す' }));
          }
          syncRowHelpers();
          rowBox.append(controlsRow, numLineHost, adapterHost);
        } else {
          const exprInput = viewCalls.E('input', 'flow-gate-input flow-gate-expr', null, {
            type: 'text',
            'aria-label': 'きまりの 式',
            value: row.exprText,
          });
          exprInput.value = row.exprText;
          viewCalls.listen(exprInput, 'input', () => { row.exprText = exprInput.value; refreshPreview(); });
          const controlsRow = viewCalls.E('div', 'flow-gate-row-controls');
          controlsRow.append(exprInput);
          if (group.rows.length > 1 || model.groups.length > 1) {
            controlsRow.append(viewCalls.button('×', 'flow-gate-row-remove', () => {
              group.rows.splice(ri, 1);
              if (!group.rows.length && model.groups.length > 1) model.groups.splice(gi, 1);
              renderFlowGateDrawer();
            }, { 'aria-label': 'この きまりを 外す' }));
          }
          rowBox.append(controlsRow);
        }
        groupCard.append(rowBox);
      }

      const groupFoot = viewCalls.E('div', 'flow-gate-group-foot');
      groupFoot.append(viewCalls.button('＋ きまりを ふやす', 'flow-gate-row-add', () => {
        group.rows.push({ rowKind: 'compare', leftText: 'タイマー', compareOp: 'GTE', rightText: '10', exprText: '' });
        renderFlowGateDrawer();
      }));
      groupCard.append(groupFoot);
      groupsWrap.append(groupCard);
    }
    viewVars.flowGateDrawer.append(groupsWrap);

    const actions = viewCalls.E('div', 'flow-gate-actions');
    actions.append(
      viewCalls.button('＋ グループを ふやす', 'flow-gate-group-add', () => {
        model.groups.push({
          innerOp: model.outerOp === 'AND' ? 'OR' : 'AND',
          rows: [{ rowKind: 'compare', leftText: 'タイマー', compareOp: 'GTE', rightText: '10', exprText: '' }],
        });
        renderFlowGateDrawer();
      }),
      viewCalls.button('✓ この きまりに する', 'flow-gate-commit', () => {
        try {
          const nextTree = buildExpressionTreeFromGate(model);
          const result = viewCalls.operate({ type: 'expression', parentId: targetId, input: 'condition', node: nextTree });
          if (result.ok) {
            closeFlowGateDrawer();
            viewCalls.announce('きまりを かえたよ');
            viewCalls.focus({ id: targetId });
          } else {
            errorLine.textContent = viewCalls.errorText(result.error || result.reason);
            errorLine.hidden = false;
          }
        } catch (_) {
          errorLine.textContent = 'きまりが 読めないよ。書き方を 見てね';
          errorLine.hidden = false;
        }
      }),
    );
    refreshPreview();
    viewVars.flowGateDrawer.append(previewBox, errorLine, actions);
  }

  function toggleFlowGateDrawer() {
    if (viewVars.options.readOnly || viewVars.isLocked()) return;
    const target = conditionTargetForSelection();
    if (!target) return;
    if (viewVars.flowGateNodeId === target.node.id && !viewVars.flowGateDrawer.hidden) {
      closeFlowGateDrawer();
      return;
    }
    if (!viewCalls.flush().ok) return;
    viewVars.flowGateNodeId = target.node.id;
    FLOW_GATE_MODELS.set(viewVars, buildGateModel(target.node.inputs.condition as BlockTree | undefined, symbolsForGate()));
    renderFlowGateDrawer();
    syncFlowSelection();
  }

  function initFlowChrome() {
    viewVars.flowActionDock.setAttribute('role', 'toolbar');
    viewVars.flowActionDock.setAttribute('aria-label', 'えらんだ ブロックの そうさ');
    viewVars.flowActionDock.hidden = !!viewVars.options.readOnly;
    viewVars.flowGateDrawer.hidden = true;
    viewVars.flowGateDrawer.setAttribute('role', 'region');
    viewVars.flowGateDrawer.setAttribute('aria-label', '関所：きまりを 組み立てる');
    if (viewVars.options.readOnly) {
      void viewRedraw;
      return;
    }

    const buttons = new Map<string, HTMLButtonElement>();
    const menus = new Map<string, HTMLButtonElement>();
    const status = viewCalls.E('span', 'flow-dock-status', '選択: なし');
    const makeDockBtn = (label: string, actionKey: string, aria: string, fn: () => void, extraClass = '') => {
      const b = viewCalls.button(label, 'flow-dock-' + actionKey, () => {
        closeDockMenu();
        fn();
      }, { 'aria-label': aria, 'data-flow-dock-action': actionKey });
      b.classList.add('flow-dock-btn');
      if (extraClass) b.classList.add(extraClass);
      buttons.set(actionKey, b);
      return b;
    };

    const btnOutdent = makeDockBtn('← そとへ', 'outdent', '囲いの そとへ 出す', dockOutdent);
    const btnIndent = makeDockBtn('→ なかへ', 'indent', 'となりの 囲いの なかへ 入れる', dockIndent);
    const btnUp = makeDockBtn('↑', 'move-up', 'まえへ もっていく', () => dockMoveStep(-1));
    const btnDown = makeDockBtn('↓', 'move-down', 'あとへ もっていく', () => dockMoveStep(1));
    const btnWrap = makeDockBtn('包む', 'wrap', '囲いで 包む・外す', dockWrapOrUnwrap, 'flow-dock-secondary');
    const btnGate = makeDockBtn('◇ 関所', 'gate', 'きまりを ひらく', toggleFlowGateDrawer, 'flow-dock-secondary');

    const moreWrap = viewCalls.E('div', 'flow-dock-more');
    const menu = viewCalls.E('div', 'flow-dock-more-menu', null, { role: 'menu' });
    menu.hidden = true;
    const moreBtn = viewCalls.button('⋮', 'flow-dock-more', () => {
      viewVars.flowDockMenuOpen = !viewVars.flowDockMenuOpen;
      menu.hidden = !viewVars.flowDockMenuOpen;
      moreBtn.setAttribute('aria-expanded', String(viewVars.flowDockMenuOpen));
    }, {
      'aria-label': 'ほかの そうさ',
      'aria-expanded': 'false',
      'aria-haspopup': 'menu',
      'data-flow-dock-action': 'more',
    });
    moreBtn.classList.add('flow-dock-btn');
    buttons.set('more', moreBtn);

    const menuItems: [string, string, () => void][] = [
      ['くり返しで 包む（3回）', 'wrap-repeat', () => dockWrapWith('RepeatCount')],
      ['もしで 包む', 'wrap-if', () => dockWrapWith('IfStatement')],
      ['囲いを 外す', 'unwrap', dockUnwrap],
      ['◇ 関所を ひらく', 'gate-menu', toggleFlowGateDrawer],
      ['同じものを もう1つ', 'duplicate', () => {
        const info = selectedStatementInfo();
        if (info && info.body && info.parentId && info.index !== null) {
          viewCalls.operate({ type: 'duplicate', id: info.node.id, parentId: info.parentId, body: info.body, index: info.index + 1 });
        }
      }],
      ['けす', 'remove', () => {
        const info = selectedStatementInfo();
        if (info) viewCalls.removeBlock(info.node, info);
      }],
    ];
    for (const [label, key, fn] of menuItems) {
      const item = viewCalls.button(label, 'flow-dock-' + key, () => {
        closeDockMenu();
        fn();
      }, { role: 'menuitem', 'data-flow-dock-menu': key });
      item.classList.add('flow-dock-menu-item');
      menus.set(key, item);
      menu.append(item);
    }
    FLOW_DOCK_REFS.set(viewVars, { status, buttons, menus, menu, moreBtn });
    moreWrap.append(moreBtn, menu);
    viewVars.flowActionDock.append(status, btnOutdent, btnIndent, btnUp, btnDown, btnWrap, btnGate, moreWrap);
    viewVars.root.insertBefore(viewVars.flowGateDrawer, viewVars.promptArea);
    viewVars.root.insertBefore(viewVars.flowActionDock, viewVars.promptArea);
    void viewRedraw;
  }

  function syncFlowSelection() {
    if (viewVars.options.readOnly) {
      viewVars.flowActionDock.hidden = true;
      return;
    }
    const refs = FLOW_DOCK_REFS.get(viewVars);
    if (!refs) return;
    viewVars.flowActionDock.hidden = false;
    const locked = viewVars.isLocked();
    const info = selectedStatementInfo();
    const gateTarget = conditionTargetForSelection();
    const selectedSchema = info ? viewCalls.schemaOf(info.node) : null;
    refs.status.textContent = selectedSchema ? '選択: ' + selectedSchema.label : '選択: なし';
    const siblings = info?.body && info.parentId ? viewVars.index.get(info.parentId)?.node.bodies[info.body] || [] : [];
    const canOutdent = !locked && !!info && !!outdentTargetFor(info);
    const canIndent = !locked && !!info && !!indentTargetFor(info);
    const canUp = !locked && !!info && info.index !== null && info.index > 0;
    const canDown = !locked && !!info && info.index !== null && info.index < siblings.length - 1;
    const isUnwrap = !!info && canUnwrapNode(info);
    const canWrap = !locked && !!info;
    const canGate = !locked && !!gateTarget;

    const setBtn = (actionKey: string, enabled: boolean, label?: string) => {
      const b = refs.buttons.get(actionKey);
      if (!b) return;
      b.disabled = !enabled;
      if (label !== undefined) b.textContent = label;
    };
    setBtn('outdent', canOutdent);
    setBtn('indent', canIndent);
    setBtn('move-up', canUp);
    setBtn('move-down', canDown);
    setBtn('wrap', canWrap, isUnwrap ? '外す' : '包む');
    setBtn('gate', canGate);
    setBtn('more', !locked && (!!info || !!gateTarget));

    refs.buttons.get('gate')?.setAttribute('aria-expanded', String(!viewVars.flowGateDrawer.hidden && !!viewVars.flowGateNodeId));

    const setMenu = (key: string, enabled: boolean) => {
      const b = refs.menus.get(key);
      if (b) b.disabled = !enabled;
    };
    setMenu('wrap-repeat', !locked && !!info);
    setMenu('wrap-if', !locked && !!info);
    setMenu('unwrap', !locked && isUnwrap);
    setMenu('gate-menu', canGate);
    setMenu('duplicate', !locked && !!info);
    setMenu('remove', !locked && !!info);
    if (viewVars.flowGateNodeId && !viewVars.index.has(viewVars.flowGateNodeId)) closeFlowGateDrawer();
    if (viewVars.selected || FLOW_HAS_CLEARANCE.has(viewVars)) scheduleToolsClearance();
  }

  function syncFlowToolsClearance() {
    if (viewVars.destroyed) return;
    if (FLOW_HAS_CLEARANCE.has(viewVars)) {
      for (const prev of viewVars.world.querySelectorAll<HTMLElement>('[data-flow-tools-clearance="true"]')) {
        prev.style.removeProperty('--flow-tools-gap');
        delete prev.dataset.flowToolsClearance;
      }
      FLOW_HAS_CLEARANCE.delete(viewVars);
    }
    if (!viewVars.selected) return;
    const selectedBox = viewVars.world.querySelector<HTMLElement>('.blockui-statement.blockui-selected.blockui-tools-above');
    if (!selectedBox) return;
    const head = selectedBox.querySelector<HTMLElement>(':scope > .blockui-node-head');
    if (!head || !head.getClientRects().length) return;
    let prev = selectedBox.previousElementSibling;
    while (prev && prev.classList.contains('blockui-insertion')) prev = prev.previousElementSibling;
    if (!prev || !prev.matches('.blockui-container[data-flow-phase="ring"], .blockui-container[data-flow-phase="tree"]')) return;
    const headRect = head.getBoundingClientRect();
    const boxRect = selectedBox.getBoundingClientRect();
    const zoom = viewVars.zoom || 1;
    const needed = Math.ceil(Math.max(headRect.height, boxRect.top - headRect.top) / zoom) + 8;
    const prevEl = prev as HTMLElement;
    prevEl.style.setProperty('--flow-tools-gap', Math.max(36, needed) + 'px');
    prevEl.dataset.flowToolsClearance = 'true';
    FLOW_HAS_CLEARANCE.add(viewVars);
  }

  function scheduleToolsClearance() {
    if (viewVars.destroyed) return;
    const raf = viewVars.doc.defaultView?.requestAnimationFrame;
    if (typeof raf === 'function') raf(syncFlowToolsClearance);
    else syncFlowToolsClearance();
  }

  function keepFlowHorizontalOrigin(activeEl: HTMLElement | null | undefined) {
    const ws = viewVars.workspace;
    if (!ws || !ws.clientWidth) return;
    if (ws.scrollWidth <= ws.clientWidth + 4) {
      if (ws.scrollLeft !== 0) ws.scrollLeft = 0;
      return;
    }
    const target = activeEl && activeEl.getClientRects().length
      ? (activeEl.closest<HTMLElement>('.blockui-container[data-flow-phase="tree"]') || activeEl)
      : viewVars.world.querySelector<HTMLElement>('.blockui-script');
    if (!target || !target.getClientRects().length) return;
    const room = ws.getBoundingClientRect();
    const cRect = target.getBoundingClientRect();
    if (cRect.width <= room.width - 16) {
      const targetLeft = Math.max(0, ws.scrollLeft + (cRect.left - room.left) - 16);
      if (cRect.left < room.left || cRect.right > room.right || ws.scrollLeft > targetLeft) {
        ws.scrollLeft = targetLeft;
      }
    } else if (cRect.left < room.left) {
      ws.scrollLeft = Math.max(0, ws.scrollLeft + (cRect.left - room.left) - 16);
    }
  }

  function syncFlowGeometry() {
    if (viewVars.destroyed) return;
    const workspaceWidth = viewVars.workspace.clientWidth || 0;
    const rootWidth = viewVars.root.clientWidth || 0;
    const narrowWorkspace = workspaceWidth > 0 && workspaceWidth <= 420;
    const narrowDock = rootWidth > 0 && rootWidth <= 420;
    const narrowVal = narrowWorkspace ? 'true' : 'false';
    if (viewVars.root.dataset.flowNarrow !== narrowVal) viewVars.root.dataset.flowNarrow = narrowVal;
    const dockNarrowVal = narrowDock ? 'true' : 'false';
    if (viewVars.flowActionDock.dataset.flowDockNarrow !== dockNarrowVal) viewVars.flowActionDock.dataset.flowDockNarrow = dockNarrowVal;
    for (const pair of viewVars.world.querySelectorAll<HTMLElement>('.flow-branch-pair[data-flow-branch-owner]')) {
      const ownerId = pair.dataset.flowBranchOwner;
      if (!ownerId) continue;
      const info = viewVars.index.get(ownerId);
      if (!info) continue;
      const next = computeBranchLayout(info.node, controlDepthOf(info.node, info));
      if (pair.dataset.flowLayout !== next) {
        pair.dataset.flowLayout = next;
        const btn = pair.parentElement?.querySelector<HTMLButtonElement>('[data-blockui-action="flow-layout-toggle"][data-block-id="' + ownerId + '"]');
        btn?.setAttribute('aria-pressed', String(next === 'lanes'));
      }
    }
    if (viewVars.doc.body?.classList.contains('runtime') && viewVars.workspace.scrollLeft > 0) {
      const active = viewVars.world.querySelector<HTMLElement>('.blockui-node[data-flow-bead="true"], .blockui-node.blockui-current');
      keepFlowHorizontalOrigin(active);
    }
    if (viewVars.selected || FLOW_HAS_CLEARANCE.has(viewVars)) scheduleToolsClearance();
  }

  function syncFlowAfterRender() {
    syncFlowGeometry();
    syncFlowSelection();
    if (viewVars.flowTrace?.active) applyFlowTrace(viewVars.flowTrace);
    if (viewVars.flowGateNodeId && !viewVars.flowGateDrawer.hidden) renderFlowGateDrawer();
  }

  function isFormControlTarget(target: EventTarget | null): target is Element {
    const elCtor = viewVars.doc.defaultView?.Element;
    if (!elCtor || !(target instanceof elCtor)) return false;
    return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
  }

  function onFlowFocusIn(target: Element | null) {
    if (!target) return;
    if (!viewVars.flowActionDock.contains(target)) closeDockMenu();
    if (isFormControlTarget(target)) {
      let el: Element | null = target.closest('.blockui-node[data-schema-id="IfStatement"]');
      while (el) {
        const ownerId = (el as HTMLElement).dataset.blockId;
        const pair = el.querySelector<HTMLElement>(':scope > .blockui-node-content > .flow-branch-pair');
        if (ownerId && pair && !viewVars.flowLayoutFreeze.has(ownerId)) {
          viewVars.flowLayoutFreeze.set(ownerId, pair.dataset.flowLayout === 'lanes' ? 'lanes' : 'stack');
        }
        el = el.parentElement?.closest('.blockui-node[data-schema-id="IfStatement"]') || null;
      }
    }
  }

  function onFlowFocusOut(target: Element | null, next: Element | null) {
    if (!target || !viewVars.flowLayoutFreeze.size) return;
    if (next && viewVars.controls.contains(next)) return;
    let changed = false;
    for (const [ownerId] of [...viewVars.flowLayoutFreeze]) {
      const box = viewCalls.locationElement({ id: ownerId });
      if (!box || !next || !box.contains(next)) {
        viewVars.flowLayoutFreeze.delete(ownerId);
        changed = true;
      }
    }
    if (changed) {
      syncFlowGeometry();
      viewCalls.scheduleGeometry();
    }
  }

  function handleFlowKeydown(event: KeyboardEvent): boolean {
    if (event.isComposing) return false;
    if (event.key === 'Escape') {
      if (viewVars.flowDockMenuOpen) {
        event.preventDefault();
        event.stopPropagation();
        closeDockMenu();
        viewVars.flowActionDock.querySelector<HTMLButtonElement>('[data-flow-dock-action="more"]')?.focus({ preventScroll: true });
        return true;
      }
      if (!viewVars.flowGateDrawer.hidden) {
        event.preventDefault();
        event.stopPropagation();
        closeFlowGateDrawer();
        viewVars.flowActionDock.querySelector<HTMLButtonElement>('[data-flow-dock-action="gate"]')?.focus({ preventScroll: true });
        return true;
      }
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !viewVars.options.readOnly && !viewVars.isLocked()) {
      if (isFormControlTarget(event.target)) return false;
      if (event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); dockOutdent(); return true; }
      if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); dockIndent(); return true; }
      if (event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); dockMoveStep(-1); return true; }
      if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); dockMoveStep(1); return true; }
    }
    return false;
  }

  function clearFlowTraceDom() {
    for (const el of viewVars.world.querySelectorAll<HTMLElement>('[data-flow-bead]')) delete el.dataset.flowBead;
    for (const el of viewVars.world.querySelectorAll<HTMLElement>('[data-flow-emphasis]')) delete el.dataset.flowEmphasis;
    for (const el of viewVars.world.querySelectorAll<HTMLElement>('[data-flow-beat-state]')) delete el.dataset.flowBeatState;
    for (const el of viewVars.world.querySelectorAll<HTMLElement>('.flow-loop-progress, .flow-odometer-badge, .flow-eval-chip')) {
      el.hidden = true;
      el.textContent = '';
    }
    for (const el of viewVars.world.querySelectorAll<HTMLElement>('.flow-branch-gate-badge')) {
      el.textContent = '';
      delete el.dataset.flowGateMark;
    }
    for (const el of viewVars.world.querySelectorAll<HTMLElement>('.flow-hit-freq')) el.remove();
  }

  function applyFlowTrace(trace: BlockFlowTrace | null) {
    const wasActive = !!viewVars.flowTrace?.active;
    const normalized = normalizeFlowTrace(trace);
    if (!normalized.active && !wasActive) {
      if (viewVars.root.dataset.flowTracing !== 'false') viewVars.root.dataset.flowTracing = 'false';
      return;
    }
    viewVars.flowTrace = normalized.active ? normalized : null;
    viewVars.root.dataset.flowTracing = normalized.active ? 'true' : 'false';
    clearFlowTraceDom();
    if (!normalized.active) return;
    if (normalized.ownerKey && normalized.ownerKey !== viewCalls.session()?.ownerKey) return;
    syncFlowGeometry();

    const lineOfNode = (id: string) => {
      const line = viewCalls.session()?.nodeMap?.get?.(id)?.sourceSpan?.startLine;
      return typeof line === 'number' ? String(line) : '';
    };

    if (normalized.activeNodeId || normalized.activeLine) {
      const resolved = viewCalls.resolveLocation({ id: normalized.activeNodeId, line: normalized.activeLine });
      const activeEl = resolved.id ? nearestNodeElement(resolved.id) : undefined;
      if (activeEl) {
        activeEl.dataset.flowBead = 'true';
        keepFlowHorizontalOrigin(activeEl);
      }
    }

    for (const box of viewVars.world.querySelectorAll<HTMLElement>('.blockui-node[data-block-id]')) {
      const id = box.dataset.blockId || '';
      const lineKey = lineOfNode(id);
      const phase = box.dataset.flowPhase;
      if (phase === 'ring') {
        const loopInfo = normalized.loops?.[id] || (lineKey ? normalized.loops?.[lineKey] : undefined);
        const odoInfo = normalized.odometers?.[id] || (lineKey ? normalized.odometers?.[lineKey] : undefined);
        if (loopInfo) {
          const prog = box.querySelector<HTMLElement>(':scope > .blockui-node-content > .flow-loop-status > .flow-loop-progress');
          if (prog) {
            prog.textContent = loopInfo.total ? '[' + loopInfo.iteration + ' / ' + loopInfo.total + ']' : '[' + loopInfo.iteration + ' 回目]';
            prog.hidden = false;
          }
          for (const chip of box.querySelectorAll<HTMLElement>(':scope > .blockui-node-content > .flow-loop-status > .flow-beat-strip > .flow-beat-chip')) {
            const idx = Number(chip.dataset.flowBeatIndex);
            chip.dataset.flowBeatState = idx < loopInfo.iteration ? 'done' : idx === loopInfo.iteration ? 'now' : 'todo';
          }
        }
        const odoSource = odoInfo || (loopInfo && loopInfo.outerIteration ? loopInfo : null);
        if (odoSource && odoSource.outerIteration) {
          const odo = box.querySelector<HTMLElement>(':scope > .blockui-node-content > .flow-loop-status > .flow-odometer-badge');
          if (odo) {
            const outerPart = '外: ' + odoSource.outerIteration + (odoSource.outerTotal ? '/' + odoSource.outerTotal : '');
            const innerPart = '内: ' + odoSource.iteration + (odoSource.total ? '/' + odoSource.total : '');
            odo.textContent = outerPart + ' │ ' + innerPart;
            odo.hidden = false;
          }
        }
      } else if (phase === 'tree') {
        const branchInfo = normalized.branches?.[id] || (lineKey ? normalized.branches?.[lineKey] : undefined);
        if (branchInfo) {
          const thenWrap = box.querySelector<HTMLElement>('[data-block-owner="' + id + '"][data-blockui-body-wrapper="thenBody"]');
          const elseWrap = box.querySelector<HTMLElement>('[data-block-owner="' + id + '"][data-blockui-body-wrapper="elseBody"]');
          const setGate = (wrap: HTMLElement | null, passed: boolean | null, hits: number, dimmed: boolean) => {
            if (!wrap) return;
            wrap.dataset.flowEmphasis = dimmed ? 'dimmed' : passed === true ? 'passed' : 'idle';
            const badge = wrap.querySelector<HTMLElement>(':scope > .blockui-body-label > .flow-branch-gate-badge');
            if (badge) {
              const symbol = passed === true ? '○' : passed === false ? '✕' : '';
              badge.textContent = symbol + (hits > 0 ? ' (' + hits + '回)' : '');
              badge.dataset.flowGateMark = passed === true ? 'open' : passed === false ? 'blocked' : 'idle';
            }
          };
          const thenPassed = branchInfo.outcome === true ? true : branchInfo.outcome === false ? false : null;
          const elsePassed = branchInfo.outcome === false ? true : branchInfo.outcome === true ? false : null;
          setGate(thenWrap, thenPassed, branchInfo.thenHits, branchInfo.closedBranch === 'thenBody' || (branchInfo.outcome === false && branchInfo.thenHits === 0));
          setGate(elseWrap, elsePassed, branchInfo.elseHits, branchInfo.closedBranch === 'elseBody' || (branchInfo.outcome === true && branchInfo.elseHits === 0));
          const evalChip = box.querySelector<HTMLElement>(':scope > .blockui-node-content > .flow-branch-controls > .flow-eval-chip');
          if (evalChip && branchInfo.evalShort) {
            evalChip.textContent = '[' + branchInfo.evalShort + ']';
            evalChip.hidden = false;
          }
        }
      }
      const hits = lineKey ? normalized.lineHits?.[lineKey] : undefined;
      if (hits && hits > 1 && box.classList.contains('blockui-statement') && phase !== 'ring' && phase !== 'tree') {
        box.append(viewCalls.E('span', 'flow-hit-freq', '×' + hits, { 'aria-hidden': 'true' }));
      }
    }
  }

  function nearestNodeElement(nodeId: string | null | undefined): HTMLElement | undefined {
    let id: string | null | undefined = nodeId;
    while (id) {
      const el = viewCalls.locationElement({ id });
      if (el) return el;
      const info: BlockIndexEntry | undefined = viewVars.index.get(id);
      id = info?.parentId;
    }
    return undefined;
  }

  function nearestControlHeadingId(nodeId: string | null | undefined): string | null {
    if (!nodeId) return null;
    const info = viewVars.index.get(nodeId);
    if (!info) return null;
    const ownSchema = viewCalls.schemaOf(info.node);
    if (ownSchema && FLOW_CONTROL_KINDS.has(ownSchema.kind)) return info.node.id;
    for (let i = info.ancestors.length - 1; i >= 0; i--) {
      const ancestorId = info.ancestors[i];
      const ancestorSchema = viewCalls.schemaOf(viewVars.index.get(ancestorId)?.node);
      if (ancestorSchema && FLOW_CONTROL_KINDS.has(ancestorSchema.kind)) return ancestorId;
    }
    return info.node.id;
  }

  function getFlowAnchor(): FlowAnchorInfo {
    const info = selectedStatementInfo();
    const targetId = info?.node.id || viewVars.selected || null;
    if (!targetId) return { line: null, parentLine: null, top: null };
    const parentId = nearestControlHeadingId(targetId);
    const nodeMap = viewCalls.session()?.nodeMap;
    const line = nodeMap?.get?.(targetId)?.sourceSpan?.startLine ?? null;
    const parentLine = (parentId ? nodeMap?.get?.(parentId)?.sourceSpan?.startLine : null) ?? line;
    const parentEl = nearestNodeElement(parentId);
    const roomTop = viewVars.workspace.getBoundingClientRect().top;
    const top = parentEl && parentEl.getClientRects().length ? Math.round(parentEl.getBoundingClientRect().top - roomTop) : null;
    return { line, parentLine, top };
  }

  function anchorParentHeading(location?: ViewPlace | number | null, viewportY?: number | null): FlowAnchorInfo {
    const place: ViewPlace = typeof location === 'number' ? { line: location } : location || {};
    const resolved = viewCalls.resolveLocation(place);
    const targetId = resolved.id || viewVars.selected || null;
    if (!targetId) return { line: null, parentLine: null, top: null };
    viewCalls.revealNode(targetId);
    const parentId = nearestControlHeadingId(targetId);
    const parentEl = nearestNodeElement(parentId);
    const targetEl = nearestNodeElement(targetId);
    if (parentEl && parentEl.getClientRects().length) {
      const room = viewVars.workspace.getBoundingClientRect();
      const parentRect = parentEl.getBoundingClientRect();
      const targetRect = targetEl && targetEl.getClientRects().length ? targetEl.getBoundingClientRect() : parentRect;
      const currentTop = parentRect.top - room.top;
      const targetBottom = targetRect.bottom - room.top;
      const safeTopMargin = 72;
      const safeBottomMargin = 48;
      const alreadyVisible = currentTop >= safeTopMargin
        && targetBottom <= room.height - safeBottomMargin;
      if (!alreadyVisible) {
        const minDesired = Math.min(safeTopMargin, Math.max(0, Math.round(room.height * 0.2)));
        const maxDesired = Math.max(minDesired, room.height - safeBottomMargin);
        const rawDesired = typeof viewportY === 'number' && Number.isFinite(viewportY)
          ? viewportY
          : Math.round(room.height * 0.25);
        const desired = Math.max(minDesired, Math.min(maxDesired, rawDesired));
        const nextScrollTop = Math.max(0, viewVars.workspace.scrollTop + (currentTop - desired));
        if (Math.abs(nextScrollTop - viewVars.workspace.scrollTop) >= 1) {
          viewVars.workspace.scrollTop = nextScrollTop;
          viewCalls.scheduleGeometry();
        }
      }
    }
    if (targetEl) {
      for (const prev of viewVars.world.querySelectorAll('.flow-switch-pulse')) prev.classList.remove('flow-switch-pulse');
      targetEl.classList.add('flow-switch-pulse');
      if (viewVars.flowPulseTimer !== null) clearTimeout(viewVars.flowPulseTimer);
      viewVars.flowPulseTimer = setTimeout(() => {
        viewVars.flowPulseTimer = null;
        targetEl.classList.remove('flow-switch-pulse');
      }, 280);
    }
    return getFlowAnchor();
  }

  function destroyFlow() {
    if (viewVars.flowPulseTimer !== null) {
      clearTimeout(viewVars.flowPulseTimer);
      viewVars.flowPulseTimer = null;
    }
    viewVars.flowLayoutFreeze.clear();
    viewVars.flowLayoutOverride.clear();
    viewVars.flowActorColors.clear();
    FLOW_SUBJECT_MARKS.delete(viewVars);
    FLOW_GATE_MODELS.delete(viewVars);
    FLOW_DOCK_REFS.delete(viewVars);
    FLOW_HAS_CLEARANCE.delete(viewVars);
  }

  Object.assign(viewCalls, {
    initFlowChrome,
    prepareFlowTree,
    enhanceFlowNode,
    enhanceFlowSlot,
    enhanceFlowBodies,
    syncFlowAfterRender,
    syncFlowSelection,
    syncFlowGeometry,
    onFlowFocusIn,
    onFlowFocusOut,
    handleFlowKeydown,
    applyFlowTrace,
    anchorParentHeading,
    getFlowAnchor,
    destroyFlow,
  } satisfies ViewFlowCalls);
}
