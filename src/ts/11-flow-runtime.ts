import { createAkariRuntime } from './01-runtime.ts';
import { cloneDesignProject, MEIJIN_OWNER } from './02-language-contracts.ts';
import { compileProject } from './07-semantic-analysis.ts';

import type { RunnableProgram } from '../types/compiled.d.ts';
import type { Project, RunnableProject } from '../types/project.d.ts';
import type { ControlTraceEvent, RuntimeUi } from '../types/run.d.ts';
import type { RuntimeValue, ScalarValue } from '../types/runtime.d.ts';
import type { Runtime, Task } from '../types/scheduler.d.ts';
import type { Expression, IfStatement, Statement } from '../types/syntax.d.ts';
import type { EventScheduler } from '../types/view.d.ts';

// ────────────────────────────────────────────────────────────────────────
// 11 — Flow runtime: live execution telemetry, tracked clone pinning,
// read-only ring-buffer scrubber, concurrent mini-score with horizon bar,
// deterministic virtual-clock counterfactual preview, step prediction,
// change table, and side-by-side split-run layout toggle.
// ────────────────────────────────────────────────────────────────────────

export interface FlowRuntimeLocation {
  key: string; line: number; targetId: string | null; ownerName: string; statementText?: string;
}

export interface FlowInputEvent {
  seq: number; kind: 'ask' | 'click' | 'keyDown'; atMs: number;
  askIndex?: number; text?: string; runtimeId?: string; key?: string;
}

export interface FlowTraceSnapshot {
  step: number; atMs: number; taskId: string; runtimeId: string; ownerName: string;
  key: string; line: number; statementText: string;
  eventKind: 'step' | 'branch' | 'loop' | 'var' | 'broadcast';
  summary: string; evalShort?: string; outcome?: boolean;
  iteration?: number; total?: number | null;
  varName?: string; beforeText?: string; afterText?: string;
  message?: string; waiting?: boolean;
  vars: { name: string; value: string }[]; lastSpeech: string;
}

export interface FlowTraceHighlight {
  key: string; line: number; targetId: string | null; summary: string; readOnly: boolean;
}

export interface FlowCounterfactualOverride {
  kind: 'ask' | 'var' | 'random';
  askIndex?: number; varName?: string; targetId?: string | null; randomIndex?: number;
  value: string; label?: string;
}

export interface FlowCounterfactualResult {
  ok: boolean; reason?: string; actualLine: string; simulatedLine: string;
  actualBranch?: boolean; simulatedBranch?: boolean;
  steps: number; elapsedMs: number; virtualMs: number;
  stoppedByConfluence: boolean; hasExtensions: boolean;
  targetKey: string; targetLine: number; targetId: string | null; overrideLabel: string;
}

export interface SandboxRuntimeBundle {
  runtime: Runtime; scheduler: EventScheduler; project: RunnableProject;
  compiled: RunnableProgram; hasExtensions: boolean;
}

export interface FlowRuntimeHost {
  getProject(): Project;
  getRuntime(): Runtime | null;
  getScheduler(): EventScheduler | null;
  getAppState(): string;
  getUiLevel(): string;
  isRunFinished?(): boolean;
  getLocation?(task: Task, node: Statement): FlowRuntimeLocation | null;
  onHighlightTrace?(highlight: FlowTraceHighlight | null): void;
  onJumpToEdit?(target: { key: string; line: number; targetId: string | null }): void;
  onSplitModeChange?(active: boolean): void;
  createSandboxRuntime?(project: Project, ui: RuntimeUi, seed: number): SandboxRuntimeBundle;
  mounts?: { monitorWindow?: Element | null; runStrip?: Element | null; debugbar?: Element | null; codewin?: Element | null };
}

export interface FlowRuntimeController {
  onRunStart(seed?: number): void;
  onRunStop(): void;
  onRunStateChange(): void;
  onEditMutated(): void;
  onUiLevelChange(): void;
  onInspectorChange(open: boolean): void;
  onBeforeStatement(task: Task, node: Statement): void;
  onAfterStatement(task: Task, node: Statement): void;
  onControlTrace(task: Task, node: Statement, event: ControlTraceEvent): void;
  onSpeech(runtimeId: string, text: string): void;
  onInputEvent(event: Omit<FlowInputEvent, 'seq'>): void;
  recordAskInput(text: string): void;
  recordClickInput(runtimeId: string): void;
  recordKeyInput(key: string): void;
  isSplitMode(): boolean;
  setSplitMode(active: boolean): void;
  isScrubbing(): boolean;
  getTrackedTaskId(): string | null;
  getSnapshotCount(): number;
  getSnapshots(): readonly FlowTraceSnapshot[];
  getInputLog(): readonly FlowInputEvent[];
  getRandomLog(): readonly number[];
  runCounterfactual(override: FlowCounterfactualOverride): FlowCounterfactualResult;
  flushNow(): void;
  destroy(): void;
}

export interface CounterfactualRunOptions {
  override: FlowCounterfactualOverride;
  inputLog: readonly FlowInputEvent[];
  randomLog: readonly number[];
  targetKey: string; targetLine: number; targetId: string | null; targetOccurrence?: number;
  actualOutcome?: boolean; actualValueLabel?: string; actualEffect?: string;
  maxSteps?: number; maxWallMs?: number;
}

interface TaskLaneRecord {
  taskId: string; runtimeId: string; targetId: string; baseKey: string; ownerName: string;
  cloneIndex: number; state: 'active' | 'waiting' | 'done'; lastAtMs: number;
  waitingMessage: string; samples: Uint8Array; sampleHead: number;
}

interface BranchContextRecord {
  taskId: string; targetId: string; varOwnerId: string | null; key: string; line: number; node: IfStatement;
  outcome: boolean; evalShort: string; occurrence: number; actualValueLabel: string; effectText: string;
  scopeDepth: number; inScope: boolean;
}

interface VarChangeEntry { step: number; varName: string; beforeText: string; afterText: string }
interface WhatIfCandidate { label: string; override: FlowCounterfactualOverride }
interface PendingPrediction { taskId: string; key: string; line: number; guess: boolean | null; resultText: string }
interface MountTargets {
  monitorWindow: Element | null; runStrip: Element | null; debugbar: Element | null; codewin: Element | null;
  blockEditor: Element | null; editorShell: Element | null; runtimeMonitor: Element | null; outputDisclosure: Element | null;
}

const EMPTY_VARS: { name: string; value: string }[] = [];
const SNAP_LIMIT = 200;
const INPUT_LOG_LIMIT = 100;
const RANDOM_LOG_LIMIT = 200;
const VAR_LOG_LIMIT = 20;
const LANE_SAMPLES = 20;
const FLUSH_INTERVAL_MS = 33;
const DEFAULT_MAX_TRIAL_STEPS = 2000;
const DEFAULT_MAX_TRIAL_WALL_MS = 50;
const FRAME_STEP_MS = 1000 / 60;

function shortText(value: string, maxLen = 36): string {
  const s = value.replace(/\s+/g, ' ').trim();
  return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
}

function formatScalarValue(v: RuntimeValue | undefined): string {
  if (v === undefined) return '';
  if (Array.isArray(v)) return `[${v.length}]`;
  if (typeof v === 'object' && v !== null) {
    if ('part' in v) return String(v.name);
    if ('magnitude' in v) return v.unit ? `${v.magnitude}${v.unit}` : String(v.magnitude);
  }
  if (typeof v === 'boolean') return v ? 'あてはまる' : 'そうでない';
  return shortText(String(v), 32);
}

function parseOverrideScalar(raw: string): ScalarValue {
  const trimmed = raw.trim();
  if (trimmed === 'true' || trimmed === 'あてはまる') return true;
  if (trimmed === 'false' || trimmed === 'そうでない') return false;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return raw;
}

function astUsesExtension(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(astUsesExtension);
  const rec = node as Record<string, unknown>;
  if (rec.kind === 'ExtensionCommand' || rec.kind === 'ExtensionCalculation') return true;
  if (rec.kind === 'SensorRead' && rec.sensor === '拡張の値') return true;
  return Object.values(rec).some((val) => val && typeof val === 'object' && astUsesExtension(val));
}

function projectHasExtensions(project: Project, compiled: RunnableProgram): boolean {
  if (project.extensions?.required?.length) return true;
  for (const item of compiled.items || []) {
    if (item.event === 'message') {
      const f = item.filter;
      const msg = typeof f === 'object' && f !== null ? String(f.message ?? '') : String(f ?? '');
      if (msg.startsWith('拡張:')) return true;
    }
    if (astUsesExtension(item.ast)) return true;
  }
  return false;
}

function taskSourceKey(task: Task): string {
  const frame = task.callFrames.at(-1);
  if (frame) return `action:${frame.id}`;
  if (task.sourceKey) return task.sourceKey;
  if (task.scriptId) return `script:${task.scriptId}`;
  return `script:${task.targetId}:${task.eventType}`;
}

function ownerDisplayName(project: Project, task: Task): string {
  if (task.targetId === MEIJIN_OWNER) return '名人の本文';
  if (task.targetId === 'stage') return project.stage?.name || '画面';
  return project.components.find((c) => c.id === task.targetId)?.name || '動き';
}

function captureVarsSnapshot(runtime: Runtime | null, task: Task | null): { name: string; value: string }[] {
  if (!runtime) return EMPTY_VARS;
  const actor = task ? runtime.actor(task.subject?.runtimeId || task.runtimeId) : null;
  if (runtime.projectVars.size === 0 && (!actor || actor.vars.size === 0)) return EMPTY_VARS;
  const out: { name: string; value: string }[] = [];
  for (const [varName, val] of runtime.projectVars) {
    if (out.length >= 10) break;
    out.push({ name: varName, value: formatScalarValue(val) });
  }
  if (actor) {
    for (const [varName, val] of actor.vars) {
      if (out.length >= 12) break;
      out.push({ name: varName, value: formatScalarValue(val) });
    }
  }
  return out;
}

