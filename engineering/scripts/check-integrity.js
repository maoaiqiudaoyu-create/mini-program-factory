#!/usr/bin/env node
/**
 * check-integrity.js · 全项目完整性检查（只读）
 *
 * 检查项：
 *   1. JS 语法（node --check）
 *   2. JSON 可解析
 *   3. require 相对路径可解析
 *   4. usingComponents 路径可解析
 *   5. Markdown 相对链接存在
 *   6. WXML 标签配对（简单栈校验）
 * 退出码：0 通过；1 有违规；2 环境错误。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(path.dirname(path.dirname(__dirname)));
const SCAN_DIRS = [
  'components', 'interactions', 'modules', 'engineering', 'skill',
  'page-templates', 'ui-system', 'template', 'docs', 'tests', 'reports', '.agents'
];
const SKIP_DIRS = new Set(['node_modules', '.git', '.mimosa']);

/** 校验路径位于 ROOT 内。 */
function safeResolve(p) {
  const target = path.resolve(p);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    throw new Error('路径越界: ' + p);
  }
  return target;
}

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = safeResolve(path.join(dir, entry.name));
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
}

/** 简单 WXML 标签配对（跳过注释/自闭合；忽略引号内 >）。 */
function checkWxml(text) {
  const issues = [];
  let i = 0;
  const stack = [];
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt === -1) break;
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      i = end === -1 ? text.length : end + 3;
      continue;
    }
    // 找到标签结束的 '>'（引号内不算）
    let j = lt + 1;
    let quote = '';
    for (; j < text.length; j += 1) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
    }
    if (j >= text.length) break;
    const raw = text.slice(lt + 1, j).trim();
    i = j + 1;
    if (!raw || raw.startsWith('!')) continue;
    const closing = raw.startsWith('/');
    const selfClosing = raw.endsWith('/');
    const nameMatch = raw.replace(/^\//, '').match(/^([a-zA-Z0-9_-]+)/);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    if (closing) {
      if (stack.length && stack[stack.length - 1] === name) stack.pop();
      else issues.push('未匹配的闭合标签 </' + name + '>');
    } else if (!selfClosing) {
      stack.push(name);
    }
  }
  if (stack.length) issues.push('未闭合标签: ' + stack.join(', '));
  return issues;
}

function main() {
  const files = [];
  SCAN_DIRS.forEach((dir) => walk(path.join(ROOT, dir), files));

  const issues = [];
  const jsFiles = files.filter((f) => f.endsWith('.js'));
  const jsonFiles = files.filter((f) => f.endsWith('.json'));
  const mdFiles = files.filter((f) => f.endsWith('.md'));
  const wxmlFiles = files.filter((f) => f.endsWith('.wxml'));

  // 1. JS 语法
  jsFiles.forEach((file) => {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (e) {
      issues.push('JS 语法错误: ' + path.relative(ROOT, file));
    }
  });

  // 2/3/4. JSON + require + usingComponents
  jsonFiles.forEach((file) => {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      issues.push('JSON 解析失败: ' + path.relative(ROOT, file));
      return;
    }
    const uc = data && data.usingComponents;
    if (uc && typeof uc === 'object') {
      Object.keys(uc).forEach((name) => {
        const p = uc[name];
        if (typeof p !== 'string') {
          issues.push('usingComponents 非字符串: ' + path.relative(ROOT, file) + ' ' + name);
          return;
        }
        const target = p.startsWith('/') ? path.join(ROOT, p) : path.resolve(path.dirname(file), p);
        const ok = fs.existsSync(target + '.js') || fs.existsSync(path.join(target, 'index.js'));
        if (!ok) issues.push('组件路径不存在: ' + path.relative(ROOT, file) + ' -> ' + p);
      });
    }
  });

  jsFiles.forEach((file) => {
    const text = fs.readFileSync(file, 'utf8');
    const re = /require\(["'](\.[^"']+)["']\)/g;
    let m;
    while ((m = re.exec(text))) {
      const target = path.resolve(path.dirname(file), m[1]);
      const ok = fs.existsSync(target) || fs.existsSync(target + '.js') || fs.existsSync(path.join(target, 'index.js'));
      if (!ok) issues.push('require 路径不存在: ' + path.relative(ROOT, file) + ' -> ' + m[1]);
    }
  });

  // 5. Markdown 链接
  mdFiles.forEach((file) => {
    const text = fs.readFileSync(file, 'utf8');
    const re = /\]\(([^)#\s]+)(?:#[^)]*)?\)/g;
    let m;
    while ((m = re.exec(text))) {
      const link = m[1];
      if (/^(https?:|mailto:|#)/.test(link)) continue;
      const target = path.resolve(path.dirname(file), decodeURI(link));
      if (!fs.existsSync(target)) {
        issues.push('链接不存在: ' + path.relative(ROOT, file) + ' -> ' + link);
      }
    }
  });

  // 6. WXML 配对
  wxmlFiles.forEach((file) => {
    const text = fs.readFileSync(file, 'utf8');
    checkWxml(text).forEach((msg) => {
      issues.push('WXML: ' + path.relative(ROOT, file) + ' — ' + msg);
    });
  });

  console.log('check-integrity: JS ' + jsFiles.length + ' / JSON ' + jsonFiles.length +
    ' / MD ' + mdFiles.length + ' / WXML ' + wxmlFiles.length);
  if (issues.length === 0) {
    console.log('✓ 语法/JSON/require/组件路径/链接/WXML 全部通过');
    process.exit(0);
  }
  console.error('✗ 发现 ' + issues.length + ' 个问题：');
  issues.slice(0, 60).forEach((msg) => console.error('  ' + msg));
  if (issues.length > 60) console.error('  …其余 ' + (issues.length - 60) + ' 个省略');
  process.exit(1);
}

try {
  main();
} catch (error) {
  console.error('check-integrity 环境错误: ' + error.message);
  process.exit(2);
}
