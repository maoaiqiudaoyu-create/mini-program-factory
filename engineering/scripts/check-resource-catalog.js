#!/usr/bin/env node
/**
 * check-resource-catalog.js · RESOURCE_CATALOG.json（公开启动版）结构与配置校验（只读）
 * 0=目录格式合法（就绪阻塞照实报告，不影响退出码）；1=目录已加载但结构/配置违规；
 * 2=参数或环境错误（文件缺失、不可读、JSON 解析失败、参数缺值或未知参数）。
 * 通过只表示 candidate.v2 结构、验证配置、依赖闭包与证据归属校验通过；
 * 不表示资源可运行、宿主兼容、许可获准或真实服务已验证。
 * 本脚本不写任何文件；结果文件由测试或报告工具生成。
 *
 * 用法：node engineering/scripts/check-resource-catalog.js [--catalog <path>] [--json]
 * 默认校验仓库根 RESOURCE_CATALOG.json；--catalog 指定隔离输入；--json 输出完整结构化结果到 stdout。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const DEFAULT_CATALOG = path.join(ROOT, 'RESOURCE_CATALOG.json');
const SCHEMA = 'resource-catalog.candidate.v2';
const MACHINE = new Set(['candidate','verification-only','reference-only','planning-only','not-ready']);
const STAGES = new Set(['A','B','C']);
const LEVELS = new Set(['static','node','simulator','devtools','device','realService']);
const STATUSES = new Set(['not-run','failed','partial','passed','unknown']);
const DEP_KINDS = new Set(['resource-ref','file-ref','node-builtin','third-party','host-capability','wx-api','tool-ref']);
const RESULT_KINDS = new Set(['test-source','check-script','acceptance-report','generated-result','license-file']);
const RESULT_ONLY = new Set(['acceptance-report','generated-result']);
const LICENSES = new Set(['unknown','review-required','cleared-with-conditions','cleared','denied']);
// V4：实现形态只按精确值判定；新增形态必须先登记到本集合，不得用子串或正则推断。
// A02-4：style-package、style-package+function、snippets、alias+docs 经隔离验证后正式登记（均为非豁免形态，宿主门槛 resource）。
const IMPLEMENTATION_KINDS = new Set(['pure-function','planning-doc','web-esm-example','node-example','component','client-adapter','client-adapter+pure-function','page-template','style-package','style-package+function','snippets','alias+docs']);
const HOST_EXEMPT_KINDS = new Set(['pure-function','planning-doc','web-esm-example','node-example']);
const EXAMPLE_KINDS = new Set(['web-esm-example','node-example']);
// V3：构成真实服务条件的宿主能力集合；集合外的host-capability只是宿主条件，不强制服务验证。
const SERVICE_CAPABILITIES = new Set(['app.request']);

function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validId(id) { return typeof id === 'string' && /^[a-z][a-z0-9-]*(?::[a-z0-9-]+)?$/.test(id); }
function validFile(root, file) {
  if (typeof file !== 'string' || !file || path.isAbsolute(file) || file.includes('..')) return false;
  const absolute = path.join(root, file);
  return fs.existsSync(absolute) && fs.statSync(absolute).isFile();
}
function issue(code, path, detail, chain, cause) {
  const value = { code, path };
  if (detail !== undefined) value.detail = detail;
  if (chain) value.chain = chain;
  if (cause) value.cause = cause;
  return value;
}
function emptyDerived() { return { hostVerified: false, serviceVerified: false, taskEligible: false, cEligible: false, licensePermitted: false, productionReady: false }; }
function requirements(entry, runtime) {
  const implementation = isObject(entry) && isObject(entry.implementation) ? entry.implementation : {};
  const declared = isObject(entry) && isObject(entry.verificationRequirements) ? entry.verificationRequirements : {};
  const isPage = entry.family === 'page-templates';
  const kind = typeof implementation.kind === 'string' ? implementation.kind : null;
  const kindExempt = kind !== null && HOST_EXEMPT_KINDS.has(kind);
  const defaultHost = isPage ? (entry.integrationStage === 'A' ? 'not-required' : 'page') : kindExempt ? 'not-required' : 'resource';
  const host = declared.host !== undefined ? declared.host : defaultHost;
  const hasRequest = runtime.some(dep => isObject(dep) && dep.kind === 'host-capability');
  const serviceCapabilities = runtime
    .filter(dep => isObject(dep) && dep.kind === 'host-capability' && SERVICE_CAPABILITIES.has(dep.name) && dep.required !== false)
    .map(dep => dep.name);
  // 服务默认策略（保持保守口径）：只要存在宿主能力，省略 service 即为 if-host-capability；
  // 仅集合外宿主能力时，显式 not-required 合法，但省略仍走保守默认并要求服务证据。
  const service = declared.service !== undefined ? declared.service : (hasRequest ? 'if-host-capability' : 'not-required');
  const hostScope = declared.hostScope !== undefined ? declared.hostScope : (host === 'not-required' ? null : { kind: host === 'page' ? 'page' : 'resource', id: entry.id });
  const serviceScope = declared.serviceScope !== undefined ? declared.serviceScope : { kind: isPage ? 'page' : 'resource', id: entry.id };
  return { host, service, hostScope, serviceScope, hasRequest, serviceCapabilities };
}
function allowedScopes(entry, req) {
  const implementation = entry.implementation || {};
  if (Array.isArray(implementation.evidenceScopes)) return implementation.evidenceScopes;
  const scopes = [{ kind: entry.family === 'page-templates' ? 'page' : 'resource', id: entry.id }, { kind: 'domain', id: entry.id }];
  const capabilities = Array.isArray(implementation.evidenceCapabilities) ? implementation.evidenceCapabilities : [];
  for (const capability of capabilities) scopes.push({ kind: 'capability', id: capability });
  if (req.hostScope) scopes.push(req.hostScope);
  if (req.serviceScope) scopes.push(req.serviceScope);
  return scopes;
}

const SCOPE_KINDS = new Set(['resource','page','domain','capability','example','planning-doc']);
function scopeShapeValid(scope) {
  return isObject(scope) && typeof scope.kind === 'string' && typeof scope.id === 'string';
}
function validateEvidenceScope(scope, entry, capabilities, scopePath) {
  if (!scopeShapeValid(scope)) return issue('EVIDENCE_SCOPE_DECLARATION_REQUIRED', scopePath, scope);
  if (!SCOPE_KINDS.has(scope.kind)) return issue('EVIDENCE_SCOPE_KIND_INVALID', scopePath + '.kind', scope.kind);
  if (!validId(scope.id)) return issue('EVIDENCE_SCOPE_ID_INVALID', scopePath + '.id', scope.id);
  const kind = entry.implementation && entry.implementation.kind || '';
  if (scope.kind === 'page' && (entry.family !== 'page-templates' || scope.id !== entry.id)) return issue('EVIDENCE_SCOPE_OWNERSHIP_MISMATCH', scopePath, scope);
  if (scope.kind === 'resource' && (entry.family === 'page-templates' || scope.id !== entry.id)) return issue('EVIDENCE_SCOPE_OWNERSHIP_MISMATCH', scopePath, scope);
  if (scope.kind === 'domain' && scope.id !== entry.id) return issue('EVIDENCE_SCOPE_OWNERSHIP_MISMATCH', scopePath, scope);
  if (scope.kind === 'capability' && !capabilities.includes(scope.id)) return issue('EVIDENCE_CAPABILITY_UNDECLARED', scopePath, scope.id);
  if (scope.kind === 'example' && !EXAMPLE_KINDS.has(kind)) return issue('EVIDENCE_SCOPE_KIND_INVALID', scopePath + '.kind', scope.kind);
  if (scope.kind === 'planning-doc' && kind !== 'planning-doc') return issue('EVIDENCE_SCOPE_KIND_INVALID', scopePath + '.kind', scope.kind);
  return null;
}
function validateHostScope(entry, req, scopePath, explicitlyDeclared) {
  if (req.host === 'not-required') {
    if (explicitlyDeclared) return issue('HOST_SCOPE_NOT_APPLICABLE', scopePath, req.hostScope);
    return null;
  }
  if (!scopeShapeValid(req.hostScope) || !validId(req.hostScope.id)) return issue('HOST_SCOPE_TYPE_INVALID', scopePath, req.hostScope);
  const expectedKind = req.host === 'page' ? 'page' : 'resource';
  if (req.hostScope.kind !== expectedKind || req.hostScope.id !== entry.id) return issue('HOST_SCOPE_MISMATCH', scopePath, { expected: { kind: expectedKind, id: entry.id }, actual: req.hostScope });
  return null;
}
function validateServiceScope(entry, req, scopePath, explicitlyDeclared) {
  if (req.service === 'not-required') {
    if (explicitlyDeclared) return issue('SERVICE_SCOPE_NOT_APPLICABLE', scopePath, req.serviceScope);
    return null;
  }
  if (!scopeShapeValid(req.serviceScope) || !validId(req.serviceScope.id)) return issue('SERVICE_SCOPE_TYPE_INVALID', scopePath, req.serviceScope);
  const page = entry.family === 'page-templates';
  const validKind = page ? req.serviceScope.kind === 'page' : ['resource','domain'].includes(req.serviceScope.kind);
  if (!validKind || req.serviceScope.id !== entry.id) return issue('SERVICE_SCOPE_MISMATCH', scopePath, { expectedId: entry.id, actual: req.serviceScope });
  return null;
}

function localValidate(entry, index, root) {
  const errors = [];
  const blockers = [];
  const warnings = [];
  const requiredRefs = [];
  const optionalRefs = [];
  const path = `entries[${index}]`;
  if (!isObject(entry)) {
    errors.push(issue('ENTRY_OBJECT_REQUIRED', path, typeof entry));
    return { entry, index, errors, blockers, warnings, requiredRefs, optionalRefs, req: requirements({}, []), hostProof: false, serviceProof: false, licenseProof: false };
  }
  if (!validId(entry.id)) errors.push(issue('INVALID_ENTRY_ID', path + '.id', entry.id));
  if (typeof entry.family !== 'string' || !entry.family) errors.push(issue('ENTRY_FAMILY_REQUIRED', path + '.family', entry.family));
  if (entry.schemaVersion !== undefined && entry.schemaVersion !== SCHEMA) errors.push(issue('ENTRY_SCHEMA_VERSION_INVALID', path + '.schemaVersion', entry.schemaVersion));
  if (!MACHINE.has(entry.machineSelection)) errors.push(issue('INVALID_MACHINE_SELECTION', path + '.machineSelection', entry.machineSelection));
  if (entry.family === 'page-templates' && !STAGES.has(entry.integrationStage)) errors.push(issue('INVALID_INTEGRATION_STAGE', path + '.integrationStage', entry.integrationStage));
  if (entry.family !== 'page-templates' && entry.integrationStage !== null) errors.push(issue('RESOURCE_STAGE_NOT_APPLICABLE', path + '.integrationStage', entry.integrationStage));
  if (entry.machineSelection !== 'candidate' && entry.integrationStage === 'C') errors.push(issue('SELF_SELECTION_NOT_CANDIDATE', path + '.machineSelection', entry.machineSelection));
  if (entry.machineSelection !== 'candidate') blockers.push(issue('SELF_MACHINE_RESTRICTED', path + '.machineSelection', entry.machineSelection, [entry.id]));
  if (!isObject(entry.source)) errors.push(issue('SOURCE_OBJECT_REQUIRED', path + '.source'));
  if (!isObject(entry.compatibility)) errors.push(issue('COMPATIBILITY_OBJECT_REQUIRED', path + '.compatibility'));
  if (!isObject(entry.implementation) || !Array.isArray(entry.implementation.paths)) {
    errors.push(issue('IMPLEMENTATION_PATHS_REQUIRED', path + '.implementation.paths'));
  } else {
    entry.implementation.paths.forEach((file, fileIndex) => {
      if (!validFile(root, file)) errors.push(issue('IMPLEMENTATION_FILE_NOT_FOUND', `${path}.implementation.paths[${fileIndex}]`, file));
    });
  }
  // V4：在派生宿主要求之前校验实现形态的类型与受支持值；缺失、错误类型或未知值不得取得任何豁免。
  const kindValue = isObject(entry.implementation) ? entry.implementation.kind : undefined;
  if (typeof kindValue !== 'string' || !IMPLEMENTATION_KINDS.has(kindValue)) {
    errors.push(issue('IMPLEMENTATION_KIND_INVALID', path + '.implementation.kind', typeof kindValue === 'string' ? kindValue : kindValue === undefined ? '<missing>' : String(kindValue)));
  }
  const dependencies = entry.dependencies;
  if (!isObject(dependencies) || !Array.isArray(dependencies.runtime) || !Array.isArray(dependencies.generation) || !Array.isArray(dependencies.test)) {
    errors.push(issue('DEPENDENCY_COLLECTIONS_REQUIRED', path + '.dependencies'));
  }
  const runtime = isObject(dependencies) && Array.isArray(dependencies.runtime) ? dependencies.runtime : [];
  runtime.forEach((dep, depIndex) => {
    const depPath = `${path}.dependencies.runtime[${depIndex}]`;
    if (!isObject(dep) || !DEP_KINDS.has(dep.kind)) {
      errors.push(issue('DEPENDENCY_TYPE_REQUIRED', depPath, dep));
      return;
    }
    if (dep.kind === 'resource-ref') {
      if (!validId(dep.id)) { errors.push(issue('INVALID_RESOURCE_ID', depPath + '.id', dep.id)); return; }
      if (!['in-catalog','external-pending'].includes(dep.resolution)) { errors.push(issue('INVALID_RESOURCE_RESOLUTION', depPath + '.resolution', dep.resolution)); return; }
      const required = dep.required !== false;
      if (dep.resolution === 'in-catalog' && required) requiredRefs.push({ id: dep.id, path: depPath });
      if (dep.resolution === 'in-catalog' && !required) optionalRefs.push({ id: dep.id, path: depPath });
      if (dep.resolution === 'external-pending') {
        const diagnostic = issue('UNMIGRATED_DEPENDENCY', depPath, dep.id, [entry.id, dep.id]);
        if (required) blockers.push(diagnostic); else warnings.push(diagnostic);
      }
      if (!required) warnings.push(issue('OPTIONAL_REFERENCE_NOT_IN_READINESS', depPath, dep.id, [entry.id, dep.id]));
    } else if (dep.kind === 'file-ref') {
      if (!validFile(root, dep.path)) errors.push(issue('FILE_NOT_FOUND', depPath + '.path', dep.path));
    } else if (!dep.name) errors.push(issue('DEPENDENCY_NAME_REQUIRED', depPath + '.name', dep.kind));
  });
  for (const [collection, relations] of [['generation', isObject(dependencies) && Array.isArray(dependencies.generation) ? dependencies.generation : []], ['test', isObject(dependencies) && Array.isArray(dependencies.test) ? dependencies.test : []]]) {
    relations.forEach((relation, relationIndex) => {
      const relationPath = `${path}.dependencies.${collection}[${relationIndex}]`;
      if (!isObject(relation)) { errors.push(issue('TEST_OR_GENERATION_TYPE_REQUIRED', relationPath, relation)); return; }
      if (relation.kind === 'file-ref') {
        if (!validFile(root, relation.path)) errors.push(issue('TEST_OR_GENERATION_FILE_NOT_FOUND', relationPath + '.path', relation.path));
      } else if (relation.kind === 'tool-ref') {
        if (!relation.name) errors.push(issue('GENERATION_TOOL_NAME_REQUIRED', relationPath + '.name'));
      } else if (relation.kind === 'resource-ref') {
        if (!validId(relation.id)) errors.push(issue('INVALID_TEST_RESOURCE_ID', relationPath + '.id', relation.id));
      } else errors.push(issue('TEST_OR_GENERATION_TYPE_REQUIRED', relationPath, relation));
    });
  }
  const req = requirements(entry, runtime);
  const hasVerificationConfig = Object.prototype.hasOwnProperty.call(entry, 'verificationRequirements');
  const declaredRequirements = isObject(entry.verificationRequirements) ? entry.verificationRequirements : {};
  if (hasVerificationConfig && !isObject(entry.verificationRequirements)) errors.push(issue('VERIFICATION_REQUIREMENTS_OBJECT_REQUIRED', path + '.verificationRequirements', entry.verificationRequirements));
  if (!['not-required','resource','page'].includes(req.host)) errors.push(issue('HOST_REQUIREMENT_INVALID', path + '.verificationRequirements.host', req.host));
  if (!['not-required','if-host-capability','required'].includes(req.service)) errors.push(issue('SERVICE_REQUIREMENT_INVALID', path + '.verificationRequirements.service', req.service));
  // V3：必需服务能力不能用可选配置取消对应验证；冲突声明返回字段定位诊断并关闭相关派生资格。
  if (req.serviceCapabilities.length > 0 && declaredRequirements.service === 'not-required') {
    errors.push(issue('SERVICE_REQUIREMENT_CONFLICT', path + '.verificationRequirements.service', { requiredServiceCapabilities: req.serviceCapabilities, declared: 'not-required' }));
  }
  const implementationKind = entry.implementation && entry.implementation.kind || '';
  if (entry.family === 'page-templates' && entry.integrationStage !== 'A' && req.host !== 'page') errors.push(issue('PAGE_HOST_REQUIREMENT_TOO_WEAK', path + '.verificationRequirements.host', req.host));
  if (entry.family === 'page-templates' && entry.integrationStage === 'A' && !['not-required','page'].includes(req.host)) errors.push(issue('PAGE_HOST_REQUIREMENT_INVALID_FOR_A', path + '.verificationRequirements.host', req.host));
  if (entry.family !== 'page-templates' && req.host === 'page') errors.push(issue('HOST_REQUIREMENT_FAMILY_MISMATCH', path + '.verificationRequirements.host', req.host));
  if (entry.family !== 'page-templates' && req.host === 'not-required' && !HOST_EXEMPT_KINDS.has(implementationKind)) errors.push(issue('HOST_NOT_REQUIRED_NOT_ALLOWED', path + '.verificationRequirements.host', implementationKind));
  const hostScopeDeclared = Object.prototype.hasOwnProperty.call(declaredRequirements, 'hostScope');
  const serviceScopeDeclared = Object.prototype.hasOwnProperty.call(declaredRequirements, 'serviceScope');
  const hostScopeError = validateHostScope(entry, req, path + '.verificationRequirements.hostScope', hostScopeDeclared);
  const serviceScopeError = validateServiceScope(entry, req, path + '.verificationRequirements.serviceScope', serviceScopeDeclared);
  if (hostScopeError) errors.push(hostScopeError);
  if (serviceScopeError) errors.push(serviceScopeError);
  const capabilities = isObject(entry.implementation) && Array.isArray(entry.implementation.evidenceCapabilities) ? entry.implementation.evidenceCapabilities : [];
  if (isObject(entry.implementation) && Object.prototype.hasOwnProperty.call(entry.implementation, 'evidenceCapabilities')) {
    if (!Array.isArray(entry.implementation.evidenceCapabilities)) errors.push(issue('EVIDENCE_CAPABILITIES_ARRAY_REQUIRED', path + '.implementation.evidenceCapabilities'));
    else entry.implementation.evidenceCapabilities.forEach((capability, capabilityIndex) => {
      if (!validId(capability)) errors.push(issue('EVIDENCE_CAPABILITY_ID_INVALID', `${path}.implementation.evidenceCapabilities[${capabilityIndex}]`, capability));
    });
  }
  if (isObject(entry.implementation) && Object.prototype.hasOwnProperty.call(entry.implementation, 'evidenceScopes') && !Array.isArray(entry.implementation.evidenceScopes)) errors.push(issue('EVIDENCE_SCOPES_ARRAY_REQUIRED', path + '.implementation.evidenceScopes'));
  const scopes = allowedScopes(entry, req);
  const scopeKeys = new Set();
  scopes.forEach((scope, scopeIndex) => {
    const scopeError = validateEvidenceScope(scope, entry, capabilities, `${path}.implementation.evidenceScopes[${scopeIndex}]`);
    if (scopeError) errors.push(scopeError);
    else scopeKeys.add(scope.kind + '\0' + scope.id);
  });
  const evidence = Array.isArray(entry.evidence) ? entry.evidence : [];
  if (!Array.isArray(entry.evidence)) errors.push(issue('EVIDENCE_ARRAY_REQUIRED', path + '.evidence'));
  const proof = new Set();
  const groups = new Map();
  evidence.forEach((record, recordIndex) => {
    const recordPath = `${path}.evidence[${recordIndex}]`;
    const recordErrorsBefore = errors.length;
    if (!isObject(record)) { errors.push(issue('EVIDENCE_RECORD_REQUIRED', recordPath)); return; }
    if (!LEVELS.has(record.level)) errors.push(issue('EVIDENCE_LEVEL_INVALID', recordPath + '.level', record.level));
    if (!STATUSES.has(record.status)) errors.push(issue('EVIDENCE_STATUS_INVALID', recordPath + '.status', record.status));
    if (!isObject(record.scope) || typeof record.scope.kind !== 'string' || typeof record.scope.id !== 'string') {
      errors.push(issue('EVIDENCE_SCOPE_REQUIRED', recordPath + '.scope', record.scope));
    } else if (!scopeKeys.has(record.scope.kind + '\0' + record.scope.id)) {
      errors.push(issue('EVIDENCE_SCOPE_MISMATCH', recordPath + '.scope', record.scope));
    }
    const pointers = Array.isArray(record.pointers) ? record.pointers : [];
    if (!Array.isArray(record.pointers)) errors.push(issue('EVIDENCE_POINTERS_ARRAY_REQUIRED', recordPath + '.pointers'));
    pointers.forEach((pointer, pointerIndex) => {
      const pointerPath = `${recordPath}.pointers[${pointerIndex}]`;
      if (!isObject(pointer) || !RESULT_KINDS.has(pointer.kind)) errors.push(issue('EVIDENCE_POINTER_KIND_INVALID', pointerPath, pointer));
      if (!isObject(pointer) || !validFile(root, pointer.path)) errors.push(issue('EVIDENCE_POINTER_NOT_FOUND', pointerPath + '.path', pointer && pointer.path));
    });
    if (record.status === 'not-run' && pointers.length > 0) errors.push(issue('NOT_RUN_WITH_RESULT_POINTER', recordPath, record.level));
    if (['failed','partial','passed'].includes(record.status)) {
      if (pointers.length === 0) errors.push(issue('EVIDENCE_WITHOUT_POINTER', recordPath, record.level));
      if (!pointers.some(pointer => isObject(pointer) && RESULT_ONLY.has(pointer.kind))) errors.push(issue('EVIDENCE_RESULT_POINTER_REQUIRED', recordPath, record.level));
    }
    if (record.status === 'passed' && isObject(record.scope) && record.scope.kind === 'domain' && isObject(entry.implementation) && (entry.implementation.missing || []).length > 0) {
      errors.push(issue('DOMAIN_OVERCLAIM', recordPath, record.scope.id));
    }
    if (isObject(record.scope)) {
      const key = record.level + '\0' + record.scope.kind + '\0' + record.scope.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ record, recordIndex });
    }
    if (errors.length === recordErrorsBefore && record.status === 'passed') proof.add(record.level + '\0' + record.scope.kind + '\0' + record.scope.id);
  });
  for (const [key, records] of groups) {
    const statuses = new Set(records.map(item => item.record.status));
    if (statuses.size > 1) {
      errors.push(issue('EVIDENCE_CONFLICT', `${path}.evidence`, { key, statuses: [...statuses] }));
      proof.delete(key);
    }
  }
  const hostProof = req.host === 'not-required' || (req.hostScope && proof.has('devtools\0' + req.hostScope.kind + '\0' + req.hostScope.id));
  // V3：必需服务能力直接抬高needsService，声明与默认策略都不能取消对应证明。
  const needsService = req.serviceCapabilities.length > 0 || req.service === 'required' || (req.service === 'if-host-capability' && req.hasRequest);
  const serviceProof = !needsService || (req.serviceScope && proof.has('realService\0' + req.serviceScope.kind + '\0' + req.serviceScope.id));
  const license = entry.license;
  let licenseProof = false;
  if (!isObject(license)) errors.push(issue('LICENSE_OBJECT_REQUIRED', path + '.license'));
  else {
    if (!LICENSES.has(license.status)) errors.push(issue('LICENSE_STATUS_INVALID', path + '.license.status', license.status));
    const pointers = Array.isArray(license.evidencePointers) ? license.evidencePointers : [];
    if (!Array.isArray(license.evidencePointers)) errors.push(issue('LICENSE_POINTERS_ARRAY_REQUIRED', path + '.license.evidencePointers'));
    pointers.forEach((pointer, pointerIndex) => {
      const pointerPath = `${path}.license.evidencePointers[${pointerIndex}]`;
      if (!isObject(pointer) || pointer.kind !== 'license-file') errors.push(issue('LICENSE_POINTER_KIND_INVALID', pointerPath, pointer));
      if (!isObject(pointer) || !validFile(root, pointer.path)) errors.push(issue('LICENSE_POINTER_NOT_FOUND', pointerPath + '.path', pointer && pointer.path));
    });
    if (['cleared','cleared-with-conditions'].includes(license.status) && pointers.length === 0) errors.push(issue('LICENSE_PROOF_MISSING', path + '.license', entry.id));
    licenseProof = ['cleared','cleared-with-conditions'].includes(license.status) && pointers.length > 0;
  }
  return { entry, index, errors, blockers, warnings, requiredRefs, optionalRefs, req, hostProof, serviceProof, needsService, licenseProof };
}
function validateCatalog(catalog, options) {
  const root = (options && options.root) || ROOT;
  const topLevelErrors = [];
  if (!isObject(catalog)) {
    return { schemaVersion: null, formatValid: false, topLevelErrors: [issue('CATALOG_OBJECT_REQUIRED', 'catalog', catalog)], entries: [] };
  }
  if (catalog.schemaVersion !== SCHEMA) topLevelErrors.push(issue('UNSUPPORTED_SCHEMA_VERSION', 'catalog.schemaVersion', catalog.schemaVersion));
  if (!Array.isArray(catalog.entries)) {
    topLevelErrors.push(issue('ENTRIES_ARRAY_REQUIRED', 'catalog.entries', catalog.entries));
    return { schemaVersion: catalog.schemaVersion, formatValid: false, topLevelErrors, entries: [] };
  }
  if (catalog.entries.length === 0) topLevelErrors.push(issue('EMPTY_CATALOG', 'catalog.entries'));
  const buckets = new Map();
  catalog.entries.forEach((entry, index) => {
    if (!isObject(entry) || !validId(entry.id)) return;
    if (!buckets.has(entry.id)) buckets.set(entry.id, []);
    buckets.get(entry.id).push(index);
  });
  for (const [id, indices] of buckets) {
    if (indices.length > 1) topLevelErrors.push(issue('DUPLICATE_ID', 'catalog.entries', id, indices));
  }
  const locals = catalog.entries.map((entry, index) => localValidate(entry, index, root));
  const memo = new Map();
  function evaluate(index, trailIndices, trailIds) {
    if (memo.has(index)) return memo.get(index);
    const local = locals[index];
    const entry = local.entry;
    const id = isObject(entry) ? entry.id : `entries[${index}]`;
    if (!isObject(entry)) {
      const invalid = { id, formatValid: false, errors: [...local.errors], blockers: [...local.blockers], warnings: [...local.warnings], derived: emptyDerived() };
      memo.set(index, invalid);
      return invalid;
    }
    const errors = [...local.errors];
    const blockers = [...local.blockers];
    const warnings = [...local.warnings];
    for (const ref of local.optionalRefs) {
      const chain = [...trailIds, ref.id];
      const targetIndices = buckets.get(ref.id) || [];
      if (targetIndices.length === 0) errors.push(issue('MISSING_RESOURCE_REF', ref.path, ref.id, chain));
      else if (targetIndices.length > 1) errors.push(issue('AMBIGUOUS_RESOURCE_REF', ref.path, ref.id, chain));
      else warnings.push(issue('OPTIONAL_REFERENCE_NOT_IN_READINESS', ref.path, ref.id, chain));
    }
    for (const ref of [...local.requiredRefs].sort((a, b) => a.id.localeCompare(b.id))) {
      const chain = [...trailIds, ref.id];
      const targetIndices = buckets.get(ref.id) || [];
      if (targetIndices.length === 0) {
        errors.push(issue('MISSING_RESOURCE_REF', ref.path, ref.id, chain));
        continue;
      }
      if (targetIndices.length > 1) {
        errors.push(issue('AMBIGUOUS_RESOURCE_REF', ref.path, ref.id, chain));
        continue;
      }
      const targetIndex = targetIndices[0];
      if (trailIndices.includes(targetIndex)) {
        errors.push(issue('DEPENDENCY_CYCLE', ref.path, ref.id, chain));
        continue;
      }
      const targetEntry = locals[targetIndex].entry;
      const target = evaluate(targetIndex, [...trailIndices, targetIndex], [...trailIds, targetEntry.id]);
      const rebase = (chain) => {
        const source = Array.isArray(chain) && chain.length ? chain : [targetEntry.id];
        const targetPosition = source.indexOf(targetEntry.id);
        const suffix = targetPosition >= 0 ? source.slice(targetPosition) : [targetEntry.id, ...source];
        return [...trailIds, targetEntry.id, ...suffix.slice(1)];
      };
      for (const targetError of target.errors) {
        const propagatedCode = ['DEPENDENCY_CYCLE','PLANNING_DEPENDENCY'].includes(targetError.code) ? targetError.code : 'DEPENDENCY_INVALID';
        errors.push(issue(propagatedCode, ref.path, targetError.code, rebase(targetError.chain), targetError));
      }
      for (const targetBlocker of target.blockers) {
        blockers.push(issue(targetBlocker.code, ref.path, targetBlocker.detail, rebase(targetBlocker.chain), targetBlocker));
      }
      const targetPath = chain;
      if (targetEntry.machineSelection === 'verification-only') blockers.push(issue('EXPERIMENTAL_DEPENDENCY', ref.path, targetEntry.id, targetPath));
      else if (targetEntry.machineSelection === 'planning-only') errors.push(issue('PLANNING_DEPENDENCY', ref.path, targetEntry.id, targetPath));
      else if (targetEntry.machineSelection === 'reference-only') blockers.push(issue('REFERENCE_ONLY_DEPENDENCY', ref.path, targetEntry.id, targetPath));
      else if (targetEntry.machineSelection === 'not-ready') blockers.push(issue('DEPENDENCY_NOT_READY', ref.path, targetEntry.id, targetPath));
      else if (targetEntry.machineSelection === 'candidate') {
        if (locals[targetIndex].req.host !== 'not-required' && !target.derived.hostVerified) blockers.push(issue('DEPENDENCY_HOST_NOT_VERIFIED', ref.path, targetEntry.id, targetPath));
        if (locals[targetIndex].needsService && !target.derived.serviceVerified) blockers.push(issue('DEPENDENCY_SERVICE_NOT_VERIFIED', ref.path, targetEntry.id, targetPath));
      }
    }
    let derived = emptyDerived();
    if (errors.length === 0) {
      derived.hostVerified = local.req.host === 'not-required' ? null : local.hostProof;
      derived.serviceVerified = local.needsService ? local.serviceProof : null;
      derived.licensePermitted = local.licenseProof;
      derived.taskEligible = entry.machineSelection === 'candidate' && blockers.length === 0 && local.hostProof && local.serviceProof;
      derived.cEligible = entry.family === 'page-templates' && entry.integrationStage !== 'A' && derived.taskEligible;
      derived.productionReady = derived.taskEligible && derived.licensePermitted && ((entry.implementation && entry.implementation.missing) || []).length === 0 && (entry.family !== 'page-templates' || entry.integrationStage === 'C');
    }
    if (entry.integrationStage === 'C') {
      if (blockers.length > 0) errors.push(issue('PREMATURE_C_DEPENDENCIES', `entries[${index}].integrationStage`, blockers));
      if (!local.hostProof) errors.push(issue('PREMATURE_C_HOST', `entries[${index}].evidence`, id));
      if (local.needsService && !local.serviceProof) errors.push(issue('PREMATURE_C_SERVICE', `entries[${index}].evidence`, id));
      if (errors.length > 0) derived = emptyDerived();
    }
    const result = { id, formatValid: errors.length === 0, errors, blockers, warnings, derived };
    memo.set(index, result);
    return result;
  }
  const entries = locals.map((local, index) => {
    const id = isObject(local.entry) ? local.entry.id : `entries[${index}]`;
    return evaluate(index, [index], [id]);
  });
  if (topLevelErrors.length > 0) entries.forEach(entry => { entry.formatValid = false; entry.derived = emptyDerived(); });
  return {
    schemaVersion: catalog.schemaVersion,
    formatValid: topLevelErrors.length === 0 && entries.every(entry => entry.formatValid),
    topLevelErrors,
    entries,
    evaluationOrder: ['top-level-shape','unique-id-and-reference-resolution','entry-structure-and-implementation-kind','own-verification-config-and-evidence','required-closure-and-cycles','blocking-chains','derived-qualification']
  };
}
module.exports = { validateCatalog, SERVICE_CAPABILITIES, IMPLEMENTATION_KINDS, HOST_EXEMPT_KINDS };

function parseArgs(argv) {
  let catalogPath = null;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--catalog') {
      const value = argv[i + 1];
      if (value === undefined || String(value).trim() === '' || String(value).startsWith('--')) {
        return { error: '--catalog 需要一个非空路径值' };
      }
      catalogPath = value;
      i++;
    } else if (arg === '--json') {
      json = true;
    } else {
      return { error: '未知参数: ' + arg };
    }
  }
  return { catalogPath, json };
}

function describeDetail(detail) {
  if (detail === undefined) return '';
  if (typeof detail === 'string') return ' ' + detail;
  try { return ' ' + JSON.stringify(detail); } catch (_) { return ''; }
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error('check-resource-catalog 参数错误: ' + parsed.error);
    console.error('用法: node engineering/scripts/check-resource-catalog.js [--catalog <path>] [--json]');
    process.exit(2);
  }
  const target = parsed.catalogPath ? path.resolve(ROOT, parsed.catalogPath) : DEFAULT_CATALOG;
  let raw;
  try {
    raw = fs.readFileSync(target, 'utf8');
  } catch (error) {
    console.error('check-resource-catalog 环境错误: 无法读取目录文件 ' + target + ' (' + error.message + ')');
    process.exit(2);
  }
  let catalog;
  try {
    catalog = JSON.parse(raw);
  } catch (error) {
    console.error('check-resource-catalog 环境错误: ' + target + ' 不是合法 JSON (' + error.message + ')');
    process.exit(2);
  }
  const result = validateCatalog(catalog, { root: ROOT });
  if (parsed.json) {
    console.log(JSON.stringify({ catalog: path.relative(ROOT, target) || '.', ...result }, null, 2));
  } else {
    console.log('check-resource-catalog: ' + (path.relative(ROOT, target) || '.') + '（只读校验，未修改任何文件）');
    console.log('共校验 ' + result.entries.length + ' 项条目');
    for (const entry of result.entries) {
      const derived = entry.derived;
      const flags = 'host=' + String(derived.hostVerified) + ' service=' + String(derived.serviceVerified) +
        ' taskEligible=' + derived.taskEligible + ' cEligible=' + derived.cEligible + ' productionReady=' + derived.productionReady;
      const problems = entry.errors.length + entry.blockers.length;
      console.log('  ' + entry.id + ': ' + (entry.formatValid ? '结构合法' : '结构违规') + '，' + flags +
        (problems > 0 ? '（errors=' + entry.errors.length + ' blockers=' + entry.blockers.length + '）' : ''));
      for (const error of entry.errors) {
        console.log('    ✗ ' + error.path + ' ' + error.code + describeDetail(error.detail));
        if (error.chain) console.log('      chain: ' + error.chain.join(' -> '));
      }
      for (const blocker of entry.blockers) {
        console.log('    ⛔ ' + blocker.path + ' ' + blocker.code + describeDetail(blocker.detail));
        if (blocker.chain) console.log('      chain: ' + blocker.chain.join(' -> '));
      }
    }
    for (const topLevel of result.topLevelErrors) {
      console.log('  ✗ 顶层 ' + topLevel.path + ' ' + topLevel.code + describeDetail(topLevel.detail));
    }
  }
  if (result.formatValid) {
    if (!parsed.json) {
      console.log('✓ 目录格式合法（candidate.v2 结构、验证配置、依赖闭包与证据归属通过）');
      console.log('  就绪状态为照实报告：taskEligible/cEligible/productionReady=false 表示未就绪，不是本检查的失败');
      console.log('  仅结构与配置校验通过；运行、宿主兼容、许可实质与真实服务未据此验证');
    }
    process.exit(0);
  }
  if (!parsed.json) console.error('✗ 目录存在 ' + result.topLevelErrors.length + ' 个顶层问题及 ' + result.entries.filter(entry => !entry.formatValid).length + ' 个违规条目');
  process.exit(1);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error('check-resource-catalog 环境/参数错误: ' + error.message);
    process.exit(2);
  }
}
