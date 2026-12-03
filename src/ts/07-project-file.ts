import { AkariError, AssetStore, EVENT_LABELS, EXTENSION_HOST, LANGUAGE_CONTRACT_ID, LIMITS, PROJECT_FORMAT_ID, bytesEqual, cloneDesignProject, decodeBase64, sha256 } from './02-language-contracts.ts';
import { madeWellFormed, wellFormedCopy, wellFormedText, withDefaultMascotAsset } from './03-default-assets-core.ts';
import { normalizedDesignDirection } from './03-default-assets.ts';
import { refuseDroppedExtensionInUse, unregisteredExtensions } from './07-semantic-analysis-core.ts';
import { audioContainerMeta, checkAudioContainerLimits, checkAudioLimits, compileProject, decodeAudioMeta, decodeImageBytes, inMemoryScripts, rebuildCanonicalWav, serializedRoot, sniffAudio, sniffImage, validateAssetReferences, validateEditorState, validateSerializedProjectStructure } from './07-semantic-analysis.ts';

import type { EditorState } from '../types/editor.d.ts';
import type { DataSet, Project, SavedAsset, SavedProject } from '../types/project.d.ts';
import type { LoadedAsset } from '../types/runtime.d.ts';
// ────────────────────────────────────────────────────────────────────────
// 07 — Saved project markdown serialization, parsing and asset verification
// ────────────────────────────────────────────────────────────────────────

