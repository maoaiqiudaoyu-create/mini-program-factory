#!/usr/bin/env node
/**
 * init-project.js · 从中央 Factory 在已存在空目录生成最小本地演示项目
 *
 * 唯一初始化路径：Factory 源由 __dirname 定位，目标由 --target realpath 定位。
 * 仅复制显式 app/config/tokens 资源，并调用 create-page 生成 startup；不复制整库。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const safePath = require('../lib/safe-path');

const FACTORY_ROOT = path.dirname(path.dirname(__dirname));
const CREATE_PAGE = path.join(FACTORY_ROOT, 'engineering/scripts/create-page.js');
const PAGE_FILES = ['index.wxml', 'index.wxss', 'index.js', 'index.json'];
const APP_RESOURCES = [
  ['engineering/init-resources/app.js', 'app.js'],
  ['engineering/init-resources/app.json', 'app.json'],
  ['engineering/init-resources/app.wxss', 'app.wxss'],
  ['engineering/init-resources/project.config.json', 'project.config.json'],
  ['engineering/init-resources/sitemap.json', 'sitemap.json'],
  ['ui-system/tokens/tokens.wxss', 'styles/tokens.wxss']
];

function fail(message, code) {
  console.error('✗ ' + message);
  process.exit(code || 1);
}

function parseArgs(argv) {
  const args = { target: '', help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--target') args.target = argv[++index] || '';
    else if (value === '--help' || value === '-h') args.help = true;
    else fail('未知参数: ' + value, 2);
  }
  return args;
}

function sourceFile(relative) {
  const source = path.resolve(FACTORY_ROOT, relative);
  if (!safePath.isInside(FACTORY_ROOT, source) || !fs.existsSync(source) || !fs.statSync(source).isFile()) {
    fail('初始化必需源文件缺失: ' + relative);
  }
  return source;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法: node "<FACTORY>/engineering/scripts/init-project.js" --target "<EXISTING_EMPTY_DIRECTORY>"');
    return;
  }
  if (!args.target) fail('必须提供 --target <已存在的空目录>', 2);
  const targetRoot = safePath.realRoot(args.target);
  if (fs.readdirSync(targetRoot).length > 0) {
    fail('目标目录必须为空；已有 app.js/app.json/app.wxss 或任何其他文件均不覆盖');
  }

  // 在写任何目标前验证工具、app 资源和 startup 四件套完整。
  sourceFile('engineering/scripts/create-page.js');
  sourceFile('engineering/lib/safe-path.js');
  APP_RESOURCES.forEach(([relative]) => sourceFile(relative));
  PAGE_FILES.forEach((filename) => sourceFile('page-templates/startup/' + filename));

  const writeTargets = APP_RESOURCES.map(([, relative]) => path.resolve(targetRoot, relative));
  const pageDir = path.resolve(targetRoot, 'pages/startup');
  writeTargets.push(pageDir);
  PAGE_FILES.forEach((filename) => writeTargets.push(path.resolve(pageDir, filename)));
  safePath.assertWriteTargets(targetRoot, writeTargets);

  APP_RESOURCES.forEach(([sourceRelative, targetRelative]) => {
    const source = sourceFile(sourceRelative);
    const destination = path.resolve(targetRoot, targetRelative);
    safePath.assertWritePath(targetRoot, destination);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
  });

  const generated = cp.spawnSync(process.execPath, [
    CREATE_PAGE, '--template', 'startup', '--name', 'startup', '--register'
  ], { cwd: targetRoot, encoding: 'utf8', timeout: 20000 });
  if (generated.error) fail('页面生成失败: ' + generated.error.message);
  if (generated.status !== 0) {
    fail('页面生成失败: ' + ((generated.stderr || generated.stdout || '').trim()));
  }
  if (generated.stdout) process.stdout.write(generated.stdout);

  const appJsonFile = path.resolve(targetRoot, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonFile, 'utf8'));
  if (!Array.isArray(appJson.pages) || appJson.pages.indexOf('pages/startup/index') === -1) {
    fail('startup 未正确登记到 app.json');
  }
  PAGE_FILES.forEach((filename) => {
    if (!fs.existsSync(path.resolve(pageDir, filename))) fail('startup 文件闭包不完整: ' + filename);
  });

  console.log('✓ 初始化完成: ' + targetRoot);
  console.log('  本地演示: pages/startup/index（无网络请求；AppID/开发者工具由用户选择）');
}

try {
  main();
} catch (error) {
  fail(error && error.message ? error.message : String(error));
}
