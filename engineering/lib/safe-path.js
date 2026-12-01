/**
 * engineering/lib/safe-path.js · 名称/词法路径与真实写入边界（脚手架共用）
 *
 * resolveInside/assertName 负责词法包含与名称白名单。
 * realRoot/assertWritePath/assertWriteTargets 负责实际写入前的链接检查：
 *   - cwd 的 realpath 是授权根；
 *   - 根下任一现有 junction/symlink 均拒绝；
 *   - 不存在目标按最近真实祖先复核；
 *   - 不承诺并发替换、其他重解析点、硬链接或写后链接变化的绝对安全。
 */
'use strict';

const fs = require('fs');
const path = require('path');

function isInside(base, target) {
  const relative = path.relative(path.resolve(base), path.resolve(target));
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

/** 名称/词法路径包含检查；实际写入必须另走 assertWritePath。 */
function resolveInside(base, input, options) {
  const opts = options || {};
  const baseAbs = path.resolve(base);
  const target = path.resolve(baseAbs, input || '.');
  if (!isInside(baseAbs, target)) {
    throw new Error('路径越界：' + input + ' 不在 ' + baseAbs + ' 内');
  }
  if (!opts.allowBase && target === baseAbs) {
    throw new Error('目标不能是根目录本身：' + baseAbs);
  }
  return target;
}

/** 名称白名单：小写字母/数字/连字符，且必须以 prefix 开头。 */
function assertName(name, prefix, label) {
  const n = String(name || '');
  if (!/^[a-z0-9-]+$/.test(n)) {
    throw new Error((label || '名称') + '只能包含小写字母/数字/连字符：' + n);
  }
  if (prefix && n.indexOf(prefix) !== 0) {
    throw new Error((label || '名称') + '必须以 ' + prefix + ' 开头：' + n);
  }
  if (n.length > 64) {
    throw new Error((label || '名称') + '过长（>64）');
  }
  return n;
}

/** 用户选定目录的实际含义；根目录必须已存在。 */
function realRoot(base) {
  const root = fs.realpathSync(path.resolve(base));
  if (!fs.statSync(root).isDirectory()) throw new Error('授权根不是目录：' + root);
  return root;
}

function inspectWritePath(root, target, options) {
  const opts = options || {};
  const targetAbs = path.resolve(target);
  if (!isInside(root, targetAbs)) throw new Error('路径越界：' + targetAbs + ' 不在 ' + root + ' 内');
  if (!opts.allowBase && targetAbs === root) throw new Error('目标不能是授权根目录本身：' + root);

  const relative = path.relative(root, targetAbs);
  const segments = relative ? relative.split(path.sep).filter(Boolean) : [];
  let current = root;
  let nearest = root;
  for (const segment of segments) {
    current = path.resolve(current, segment);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error && error.code === 'ENOENT') break;
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new Error('拒绝目录联接/符号链接写入路径：' + current);
    }
    nearest = current;
  }

  // 已存在目标取自身 realpath；不存在目标取最近已存在祖先 realpath。
  const realNearest = fs.realpathSync(nearest);
  if (!isInside(root, realNearest)) {
    throw new Error('真实路径越界：' + targetAbs + ' 解析到 ' + realNearest);
  }
  return targetAbs;
}

/** 实际写入目标检查；base 会先经 realRoot 规范化。 */
function assertWritePath(base, target, options) {
  const root = realRoot(base);
  return inspectWritePath(root, target, options);
}

/** 在创建/覆盖任何目标前，一次性预检本次全部已知写入。 */
function assertWriteTargets(base, targets, options) {
  const root = realRoot(base);
  return targets.map((target) => inspectWritePath(root, target, options));
}

module.exports = {
  isInside,
  resolveInside,
  assertName,
  realRoot,
  assertWritePath,
  assertWriteTargets
};