function markdownText(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_{}\[\]()#+.!|~-])/g, '\\$1')
    .replace(/\r\n?|\n/g, '\\n');
}
function markdownFence(value: unknown, language = 'text'): string {
  const text = String(value).replace(/\r\n?/g, '\n'),
    runs = text.match(/`+/g) || [],
    fence = '`'.repeat(Math.max(3, ...runs.map((x) => x.length + 1)));
  return fence + language + '\n' + text + '\n' + fence + '\n';
}
function markdownBody(root: SavedProject): string {
  const out = [
    '# あかり ' + root.appVersion + ' の作品',
    '',
    `\u4f5c\u54c1\u540d\uff1a${markdownText(root.name)}`,
    '',
    '> \u3053\u306e\u672c\u6587\u306f\u95b2\u89a7\u7528\u3067\u3059\u3002\u7de8\u96c6\u306f\u3042\u304b\u308a\u306e\u753b\u9762\u5185\u3067\u884c\u3044\u307e\u3059\u3002\u672b\u5c3e\u306e\u5fa9\u5143\u30c7\u30fc\u30bf\u304c\u6b63\u672c\u3067\u3059\u3002\u672c\u6587\u3068\u6b63\u672c\u304c\u4e00\u81f4\u3057\u306a\u3044\u5834\u5408\u306fF512\u3067\u8aad\u8fbc\u307f\u3092\u4e2d\u6b62\u3057\u3001\u5909\u66f4\u3092\u9ed9\u3063\u3066\u6368\u3066\u307e\u305b\u3093\u3002',
    '',
    '## \u753b\u9762',
    `\u540d\u524d\uff1a${markdownText(root.stage.name)}\uff0f\u5e45\uff1a${root.stage.width}\uff0f\u9ad8\u3055\uff1a${root.stage.height}`,
    '',
  ];
  const data = (title: string, d: DataSet) => {
    out.push('### ' + markdownText(title));
    if (!d.variables.length && !d.lists.length) out.push('\u306a\u3057', '');
    for (const [kind, items] of [
      ['\u5909\u6570', d.variables] as const,
      ['\u30ea\u30b9\u30c8', d.lists] as const,
    ])
      for (const x of items) {
        out.push(
          `${kind}\uff1a${markdownText(x.name)}\uff08${x.id}\uff09`,
          markdownFence(JSON.stringify(x.initialValue, null, 2), 'json'),
        );
      }
  };
  out.push('## \u521d\u671f\u30c7\u30fc\u30bf');
  data('\u4f5c\u54c1', root.projectData);
  for (const c of root.components) data(c.name, c.localData);
  out.push('## \u90e8\u54c1');
  for (const c of root.components) {
    out.push('### ' + markdownText(c.name) + `\uff08${c.type} / ${c.id}\uff09`);
    const { localData, costumes, ...props } = c;
    out.push(markdownFence(JSON.stringify(props, null, 2), 'json'));
  }
  out.push('## \u3067\u304d\u3054\u3068\u306e\u30b3\u30fc\u30c9');
  for (const script of root.scripts) {
    if (script.mode === 'meijin') { out.push('### ' + markdownText('名人の本文'), markdownFence(script.source)); continue; }
    const target =
      script.targetId === 'stage'
        ? root.stage
        : root.components.find((x) => x.id === script.targetId);
    out.push(
      '### ' +
        markdownText(target?.name || script.targetId) +
        ' / ' +
        markdownText(EVENT_LABELS[script.event] || script.event),
      markdownFence(script.source),
    );
  }
  for (const [label, defs] of [
    ['\u52d5\u4f5c', root.actions] as const,
    ['\u6c42\u5024', root.functions] as const,
  ]) {
    out.push('## ' + label);
    if (!defs.length) out.push('\u306a\u3057', '');
    for (const d of defs) {
      out.push(
        '### ' + markdownText(d.name),
        '所属：' + markdownText(root.stage.name) + '（' + d.ownerId + '）',
        '\u5f15\u6570\uff1a' +
          (d.args.length ? d.args.map(markdownText).join('\u3001') : '\u306a\u3057'),
        '',
        markdownFence(d.source),
      );
    }
  }
  out.push(
    '## \u7d20\u6750',
    '### \u80cc\u666f',
    markdownFence(JSON.stringify(root.stage.backdrops, null, 2), 'json'),
  );
  for (const c of root.components)
    if (c.type === 'sprite')
      out.push(
        '### ' + markdownText(c.name) + '\u306e\u8863\u88c5',
        markdownFence(JSON.stringify(c.costumes, null, 2), 'json'),
      );
  out.push(
    '### \u97f3',
    markdownFence(JSON.stringify(root.sounds, null, 2), 'json'),
    '### \u7d20\u6750\u30c7\u30fc\u30bf\u4e00\u89a7',
  );
  for (const a of root.assets)
    out.push(`- ${a.id} / ${a.kind} / ${a.mime} / ${a.byteLength} bytes / SHA-256: ${a.sha256}`);
  if (!root.assets.length) out.push('\u306a\u3057');
  if (root.editorState) out.push('', '## 書きかけと編集位置', markdownFence(JSON.stringify(root.editorState, null, 2), 'json'));
  out.push(
    '',
    '## \u5fa9\u5143\u30c7\u30fc\u30bf',
    '\u3053\u306e \u30c7\u30fc\u30bf\u3068 \u4e0a\u306e \u672c\u6587\u306f \u540c\u3058 \u4f5c\u54c1\u304b\u3089 \u751f\u6210\u3055\u308c\u3066 \u3044\u307e\u3059\u3002',
    '',
  );
  return out.join('\n') + '\n';
}
function projectDataBegin(formatVersion: number): string {
  return '<!-- AKARI-PROJECT-F' + formatVersion + '-DATA-BEGIN -->\n```json\n';
}
function projectDataEnd(formatVersion: number): string {
  return '\n```\n<!-- AKARI-PROJECT-F' + formatVersion + '-DATA-END -->\n';
}
const MARKDOWN_BEGIN = projectDataBegin(PROJECT_FORMAT_ID);
const MARKDOWN_END = projectDataEnd(PROJECT_FORMAT_ID);
const ACCEPTED_PROJECT_CONTRACTS: readonly { readonly formatVersion: number; readonly languageContractId: number }[] = [
  { formatVersion: PROJECT_FORMAT_ID, languageContractId: LANGUAGE_CONTRACT_ID },
  { formatVersion: 5, languageContractId: 4 },
];

export function serializeProject(project: Project, assetStore: InstanceType<typeof AssetStore> = new AssetStore(), editorState: EditorState | null = null): string {
  project = { ...wellFormedCopy({ ...project, ...(project.extensions ? { extensions: undefined } : {}) }), ...(project.extensions ? { extensions: project.extensions } : {}) }; // (JSON keeps an extension's state as it is)
  assetStore = withDefaultMascotAsset(project, assetStore);
  const root = serializedRoot(project, assetStore);
  if (editorState !== null) root.editorState = validateEditorState(madeWellFormed(cloneDesignProject(editorState)), project);
  validateSerializedProjectStructure(root);
  const payload = JSON.stringify(root, null, 2).replace(
    /[<>&\u2028\u2029]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  );
  const text = markdownBody(root) + MARKDOWN_BEGIN + payload + MARKDOWN_END;
  if (new TextEncoder().encode(text).length > LIMITS.fileBytes)
    throw new AkariError('F504', `ほぞんする ファイルは ${LIMITS.fileBytes / 1048576}MiBまでです`);
  return text;
}
function refuseUnreadableProjectFile(text: string): never {
  // A file written in an unsupported project format names its format in the data marker.
  const other = text.match(/<!-- AKARI-PROJECT-F(\d+)-DATA-BEGIN -->/);
  const otherNumber = other ? Number(other[1]) : NaN;
  if (other && !ACCEPTED_PROJECT_CONTRACTS.some((c) => c.formatVersion === otherNumber))
    throw Object.assign(new AkariError(
      'F502',
      (otherNumber < PROJECT_FORMAT_ID ? '前の' : 'あたらしい') +
        ' あかりで ほぞんした 作品なので、この あかりでは 開けないよ。その 作品を 作った ときの あかりで 開いてね。',
    ), { otherFormat: true });
  throw new AkariError(
    'F502',
    '作品の 中身を 読めません。あかりで ほぞんした ファイル（名前が「.akari.md」で おわる ファイル）を えらんで ください',
  );
}
// options.upgradeExtensions opens a work recorded with an older release of a registered extension
// (see the extension host's upgradeRequirements); the caller asks the person first.
export async function parseProjectFile(text: string, options: { upgradeExtensions?: boolean } = {}) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > LIMITS.fileBytes)
    throw new AkariError(
      'F504',
      `作品の ファイルは ${LIMITS.fileBytes / 1048576}MiBまでです`,
    );
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let matchedContract: { readonly formatVersion: number; readonly languageContractId: number } | null = null;
  let begin = -1;
  let rawPayload = '';
  for (const contract of ACCEPTED_PROJECT_CONTRACTS) {
    const beginMarker = projectDataBegin(contract.formatVersion);
    const endMarker = projectDataEnd(contract.formatVersion);
    const found = text.lastIndexOf(beginMarker);
    if (found >= 0 && text.endsWith(endMarker)) {
      matchedContract = contract;
      begin = found;
      rawPayload = text.slice(found + beginMarker.length, -endMarker.length);
      break;
    }
  }
  if (!matchedContract) refuseUnreadableProjectFile(text);
  let root: SavedProject;
  try {
    // (read as a work's file; validateSerializedProjectStructure checks it below)
    root = JSON.parse(rawPayload) as SavedProject;
  } catch (_) {
    refuseUnreadableProjectFile(text);
  }
  // A work whose language contract differs from what its project format expects is refused with F502.
  if (root && typeof root === 'object' && !Array.isArray(root) && root.schema === 'akari-project' &&
    root.formatVersion === matchedContract.formatVersion &&
    Number.isSafeInteger(root.languageContractId) && root.languageContractId > 0 &&
    root.languageContractId !== matchedContract.languageContractId)
    throw Object.assign(new AkariError(
      'F502',
      (root.languageContractId < matchedContract.languageContractId ? '前の' : 'あたらしい') +
        ' あかりで ほぞんした 作品なので、この あかりでは 開けないよ。その 作品を 作った ときの あかりで 開いてね。',
    ), { otherFormat: true });
  const recorded = root, unregistered = root && typeof root === 'object' ? unregisteredExtensions(root.extensions) : [];
  if (matchedContract.formatVersion !== PROJECT_FORMAT_ID && root && typeof root === 'object' && !Array.isArray(root)) {
    if (root.schema === 'akari-project' && root.formatVersion === matchedContract.formatVersion &&
      root.languageContractId === matchedContract.languageContractId)
      root = { ...root, formatVersion: PROJECT_FORMAT_ID, languageContractId: LANGUAGE_CONTRACT_ID };
    else if (root.formatVersion === PROJECT_FORMAT_ID)
      root = { ...root, formatVersion: matchedContract.formatVersion };
  }
  if (options.upgradeExtensions && root && typeof root === 'object' && Object.hasOwn(root, 'extensions'))
    root = { ...root, extensions: EXTENSION_HOST.upgradeRequirements(root.extensions, unregistered).envelope };
  let assetIds: Set<string>;
  try { ({ assetIds } = validateSerializedProjectStructure(root)); }
  catch (error) {
    // (an E703 error is the host's AkariError and may carry the upgrades; a work using an extension they drop is refused, unasked, as opening it with them refuses it)
    if (!options.upgradeExtensions && (error as { code?: unknown } | null)?.code === 'E703' && root && typeof root === 'object' && Object.hasOwn(root, 'extensions')) {
      let plan: ReturnType<typeof EXTENSION_HOST.upgradeRequirements> | null = null;
      try { plan = EXTENSION_HOST.upgradeRequirements(root.extensions, unregistered); } catch (_) {}
      if (plan?.upgrades.length && plan.dropped.length) await parseProjectFile(text, { upgradeExtensions: true });
      if (plan?.upgrades.length) (error as InstanceType<typeof AkariError> & { extensionUpgrades?: unknown }).extensionUpgrades = plan.upgrades;
    }
    throw error;
  }
  // (a text in UTF-8 has U+FFFD for each half of a surrogate pair that stood alone in it)
  const body = text.slice(0, begin), written = markdownBody(recorded);
  if (body !== written && body !== wellFormedText(written))
    throw new AkariError('F512', 'ファイルの 本文と、作品を もどす ための 中身が 合いません。いま なおして いる 作品は かえて いません。');
  const store = new AssetStore();
  for (const record of root.assets) store.addImmutable(await validateLoadedAssetRecord(record));
  const project: Project & { assets?: SavedAsset[]; editorState?: EditorState } = {
    ...root,
    components: root.components.map((c) => ({ ...c, direction: normalizedDesignDirection(c.direction) })),
    scripts: inMemoryScripts(root.scripts),
  };
  delete project.assets;
  delete project.editorState;
  validateAssetReferences(project, store, { serializedAssetIds: assetIds });
  const diagnostics = compileProject(project).errors; refuseDroppedExtensionInUse(unregistered, project, diagnostics);
  return { project, assetStore: store, diagnostics, ...(root.editorState ? { editorState: root.editorState } : {}) };
}
export async function validateLoadedAssetRecord(a: SavedAsset): Promise<LoadedAsset> {
  const bytes = decodeBase64(a.dataBase64);
  if (bytes.length !== a.byteLength)
    throw new AkariError('F508', '絵や音の大きさが、記録と合いません');
  const digest = await sha256(bytes);
  if (digest !== a.sha256) throw new AkariError('F508', '絵や音の中身が、記録と合いません');
  if (a.kind === 'image') {
    const sn = sniffImage(bytes);
    if (sn.mime !== a.mime) throw new AkariError('F509', '絵の ファイルの 形が、書いて ある 形と 合いません。作品の ファイルが こわれて いる ようです');
    const dec = await decodeImageBytes(bytes, a.mime);
    try {
      if (dec.width !== sn.width || dec.height !== sn.height)
        throw new AkariError('F510', '絵の 大きさが、書いて ある 大きさと 合いません。作品の ファイルが こわれて いる ようです');
    } finally {
      dec.close();
    }
    return {
      id: a.id,
      kind: 'image',
      mime: a.mime,
      byteLength: a.byteLength,
      sha256: a.sha256,
      bytes,
      meta: { width: sn.width, height: sn.height },
    };
  }
  const sn = sniffAudio(bytes);
  if (sn.mime !== a.mime) throw new AkariError('F509', '音の ファイルの 形が、書いて ある 形と 合いません。作品の ファイルが こわれて いる ようです');
  if (a.mime === 'audio/mpeg' && !bytesEqual(sn.clean, bytes))
    throw new AkariError('F508', 'ほぞんした 音（MP3）に、取りのぞく はずの おまけの 情報が 残って います');
  // (the file's kind is the one recorded: checked above)
  if (a.mime === 'audio/wav') {
    const rebuilt = rebuildCanonicalWav(sn.parsed!);
    if (!bytesEqual(rebuilt, bytes))
      throw new AkariError('F508', 'ほぞんした 音（WAV）が、決まった 形に なって いません');
  }
  if (['audio/mp4', 'audio/flac', 'audio/ogg'].includes(a.mime) && !bytesEqual(sn.clean, bytes))
    throw new AkariError('F508', 'ほぞんした 音が、おまけの 情報を 取りのぞいた 決まった 形に なって いません');
  const containerMeta = audioContainerMeta(sn);
  checkAudioContainerLimits(containerMeta);
  if (sn.duration != null) checkAudioLimits({ ...containerMeta, duration: sn.duration });
  const decoded = await decodeAudioMeta(bytes);
  if (decoded.channels !== containerMeta.channels)
    throw new AkariError('F511', 'この 音の ファイルは、中身が 合って いません。ほかの 音を 使って ください');
  if (sn.duration != null && Math.abs(decoded.duration - sn.duration) > 0.02)
    throw new AkariError('F511', 'この 音の ファイルは、書いて ある 長さと 本当の 長さが 合いません。ほかの 音を 使って ください');
  const meta = {
    duration: decoded.duration,
    channels: containerMeta.channels,
    sampleRate: containerMeta.sampleRate,
  };
  checkAudioLimits(meta);
  return {
    id: a.id,
    kind: 'audio',
    mime: a.mime,
    byteLength: a.byteLength,
    sha256: a.sha256,
    bytes,
    meta,
  };
}
