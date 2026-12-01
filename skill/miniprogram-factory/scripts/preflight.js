#!/usr/bin/env node
/** preflight.js · Factory 只读结构与入口预检（不证明资源运行/调用成功） */
'use strict';

const fs = require('fs');
const path = require('path');

function optionValue(argv, index, option) {
  const value = argv[index + 1];
  if (value === undefined || value.trim() === '' || value.startsWith('-')) {
    console.error('参数格式错误: ' + option + ' 需要非空路径值，下一选项不能充当路径');
    process.exit(2);
  }
  return value;
}
function parseArgs(argv) {
  const args = { project: '', factoryRoot: '', help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--project' || value === '-p') {
      args.project = optionValue(argv, index, value);
      index += 1;
    } else if (value === '--factory-root') {
      args.factoryRoot = optionValue(argv, index, value);
      index += 1;
    } else if (value === '--help' || value === '-h') args.help = true;
    else { console.error('参数格式错误: 未知参数 ' + value); process.exit(2); }
  }
  return args;
}
function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}
function findFactoryRoot(start) {
  let dir = path.resolve(start);
  for (let index = 0; index < 12; index += 1) {
    if (fs.existsSync(path.join(dir, 'SKILL.md')) && fs.existsSync(path.join(dir, 'ui-system/tokens/tokens.wxss'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '';
}
function sectionEight(markdown) {
  const lines = markdown.split(/\r?\n/);
  const section = [];
  let active = false;
  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      if (active) break;
      active = /^8(?:\.\s+|\s+)/.test(heading[1]);
      continue;
    }
    if (active) section.push(line);
  }
  return section.join('\n');
}
function rootFromProject(project) {
  if (!project) return { status: 'missing' };
  const agents = path.resolve(project, 'AGENTS.md');
  if (!fs.existsSync(agents)) return { status: 'missing' };
  const section = sectionEight(fs.readFileSync(agents, 'utf8'));
  if (!section) return { status: 'missing' };
  const values = [];
  section.split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\s*(?:[-*]\s*)?Factory\s*根目录\s*[：:]\s*(.*)$/);
    if (match) values.push(match[1].trim());
  });
  if (values.length > 1) return { status: 'conflict', reason: '§8 存在多个 Factory 根目录配置，不能任意选择' };
  if (values.length === 0) {
    if (/Factory\s*根目录|factory_root/.test(section)) {
      return { status: 'invalid', reason: '§8 仅支持 `- Factory 根目录：\`<绝对路径>\``；不支持 factory_root 或其他写法' };
    }
    return { status: 'missing' };
  }
  const wrapped = values[0].match(/^`([^`]*)`/);
  if (!wrapped) return { status: 'invalid', reason: '§8 Factory 根目录必须使用反引号包裹绝对路径' };
  const value = wrapped[1].trim();
  if (!value) return { status: 'invalid', reason: '§8 Factory 根目录为空' };
  if (value.includes('{{') || value.includes('}}')) return { status: 'placeholder' };
  if (!path.win32.isAbsolute(value) && !path.posix.isAbsolute(value)) {
    return { status: 'invalid', reason: '§8 已填写的 Factory 根目录不是绝对路径: ' + value };
  }
  return { status: 'configured', value };
}
function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法: node preflight.js [--factory-root <Factory>] [--project <目标项目目录>]');
    console.log('优先级: --factory-root > MPF_ROOT > 目标 AGENTS §8 的 `Factory 根目录` > 脚本位置');
    console.log('退出码: 0=通过；1=路径/配置不可用；2=参数格式错误');
    return;
  }
  const project = args.project ? path.resolve(args.project) : '';
  let candidate = '';
  let source = '';
  if (args.factoryRoot) {
    candidate = args.factoryRoot;
    source = '--factory-root';
  } else if (process.env.MPF_ROOT) {
    candidate = process.env.MPF_ROOT;
    source = 'MPF_ROOT';
  } else {
    const configured = rootFromProject(project);
    if (configured.status === 'invalid' || configured.status === 'conflict') {
      console.error('✗ 目标项目 AGENTS.md §8 配置' + (configured.status === 'conflict' ? '冲突' : '非法') + '：' + configured.reason);
      process.exit(1);
    }
    if (configured.status === 'configured') {
      candidate = configured.value;
      source = '目标项目 AGENTS.md §8';
    } else if (configured.status === 'placeholder') {
      console.log('目标项目 AGENTS.md §8：模板占位符未填写，按脚本位置定位');
    }
  }
  if (!candidate) {
    candidate = findFactoryRoot(__dirname);
    source = '脚本位置向上核实';
  }
  if (!candidate || !fs.existsSync(candidate)) {
    console.error('✗ 无法定位 Factory 根目录；显式路径无效时不自动切换副本。');
    process.exit(1);
  }
  const root = fs.realpathSync(path.resolve(candidate));
  console.log('Factory 根目录: ' + root + '（来源：' + source + '）');

  const required = [
    'SKILL.md',
    '.agents/skills/miniprogram-factory/SKILL.md',
    'skill/miniprogram-factory/SKILL.md',
    'research/SKILL_INVENTORY.md',
    'research/SKILL_USAGE_MAP.md',
    'FACTORY_ARCHITECTURE.md',
    'RESOURCE_CATALOG.json',
    'engineering/scripts/check-resource-catalog.js',
    'engineering/scripts/init-project.js',
    'page-templates/startup/index.js',
    'ui-system/tokens/tokens.wxss',
    'page-templates/README.md',
    'engineering/README.md',
    'template/AGENTS.md'
  ];
  let missing = 0;
  required.forEach((relative) => {
    const file = path.resolve(root, relative);
    if (!inside(root, file)) {
      console.error('  ✗ 路径越界: ' + relative);
      missing += 1;
    } else if (fs.existsSync(file)) {
      console.log('  ✓ ' + relative);
    } else {
      console.error('  ✗ 缺失: ' + relative);
      missing += 1;
    }
  });

  if (project) {
    console.log('目标项目: ' + project);
    ['AGENTS.md', 'docs', 'app.json'].forEach((name) => {
      const target = path.resolve(project, name);
      if (!inside(project, target)) return;
      console.log('  ' + (fs.existsSync(target) ? '✓' : '-') + ' ' + name + (fs.existsSync(target) ? '' : '（未初始化时可为空）'));
    });
  }
  if (missing) {
    console.error('✗ 预检失败：' + missing + ' 项缺失');
    process.exit(1);
  }
  console.log('✓ 预检通过（只读检查，未修改任何文件）');
}

try {
  main();
} catch (error) {
  console.error('✗ 预检环境/参数错误: ' + error.message);
  process.exit(2);
}
