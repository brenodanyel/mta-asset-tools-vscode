const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  BACKUP_DIRECTORY,
  FileConflictError,
  getOutputPath,
  isCompiledFile,
  processAsset,
} = require('../lib/assetProcessor');

async function main() {
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'mta-asset-tools-'));
  const sourcePath = path.join(tempDirectory, 'asset.dff');
  const key = 'test-key';
  const original = Buffer.from('example mta asset contents');

  await fs.writeFile(sourcePath, original);

  assert.equal(isCompiledFile(sourcePath), false);
  assert.equal(getOutputPath(sourcePath, 'compile'), `${sourcePath}_encrypted`);

  const compiled = await processAsset(sourcePath, 'compile', key, {
    hideBackupDirectory: false,
  });

  assert.equal(compiled.outputPath, `${sourcePath}_encrypted`);
  assert.equal(isCompiledFile(compiled.outputPath), true);
  assert.equal(await exists(sourcePath), false);
  assert.equal(await exists(path.join(tempDirectory, BACKUP_DIRECTORY, 'asset.dff')), true);

  const encryptedBytes = await fs.readFile(compiled.outputPath);
  assert.notDeepEqual(encryptedBytes, original);

  await fs.writeFile(sourcePath, 'existing output');
  await assert.rejects(
    processAsset(compiled.outputPath, 'decompile', key, {
      hideBackupDirectory: false,
    }),
    FileConflictError,
  );

  await fs.unlink(sourcePath);

  const decompiled = await processAsset(compiled.outputPath, 'decompile', key, {
    hideBackupDirectory: false,
  });

  assert.equal(decompiled.outputPath, sourcePath);
  assert.deepEqual(await fs.readFile(sourcePath), original);
  assert.equal(await exists(compiled.outputPath), false);

  await fs.rm(tempDirectory, { recursive: true, force: true });
}

async function exists(filePath) {
  try {
    await fs.stat(filePath);
    return true;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
