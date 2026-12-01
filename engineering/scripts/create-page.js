#!/usr/bin/env node
/**
 * create-page.js · 从 page-templates 复制页面（在项目根目录运行）
 *
 * 用法：
 *   cd my-shop
 *   node engineering/scripts/create-page.js --template startup --name startup --register
 *
 * 安全：写入固定在 cwd/pages/<白名单名称>/ 内；模板名走白名单；
 *       每个目标文件写前做边界校验。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const safePath = require('../lib/safe-path');

const CWD = safePath.realRoot(process.cwd());
const PAGES = path.resolve(CWD, 'pages');
const FACTORY_ROOT = path.dirname(path.dirname(__dirname));
const TEMPLATE_ROOT = path.resolve(FACTORY_ROOT, 'page-templates');
const TEMPLATES = ['startup'];
const PAGE_FILES = ['index.wxml', 'index.wxss', 'index.js', 'index.json'];

function parseArgs(argv) {
  const args = { template: '', name: '', register: false, force: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--template') args.template = argv[++i] || '';
    else if (a === '--name' || a === '-n') args.name = argv[++i] || '';
    else if (a === '--register') args.register = true;
    else if (a === '--force' || a === '-f') args.force = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else { console.error('未知参数: ' + a); process.exit(2); }
  }
  return args;
}

function fail(msg, code) { console.error('✗ ' + msg); process.exit(code || 1); }

function safeChild(base, name) {
  if (!/^[a-z0-9-]{1,64}$/.test(name)) throw new Error('名称非法: ' + name);
  const target = path.resolve(base, name);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error('路径越界: ' + name);
  }
  return target;
}

function safeFile(dir, filename) {
  if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(filename)) throw new Error('文件名非法: ' + filename);
  const target = path.resolve(dir, filename);
  if (target !== dir && !target.startsWith(dir + path.sep)) {
    throw new Error('路径越界: ' + filename);
  }
  return target;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法: node engineering/scripts/create-page.js --template ' + TEMPLATES.join('|') + ' [--name <页面名>] [--register] [--force]');
    return;
  }
  if (TEMPLATES.indexOf(args.template) === -1) fail('--template 必须是: ' + TEMPLATES.join(', '), 2);

  const pageName = args.name || args.template;
  const srcDir = path.resolve(TEMPLATE_ROOT, args.template);
  const localDependencies = [];

  // 四件套与显式依赖都必须完整；缺任一必需源文件不得成功（R10）。
  PAGE_FILES.forEach((filename) => {
    const src = safeFile(srcDir, filename);
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
      fail('模板 ' + args.template + ' 缺少必需源文件: ' + filename);
    }
  });

  // 必需依赖在创建/覆盖目标前校验，缺文件不得留下“成功”或半成品页面。
  localDependencies.forEach((filename) => {
    let src;
    try {
      src = safeFile(srcDir, filename);
    } catch (e) {
      fail(e.message, 2);
    }
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
      fail('模板 ' + args.template + ' 缺少必需本地依赖: ' + filename);
    }
  });

  // register 目标也在复制前检查，避免先写页面再发现 app.json 链接。
  let appJsonFile = null;
  let appJson = null;
  if (args.register) {
    try {
      appJsonFile = safeFile(CWD, 'app.json');
      safePath.assertWritePath(CWD, appJsonFile);
    } catch (e) {
      fail(e.message, 2);
    }
  }

  let destDir;
  try {
    destDir = safeChild(PAGES, pageName);
  } catch (e) {
    fail(e.message, 2);
  }
  if (fs.existsSync(destDir) && !args.force) fail('页面目录已存在: ' + destDir + '（加 --force 覆盖）');

  const filesToCopy = PAGE_FILES.concat(localDependencies);
  const writeTargets = [destDir].concat(filesToCopy.map((filename) => path.resolve(destDir, filename)));
  if (appJsonFile && fs.existsSync(appJsonFile)) writeTargets.push(appJsonFile);
  try {
    safePath.assertWriteTargets(CWD, writeTargets);
    if (appJsonFile && fs.existsSync(appJsonFile)) {
      appJson = JSON.parse(fs.readFileSync(appJsonFile, 'utf8'));
      if (!appJson || typeof appJson !== 'object' || Array.isArray(appJson)) {
        throw new Error('app.json 必须是 JSON 对象');
      }
      if (Object.prototype.hasOwnProperty.call(appJson, 'pages') && !Array.isArray(appJson.pages)) {
        throw new Error('app.json.pages 必须是数组');
      }
    }
  } catch (e) {
    fail(e.message);
  }
  fs.mkdirSync(destDir, { recursive: true });

  filesToCopy.forEach((filename) => {
    const src = safeFile(srcDir, filename);
    let dest;
    try {
      dest = safeFile(destDir, filename);
      safePath.assertWritePath(CWD, dest);
    } catch (e) {
      fail(e.message, 2);
    }
    fs.copyFileSync(src, dest);
  });

  console.log('✓ 页面已复制: ' + destDir);

  if (args.register) {
    if (!appJsonFile || !fs.existsSync(appJsonFile)) {
      console.log('  ! 未找到 app.json，跳过注册');
      return;
    }
    appJson.pages = appJson.pages || [];
    const route = 'pages/' + pageName + '/index';
    if (appJson.pages.indexOf(route) === -1) {
      appJson.pages.push(route);
      try {
        safePath.assertWritePath(CWD, appJsonFile);
      } catch (e) {
        fail(e.message);
      }
      fs.writeFileSync(appJsonFile, JSON.stringify(appJson, null, 2) + '\n', 'utf8');
      console.log('  ✓ 已注册到 app.json: ' + route);
    } else {
      console.log('  - app.json 已存在该路由');
    }
  }
}

main();