function collectConditionHints(expr: Expression | null | undefined): {
  usesAnswer: boolean; varName: string | null; actorName: string | null; stringLiterals: string[]; numberLiterals: number[];
} {
  const stringLiterals: string[] = [];
  const numberLiterals: number[] = [];
  let usesAnswer = false;
  let varName: string | null = null;
  let actorName: string | null = null;
  const walk = (n: Expression | null | undefined, qualifiedActor: string | null = null) => {
    if (!n) return;
    if (n.kind === 'SensorRead') {
      if (n.sensor === '答え') usesAnswer = true;
      else if ('arg' in n && n.arg) walk(n.arg, qualifiedActor);
    } else if (n.kind === 'VariableRead' && !varName) {
      varName = n.name;
      if (qualifiedActor) actorName = qualifiedActor;
    } else if (n.kind === 'StringLiteral') stringLiterals.push(n.value);
    else if (n.kind === 'NumberLiteral') numberLiterals.push(n.value);
    else if (n.kind === 'ActorQualifiedRead') {
      const nextActor = n.actorRef.kind === 'named' && n.actorRef.name ? n.actorRef.name : qualifiedActor;
      walk(n.value, nextActor);
    } else if (n.kind === 'QuantityLiteral' || n.kind === 'UnaryExpression' || n.kind === 'UnitlessRead') {
      walk(n.value, qualifiedActor);
    } else if (n.kind === 'CompareExpression' || n.kind === 'LogicalExpression' || n.kind === 'BinaryExpression') {
      walk(n.left, qualifiedActor);
      walk(n.right, qualifiedActor);
    } else if (n.kind === 'BuiltinCall' || n.kind === 'UserFunctionCall') {
      for (const arg of n.args) walk(arg, qualifiedActor);
    } else if (n.kind === 'ListRead') {
      walk(n.list, qualifiedActor);
      walk(n.index, qualifiedActor);
    } else if (n.kind === 'ListLiteral') {
      for (const item of n.items) walk(item, qualifiedActor);
    }
  };
  walk(expr);
  return { usesAnswer, varName, actorName, stringLiterals, numberLiterals };
}

function peekNextStatement(task: Task | null | undefined): Statement | null {
  if (!task || task.state === 'DONE' || task.state === 'CANCELLED' || task.state === 'ERROR') return null;
  for (let i = task.execStack.length - 1; i >= 0; i--) {
    const frame = task.execStack[i];
    if (frame.type === 'frameYield' || frame.type === 'callBoundary') continue;
    if (frame.type === 'seq') {
      for (let j = frame.index; j < frame.nodes.length; j++) {
        if (frame.nodes[j].kind !== 'CommentLine') return frame.nodes[j];
      }
      continue;
    }
    if (frame.type === 'forever') return frame.node.body.find((n) => n.kind !== 'CommentLine') ?? null;
    if (frame.type === 'repeatCount') {
      if (frame.remaining > 0) {
        const first = frame.node.body.find((n) => n.kind !== 'CommentLine');
        if (first) return first;
      }
      continue;
    }
    if (frame.type === 'foreach') {
      if (frame.index < frame.values.length) {
        const first = frame.node.body.find((n) => n.kind !== 'CommentLine');
        if (first) return first;
      }
      continue;
    }
    return null;
  }
  return null;
}

function applyVarOverride(runtime: Runtime, task: Task, varName: string, value: ScalarValue, overrideTargetId?: string | null): boolean {
  const frame = task.callFrames.at(-1);
  if (frame?.locals.has(varName)) { frame.locals.set(varName, value); return true; }
  if (frame?.args.has(varName)) { frame.args.set(varName, value); return true; }
  if (overrideTargetId) {
    const explicitActor = runtime.actor(overrideTargetId);
    if (explicitActor?.vars.has(varName)) { explicitActor.vars.set(varName, value); return true; }
  }
  const actor = runtime.actor(task.subject?.runtimeId || task.runtimeId);
  if (actor?.vars.has(varName)) { actor.vars.set(varName, value); return true; }
  if (runtime.projectVars.has(varName)) { runtime.projectVars.set(varName, value); return true; }
  return false;
}

export function createDefaultSandboxRuntime(project: Project, ui: RuntimeUi, seed: number): SandboxRuntimeBundle {
  const cloned = cloneDesignProject(project);
  const compiled = compileProject(cloned);
  const hasExtensions = projectHasExtensions(cloned, compiled);
  delete cloned.extensions;
  const core = createAkariRuntime();
  const runtime = new core.RuntimeModel(cloned, ui, null);
  let muteSeq = 0;
  runtime.stopAllAudio = () => {};
  runtime.stopPartSounds = () => {};
  runtime.startTone = (_freq, _sec, _ctx, onEnd) => {
    const id = `flow-mute-tone-${++muteSeq}`;
    if (onEnd) onEnd(id);
    return id;
  };
  runtime.startSample = (_soundName, _ctx, onEnd) => {
    const id = `flow-mute-sample-${++muteSeq}`;
    if (onEnd) onEnd(id);
    return id;
  };
  runtime.reset(seed >>> 0);
  const scheduler = new core.EventScheduler(cloned, compiled, runtime, ui);
  return { runtime, scheduler, project: cloned, compiled, hasExtensions };
}

export function runVirtualClockCounterfactual(
  bundle: SandboxRuntimeBundle,
  options: CounterfactualRunOptions,
): FlowCounterfactualResult {
  const wallStart = Date.now();
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_TRIAL_STEPS;
  const maxWallMs = options.maxWallMs ?? DEFAULT_MAX_TRIAL_WALL_MS;
  const targetOccurrence = options.targetOccurrence ?? 1;
  const overrideLabel = options.override.label || options.override.value;
  const actualBranchWord = options.actualOutcome === undefined ? '―' : options.actualOutcome ? 'あてはまる' : 'そうでない';
  const actualHead = options.actualValueLabel ? `今回（${options.actualValueLabel}）` : '今回';
  const actualLine = `${actualHead} → ${actualBranchWord}${options.actualEffect ? '：' + options.actualEffect : ''}`;

  if (bundle.compiled.errors?.length) {
    return {
      ok: false, reason: 'うまく ためせ ないよ', actualLine, simulatedLine: 'もしも → うまく ためせ ないよ',
      actualBranch: options.actualOutcome, steps: 0, elapsedMs: Date.now() - wallStart, virtualMs: 0,
      stoppedByConfluence: false, hasExtensions: bundle.hasExtensions,
      targetKey: options.targetKey, targetLine: options.targetLine, targetId: options.targetId, overrideLabel,
    };
  }

  const { runtime, scheduler } = bundle;
  let virtualNow = 0;
  runtime.now = () => virtualNow;
  runtime.pauseClock = () => {};
  runtime.resumeClock = () => {};
  runtime.startTime = 0;
  scheduler.schedule = () => {};

  const randomLog = options.randomLog;
  let rngIndex = 0;
  const origNextFloat = runtime.prng.nextFloat.bind(runtime.prng);
  runtime.prng.nextFloat = () => {
    const idx = rngIndex++;
    if (options.override.kind === 'random' && idx === (options.override.randomIndex ?? 0)) {
      const parsed = Number(options.override.value);
      if (Number.isFinite(parsed)) return Math.min(0.999999, Math.max(0, parsed));
    }
    return idx < randomLog.length ? randomLog[idx] : origNextFloat();
  };

  const askEvents = options.inputLog.filter((ev) => ev.kind === 'ask');
  const timedInputs = options.inputLog.filter((ev) => ev.kind === 'click' || ev.kind === 'keyDown');
  let askCursor = 0;
  let timedCursor = 0;
  const pendingAsk: { cb: ((answer: string) => void) | null } = { cb: null };

  let occurrenceSeen = 0;
  let targetHit = false;
  let targetTaskId: string | null = null;
  let confluenceDepth = 0;
  let stoppedByConfluence = false;
  let simBranchOutcome: boolean | undefined;
  let simError: string | null = null;
  const simEffects: string[] = [];

  const matchesTarget = (task: Task, node: Statement): boolean => {
    if ((node.sourceSpan?.startLine ?? 0) !== options.targetLine) return false;
    return taskSourceKey(task) === options.targetKey || (options.targetId !== null && task.targetId === options.targetId);
  };

  const sandboxUi: RuntimeUi = {
    say: (_rid, text) => {
      if (targetHit && simEffects.length < 3) simEffects.push(`「${shortText(String(text), 20)}」と 話す`);
    },
    ask: (_question, answer) => { pendingAsk.cb = answer; },
    beforeStatement: (task, node) => {
      if (
        options.override.kind === 'var' && options.override.varName && node.kind === 'IfStatement' &&
        matchesTarget(task, node) && occurrenceSeen + 1 === targetOccurrence
      ) {
        applyVarOverride(runtime, task, options.override.varName, parseOverrideScalar(options.override.value), options.override.targetId);
      }
    },
    onControlTrace: (task, node, event) => {
      if (event.kind === 'branch' && node.kind === 'IfStatement' && matchesTarget(task, node)) {
        occurrenceSeen++;
        if (occurrenceSeen === targetOccurrence && !targetHit) {
          targetHit = true;
          targetTaskId = task.taskId;
          confluenceDepth = task.execStack.length;
          simBranchOutcome = event.outcome;
        }
      } else if (targetHit && event.kind === 'var' && event.varName && simEffects.length < 2) {
        simEffects.push(`${event.varName} → ${event.afterText ?? ''}`);
      } else if (targetHit && event.kind === 'broadcast' && event.message && simEffects.length < 2) {
        simEffects.push(`合図「${shortText(event.message, 14)}」`);
      }
    },
    runtimeError: (_task, err) => { simError = shortText(err.message, 32); },
  };
  scheduler.ui = sandboxUi;
  runtime.ui = sandboxUi;

  let steps = 0;
  let idleTicks = 0;
  try {
    scheduler.start();
    while (scheduler.running && steps < maxSteps && Date.now() - wallStart <= maxWallMs) {
      if (pendingAsk.cb) {
        const answerFn = pendingAsk.cb;
        pendingAsk.cb = null;
        const idx = askCursor++;
        const answerText = options.override.kind === 'ask' && idx === (options.override.askIndex ?? 0)
          ? options.override.value
          : askEvents[idx]?.text ?? '';
        answerFn(answerText);
        idleTicks = 0;
        continue;
      }
      if (scheduler.ready.length > 0) {
        scheduler.runTurn(false);
        steps++;
        idleTicks = 0;
        if (targetHit && targetTaskId) {
          const tracked = scheduler.tasks.get(targetTaskId);
          if (!tracked || (tracked.state !== 'BLOCKED' && tracked.execStack.length <= confluenceDepth)) {
            stoppedByConfluence = true;
            break;
          }
        }
        continue;
      }

      let nextDeadline = Infinity;
      let hasDynamicWait = scheduler.continuous.size > 0 || (scheduler.watches?.length ?? 0) > 0;
      for (const blockedTask of scheduler.blocked) {
        const br = blockedTask.blockReason;
        if (!br) continue;
        if ((br.kind === 'time' || br.kind === 'glide') && Number.isFinite(br.deadline)) {
          nextDeadline = Math.min(nextDeadline, br.deadline);
        } else if (br.kind === 'moveUntil') {
          hasDynamicWait = true;
          if (br.deadline !== null && Number.isFinite(br.deadline)) nextDeadline = Math.min(nextDeadline, br.deadline);
        } else if (br.kind === 'condition') {
          hasDynamicWait = true;
        }
      }
      for (const watch of scheduler.watches || []) {
        if (watch.event === 'interval' && watch.nextAt !== undefined && Number.isFinite(watch.nextAt)) {
          nextDeadline = Math.min(nextDeadline, watch.nextAt);
        }
      }

      const nextInput = timedCursor < timedInputs.length ? timedInputs[timedCursor] : null;
      if (nextInput && nextInput.atMs <= nextDeadline) {
        virtualNow = Math.max(virtualNow, nextInput.atMs);
        scheduler.recheckBlocked(false);
        timedCursor++;
        if (nextInput.kind === 'click' && nextInput.runtimeId) {
          scheduler.spawnForRuntime(nextInput.runtimeId, 'click', {});
        } else if (nextInput.kind === 'keyDown' && nextInput.key) {
          scheduler.setKeyState(nextInput.key, true);
          scheduler.spawnDistributed('keyDown', { key: nextInput.key });
        }
        idleTicks = 0;
        continue;
      }

      if (Number.isFinite(nextDeadline)) {
        virtualNow = nextDeadline > virtualNow ? nextDeadline : virtualNow + 0.01;
        scheduler.recheckBlocked(false);
        if (!scheduler.ready.length && !pendingAsk.cb) {
          idleTicks++;
          if (idleTicks > 12) break;
        } else idleTicks = 0;
        continue;
      }
      if (hasDynamicWait) {
        virtualNow += FRAME_STEP_MS;
        scheduler.recheckBlocked(false);
        if (++idleTicks > 60) break;
        continue;
      }
      break;
    }
  } finally {
    scheduler.stop();
  }

  const elapsedMs = Date.now() - wallStart;
  const simBranchWord = simError
    ? `止まった（${simError}）`
    : simBranchOutcome === undefined ? 'この 分かれ道に とどか ないよ' : simBranchOutcome ? 'あてはまる' : 'そうでない';
  const simEffect = simEffects.length ? simEffects[0] : targetHit ? 'そのまま 次へ' : '';
  const simulatedLine = `もしも（${shortText(overrideLabel, 24)}） → ${simBranchWord}${simEffect ? '：' + simEffect : ''}`;

  return {
    ok: !simError, reason: simError ?? undefined, actualLine, simulatedLine,
    actualBranch: options.actualOutcome, simulatedBranch: simBranchOutcome,
    steps, elapsedMs, virtualMs: Math.round(virtualNow), stoppedByConfluence, hasExtensions: bundle.hasExtensions,
    targetKey: options.targetKey, targetLine: options.targetLine, targetId: options.targetId, overrideLabel,
  };
}

