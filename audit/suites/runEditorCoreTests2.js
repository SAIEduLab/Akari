function runEditorCoreTests2() {
    const results = [],
      test = (id, fn) => {
        try {
          fn();
          results.push({ id: 'TEST-EDITOR ' + id, pass: true, detail: 'PASS' });
        } catch (error) {
          results.push({
            id: 'TEST-EDITOR ' + id,
            pass: false,
            detail: (error.code || error.name) + ': ' + error.message,
          });
        }
      },
      ok = (value, message = 'assertion failed') => {
        if (!value) throw Error(message);
      };
    {
      // A work with the parts ねこ, 犬 and 星, the variables given, the list 持ち物, and 体力 a variable of ねこ only.
      const world = (variables) => {
        const project = makeDefaultProject(), template = JSON.stringify(project.components[0]);
        project.components = ['ねこ', '犬', '星'].map((name, i) => ({ ...JSON.parse(template), id: 'sprite-' + (i + 1), name, localData: { variables: [], lists: [] } }));
        project.projectData = { variables: variables.map((name, i) => ({ id: 'v' + i, name, initialValue: 0 })), lists: [{ id: 'l0', name: '持ち物', initialValue: [] }] };
        project.components[0].localData.variables.push({ id: 'lv0', name: '体力', initialValue: 0 });
        return project;
      };
      // The contexts a near sentence is checked in: the editor's (with the arguments of the body) and one given without them.
      const contexts = (project, targetId) => [{ symbols: buildSymbols(project), targetId, targetType: 'sprite', event: 'start', args: [], level: 'advanced' }, { symbols: buildSymbols(project), targetId, event: 'start' }];
      const tree = (text, ctx) => parseSyntax(text, ctx).ast || parseSyntax(text + '\n  何もしない。', ctx).ast;
      // A near sentence with a heading keeps the condition written where the heading waits for what was written (the part
      // touched) or where what was written reads as no condition of the work's own: the event itself (スタートしたとき), or
      // a condition on names the work does not have as variables (ねこがタップされた, 合図が来た, 体力 in 犬's body).
      // A sentence without a heading keeps it where its tree holds a condition, or where it is written with a condition word.
      test('a near sentence keeps a condition written in its tree, its words or a heading that waits for it, and not with a heading that does not', () => {
        const project = world(['点数']), headings = ['作品を動かしたとき、', 'おされたとき、', '合図を受けたとき、', '「星」にふれたとき、'];
        // (what was written; whether it reads as a condition and the names it reads as variables; the bodies it is checked
        // in; and the near sentences: the part or key its heading waits for (none: no heading), whether its tree holds a
        // condition, whether it is written with a condition word)
        const rows = [['点数が10のとき、', true, ['点数'], ['sprite-1'], headings.map((h) => [h, h === '「星」にふれたとき、' ? '星' : '', false, true])],
          ['持ち物の長さが3のとき、', true, ['持ち物'], ['sprite-1'], headings.map((h) => [h, h === '「星」にふれたとき、' ? '星' : '', false, true])],
          ['体力が10のとき、', true, ['体力'], ['sprite-1', 'sprite-2'], headings.map((h) => [h, h === '「星」にふれたとき、' ? '星' : '', false, true])],
          ['ねこがタップされたとき、', true, ['ねこ'], ['sprite-1'], [['おされたとき、', '', false, true]]],
          ['合図が来たとき、', true, ['合図'], ['sprite-1'], [['合図を受けたとき、', '', false, true]]],
          ['スタートしたとき、', false, [], ['sprite-1'], [['作品を動かしたとき、', '', false, true]]],
          ['「星」にふれたら、止まる', true, [], ['sprite-1'], [['「星」にふれたとき、\n  この動きを止める。', '星', false, true]]],
          ['「スペース」がおされたら、', true, [], ['sprite-1'], [['「スペース」キーをおすたびに、', 'スペース', false, false]]],
          ['もし「スペース」キーがおされたとき、', true, [], ['sprite-1'], [['「スペース」キーをおすたびに、', 'スペース', false, false]]],
          ['もし点数が10以上かつ、点数が20以下なら、', true, ['点数'], ['sprite-1'], [['点数が20以下のあいだ、くり返す。\n  点数を1ふやす。', null, true, false]]],
          ['スタートしたら点数が1ふやす', true, ['点数'], ['sprite-1'], [['スタートしたら点数を1ふやす。', null, false, true]]],
          ['点数が10になったら消える', true, ['点数'], ['sprite-1'], [['すがたをかくす。', null, false, false]]]];
        for (const [written, reads, names, targets, near] of rows) for (const targetId of targets) for (const ctx of contexts(project, targetId)) {
          const condition = reads && names.every((name) => name === '点数' || name === '持ち物' || (name === '体力' && targetId === 'sprite-1'));
          for (const [text, waitsFor, held, worded] of near) {
            const ast = tree(text, ctx), expected = held || (waitsFor === null ? worded : written.includes(waitsFor || '\0') || !condition);
            ok(ast, 'the near sentence reads: ' + text);
            ok(assistKeepsCondition(ast, written, worded, project, ctx) === expected, JSON.stringify([targetId, 'args' in ctx, text, written, expected]));
          }
        }
      });
      // A near sentence keeps every variable written acted on (点数を): 点数を is 点数's and not 点's, whatever the order the
      // work lists them; and a sentence written with a condition word keeps the condition by writing it too.
      test('a near sentence keeps the variable written acted on, read as the longest name, and the condition word written', () => {
        for (const variables of [['点数', '点'], ['点', '点数']]) {
          const project = world(variables);
          for (const ctx of contexts(project, 'sprite-1')) for (const [written, text, expected] of [['点数を表示する', 'すがたを見せる。', false], ['点数を表示する', '点数を言う。', true], ['スタートしたら点数が1ふやす', 'スタートしたら点数を1ふやす。', true]])
            ok(assistKeepsWritten(project, written, text, tree(text, ctx), ctx) === expected, JSON.stringify([variables, 'args' in ctx, written, text, expected]));
        }
        {
          const project = world(['点数']);
          const ctx = { symbols: buildSymbols(project), targetId: 'sprite-1', targetType: 'sprite', event: 'start', args: [], level: 'advanced' };
          const askAssist = (src) => Akari.assistCandidates(project, src + '\n', ctx, null).map((c) => c.text);
          ok(askAssist('ずっとくり返す。\n  くりかえしやめる').includes('このくり返しを終える。'), 'kana variant break sentence resolves');
          ok(askAssist('ずっとくり返す。\n  るーぷやめる').includes('このくり返しを終える。'), 'katakana-to-hiragana variant break sentence resolves');
          ok(askAssist('お絵かきけす').includes('作品の線とスタンプを全部消す。'), 'particle-omitted clear sentence resolves');
          ok(askAssist('3かい、まえへ10ぽすすむ').includes('3回くり返す。\n  前へ10歩進む。'), 'kana count compound repeat sentence resolves');
          ok(askAssist('5かい、みぎへ20ぽうごく').includes('5回くり返す。\n  いまのばしょから、右へ20歩動く。'), 'kana count compound move-by sentence resolves');
          ok(askAssist('ずっとくり返す。\n  もし「星」にふれていれば、くりかえしやめる').includes('もし「星」にふれていれば、\n  このくり返しを終える。'), 'single-line conditional with fuzzy body resolves');
          ok(askAssist('10歩進まない。').length === 0, 'negative sentence stays empty');
          ok(askAssist('4回くり返さない。').length === 0, 'negative repeat stays empty');
          ok(askAssist('右に行って、1秒待つ。').length === 0, 'multi-clause missing distance stays empty');
          ok(askAssist('点数をへらして1秒待つ。').length === 0, 'multi-clause missing delta stays empty');
          const hints = Akari.hintCandidates(project, 'sprite-1', { source: '', ...ctx });
          const hasHole = (node) => !!node && (node.schemaId?.startsWith('Hole:') || [...Object.values(node.inputs || {}), ...Object.values(node.bodies || {})].flat().some(hasHole));
          for (const [query, expectedSchema, expectedFragment] of [
            ['もし星にふれたら消える', 'IfStatement', 'すがたをかくす'],
            ['もし点数が10以上なら「やった」と言う', 'IfStatement', '「やった」と言う'],
            ['3回前へ10歩進む', 'RepeatCount', '前へ10歩進む'],
            ['5回右に15度回る', 'RepeatCount', '右に15度回る'],
          ]) {
            const found = Akari.blockSearchCandidates(project, ctx, query, hints);
            const compound = found.find((c) => c.id === expectedSchema && c.candidateNode && !hasHole(c.candidateNode));
            ok(!!compound, 'compound block search candidate for ' + query + ': ' + JSON.stringify(found.map((c) => c.id)));
            const decoded = Akari.blockDecode(compound.candidateNode);
            Akari.validateSyntaxAst({ kind: 'Script', body: [decoded] }, 'script');
            const formatted = Akari.formatScript({ kind: 'Script', body: [decoded] }, { symbols: ctx.symbols });
            ok(formatted.includes(expectedFragment), 'compound candidate preserves body for ' + query + ': ' + formatted);
          }
          ok(Akari.blockSearchCandidates(project, ctx, 'すがたをかくれる', hints).some((c) => c.id === 'LooksCommand:HIDE'), 'fuzzy fallback finds LooksCommand:HIDE');
          ok(Akari.blockSearchCandidates(project, ctx, 'くりかえしやめる', hints).some((c) => c.id === 'Break'), 'fuzzy fallback finds Break');
          ok(Akari.blockSearchCandidates(project, ctx, 'せんをひきはじめる', hints).some((c) => c.id === 'PenCommand:DOWN'), 'fuzzy fallback finds PenCommand:DOWN');
          const compoundsOf = (query, c = ctx, h = hints) => Akari.blockSearchCandidates(project, c, query, h).filter((item) => item.candidateKey?.startsWith('compound:'));
          for (const badQuery of [
            'もし星にふれたらうごかない',
            'もし星にふれたらジャンプしない',
            '3回すすまない',
            'もしスペースキーがおされたら回らない',
            '3回とまらないで',
            '3回うごきません',
            '3回7秒すすむ',
            'もし星にふれたら7秒すすむ',
            '3回とくてんを1ふやす',
            '3回50％すすむ',
            '3回15度すすむ',
            '10かいてんすうを1ふやす',
            '3回ドラゴンのところへ行く',
            'もしてきにふれたら消える',
            'もし星にふれたらドラゴンのところへ行く',
            '3回犬を動かす',
            'もし星にふれたら犬を動かす',
            '2回目に入れる',
            '3かいめにいれる',
            '2回目で止める',
          ]) {
            ok(compoundsOf(badQuery).length === 0, 'invalid compound query must produce no compound candidate: ' + badQuery + ' => ' + JSON.stringify(compoundsOf(badQuery).map((x) => x.searchLabel)));
          }
          ok(Akari.blockSearchCandidates(project, ctx, 'すがたをかくさない', hints).filter((x) => x.candidateKey?.startsWith('soft:')).length === 0, 'negated fuzzy search produces no affirmative soft candidate');
          ok(Akari.blockSearchCandidates(project, ctx, 'くりかえしやめない', hints).filter((x) => x.candidateKey?.startsWith('soft:')).length === 0, 'negated break fuzzy search produces no affirmative soft candidate');
          const basicCtx = { ...ctx, level: 'basic' };
          const basicHints = Akari.hintCandidates(project, 'sprite-1', { source: '', ...basicCtx });
          for (const advQuery of ['もし点数の平方根が3なら消える', 'もし平方根（点数）が3なら消える', 'もし絶対値（点数）が3なら消える']) {
            ok(compoundsOf(advQuery, basicCtx, basicHints).length === 0, 'basic level blocks advanced-only compound: ' + advQuery);
          }
          const stageCtx = { symbols: ctx.symbols, targetId: 'stage', targetType: 'stage', event: 'start', args: [], level: 'basic' };
          const stageHints = Akari.hintCandidates(project, 'stage', { source: '', ...stageCtx });
          for (const stageBad of ['もし星にふれたら消える', '3回前へ10歩進む']) {
            ok(compoundsOf(stageBad, stageCtx, stageHints).length === 0, 'stage context blocks sprite-only compound: ' + stageBad);
          }
          const fnCtx = { symbols: ctx.symbols, targetId: 'stage', targetType: 'stage', definitionKind: 'function', args: ['x'], level: 'basic' };
          const fnHints = Akari.hintCandidates(project, 'stage', { source: '', ...fnCtx });
          for (const fnBad of ['もし点数が10以上なら1秒待つ', 'もし星にふれたら消える']) {
            ok(compoundsOf(fnBad, fnCtx, fnHints).length === 0, 'function context blocks forbidden compound: ' + fnBad);
          }
          for (const badAssist of [
            '3かい、7びょうすすむ',
            '3かい、50％ すすむ',
            '3かい、7ど すすむ',
            '3かい、犬をうごかす',
            '3かい、ドラゴンのところへ行く',
            'ずっとくり返す。\n  もし「星」にふれていれば、くりかえしやめない',
            '3かい、うごかない',
            'もし「星」にふれていれば、うごかない',
          ]) {
            ok(askAssist(badAssist).length === 0, 'invalid rescue assist stays empty: ' + badAssist + ' => ' + JSON.stringify(askAssist(badAssist)));
          }
          ok(!askAssist('3かい、とくてんを1ふやす').some((t) => t.includes('くり返す')), 'unknown variable rescue does not synthesize RepeatCount');
          ok(!askAssist('2かいめ、まえへ10ぽすすむ').some((t) => t.includes('くり返す')), 'ordinal かいめ does not turn into RepeatCount');
          for (const [keyQuery, expectedKeyFrag] of [
            ['もしスペースキーがおされたら前へ10歩進む', 'スペース'],
            ['もし「スペース」キーがおされていれば消える', 'スペース'],
            ['もしスペースキーがおされていなかったら1秒待つ', 'おされていなければ'],
            ['もしエンターキーがおされたら消える', 'エンター'],
            ['もしエスケープキーがおされたら消える', 'エスケープ'],
            ['もし→キーがおされたら消える', '右'],
            ['もし星にふれていなければ前へ10歩進む', 'ふれていなければ'],
            ['もし星にふれたら何もしない', '何もしない'],
            ['もし星にふれたら「うごかない」と言う', '「うごかない」と言う'],
            ['もしタイマーが10秒以上なら消える', '10秒'],
          ]) {
            const cands = compoundsOf(keyQuery);
            ok(cands.length > 0 && cands.some((c) => (c.searchLabel || '').includes(expectedKeyFrag)), 'valid compound query resolves: ' + keyQuery + ' => ' + JSON.stringify(cands.map((c) => c.searchLabel)));
          }
          ok(askAssist('ずっとくり返す。\n  もし「スペース」キーがおされていれば、くりかえしやめる').includes('もし「スペース」キーがおされていれば、\n  このくり返しを終える。'), 'conditional space-key fuzzy break resolves');
          for (const negTailOrUnit of [
            'もし星にふれたら消えないよ',
            '3回前へ10歩進まないよ',
            'もし点数が10以上なら消えないよ',
            'もし星にふれたら消えないね',
            '3回動かずに待つ',
            'もし星にふれたら言わずに消える',
            'もし点数が10秒なら消える',
            'もし点数が10歩なら消える',
            'もし点数が15度なら消える',
            'もし点数が50％なら消える',
          ]) {
            ok(compoundsOf(negTailOrUnit).length === 0, 'negated particle or dropped condition unit produces no compound: ' + negTailOrUnit + ' => ' + JSON.stringify(compoundsOf(negTailOrUnit).map((x) => x.searchLabel)));
          }
          for (const badAssist2 of [
            'もし星にふれたら「やあ」と言わないよ',
            '3かい、まえへ10ぽすすまないよ',
            '3かい、うごかずにまつ',
            'ずっとくり返す。\n  もし点数が10秒なら、くりかえしやめる',
          ]) {
            ok(askAssist(badAssist2).length === 0, 'negated particle or dropped condition unit assist stays empty: ' + badAssist2 + ' => ' + JSON.stringify(askAssist(badAssist2)));
          }
          for (const [implicitQuery, expectedFrag] of [
            ['もし持ち物の1番目が「りんご」なら消える', '持ち物の1番目'],
            ['もし持ち物の2番目が10以上なら消える', '持ち物の2番目'],
            ['もし星にふれたら持ち物の1番目を言う', '持ち物の1番目を言う'],
            ['3回点数を持ち物の1番目にする', '持ち物の1番目にする'],
            ['もし星にふれたら重なりを1つ手前にする', '1つ手前にする'],
            ['3回重なりを1つ奥にする', '1つおくにする'],
            ['もし星にふれたら音の高さを1段階上げる', '1段階上げる'],
            ['3回音の高さを1段階下げる', '1段階下げる'],
            ['もし星にふれたら自分のコピーを2つ作る', 'コピーを2つ作る'],
          ]) {
            const cands = compoundsOf(implicitQuery);
            ok(cands.length > 0 && cands.some((c) => (c.searchLabel || '').includes(expectedFrag)), 'implicit-unit compound query resolves: ' + implicitQuery + ' => ' + JSON.stringify(cands.map((c) => c.searchLabel)));
          }
          ok(askAssist('ずっとくり返す。\n  もし持ち物の1番目が「りんご」なら、くりかえしやめる').includes('もし持ち物の1番目が「りんご」なら、\n  このくり返しを終える。'), 'implicit-unit ListRead conditional rescue resolves');
          ok(askAssist('3かい、持ち物の1番目を言う').includes('3回くり返す。\n  持ち物の1番目を言う。'), 'implicit-unit ListRead action rescue resolves');
          for (const unitOnlyBad of [
            '3回2びょうたべる',
            'もし星にふれたら2びょうたべる',
            '3回50％たべる',
            '3回10ぽたべる',
            '3回15どたべる',
            '3回1つたべる',
            '3回1段階たべる',
            '3回1番目たべる',
            '3回440Hzたべる',
            '3回じぶんのこぴーを2びょうつくる',
            '3回じぶんのこぴーを50％つくる',
          ]) {
            ok(compoundsOf(unitOnlyBad).length === 0, 'unit-only unrelated verb produces no compound: ' + unitOnlyBad + ' => ' + JSON.stringify(compoundsOf(unitOnlyBad).map((x) => x.searchLabel)));
          }
          for (const unitOnlyAssistBad of [
            '3かい、じぶんのこぴーを2びょうつくる',
            'もし「星」にふれていれば、じぶんのこぴーを2びょうつくる',
            '3かい、じぶんのこぴーを50％つくる',
            'もし「星」にふれていれば、じぶんのこぴーを50％つくる',
            '3かい、2びょうたべる',
            'もし「星」にふれていれば、2びょうたべる',
            '3かい、50％たべる',
            '3かい、10ぽたべる',
            '3かい、1つたべる',
            '3かい、1段階たべる',
            '3かい、440Hzたべる',
          ]) {
            ok(askAssist(unitOnlyAssistBad).length === 0, 'unit-only unrelated verb assist stays empty: ' + unitOnlyAssistBad + ' => ' + JSON.stringify(askAssist(unitOnlyAssistBad)));
          }
          ok(compoundsOf('3回2秒待つ').some((c) => (c.searchLabel || '').includes('2秒待つ')), 'legitimate WaitTime compound still resolves');
          ok(compoundsOf('もし星にふれたら大きさを50％にする').some((c) => (c.searchLabel || '').includes('50％にする')), 'legitimate SET_SCALE compound still resolves');
          ok(askAssist('3かい、2びょうまつ').includes('3回くり返す。\n  2秒待つ。'), 'legitimate kana WaitTime rescue still resolves');
        }
      });
    }
    return {
      total: results.length,
      passed: results.filter((x) => x.pass).length,
      failed: results.filter((x) => !x.pass).length,
      results,
    };
  }
