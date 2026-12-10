import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import schema from '../schemas/locate-output.schema.json' with { type: 'json' };
import { runCodex } from '../core/codex-runner.mjs';
import { UsageError } from '../core/config.mjs';
import { buildRepoMap } from '../core/repo-map.mjs';
import { sliceSources } from '../core/source-slicer.mjs';
import { recordRun } from '../core/telemetry.mjs';

const schemaPath = fileURLToPath(new URL('../schemas/locate-output.schema.json', import.meta.url));

function hasFields(object, names) {
  return object !== null && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === names.length && names.every(name => Object.hasOwn(object, name));
}

function stringList(value) {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function parseResponse(text) {
  let response;
  try {
    response = JSON.parse(text);
  } catch {
    throw new Error('Codex 定位结果不是有效的 JSON');
  }
  const locationSchema = schema.properties.locations.items;
  if (!hasFields(response, schema.required) || typeof response.overview !== 'string' ||
      typeof response.searchScope !== 'string' || !Array.isArray(response.locations) ||
      !stringList(response.gaps) || !stringList(response.suspectedHiddenCouplings)) {
    throw new Error('Codex 定位结果缺少所需字段或包含意外字段');
  }
  for (const location of response.locations) {
    if (!hasFields(location, locationSchema.required) || typeof location.path !== 'string' ||
        typeof location.reason !== 'string' || !locationSchema.properties.relevance.enum.includes(location.relevance) ||
        !Number.isInteger(location.lineStart) || !Number.isInteger(location.lineEnd)) {
      throw new Error('Codex 提供的文件位置格式无效');
    }
  }
  return response;
}

// Render model descriptions as plain text. Only lines read from disk become code blocks.
function prose(value) {
  return value.replace(/\s+/gu, ' ').replace(/[\\`*_{}\[\]<>()#!|~]/gu, '\\$&');
}

function bullets(values) {
  return values.length ? values.map(value => '- ' + prose(value)).join('\n') : '无';
}

function renderPack(data) {
  const sections = [
    '# 定位包', '## 问题', prose(data.question), '## 概览', prose(data.overview),
    '## 搜索范围', prose(data.searchScope), '## 潜在隐式耦合', bullets(data.suspectedHiddenCouplings),
    '## 搜索盲区', bullets(data.gaps), '## 已核对的源码',
  ];
  if (!data.slices.length) sections.push('没有可展示的源码行。');
  for (const slice of data.slices) {
    sections.push(`### ${prose(slice.path)} · ${slice.lineStart}–${slice.lineEnd}`);
    sections.push(...slice.locations.map(location =>
      `- ${prose(location.relevance)} · ${location.lineStart}–${location.lineEnd} · ${prose(location.reason)}`));
    const numbered = slice.lines.map(line => `${line.number} | ${line.text}`).join('\n');
    sections.push('```text\n' + numbered + '\n```');
  }
  if (data.truncations.length) {
    sections.push('## 已截断的行');
    sections.push(...data.truncations.map(row =>
      `- ${prose(row.path)} · ${row.lineStart}–${row.lineEnd} · ${row.reason}`));
  }
  sections.push('## Invalid / Unverified Locations');
  sections.push(...(data.invalidLocations.length ? data.invalidLocations.map(row =>
    `- ${prose(row.path)} · ${row.lineStart}–${row.lineEnd} · ${row.warning}`) : ['无']));
  return sections.join('\n\n');
}

export async function locate(ctx) {
  const { cwd, config, options, positionals } = ctx;
  if (positionals.length !== 1 || !positionals[0].trim()) {
    throw new UsageError('locate 需要一个定位问题，请用引号括起整段问题');
  }
  const question = positionals[0];
  const model = options.model ?? config.locatorModel ?? config.model;
  const effort = options.effort ?? config.locatorEffort ?? 'medium';
  const start = Date.now();
  let tokens;
  let exitCode = 1;
  try {
    const map = await buildRepoMap(cwd, { 'max-tokens': 1500 });
    const prompt = [
      '作为只读 Locator，请搜索当前项目，严禁修改任何文件。只负责定位，由 Architect 负责设计决策。',
      '仅返回指定 JSON 结构。使用相对于项目根目录的路径、从 1 开始的闭区间行号和简短关联理由。不要抄写源码。',
      '主动排查事件总线、依赖注入、配置、Prefab、反射和全局拦截器。说明实际搜索范围，并将未检查或无法证实的事项列入 gaps。',
      '定位问题', question, '项目地图', map.markdown,
    ].join('\n\n');
    const result = await runCodex(ctx, { prompt, model, effort, sandbox: 'read-only', ephemeral: true, schema: schemaPath });
    tokens = result.tokens;
    if (result.exitCode !== 0) {
      throw new Error(`Codex 定位失败（退出码 ${result.exitCode}） ${result.stderr.trim() || result.message}`);
    }
    const { locations, ...description } = parseResponse(result.message);
    const evidence = sliceSources(cwd, locations, {
      maxLines: options['max-lines'], maxTotalLines: options['max-total-lines'],
    });
    const data = { question, ...description, ...evidence };
    const markdown = renderPack(data);
    if (options.out) writeFileSync(resolve(cwd, options.out), markdown + '\n');
    exitCode = 0;
    return { data, markdown };
  } catch (error) {
    if (error instanceof UsageError) exitCode = 2;
    throw error;
  } finally {
    recordRun(ctx, { command: 'locate', durationMs: Date.now() - start, model, effort, tokens, exitCode });
  }
}
