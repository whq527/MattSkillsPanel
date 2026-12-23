import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const fingerprint = (value) => createHash('sha256').update(value).digest('hex');

async function distributionFiles(directory, relative = '') {
  const files = [];
  for (const name of (await fs.readdir(path.join(directory, relative))).sort()) {
    const file = path.join(relative, name);
    const fullPath = path.join(directory, file);
    const info = await fs.lstat(fullPath);
    if (info.isDirectory()) {
      files.push(...await distributionFiles(directory, file));
    } else if (info.isFile()) {
      let content = await fs.readFile(fullPath);
      if (file === 'plugin.json') {
        const { version, ...manifest } = JSON.parse(content);
        content = JSON.stringify(manifest);
      }
      files.push([file.split(path.sep).join('/'), fingerprint(content)]);
    } else {
      throw new Error('Unexpected file in the Codex plugin source: ' + fullPath);
    }
  }
  return files;
}

async function readManifest(directory) {
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'plugin.json'), 'utf8'));
  if (manifest.name !== 'matt-panel' || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    throw new Error('Invalid Matt Panel identity or build version in ' + directory);
  }
  return manifest;
}

export async function assignCodexPluginVersion(candidateDir, personalSourceDir) {
  const manifest = await readManifest(candidateDir);
  let prior;
  try {
    prior = await readManifest(personalSourceDir);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return manifest.version;
  }
  const unchanged = await sameCodexDistribution(candidateDir, personalSourceDir);
  const [major, minor, patch] = prior.version.split('.').map(Number);
  manifest.version = unchanged ? prior.version : [major, minor, patch + 1].join('.');
  await fs.writeFile(path.join(candidateDir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest.version;
}

export async function sameCodexDistribution(firstDir, secondDir) {
  const [first, second] = await Promise.all([distributionFiles(firstDir), distributionFiles(secondDir)]);
  return JSON.stringify(first) === JSON.stringify(second);
}
