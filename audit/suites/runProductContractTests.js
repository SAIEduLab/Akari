async function runProductContractTests() {
    const results = [],
      test = async (id, fn) => {
        try {
          await fn();
          results.push({ id, pass: true, detail: 'PASS' });
        } catch (error) {
          results.push({
            id,
            pass: false,
            detail: `${error.code || error.name}: ${error.message}`,
          });
        }
      },
      reject = async (fn, code, message) => {
        let rejected = false;
        try {
          await fn();
        } catch (error) {
          rejected = error?.name === 'AkariError' && error.code === code && error.message === message;
        }
        if (!rejected) throw new Error('不正データが受理されました');
      };
    // The contract numbers come from features.json (AUDIT_EXECUTABLE_CONTRACT); the data markers carry the
    // project format number, and files of the format before and after are refused with F502 (LANGUAGE.md
    // 保存・実行データの契約と検証).
    const marker = (n) => 'AKARI-PROJECT-F' + n + '-DATA-';
    await test('FORMAT-EXECUTABLE-CONTRACT', async () => {
      const expected = {
        languageContractId: AUDIT_EXECUTABLE_CONTRACT.languageContractId,
        runtimeContractId: AUDIT_EXECUTABLE_CONTRACT.runtimeContractId,
        programFormatVersion: AUDIT_EXECUTABLE_CONTRACT.programFormatVersion,
        projectFormatVersion: AUDIT_EXECUTABLE_CONTRACT.projectFormatVersion,
      };
      if (JSON.stringify(AKARI_RUNTIME.EXECUTABLE_CONTRACT) !== JSON.stringify(expected))
        throw new Error('実行データの契約が一致しません');
      const format = expected.projectFormatVersion,
        p = makeRegressionProject(),
        text = serializeProject(p, new AssetStore());
      if (
        !text.startsWith('# あかり ' + PRODUCT_RELEASE + ' の作品') ||
        !text.includes('<!-- ' + marker(format) + 'BEGIN -->') ||
        !text.includes('<!-- ' + marker(format) + 'END -->')
      )
        throw new Error('作品の版またはマーカーが一致しません');
      const loaded = await parseProjectFile(text);
      if (JSON.stringify(loaded.project) !== JSON.stringify(p))
        throw new Error('作品の往復で変化しました');
      const olderFormatError = await parseProjectFile(text.replaceAll(marker(format), marker(4))).then(() => null, (error) => error);
      if (
        olderFormatError?.code !== 'F502' ||
        olderFormatError.otherFormat ||
        olderFormatError.message !== '作品の 中身を 読めません。あかりで ほぞんした ファイル（名前が「.akari.md」で おわる ファイル）を えらんで ください'
      )
        throw new Error('作品形式4の作品を通常の F502 で ことわりませんでした');
      const newerFormatError = await parseProjectFile(text.replaceAll(marker(format), marker(format + 1))).then(() => null, (error) => error);
      if (
        newerFormatError?.code !== 'F502' ||
        newerFormatError.otherFormat !== true ||
        newerFormatError.message !== 'あたらしい あかりで ほぞんした 作品なので、この あかりでは 開けないよ。あたらしい あかりで 開いてね。'
      )
        throw new Error('作品形式' + (format + 1) + 'の作品を F502 で ことわりませんでした');
      const upgradedInput = text
        .replaceAll(PRODUCT_RELEASE, '7.8.9')
        .replaceAll(marker(format), marker(5))
        .replace('"formatVersion": ' + format, '"formatVersion": 5')
        .replace('"languageContractId": ' + expected.languageContractId, '"languageContractId": 4');
      const upgraded = await parseProjectFile(upgradedInput);
      if (
        upgraded.project.formatVersion !== format ||
        upgraded.project.languageContractId !== expected.languageContractId ||
        upgraded.project.appVersion !== '7.8.9' ||
        upgraded.diagnostics.length
      )
        throw new Error('作品形式5・言語契約4の作品を自動変換して読み込めませんでした');
      await reject(
        () => parseProjectFile(upgradedInput.replace('作品名：', '作品名:')),
        'F512',
        'ファイルの 本文と、作品を もどす ための 中身が 合いません。いま なおして いる 作品は かえて いません。',
      );
      await reject(
        () => parseProjectFile(text.replaceAll(marker(format), marker(5))),
        'F501',
        'この 作品ファイルは 形が ちがうので、この あかりでは 開けません。この あかりで ほぞんした ファイルを えらんで ください',
      );
      const otherProducer = text.replaceAll(PRODUCT_RELEASE, '7.8.9');
      const imported = await parseProjectFile(otherProducer);
      if (imported.project.appVersion !== '7.8.9' || imported.diagnostics.length)
        throw new Error('作成元の版だけで同じ形式の作品を拒否しました');
      const payload = packExecutable(p, new AssetStore());
      payload.appVersion = '7.8.9';
      if (AKARI_RUNTIME.restoreExecutable(payload).project.name !== p.name)
        throw new Error('作成元の版だけで実行作品を拒否しました');
    });
    await test('RELEASE-PROJECT-MARKER-BOUNDARIES', async () => {
      const p = makeRegressionProject();
      const format = AUDIT_EXECUTABLE_CONTRACT.projectFormatVersion;
      p.scripts = [{targetId:'stage',event:'start',source:'※ <!-- ' + marker(format) + 'BEGIN -->\n※ ```json\n※ <!-- ' + marker(format) + 'END -->\nもし'}];
      const text = serializeProject(p, new AssetStore());
      if (JSON.stringify((await parseProjectFile(text)).project)!==JSON.stringify(p)) throw Error('本文境界が変化しました');
      await reject(() => parseProjectFile(text.slice(0,-40)), 'F502', '作品の 中身を 読めません。あかりで ほぞんした ファイル（名前が「.akari.md」で おわる ファイル）を えらんで ください');
      await reject(() => parseProjectFile(text.replace('"schema": "akari-project"','"schema": null')), 'F501', 'この 作品ファイルは 形が ちがうので、この あかりでは 開けません。この あかりで ほぞんした ファイルを えらんで ください');
    });
    await test('RELEASE-EXECUTABLE-MALFORMED', async () => {
      for (const value of [null, true, {}, ''])
        for (const key of ['appVersion', 'languageContractId', 'runtimeContractId', 'programFormatVersion', 'projectFormatVersion']) {
          const payload = packExecutable(makeRegressionProject(), new AssetStore());
          payload[key] = value;
          await reject(() => AKARI_RUNTIME.restoreExecutable(payload), 'X602', 'この 作品の ファイルは、この あかりでは 動かせません');
        }
    });
    await test('RELEASE-EXECUTABLE-ROUNDTRIP', async () => {
      const p = makeRegressionProject(),
        payload = packExecutable(p, new AssetStore()),
        restored = AKARI_RUNTIME.restoreExecutable(payload);
      if (restored.project.name !== p.name || restored.compiled.errors?.length)
        throw new Error('実行作品を復元できません');
    });
    await test('TEST-STANDARD-AKARI-MASCOT', async () => {
      const p = STANDARD_AKARI_MASCOT;
      if (
        p.kind !== 'image' ||
        p.assetId !== DEFAULT_MASCOT_ASSET_ID ||
        p.w !== 180 ||
        p.h !== 180
      )
        throw new Error('標準マスコット候補が内蔵画像と一致しません');
    });
    await test('TEST-DEFAULT-MASCOT', async () => {
      const p = makeDefaultProject(),
        s = p.components.find((c) => c.id === 'sprite-1'),
        co = s?.costumes.find((c) => c.id === s.costumeId),
        store = makeDefaultAssetStore(),
        asset = store.get(DEFAULT_MASCOT_ASSET_ID);
      if (
        !s ||
        s.type !== 'sprite' ||
        s.name !== 'あかり' ||
        s.x !== 320 ||
        s.y !== 200 ||
        s.w !== 180 ||
        s.h !== 180
      )
        throw new Error('デフォルトキャラクターの名前または配置が一致しません');
      if (!co || co.kind !== 'image' || co.assetId !== DEFAULT_MASCOT_ASSET_ID)
        throw new Error('デフォルト衣装が内蔵画像ではありません');
      if (
        !asset ||
        asset.mime !== 'image/png' ||
        asset.byteLength !== 5476 ||
        asset.sha256 !== DEFAULT_MASCOT_SHA256 ||
        asset.meta.width !== 180 ||
        asset.meta.height !== 180
      )
        throw new Error('内蔵キャラクターassetが一致しません');
      validateAssetReferences(p, store);
      const text = serializeProject(p, store),
        loaded = await parseProjectFile(text);
      if (JSON.stringify(loaded.project) !== JSON.stringify(p))
        throw new Error('デフォルトキャラクター作品の往復で変化しました');
    });
    await test('TEST-PALETTE-COLOR-DEFAULT', () => {
      const p = makeRegressionProject();
      p.scripts = [{ targetId: 'sprite-1', event: 'start', source: '条件の答え（あてはまる）の値を言う。' }];
      const s = createEditorSession(
          'script:sprite-1:start',
          p.scripts[0].source,
          { targetId: 'sprite-1', targetType: 'sprite', event: 'start' },
          p,
          0,
        ),
        parent = s.blockView.bodies.body[0];
      const candidate = blockInsertionAvailability(s, 'SensorRead:TOUCHING_COLOR', {
        parentId: parent.id,
        input: 'value',
      });
      if (!candidate.enabled) throw new Error(candidate.reason);
      const ast = blockDecode(candidate.node);
      resolveColor(ast.arg.value, { allowTransparent: false });
    });
    return {
      total: results.length,
      passed: results.filter((x) => x.pass).length,
      failed: results.filter((x) => !x.pass).length,
      results,
    };
  }