export function createFlowRuntimeController(host: FlowRuntimeHost): FlowRuntimeController {
  const hasDom = typeof document !== 'undefined';
  const optionalDefaults: Required<Pick<FlowRuntimeHost, 'isRunFinished' | 'getLocation' | 'onHighlightTrace' | 'onJumpToEdit' | 'onSplitModeChange' | 'createSandboxRuntime' | 'mounts'>> = {
    isRunFinished: () => false,
    getLocation: () => null,
    onHighlightTrace: () => {},
    onJumpToEdit: () => {},
    onSplitModeChange: () => {},
    createSandboxRuntime: createDefaultSandboxRuntime,
    mounts: { monitorWindow: null, runStrip: null, debugbar: null, codewin: null },
  };
  const activeHost = { ...optionalDefaults, ...host, mounts: { ...optionalDefaults.mounts, ...host.mounts } };

  // Tier 1 state (O(1) telemetry & clone pinning)
  const taskLanes = new Map<string, TaskLaneRecord>();
  const baseCloneCounts = new Map<string, number>();
  const branchOccurrences = new Map<string, number>();
  const laneOrder: string[] = [];
  let pinnedTaskId: string | null = null;
  let userPinnedTaskId: string | null = null;
  let sawBroadcast = false;
  let activeBroadcastMessage = '';
  let activeBroadcastWaiting = false;
  let lastSpeechText = '';
  let liveStripText = '';

  // Tier 2 ring buffer (200 read-only snapshots)
  const snapRing: (FlowTraceSnapshot | undefined)[] = new Array<FlowTraceSnapshot | undefined>(SNAP_LIMIT);
  let snapHead = 0;
  let snapCount = 0;
  let stepCounter = 0;
  let scrubIndex: number | null = null;
  let lastSnapCaptureMs = -Infinity;

  // Input & random replay logs
  const inputLog: FlowInputEvent[] = [];
  let inputSeq = 0;
  let askCount = 0;
  const randomLog: number[] = [];
  let liveRunSeed = 1;
  let wrappedPrng: { target: Runtime['prng']; orig: () => number } | null = null;

  // Counterfactual trial, Prediction, Change Table, Layout State
  const varChanges: VarChangeEntry[] = [];
  let lastBranch: BranchContextRecord | null = null;
  let lastWhatIfResult: FlowCounterfactualResult | null = null;
  let activePrediction: PendingPrediction | null = null;
  let pendingIfNode: { taskId: string; key: string; line: number } | null = null;
  let splitMode = false;
  let inspectorOpen = false;
  let miniScoreCollapsed = false;
  let userToggledCollapse = false;
  let sheetOpen = false;
  let dirty = false;
  let rafId: number | null = null;
  let splitScrollRaf: number | null = null;
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;
  let lastFlushMs = 0;

  // DOM references
  let stripSnapEl: HTMLSpanElement | null = null;
  let splitToggleBtn: HTMLButtonElement | null = null;
  let miniScoreEl: HTMLElement | null = null;
  let miniScoreLanesBtn: HTMLButtonElement | null = null;
  let miniScoreSwitchBtn: HTMLButtonElement | null = null;
  let miniScoreCollapseBtn: HTMLButtonElement | null = null;
  let taskSheetEl: HTMLElement | null = null;
  let taskSheetListEl: HTMLElement | null = null;
  let panelEl: HTMLElement | null = null;
  let scrubberBarEl: HTMLElement | null = null;
  let scrubPrevBtn: HTMLButtonElement | null = null;
  let scrubNextBtn: HTMLButtonElement | null = null;
  let scrubLiveBtn: HTMLButtonElement | null = null;
  let scrubInfoEl: HTMLElement | null = null;
  let scrubReadoutEl: HTMLElement | null = null;
  let predictBoxEl: HTMLElement | null = null;
  let predictPromptEl: HTMLElement | null = null;
  let predictTrueBtn: HTMLButtonElement | null = null;
  let predictFalseBtn: HTMLButtonElement | null = null;
  let predictFeedbackEl: HTMLElement | null = null;
  let whatIfBoxEl: HTMLElement | null = null;
  let whatIfQuickRowEl: HTMLElement | null = null;
  let whatIfInputEl: HTMLInputElement | null = null;
  let whatIfResultEl: HTMLElement | null = null;
  let whatIfActualEl: HTMLElement | null = null;
  let whatIfSimEl: HTMLElement | null = null;
  let whatIfExtNoteEl: HTMLElement | null = null;
  let varDetailsEl: HTMLDetailsElement | null = null;
  let varSummaryEl: HTMLElement | null = null;
  let varBodyEl: HTMLElement | null = null;
  let mounted = false;
  let cachedTargets: MountTargets | null = null;
  let hasActiveHighlight = false;
  let miniVersion = 0;
  let scrubVersion = 0;
  let predictVersion = 0;
  let varVersion = 0;
  let renderedSplitVisible = false;
  let renderedSplitMode = false;
  let renderedStripShown = false;
  let renderedStripText = '';
  let renderedPanelVisible = false;
  let renderedMiniShown = false;
  let renderedMiniVersion = -1;
  let renderedMiniCollapsed = false;
  let renderedSheetOpen = false;
  let renderedPinnedId: string | null = null;
  let renderedScrubVersion = -1;
  let renderedPredictVersion = -1;
  let renderedPredictPaused = false;
  let renderedWhatIfShown = false;
  let renderedWhatIfBranch: BranchContextRecord | null = null;
  let renderedWhatIfResult: FlowCounterfactualResult | null = null;
  let renderedVarShown = false;
  let renderedVarVersion = -1;
  let renderedVarTableVersion = -1;

  const isRunActiveState = (state: string): boolean => state === 'PREPARING' || state === 'RUNNING' || state === 'PAUSED';

  const makeEl = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string, id?: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const makeBtn = (cls: string, text: string, onClick: () => void, id?: string): HTMLButtonElement => {
    const btn = makeEl('button', cls, text, id);
    btn.type = 'button';
    btn.addEventListener('click', onClick);
    return btn;
  };

  const currentRunNow = (): number => {
    const rt = host.getRuntime();
    if (!rt) return 0;
    const delta = rt.now() - rt.startTime;
    return Number.isFinite(delta) && delta >= 0 ? delta : 0;
  };

  const resolveLoc = (task: Task, node: Statement): FlowRuntimeLocation => activeHost.getLocation(task, node) ?? {
    key: taskSourceKey(task),
    line: node.sourceSpan?.startLine ?? 1,
    targetId: task.targetId || null,
    ownerName: ownerDisplayName(host.getProject(), task),
    statementText: node.kind,
  };

  const ensureLane = (task: Task): TaskLaneRecord => {
    let lane = taskLanes.get(task.taskId);
    if (lane) return lane;
    const baseKey = task.scriptId || `${task.targetId}:${task.eventType}`;
    const cloneIndex = (baseCloneCounts.get(baseKey) || 0) + 1;
    baseCloneCounts.set(baseKey, cloneIndex);
    lane = {
      taskId: task.taskId, runtimeId: task.runtimeId, targetId: task.targetId, baseKey,
      ownerName: ownerDisplayName(host.getProject(), task), cloneIndex,
      state: 'active', lastAtMs: currentRunNow(), waitingMessage: '',
      samples: new Uint8Array(LANE_SAMPLES), sampleHead: 0,
    };
    taskLanes.set(task.taskId, lane);
    laneOrder.push(task.taskId);
    if (!pinnedTaskId) pinnedTaskId = task.taskId;
    miniVersion++;
    return lane;
  };

  const pushLaneSample = (lane: TaskLaneRecord, code: number) => {
    lane.samples[lane.sampleHead] = code;
    lane.sampleHead = (lane.sampleHead + 1) % LANE_SAMPLES;
    lane.lastAtMs = currentRunNow();
    miniVersion++;
  };

  const activePinnedId = (): string | null => {
    if (userPinnedTaskId && taskLanes.has(userPinnedTaskId)) return userPinnedTaskId;
    if (pinnedTaskId) {
      const current = taskLanes.get(pinnedTaskId);
      if (current && current.state !== 'done') return pinnedTaskId;
      if (current) {
        for (const id of laneOrder) {
          const cand = taskLanes.get(id);
          if (cand && cand.baseKey === current.baseKey && cand.state !== 'done') {
            pinnedTaskId = cand.taskId;
            return pinnedTaskId;
          }
        }
        return pinnedTaskId;
      }
    }
    for (const id of laneOrder) {
      const cand = taskLanes.get(id);
      if (cand && cand.state !== 'done') { pinnedTaskId = cand.taskId; return pinnedTaskId; }
    }
    return laneOrder[0] ?? null;
  };

  const isTrackedTask = (task: Task): boolean => activePinnedId() === task.taskId;

  const pushSnapshot = (snap: FlowTraceSnapshot) => {
    snapRing[snapHead] = snap;
    snapHead = (snapHead + 1) % SNAP_LIMIT;
    if (snapCount < SNAP_LIMIT) snapCount++;
    scrubVersion++;
  };

  const snapshotAt = (index: number): FlowTraceSnapshot | null => {
    if (index < 0 || index >= snapCount) return null;
    const oldest = snapCount < SNAP_LIMIT ? 0 : snapHead;
    return snapRing[(oldest + index) % SNAP_LIMIT] ?? null;
  };

  const readAllSnapshots = (): FlowTraceSnapshot[] => {
    const out: FlowTraceSnapshot[] = [];
    for (let i = 0; i < snapCount; i++) { const item = snapshotAt(i); if (item) out.push(item); }
    return out;
  };

  const unwrapPrng = () => {
    if (!wrappedPrng) return;
    wrappedPrng.target.nextFloat = wrappedPrng.orig;
    wrappedPrng = null;
  };

  const wrapLivePrng = () => {
    unwrapPrng();
    const prng = host.getRuntime()?.prng;
    if (!prng) return;
    const orig = prng.nextFloat.bind(prng);
    wrappedPrng = { target: prng, orig };
    prng.nextFloat = () => {
      const val = orig();
      if (randomLog.length < RANDOM_LOG_LIMIT) randomLog.push(val);
      return val;
    };
  };

  const cancelPendingFlush = () => {
    if (throttleTimer !== null) { clearTimeout(throttleTimer); throttleTimer = null; }
    if (rafId !== null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(rafId); rafId = null; }
  };

  const markDirty = (immediate = false) => {
    dirty = true;
    if (!hasDom) return;
    const state = host.getAppState();
    if (!mounted && !isRunActiveState(state)) { dirty = false; return; }
    if (immediate || state === 'PAUSED') { flushDom(); return; }
    if (rafId !== null || throttleTimer !== null) return;
    const wait = FLUSH_INTERVAL_MS - (Date.now() - lastFlushMs);
    if (wait > 0 && state === 'RUNNING') {
      throttleTimer = setTimeout(() => { throttleTimer = null; if (dirty) markDirty(false); }, wait);
      return;
    }
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => { rafId = null; if (dirty) flushDom(); });
    } else flushDom();
  };

  const resolveMountTargets = (): MountTargets => {
    if (cachedTargets) return cachedTargets;
    const monitorWindow = activeHost.mounts.monitorWindow ?? (hasDom ? document.querySelector('.monitor-window') : null);
    const runStrip = activeHost.mounts.runStrip ?? (hasDom ? document.getElementById('runStrip') : null);
    const debugbar = activeHost.mounts.debugbar ?? (hasDom ? document.querySelector('.debugbar') : null);
    const codewin = activeHost.mounts.codewin ?? (hasDom ? document.querySelector('.codewin') : null);
    const resolved: MountTargets = {
      monitorWindow, runStrip, debugbar, codewin,
      blockEditor: codewin ? codewin.querySelector('#blockEditor') : null,
      editorShell: codewin ? codewin.querySelector('.editor-shell') : null,
      runtimeMonitor: monitorWindow ? monitorWindow.querySelector('#runtimeMonitor') : null,
      outputDisclosure: monitorWindow ? monitorWindow.querySelector('.output-disclosure') : null,
    };
    if (monitorWindow || runStrip || debugbar) cachedTargets = resolved;
    return resolved;
  };

  const placeMiniScoreHost = () => {
    if (!miniScoreEl || !hasDom) return;
    const targets = resolveMountTargets();
    const wantCodewin = (splitMode || host.getUiLevel() === 'entry' || inspectorOpen) && targets.codewin;
    if (wantCodewin && targets.codewin) {
      if (miniScoreEl.parentElement !== targets.codewin) {
        const anchor = targets.blockEditor?.parentElement === targets.codewin
          ? targets.blockEditor
          : targets.editorShell?.parentElement === targets.codewin ? targets.editorShell : null;
        targets.codewin.insertBefore(miniScoreEl, anchor);
      }
      return;
    }
    if (targets.monitorWindow && miniScoreEl.parentElement !== targets.monitorWindow) {
      const anchor = targets.runtimeMonitor?.parentElement === targets.monitorWindow ? targets.runtimeMonitor : null;
      targets.monitorWindow.insertBefore(miniScoreEl, anchor);
    }
  };

  const buildWhatIfCandidates = (): WhatIfCandidate[] => {
    if (!lastBranch) return [];
    const hints = collectConditionHints(lastBranch.node.condition);
    const out: WhatIfCandidate[] = [];
    const pushUnique = (label: string, override: FlowCounterfactualOverride) => {
      if (out.length >= 3 || out.some((x) => x.override.kind === override.kind && x.override.value === override.value)) return;
      out.push({ label, override });
    };
    const actualVal = lastBranch.actualValueLabel;
    if (hints.usesAnswer || askCount > 0) {
      const askIndex = Math.max(0, askCount - 1);
      for (const s of hints.stringLiterals) if (s !== actualVal) pushUnique(`答え「${shortText(s, 10)}」`, { kind: 'ask', askIndex, value: s, label: `答え=${s}` });
      if (hints.numberLiterals.length) {
        const k = hints.numberLiterals[0];
        for (const c of [k, k - 1, k + 1]) if (String(c) !== actualVal) pushUnique(`答え ${c}`, { kind: 'ask', askIndex, value: String(c), label: `答え=${c}` });
      }
      if (out.length < 2) {
        const fb = actualVal === 'いいえ' ? 'はい' : 'いいえ';
        pushUnique(`答え「${fb}」`, { kind: 'ask', askIndex, value: fb, label: `答え=${fb}` });
      }
    } else if (hints.varName) {
      const vName = hints.varName;
      const addVar = (valText: string, labelText: string) => {
        if (valText !== actualVal) {
          pushUnique(labelText, { kind: 'var', varName: vName, targetId: lastBranch!.varOwnerId ?? lastBranch!.targetId, value: valText, label: `${vName}=${valText}` });
        }
      };
      if (hints.numberLiterals.length) {
        const k = hints.numberLiterals[0];
        for (const c of [k - 1, k, k + 1]) addVar(String(c), `${vName}=${c}`);
      } else if (hints.stringLiterals.length) {
        const s = hints.stringLiterals[0];
        addVar(s, `${vName}=「${shortText(s, 10)}」`);
        addVar('ちがう', `${vName}=「ちがう」`);
      } else {
        for (const t of ['0', '1']) addVar(t, `${vName}=${t}`);
      }
    } else if (randomLog.length > 0) {
      const randomIndex = randomLog.length - 1;
      pushUnique('さいころ 小', { kind: 'random', randomIndex, value: '0', label: '乱数=小' });
      pushUnique('さいころ 大', { kind: 'random', randomIndex, value: '0.99', label: '乱数=大' });
    }
    return out;
  };

  const defaultFreeOverride = (rawValue: string): FlowCounterfactualOverride => {
    if (lastBranch) {
      const hints = collectConditionHints(lastBranch.node.condition);
      if (hints.usesAnswer || askCount > 0) return { kind: 'ask', askIndex: Math.max(0, askCount - 1), value: rawValue, label: `答え=${rawValue}` };
      if (hints.varName) return { kind: 'var', varName: hints.varName, targetId: lastBranch.varOwnerId ?? lastBranch.targetId, value: rawValue, label: `${hints.varName}=${rawValue}` };
    }
    if (randomLog.length > 0) return { kind: 'random', randomIndex: randomLog.length - 1, value: rawValue, label: `乱数=${rawValue}` };
    return { kind: 'ask', askIndex: 0, value: rawValue, label: `答え=${rawValue}` };
  };

  const runCounterfactual = (override: FlowCounterfactualOverride): FlowCounterfactualResult => {
    const targetKey = lastBranch?.key || '';
    const targetLine = lastBranch?.line || 1;
    const targetId = lastBranch?.targetId || null;
    if (!lastBranch) {
      const empty: FlowCounterfactualResult = {
        ok: false, reason: 'まだ 動いて いないよ', actualLine: '今回 → まだ 動いて いないよ',
        simulatedLine: 'もしも → うまく ためせ ないよ', steps: 0, elapsedMs: 0, virtualMs: 0,
        stoppedByConfluence: false, hasExtensions: false, targetKey, targetLine, targetId,
        overrideLabel: override.label || override.value,
      };
      lastWhatIfResult = empty;
      markDirty(true);
      return empty;
    }
    const bundle = activeHost.createSandboxRuntime(activeHost.getProject(), {}, liveRunSeed);
    const result = runVirtualClockCounterfactual(bundle, {
      override, inputLog, randomLog, targetKey, targetLine, targetId,
      targetOccurrence: lastBranch.occurrence, actualOutcome: lastBranch.outcome,
      actualValueLabel: lastBranch.actualValueLabel, actualEffect: lastBranch.effectText,
      maxSteps: DEFAULT_MAX_TRIAL_STEPS, maxWallMs: DEFAULT_MAX_TRIAL_WALL_MS,
    });
    lastWhatIfResult = result;
    markDirty(true);
    return result;
  };

  const applyScrubIndex = (nextIndex: number | null) => {
    if (nextIndex === null || snapCount === 0) {
      if (scrubIndex !== null) { scrubIndex = null; scrubVersion++; }
      if (hasActiveHighlight) {
        hasActiveHighlight = false;
        activeHost.onHighlightTrace(null);
      }
      markDirty(true);
      return;
    }
    scrubIndex = Math.max(0, Math.min(snapCount - 1, nextIndex));
    scrubVersion++;
    const snap = snapshotAt(scrubIndex);
    if (snap) {
      hasActiveHighlight = true;
      activeHost.onHighlightTrace({
        key: snap.key, line: snap.line, targetId: taskLanes.get(snap.taskId)?.targetId ?? null,
        summary: snap.summary, readOnly: true,
      });
    }
    markDirty(true);
  };

  const resetBlockWorkspaceScrollLeft = () => {
    if (!hasDom || !splitMode) return;
    const ws = document.querySelector('#blockEditor .blockui-workspace');
    if (ws) ws.scrollLeft = 0;
  };

  const setSplitMode = (active: boolean) => {
    const allowed = isRunActiveState(activeHost.getAppState()) && activeHost.getUiLevel() !== 'entry' && !inspectorOpen;
    const next = active && allowed;
    if (splitMode === next) {
      if (hasDom && splitMode) document.body.classList.toggle('flow-split-run', true);
      return;
    }
    splitMode = next;
    if (hasDom) document.body.classList.toggle('flow-split-run', splitMode);
    if (splitScrollRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(splitScrollRaf);
      splitScrollRaf = null;
    }
    placeMiniScoreHost();
    activeHost.onSplitModeChange(splitMode);
    if (splitMode) {
      resetBlockWorkspaceScrollLeft();
      if (typeof requestAnimationFrame === 'function') {
        splitScrollRaf = requestAnimationFrame(() => {
          splitScrollRaf = null;
          resetBlockWorkspaceScrollLeft();
        });
      }
    }
    markDirty(true);
  };

  const ensureDom = () => {
    if (!hasDom || mounted) return;
    const targets = resolveMountTargets();
    if (!targets.monitorWindow && !targets.runStrip && !targets.debugbar) return;
    mounted = true;

    if (targets.runStrip) {
      stripSnapEl = makeEl('span', 'flow-strip-snap', '', 'flowStripSnap');
      stripSnapEl.hidden = true;
      targets.runStrip.appendChild(stripSnapEl);
    }
    if (targets.debugbar) {
      splitToggleBtn = makeBtn('flow-split-toggle', '本文と ならべて 見る', () => setSplitMode(!splitMode), 'flowSplitToggle');
      splitToggleBtn.hidden = true;
      splitToggleBtn.setAttribute('aria-pressed', 'false');
      targets.debugbar.appendChild(splitToggleBtn);
    }

    miniScoreEl = makeEl('section', 'flow-mini-score', undefined, 'flowMiniScore');
    miniScoreEl.setAttribute('aria-label', '並行の 動き');
    miniScoreEl.hidden = true;
    const toggleSheet = () => { sheetOpen = !sheetOpen; markDirty(true); };
    miniScoreLanesBtn = makeBtn('flow-mini-lanes', '', toggleSheet, 'flowMiniScoreLanes');
    miniScoreLanesBtn.setAttribute('aria-expanded', 'false');
    const miniControls = makeEl('div', 'flow-mini-controls');
    miniScoreSwitchBtn = makeBtn('flow-mini-switch', 'きりかえ', toggleSheet, 'flowTaskSwitchBtn');
    miniScoreSwitchBtn.setAttribute('aria-expanded', 'false');
    miniScoreCollapseBtn = makeBtn('flow-mini-collapse', 'たたむ', () => {
      userToggledCollapse = true;
      miniScoreCollapsed = !miniScoreCollapsed;
      if (miniScoreCollapsed) sheetOpen = false;
      markDirty(true);
    }, 'flowMiniCollapseBtn');
    miniControls.append(miniScoreSwitchBtn, miniScoreCollapseBtn);

    taskSheetEl = makeEl('div', 'flow-task-sheet', undefined, 'flowTaskSheet');
    taskSheetEl.hidden = true;
    const sheetHead = makeEl('div', 'flow-sheet-head');
    sheetHead.append(makeEl('strong', undefined, 'どの 動きを 見る？'), makeBtn('flow-sheet-close', 'とじる', () => { sheetOpen = false; markDirty(true); }));
    taskSheetListEl = makeEl('div', 'flow-sheet-list');
    taskSheetEl.append(sheetHead, taskSheetListEl);
    miniScoreEl.append(miniScoreLanesBtn, miniControls, taskSheetEl);

    panelEl = makeEl('div', 'flow-runtime-panel', undefined, 'flowRuntimePanel');
    panelEl.hidden = true;

    scrubberBarEl = makeEl('div', 'flow-scrubber', undefined, 'flowScrubber');
    scrubberBarEl.hidden = true;
    const scrubBtns = makeEl('div', 'flow-scrubber-buttons');
    scrubPrevBtn = makeBtn('', '◀ 1つ まえを 見る', () => {
      if (snapCount > 0) applyScrubIndex(scrubIndex === null ? snapCount - 1 : scrubIndex - 1);
    }, 'flowScrubPrev');
    scrubNextBtn = makeBtn('', '1つ つぎを 見る ▶', () => {
      if (scrubIndex !== null) applyScrubIndex(scrubIndex >= snapCount - 1 ? null : scrubIndex + 1);
    }, 'flowScrubNext');
    scrubNextBtn.hidden = true;
    scrubLiveBtn = makeBtn('flow-scrub-live', 'いまの ところへ もどる ▶', () => applyScrubIndex(null), 'flowScrubLive');
    scrubLiveBtn.hidden = true;
    scrubBtns.append(scrubPrevBtn, scrubNextBtn, scrubLiveBtn);
    scrubInfoEl = makeEl('div', 'flow-scrub-info');
    scrubReadoutEl = makeEl('div', 'flow-scrub-readout');
    scrubReadoutEl.hidden = true;
    scrubberBarEl.append(scrubBtns, scrubInfoEl, scrubReadoutEl);

    predictBoxEl = makeEl('div', 'flow-predict-box', undefined, 'flowPredictBox');
    predictBoxEl.hidden = true;
    const predictChoices = makeEl('div', 'flow-predict-choices');
    const setGuess = (guess: boolean) => {
      if (!pendingIfNode) return;
      activePrediction = { ...pendingIfNode, guess, resultText: '' };
      predictVersion++;
      markDirty(true);
    };
    predictTrueBtn = makeBtn('', 'あてはまる', () => setGuess(true));
    predictFalseBtn = makeBtn('', 'そうでない', () => setGuess(false));
    predictChoices.append(predictTrueBtn, predictFalseBtn);
    predictPromptEl = makeEl('div', 'flow-predict-prompt', '🎯 つぎの 分かれ道：どっちに なる？');
    predictFeedbackEl = makeEl('div', 'flow-predict-feedback');
    predictFeedbackEl.setAttribute('aria-live', 'polite');
    predictBoxEl.append(predictPromptEl, predictChoices, predictFeedbackEl);

    whatIfBoxEl = makeEl('section', 'flow-whatif-box', undefined, 'flowWhatIfBox');
    whatIfBoxEl.setAttribute('aria-label', 'ほかの 値で 1回 ためす');
    whatIfBoxEl.hidden = true;
    whatIfQuickRowEl = makeEl('div', 'flow-whatif-quick');
    const whatIfForm = makeEl('div', 'flow-whatif-form');
    whatIfInputEl = makeEl('input', 'flow-whatif-input', undefined, 'flowWhatIfInput');
    whatIfInputEl.type = 'text';
    whatIfInputEl.placeholder = 'ためす 値を 入力';
    whatIfInputEl.setAttribute('aria-label', 'ためす 値を 入力');
    const whatIfRunBtn = makeBtn('flow-whatif-run', '1回 ためす ▶', () => {
      if (whatIfInputEl) runCounterfactual(defaultFreeOverride(whatIfInputEl.value));
    }, 'flowWhatIfRunBtn');
    whatIfForm.append(whatIfInputEl, whatIfRunBtn);
    whatIfResultEl = makeEl('div', 'flow-whatif-result');
    whatIfResultEl.hidden = true;
    whatIfActualEl = makeEl('div', 'flow-whatif-line flow-whatif-actual');
    whatIfSimEl = makeEl('div', 'flow-whatif-line flow-whatif-sim');
    whatIfExtNoteEl = makeEl('p', 'flow-whatif-ext-note', '※ 拡張を 使う 作品は、動きが ちがう ことが あるよ');
    whatIfExtNoteEl.hidden = true;
    const whatIfJumpBtn = makeBtn('flow-whatif-jump', '▶ この 条件を 直す ばしょへ いく', () => {
      if (lastWhatIfResult) activeHost.onJumpToEdit({ key: lastWhatIfResult.targetKey, line: lastWhatIfResult.targetLine, targetId: lastWhatIfResult.targetId });
    }, 'flowWhatIfJumpBtn');
    whatIfResultEl.append(whatIfActualEl, whatIfSimEl, whatIfExtNoteEl, whatIfJumpBtn);
    whatIfBoxEl.append(makeEl('div', 'flow-whatif-title', 'ほかの 値で 1回 ためす ▶'), whatIfQuickRowEl, whatIfForm, whatIfResultEl);

    varDetailsEl = makeEl('details', 'flow-var-table-wrap', undefined, 'flowVarTableWrap');
    varDetailsEl.hidden = true;
    varSummaryEl = makeEl('summary', 'flow-var-summary', '📊 変わり方ひょう');
    varBodyEl = makeEl('div', 'flow-var-body');
    varDetailsEl.append(varSummaryEl, varBodyEl);
    varDetailsEl.addEventListener('toggle', () => { if (varDetailsEl?.open) renderVarTable(); });

    panelEl.append(scrubberBarEl, predictBoxEl, whatIfBoxEl, varDetailsEl);
    if (targets.monitorWindow) {
      const anchor = targets.outputDisclosure?.parentElement === targets.monitorWindow ? targets.outputDisclosure : null;
      targets.monitorWindow.insertBefore(panelEl, anchor);
    }
    placeMiniScoreHost();
  };

  const renderLaneRibbon = (lane: TaskLaneRecord): HTMLElement => {
    const row = makeEl('div', 'flow-lane-row');
    const pinPrefix = lane.taskId === activePinnedId() ? '追跡中：' : '';
    const cloneSuffix = (baseCloneCounts.get(lane.baseKey) || 0) > 1 ? ` #${lane.cloneIndex}` : '';
    const track = makeEl('span', 'flow-lane-track');
    for (let i = 0; i < LANE_SAMPLES; i++) {
      const code = lane.samples[(lane.sampleHead + i) % LANE_SAMPLES];
      track.appendChild(makeEl('span', code === 2 ? 'flow-seg flow-seg-wait' : code === 1 ? 'flow-seg flow-seg-active' : 'flow-seg flow-seg-idle'));
    }
    row.append(makeEl('span', 'flow-lane-label', `${pinPrefix}${lane.ownerName}${cloneSuffix}`), track);
    return row;
  };

  const renderHorizonBand = (otherLanes: TaskLaneRecord[]): HTMLElement => {
    const row = makeEl('div', 'flow-lane-row flow-horizon-row');
    const track = makeEl('span', 'flow-lane-track flow-horizon-track');
    const total = Math.max(1, otherLanes.length);
    for (let i = 0; i < LANE_SAMPLES; i++) {
      let activeCount = 0;
      let waitCount = 0;
      for (const lane of otherLanes) {
        const code = lane.samples[(lane.sampleHead + i) % LANE_SAMPLES];
        if (code === 1) activeCount++;
        else if (code === 2) waitCount++;
      }
      const density = (activeCount + waitCount * 0.5) / total;
      track.appendChild(makeEl('span', density > 0.55 ? 'flow-seg flow-horizon-b2' : density > 0 ? 'flow-seg flow-horizon-b1' : 'flow-seg flow-seg-idle'));
    }
    row.append(makeEl('span', 'flow-lane-label', `ほか ${otherLanes.length} けん`), track);
    return row;
  };

  const renderMiniScore = (runActive: boolean) => {
    if (!miniScoreEl || !miniScoreLanesBtn || !miniScoreSwitchBtn || !miniScoreCollapseBtn || !taskSheetEl || !taskSheetListEl) return;
    const showScore = runActive && (sawBroadcast || laneOrder.length >= 2);
    if (showScore !== renderedMiniShown) {
      renderedMiniShown = showScore;
      miniScoreEl.hidden = !showScore;
    }
    if (!showScore) {
      renderedMiniVersion = -1;
      if (sheetOpen || renderedSheetOpen) {
        sheetOpen = false;
        renderedSheetOpen = false;
        taskSheetEl.hidden = true;
      }
      return;
    }

    placeMiniScoreHost();
    const pinnedId = activePinnedId();
    if (
      miniVersion === renderedMiniVersion &&
      miniScoreCollapsed === renderedMiniCollapsed &&
      sheetOpen === renderedSheetOpen &&
      pinnedId === renderedPinnedId
    ) return;
    renderedMiniVersion = miniVersion;
    renderedMiniCollapsed = miniScoreCollapsed;
    renderedSheetOpen = sheetOpen;
    renderedPinnedId = pinnedId;

    const allLanes: TaskLaneRecord[] = [];
    for (const id of laneOrder) {
      const rec = taskLanes.get(id);
      if (rec) allLanes.push(rec);
    }
    miniScoreEl.dataset.collapsed = String(miniScoreCollapsed);
    miniScoreCollapseBtn.textContent = miniScoreCollapsed ? '並行を 開く' : 'たたむ';
    miniScoreLanesBtn.setAttribute('aria-expanded', String(sheetOpen));
    miniScoreSwitchBtn.setAttribute('aria-expanded', String(sheetOpen));

    miniScoreLanesBtn.textContent = '';
    const pinnedLane = (pinnedId ? taskLanes.get(pinnedId) : null) ?? allLanes[0];
    if (miniScoreCollapsed) {
      const suffix = pinnedLane && (baseCloneCounts.get(pinnedLane.baseKey) || 0) > 1 ? ` #${pinnedLane.cloneIndex}` : '';
      miniScoreLanesBtn.appendChild(makeEl('span', 'flow-mini-compact-label', `追跡中：${pinnedLane?.ownerName || '動き'}${suffix}（ぜんぶで ${allLanes.length} けん）`));
    } else if (allLanes.length <= 3) {
      for (const lane of allLanes) miniScoreLanesBtn.appendChild(renderLaneRibbon(lane));
    } else if (pinnedLane) {
      miniScoreLanesBtn.append(renderLaneRibbon(pinnedLane), renderHorizonBand(allLanes.filter((l) => l.taskId !== pinnedLane.taskId)));
    }

    if (sawBroadcast && !miniScoreCollapsed) {
      const bridgeText = activeBroadcastWaiting
        ? `合図「${shortText(activeBroadcastMessage, 12)}」を まつ`
        : `合図「${shortText(activeBroadcastMessage, 12)}」`;
      miniScoreLanesBtn.appendChild(makeEl('div', activeBroadcastWaiting ? 'flow-broadcast-bridge flow-broadcast-wait' : 'flow-broadcast-bridge', bridgeText));
    }

    taskSheetEl.hidden = !sheetOpen;
    if (sheetOpen) {
      taskSheetListEl.textContent = '';
      const capped = allLanes.slice(0, 40);
      for (const lane of capped) {
        const suffix = (baseCloneCounts.get(lane.baseKey) || 0) > 1 ? ` #${lane.cloneIndex}` : '';
        const stateText = lane.state === 'waiting' ? 'まって いる' : lane.state === 'done' ? 'おわった' : '動いて いる';
        const rowBtn = makeBtn(lane.taskId === pinnedId ? 'flow-sheet-row flow-sheet-row-active' : 'flow-sheet-row', '', () => {
          userPinnedTaskId = lane.taskId;
          sheetOpen = false;
          markDirty(true);
        });
        rowBtn.append(makeEl('span', 'flow-sheet-name', `${lane.ownerName}${suffix}`), makeEl('span', 'flow-sheet-state', stateText));
        taskSheetListEl.appendChild(rowBtn);
      }
      if (allLanes.length > capped.length) {
        taskSheetListEl.appendChild(makeEl('div', 'flow-sheet-more', `ほか ${allLanes.length - capped.length} けん`));
      }
    }
  };

  const renderScrubber = () => {
    if (!scrubberBarEl || !scrubPrevBtn || !scrubNextBtn || !scrubLiveBtn || !scrubInfoEl || !scrubReadoutEl) return;
    if (scrubVersion === renderedScrubVersion) return;
    renderedScrubVersion = scrubVersion;
    scrubberBarEl.hidden = snapCount === 0;
    if (snapCount === 0) return;
    const isScrub = scrubIndex !== null;
    scrubPrevBtn.disabled = isScrub ? scrubIndex === 0 : false;
    scrubNextBtn.hidden = !isScrub;
    scrubLiveBtn.hidden = !isScrub;
    if (isScrub) {
      const snap = snapshotAt(scrubIndex!);
      scrubInfoEl.textContent = `きろく ${scrubIndex! + 1} / ${snapCount}（見る だけ）`;
      scrubReadoutEl.hidden = false;
      scrubReadoutEl.textContent = '';
      if (snap) {
        scrubReadoutEl.appendChild(makeEl('div', 'flow-scrub-line', `${snap.ownerName} ${snap.line}行目：${snap.summary}`));
        if (snap.vars.length) {
          scrubReadoutEl.appendChild(makeEl('div', 'flow-scrub-vars', snap.vars.slice(0, 6).map((v) => `${v.name}=${v.value}`).join(' ／ ')));
        }
      }
    } else {
      scrubInfoEl.textContent = `きろく ${snapCount} て`;
      scrubReadoutEl.hidden = true;
    }
  };

  const renderPrediction = (isPaused: boolean) => {
    if (!predictBoxEl || !predictPromptEl || !predictTrueBtn || !predictFalseBtn || !predictFeedbackEl) return;
    if (predictVersion === renderedPredictVersion && isPaused === renderedPredictPaused) return;
    renderedPredictVersion = predictVersion;
    renderedPredictPaused = isPaused;
    const showBox = isPaused && (pendingIfNode !== null || Boolean(activePrediction?.resultText));
    predictBoxEl.hidden = !showBox;
    if (!showBox) return;
    const guessed = activePrediction && pendingIfNode && activePrediction.line === pendingIfNode.line ? activePrediction.guess : null;
    predictPromptEl.hidden = pendingIfNode === null;
    predictTrueBtn.setAttribute('aria-pressed', String(guessed === true));
    predictFalseBtn.setAttribute('aria-pressed', String(guessed === false));
    predictTrueBtn.hidden = pendingIfNode === null;
    predictFalseBtn.hidden = pendingIfNode === null;
    predictFeedbackEl.textContent = activePrediction?.resultText || '';
  };

  const renderWhatIf = (isPaused: boolean, isFinished: boolean) => {
    if (!whatIfBoxEl || !whatIfQuickRowEl || !whatIfResultEl || !whatIfActualEl || !whatIfSimEl || !whatIfExtNoteEl) return;
    const showWhatIf = (isPaused || isFinished) && lastBranch !== null;
    if (showWhatIf !== renderedWhatIfShown) {
      renderedWhatIfShown = showWhatIf;
      whatIfBoxEl.hidden = !showWhatIf;
    }
    if (!showWhatIf) return;
    if (renderedWhatIfBranch !== lastBranch) {
      renderedWhatIfBranch = lastBranch;
      whatIfQuickRowEl.textContent = '';
      for (const cand of buildWhatIfCandidates()) {
        whatIfQuickRowEl.appendChild(makeBtn('flow-whatif-pill', cand.label, () => runCounterfactual(cand.override)));
      }
    }
    if (renderedWhatIfResult !== lastWhatIfResult) {
      renderedWhatIfResult = lastWhatIfResult;
      whatIfResultEl.hidden = lastWhatIfResult === null;
      if (lastWhatIfResult) {
        whatIfActualEl.textContent = lastWhatIfResult.actualLine;
        whatIfSimEl.textContent = lastWhatIfResult.simulatedLine;
        whatIfExtNoteEl.hidden = !lastWhatIfResult.hasExtensions;
      }
    }
  };

  const renderVarTable = () => {
    if (!varDetailsEl || !varSummaryEl || !varBodyEl) return;
    const showVar = varChanges.length > 0;
    if (showVar !== renderedVarShown) {
      renderedVarShown = showVar;
      varDetailsEl.hidden = !showVar;
    }
    if (!showVar) return;
    if (varVersion !== renderedVarVersion) {
      renderedVarVersion = varVersion;
      varSummaryEl.textContent = `📊 変わり方ひょう（${varChanges.length} かい）`;
    }
    if (varDetailsEl.open === false || varVersion === renderedVarTableVersion) return;
    renderedVarTableVersion = varVersion;
    varBodyEl.textContent = '';
    const table = makeEl('table', 'flow-var-table');
    const thead = makeEl('thead');
    const hrow = makeEl('tr');
    for (const heading of ['てじゅん', '名前', 'まえ → あと']) hrow.appendChild(makeEl('th', undefined, heading));
    thead.appendChild(hrow);
    const tbody = makeEl('tbody');
    for (let i = varChanges.length - 1; i >= 0; i--) {
      const item = varChanges[i];
      const tr = makeEl('tr');
      tr.append(makeEl('td', undefined, String(item.step)), makeEl('td', undefined, item.varName), makeEl('td', undefined, `${item.beforeText} → ${item.afterText}`));
      tbody.appendChild(tr);
    }
    table.append(thead, tbody);
    varBodyEl.appendChild(table);
  };

  const flushDom = () => {
    cancelPendingFlush();
    dirty = false;
    lastFlushMs = Date.now();
    if (!hasDom) return;
    const state = host.getAppState();
    const runActive = isRunActiveState(state);
    if (!mounted) {
      if (!runActive) return;
      ensureDom();
      if (!mounted) return;
    }
    const isPaused = state === 'PAUSED';
    const isFinished = Boolean(activeHost.isRunFinished());
    const entry = host.getUiLevel() === 'entry';

    if ((!runActive || entry || inspectorOpen) && splitMode) {
      splitMode = false;
      document.body.classList.remove('flow-split-run');
    }
    if (splitToggleBtn) {
      const showSplit = runActive && !entry && !inspectorOpen;
      if (showSplit !== renderedSplitVisible) {
        renderedSplitVisible = showSplit;
        splitToggleBtn.hidden = !showSplit;
      }
      if (splitMode !== renderedSplitMode) {
        renderedSplitMode = splitMode;
        splitToggleBtn.setAttribute('aria-pressed', String(splitMode));
        splitToggleBtn.textContent = splitMode ? '画面を 大きく 見る' : '本文と ならべて 見る';
      }
    }
    if (stripSnapEl) {
      const showStrip = runActive && liveStripText !== '';
      if (showStrip !== renderedStripShown) {
        renderedStripShown = showStrip;
        stripSnapEl.hidden = !showStrip;
      }
      if (showStrip && liveStripText !== renderedStripText) {
        renderedStripText = liveStripText;
        stripSnapEl.textContent = liveStripText;
      }
    }

    renderMiniScore(runActive);
    if (panelEl) {
      const hasBody = runActive && (snapCount > 0 || (isPaused && pendingIfNode !== null) || ((isPaused || isFinished) && lastBranch !== null) || varChanges.length > 0);
      if (hasBody !== renderedPanelVisible) {
        renderedPanelVisible = hasBody;
        panelEl.hidden = !hasBody;
      }
      if (hasBody) {
        renderScrubber();
        renderPrediction(isPaused);
        renderWhatIf(isPaused, isFinished);
        renderVarTable();
      }
    }
  };

  const clearRunState = () => {
    cancelPendingFlush();
    if (splitScrollRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(splitScrollRaf);
      splitScrollRaf = null;
    }
    dirty = false;
    unwrapPrng();
    taskLanes.clear();
    baseCloneCounts.clear();
    branchOccurrences.clear();
    laneOrder.length = 0;
    pinnedTaskId = userPinnedTaskId = null;
    sawBroadcast = activeBroadcastWaiting = sheetOpen = false;
    activeBroadcastMessage = lastSpeechText = liveStripText = '';
    if (snapCount > 0) snapRing.fill(undefined);
    snapHead = snapCount = stepCounter = inputSeq = askCount = 0;
    scrubIndex = null;
    lastSnapCaptureMs = -Infinity;
    inputLog.length = randomLog.length = varChanges.length = 0;
    lastBranch = null;
    lastWhatIfResult = null;
    activePrediction = null;
    pendingIfNode = null;
    miniVersion++;
    scrubVersion++;
    predictVersion++;
    varVersion++;
    if (hasActiveHighlight) {
      hasActiveHighlight = false;
      activeHost.onHighlightTrace(null);
    }
  };

  const recordInput = (event: Omit<FlowInputEvent, 'seq'>) => {
    if (inputLog.length < INPUT_LOG_LIMIT) inputLog.push({ ...event, seq: ++inputSeq });
  };

  const refreshPendingPrediction = (hintTask?: Task) => {
    const prev = pendingIfNode;
    if (host.getAppState() !== 'PAUSED') {
      if (prev !== null) { pendingIfNode = null; predictVersion++; }
      return;
    }
    const sched = host.getScheduler();
    const pinned = activePinnedId();
    let tracked: Task | null = hintTask && isTrackedTask(hintTask) ? hintTask : null;
    if (!tracked && sched) {
      if (pinned) tracked = sched.tasks.get(pinned) ?? null;
      if (!tracked && sched.ready.length) tracked = sched.ready[0];
      if (!tracked) tracked = sched.tasks.values().next().value ?? null;
    }
    const nextNode = peekNextStatement(tracked);
    if (tracked && nextNode?.kind === 'IfStatement') {
      const loc = resolveLoc(tracked, nextNode);
      if (!prev || prev.taskId !== tracked.taskId || prev.key !== loc.key || prev.line !== loc.line) {
        pendingIfNode = { taskId: tracked.taskId, key: loc.key, line: loc.line };
        predictVersion++;
      }
    } else if (prev !== null) {
      pendingIfNode = null;
      predictVersion++;
    }
  };

  return {
    onRunStart(seed?: number) {
      clearRunState();
      liveRunSeed = (seed ?? host.getRuntime()?.runSeed ?? 1) >>> 0;
      const proj = host.getProject();
      const hasMeijin = (proj.scripts || []).some((s) => s.mode === 'meijin');
      if (!userToggledCollapse) miniScoreCollapsed = host.getUiLevel() === 'advanced' && (hasMeijin || (proj.scripts?.length || 0) >= 3);
      wrapLivePrng();
      markDirty(true);
    },
    onRunStop() {
      clearRunState();
      if (splitMode) {
        splitMode = false;
        if (hasDom) document.body.classList.remove('flow-split-run');
        activeHost.onSplitModeChange(false);
      }
      if (mounted) markDirty(true);
    },
    onRunStateChange() {
      const state = host.getAppState();
      if (!mounted && !isRunActiveState(state)) return;
      if (state === 'RUNNING') {
        if (pendingIfNode !== null || activePrediction !== null) {
          pendingIfNode = null;
          activePrediction = null;
          predictVersion++;
        }
        if (scrubIndex !== null) applyScrubIndex(null);
      } else if (state === 'PAUSED') {
        refreshPendingPrediction();
      }
      markDirty(state === 'PAUSED' || Boolean(activeHost.isRunFinished()));
    },
    onEditMutated() { clearRunState(); if (mounted) markDirty(true); },
    onUiLevelChange() {
      if (host.getUiLevel() === 'entry' && splitMode) setSplitMode(false);
      if (!mounted) return;
      placeMiniScoreHost();
      markDirty(true);
    },
    onInspectorChange(open: boolean) {
      inspectorOpen = open;
      if (open && splitMode) setSplitMode(false);
      if (!mounted) return;
      placeMiniScoreHost();
      markDirty(true);
    },
    onBeforeStatement(task: Task, _node: Statement) {
      const lane = ensureLane(task);
      lane.state = 'active';
      pushLaneSample(lane, 1);
      if (!isTrackedTask(task)) { markDirty(false); return; }
      if (activePrediction && activePrediction.guess === null && activePrediction.resultText !== '') {
        activePrediction = null;
        predictVersion++;
      }
    },
    onAfterStatement(task: Task, node: Statement) {
      const lane = ensureLane(task);
      if (task.state === 'BLOCKED') { lane.state = 'waiting'; pushLaneSample(lane, 2); }
      else if (task.state === 'DONE' || task.state === 'CANCELLED' || task.state === 'ERROR') {
        if (lane.state !== 'done') { lane.state = 'done'; miniVersion++; }
      } else if (lane.state !== 'active') {
        lane.state = 'active';
        miniVersion++;
      }
      if (lastBranch && lastBranch.inScope && lastBranch.taskId === task.taskId) {
        if (task.state === 'DONE' || task.state === 'CANCELLED' || task.state === 'ERROR' || (task.state !== 'BLOCKED' && task.execStack.length <= lastBranch.scopeDepth)) {
          lastBranch.inScope = false;
        }
      }
      if (!isTrackedTask(task)) { markDirty(false); return; }
      const now = Date.now();
      const paused = host.getAppState() === 'PAUSED';
      if (paused || now - lastSnapCaptureMs >= 16) {
        lastSnapCaptureMs = now;
        const loc = resolveLoc(task, node);
        pushSnapshot({
          step: ++stepCounter, atMs: currentRunNow(), taskId: task.taskId, runtimeId: task.runtimeId,
          ownerName: loc.ownerName, key: loc.key, line: loc.line, statementText: loc.statementText || node.kind,
          eventKind: 'step', summary: loc.statementText || `${loc.line}行目`,
          vars: captureVarsSnapshot(host.getRuntime(), task), lastSpeech: lastSpeechText,
        });
      }
      if (paused) refreshPendingPrediction(task);
      markDirty(paused);
    },
    onControlTrace(task: Task, node: Statement, event: ControlTraceEvent) {
      const lane = ensureLane(task);
      if (event.kind === 'broadcast') {
        sawBroadcast = true;
        activeBroadcastMessage = event.message || '';
        activeBroadcastWaiting = Boolean(event.waiting);
        lane.waitingMessage = activeBroadcastWaiting ? activeBroadcastMessage : '';
        lane.state = activeBroadcastWaiting ? 'waiting' : 'active';
        pushLaneSample(lane, activeBroadcastWaiting ? 2 : 1);
      } else {
        lane.state = 'active';
        pushLaneSample(lane, 1);
      }
      if (!isTrackedTask(task)) { markDirty(false); return; }

      const loc = resolveLoc(task, node);
      let summary = '';
      if (event.kind === 'branch') {
        const word = event.outcome ? 'あてはまる' : 'そうでない';
        summary = liveStripText = `もしも：${word}`;
        if (node.kind === 'IfStatement') {
          const occKey = `${loc.key}:${loc.line}`;
          const occ = (branchOccurrences.get(occKey) || 0) + 1;
          branchOccurrences.set(occKey, occ);
          const hints = collectConditionHints(node.condition);
          let actualVal = '';
          let varOwnerId: string | null = null;
          if (hints.usesAnswer) actualVal = formatScalarValue(task.lastAnswer);
          else if (hints.varName) {
            const rt = host.getRuntime();
            const namedComp = hints.actorName ? host.getProject().components.find((c) => c.name === hints.actorName) : null;
            if (namedComp) varOwnerId = namedComp.id;
            const ownerActor = namedComp ? rt?.actor(namedComp.id) : rt?.actor(task.subject?.runtimeId || task.runtimeId);
            actualVal = formatScalarValue(ownerActor?.vars.get(hints.varName) ?? rt?.projectVars.get(hints.varName));
          }
          const takenBody = event.outcome ? node.thenBody : node.elseBody;
          const hasBody = takenBody.some((s) => s.kind !== 'CommentLine');
          lastBranch = {
            taskId: task.taskId, targetId: task.targetId, varOwnerId, key: loc.key, line: loc.line, node,
            outcome: Boolean(event.outcome), evalShort: event.evalShort || '', occurrence: occ,
            actualValueLabel: actualVal, effectText: '', scopeDepth: task.execStack.length, inScope: hasBody,
          };
          lastWhatIfResult = null;
        }
        if (activePrediction && activePrediction.line === loc.line && activePrediction.guess !== null) {
          activePrediction.resultText = activePrediction.guess === Boolean(event.outcome) ? '🎯 あたり！' : `💡 ちがったよ（こたえ：${word}）`;
          activePrediction.guess = null;
          pendingIfNode = null;
          predictVersion++;
        }
      } else if (event.kind === 'loop') {
        const iter = event.iteration ?? 0;
        summary = liveStripText = event.total !== null && event.total !== undefined ? `${iter} / ${event.total} 回目` : `${iter} 回目`;
      } else if (event.kind === 'var') {
        const varName = event.varName || '';
        const beforeText = event.beforeText ?? '';
        const afterText = event.afterText ?? '';
        summary = liveStripText = `${varName}：${beforeText} → ${afterText}`;
        if (varChanges.length >= VAR_LOG_LIMIT) varChanges.shift();
        varChanges.push({ step: stepCounter + 1, varName, beforeText, afterText });
        varVersion++;
        if (lastBranch && lastBranch.inScope && !lastBranch.effectText) lastBranch.effectText = `${varName} → ${afterText}`;
      } else if (event.kind === 'broadcast') {
        const msg = shortText(event.message || '', 14);
        summary = liveStripText = event.waiting ? `合図「${msg}」を まつ` : `合図「${msg}」`;
        if (lastBranch && lastBranch.inScope && !lastBranch.effectText) lastBranch.effectText = `合図「${msg}」`;
      }

      pushSnapshot({
        step: ++stepCounter, atMs: currentRunNow(), taskId: task.taskId, runtimeId: task.runtimeId,
        ownerName: loc.ownerName, key: loc.key, line: loc.line, statementText: loc.statementText || node.kind,
        eventKind: event.kind, summary, evalShort: event.evalShort, outcome: event.outcome,
        iteration: event.iteration, total: event.total, varName: event.varName,
        beforeText: event.beforeText, afterText: event.afterText, message: event.message, waiting: event.waiting,
        vars: captureVarsSnapshot(host.getRuntime(), task), lastSpeech: lastSpeechText,
      });
      markDirty(host.getAppState() === 'PAUSED');
    },
    onSpeech(_runtimeId: string, text: string) {
      lastSpeechText = shortText(String(text), 24);
      if (lastBranch && lastBranch.inScope && !lastBranch.effectText) lastBranch.effectText = `「${lastSpeechText}」と 話す`;
    },
    onInputEvent: recordInput,
    recordAskInput(text: string) { recordInput({ kind: 'ask', atMs: currentRunNow(), askIndex: askCount++, text }); },
    recordClickInput(runtimeId: string) { recordInput({ kind: 'click', atMs: currentRunNow(), runtimeId }); },
    recordKeyInput(key: string) { recordInput({ kind: 'keyDown', atMs: currentRunNow(), key }); },
    isSplitMode: () => splitMode,
    setSplitMode,
    isScrubbing: () => scrubIndex !== null,
    getTrackedTaskId: () => activePinnedId(),
    getSnapshotCount: () => snapCount,
    getSnapshots: readAllSnapshots,
    getInputLog: () => [...inputLog],
    getRandomLog: () => [...randomLog],
    runCounterfactual,
    flushNow: flushDom,
    destroy() {
      cancelPendingFlush();
      if (splitScrollRaf !== null && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(splitScrollRaf); splitScrollRaf = null; }
      unwrapPrng();
      if (hasDom) {
        document.body.classList.remove('flow-split-run');
        stripSnapEl?.remove();
        splitToggleBtn?.remove();
        miniScoreEl?.remove();
        panelEl?.remove();
      }
      mounted = false;
      cachedTargets = null;
      hasActiveHighlight = false;
      renderedSplitVisible = renderedSplitMode = renderedStripShown = renderedPanelVisible = false;
      renderedMiniShown = renderedMiniCollapsed = renderedSheetOpen = renderedPredictPaused = renderedWhatIfShown = renderedVarShown = false;
      renderedStripText = '';
      renderedPinnedId = null;
      renderedWhatIfBranch = null;
      renderedWhatIfResult = null;
      renderedMiniVersion = renderedScrubVersion = renderedPredictVersion = renderedVarVersion = renderedVarTableVersion = -1;
    },
  };
}
