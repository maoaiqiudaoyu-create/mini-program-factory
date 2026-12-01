'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

function checked(command, args) {
  const result = run(command, args);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

test('公开目录只登记 startup，保持 A 阶段', () => {
  const catalog = require('../RESOURCE_CATALOG.json');
  assert.deepEqual(catalog.entries.map(entry => [entry.id, entry.integrationStage]),
    [['page-template:startup', 'A']]);
  const result = JSON.parse(checked(process.execPath,
    ['engineering/scripts/check-resource-catalog.js', '--json']));
  assert.equal(result.formatValid, true);
  assert.equal(result.entries[0].derived.cEligible, false);
  assert.equal(result.entries[0].derived.productionReady, false);
});

test('Skill 入口的相对路径可在仓库内解析', () => {
  const report = JSON.parse(checked('python',
    ['scripts/check_skills.py', '--select', 'mini-program-factory']));
  assert.equal(report.results.length, 1);
  assert.equal(report.results[0].status, 'instructions_readable');
  assert.equal(report.results[0].resolved_path,
    path.join(root, '.agents', 'skills', 'miniprogram-factory', 'SKILL.md'));
});

test('空目标预检、无网络 startup 初始化及重复初始化保护', () => {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const sandbox = fs.mkdtempSync(path.join(tempRoot, 'mpf-startup-'));
  const target = path.join(sandbox, '新 目标');
  fs.mkdirSync(target);

  try {
    checked(process.execPath, ['skill/miniprogram-factory/scripts/preflight.js',
      '--factory-root', root, '--project', target]);
    assert.deepEqual(fs.readdirSync(target), []);

    const args = ['engineering/scripts/init-project.js', '--target', target];
    checked(process.execPath, args);
    const files = fs.readdirSync(target, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile()).length;
    assert.equal(files, 10);
    const appPath = path.join(target, 'app.json');
    const original = fs.readFileSync(appPath);
    assert.deepEqual(JSON.parse(original).pages, ['pages/startup/index']);
    assert.equal(require(path.join(target, 'project.config.json')).appid, 'touristappid');

    let app;
    let page;
    global.App = definition => { app = definition; };
    global.Page = definition => { page = definition; };
    global.wx = new Proxy({}, {
      get: (_, name) => assert.fail('startup 调用了微信接口 ' + String(name))
    });
    try {
      require(path.join(target, 'app.js'));
      require(path.join(target, 'pages/startup/index.js'));
      app.onLaunch();
      assert.equal(app.globalData.demoMode, 'local');
      page.setData = values => Object.assign(page.data, values);
      page.onLoad();
      page.onDemoTap();
      assert.equal(page.data.ready, true);
      assert.equal(page.data.taps, 1);
    } finally {
      delete global.App;
      delete global.Page;
      delete global.wx;
    }

    assert.equal(run(process.execPath, args).status, 1);
    assert.deepEqual(fs.readFileSync(appPath), original);
  } finally {
    const resolved = fs.realpathSync(sandbox);
    assert.equal(path.dirname(resolved), tempRoot);
    assert.ok(path.basename(resolved).startsWith('mpf-startup-'));
    fs.rmSync(resolved, { recursive: true });
  }
});
