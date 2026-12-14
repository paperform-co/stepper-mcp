#!/usr/bin/env node
// Checks the plugin manifests, MCP config and skills in this repo.
// Set BASE_SHA (the PR base) to also require a plugin.json version bump when
// .claude-plugin/ or skills/ changed; leave it unset on push to main.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const errors = [];
const fail = (msg) => errors.push(msg);

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`${path}: not valid JSON (${e.message})`);
    return null;
  }
}

const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';

const manifestPath = '.claude-plugin/plugin.json';
if (existsSync(manifestPath)) {
  const manifest = readJson(manifestPath);
  if (manifest) {
    for (const field of ['name', 'version', 'description']) {
      if (!isNonEmptyString(manifest[field])) fail(`${manifestPath}: "${field}" is missing or empty`);
    }
    if (isNonEmptyString(manifest.name) && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(manifest.name)) {
      fail(`${manifestPath}: "name" must be kebab-case`);
    }
    if (isNonEmptyString(manifest.version) && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(manifest.version)) {
      fail(`${manifestPath}: "version" must be semver (got "${manifest.version}")`);
    }
  }
  console.log(`checked ${manifestPath}`);
}

// .mcp.json is Claude Code's file; mcp.json is the same shape for Cursor and the MCP directories.
for (const mcpPath of ['.mcp.json', 'mcp.json']) {
  if (!existsSync(mcpPath)) continue;
  const config = readJson(mcpPath);
  if (!config) continue;
  const servers = config.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers) || Object.keys(servers).length === 0) {
    fail(`${mcpPath}: "mcpServers" must be a non-empty object`);
    continue;
  }
  for (const [name, server] of Object.entries(servers)) {
    const where = `${mcpPath}: server "${name}"`;
    if (!server || typeof server !== 'object') {
      fail(`${where} must be an object`);
    } else if ('command' in server) {
      if (!isNonEmptyString(server.command)) fail(`${where}: "command" must be a non-empty string`);
      if ('args' in server && !Array.isArray(server.args)) fail(`${where}: "args" must be an array`);
    } else if ('url' in server) {
      if (!isNonEmptyString(server.url)) fail(`${where}: "url" must be a non-empty string`);
      if (!['http', 'sse'].includes(server.type)) fail(`${where}: "type" must be "http" or "sse" for a url server`);
    } else {
      fail(`${where}: needs "command" (stdio) or "url" + "type" (remote)`);
    }
  }
  console.log(`checked ${mcpPath}`);
}

function frontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end === -1) return null;
  const fields = {};
  const body = lines.slice(1, end);
  for (let i = 0; i < body.length; i++) {
    const m = body[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (/^[|>][+-]?$/.test(value)) {
      const block = [];
      while (i + 1 < body.length && (/^\s+\S/.test(body[i + 1]) || body[i + 1].trim() === '')) block.push(body[++i].trim());
      value = block.join(' ').trim();
    } else if (/^(['"]).*\1$/.test(value)) {
      value = value.slice(1, -1);
    }
    fields[m[1]] = value;
  }
  return fields;
}

if (existsSync('skills')) {
  const skillDirs = readdirSync('skills', { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const dir of skillDirs) {
    const path = `skills/${dir.name}/SKILL.md`;
    if (!existsSync(path)) {
      fail(`${path}: missing`);
      continue;
    }
    const fields = frontmatter(readFileSync(path, 'utf8'));
    if (!fields) {
      fail(`${path}: no YAML frontmatter (must start with a --- block)`);
      continue;
    }
    for (const field of ['name', 'description']) {
      if (!isNonEmptyString(fields[field])) fail(`${path}: frontmatter "${field}" is missing or empty`);
    }
  }
  console.log(`checked ${skillDirs.length} skill(s)`);
}

const base = process.env.BASE_SHA;
if (base && existsSync(manifestPath)) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  const changed = git('diff', '--name-only', `${base}...HEAD`, '--', '.claude-plugin', 'skills').split('\n').filter(Boolean);
  if (changed.length > 0) {
    let baseVersion = null;
    try {
      baseVersion = JSON.parse(git('show', `${base}:${manifestPath}`)).version ?? null;
    } catch {
      // plugin.json is new in this PR, so there is no earlier version to have bumped.
    }
    const headVersion = JSON.parse(readFileSync(manifestPath, 'utf8')).version;
    if (baseVersion !== null && baseVersion === headVersion) {
      fail(
        `${manifestPath}: version is still ${headVersion} but these changed: ${changed.join(', ')}. ` +
          'Bump "version" so installed copies pick up the change.',
      );
    }
  }
  console.log(`checked version bump against ${base.slice(0, 12)} (${changed.length} plugin file(s) changed)`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`::error::${e}`);
  process.exit(1);
}
console.log('plugin checks passed');
