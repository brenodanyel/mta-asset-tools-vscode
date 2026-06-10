const childProcess = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const util = require('node:util');
const tea = require('mta-tea');

const execFile = util.promisify(childProcess.execFile);
const ENCRYPTED_SUFFIX = '_encrypted';
const BACKUP_DIRECTORY = '.backup_encoder';

class FileConflictError extends Error {
  constructor(filePath) {
    super(`Output file already exists: ${filePath}`);
    this.name = 'FileConflictError';
    this.filePath = filePath;
  }
}

function isCompiledFile(filePath) {
  return path.basename(filePath).endsWith(ENCRYPTED_SUFFIX);
}

function getOutputPath(filePath, operation) {
  if (operation === 'compile') {
    return `${filePath}${ENCRYPTED_SUFFIX}`;
  }

  if (operation === 'decompile') {
    if (!isCompiledFile(filePath)) {
      throw new Error(`Cannot decompile a file that does not end with ${ENCRYPTED_SUFFIX}: ${filePath}`);
    }

    return filePath.slice(0, -ENCRYPTED_SUFFIX.length);
  }

  throw new Error(`Unsupported operation: ${operation}`);
}

async function processAsset(filePath, operation, key, options = {}) {
  if (!key) {
    throw new Error('A TEA key is required.');
  }

  if (operation === 'compile' && isCompiledFile(filePath)) {
    throw new Error(`File is already compiled: ${filePath}`);
  }

  if (operation === 'decompile' && !isCompiledFile(filePath)) {
    throw new Error(`File is not compiled: ${filePath}`);
  }

  const outputPath = getOutputPath(filePath, operation);
  const outputExists = await pathExists(outputPath);
  if (outputExists && !options.overwrite) {
    throw new FileConflictError(outputPath);
  }

  const input = await fs.readFile(filePath);
  const convertedBase64 = convertBase64(input.toString('base64'), operation, key);
  const tempPath = await writeTempOutput(outputPath, convertedBase64);
  const backupDirectory = await ensureBackupDirectory(path.dirname(filePath), options);
  const backupPath = await getUniqueBackupPath(backupDirectory, path.basename(filePath));

  try {
    if (outputExists) {
      await fs.unlink(outputPath);
    }

    await fs.rename(filePath, backupPath);
    await fs.rename(tempPath, outputPath);
  } catch (error) {
    await cleanupAfterFailure({ filePath, backupPath, tempPath });
    throw error;
  }

  return {
    backupPath,
    outputPath,
  };
}

function convertBase64(inputBase64, operation, key) {
  const method = operation === 'compile' ? 'encode' : 'decode';
  const convertedBase64 = tea[method](inputBase64, key);

  if (typeof convertedBase64 !== 'string' || convertedBase64.length === 0) {
    throw new Error(`mta-tea returned an invalid ${operation} result.`);
  }

  return convertedBase64;
}

async function writeTempOutput(outputPath, convertedBase64) {
  const tempPath = `${outputPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, convertedBase64, 'base64');
  return tempPath;
}

async function ensureBackupDirectory(sourceDirectory, options) {
  const backupDirectory = path.join(sourceDirectory, BACKUP_DIRECTORY);
  await fs.mkdir(backupDirectory, { recursive: true });

  if (options.hideBackupDirectory !== false) {
    await hideDirectoryOnWindows(backupDirectory);
  }

  return backupDirectory;
}

async function hideDirectoryOnWindows(directoryPath) {
  if (process.platform !== 'win32') {
    return;
  }

  try {
    await execFile('attrib', ['+H', directoryPath]);
  } catch (error) {
    // Hiding the backup directory is convenient, but the conversion should not fail because of it.
  }
}

async function getUniqueBackupPath(backupDirectory, fileName) {
  const preferredPath = path.join(backupDirectory, fileName);
  if (!(await pathExists(preferredPath))) {
    return preferredPath;
  }

  const timestamp = new Date().toISOString().replace(/[-:.TZ]/g, '');

  for (let attempt = 1; attempt <= 100; attempt += 1) {
    const candidate = path.join(backupDirectory, `${fileName}.${timestamp}.${attempt}.bak`);
    if (!(await pathExists(candidate))) {
      return candidate;
    }
  }

  throw new Error(`Unable to create a unique backup path for ${fileName}`);
}

async function cleanupAfterFailure({ filePath, backupPath, tempPath }) {
  if ((await pathExists(backupPath)) && !(await pathExists(filePath))) {
    try {
      await fs.rename(backupPath, filePath);
    } catch (error) {
      // Preserve the original error; the backup path is returned in the output log.
    }
  }

  if (await pathExists(tempPath)) {
    try {
      await fs.unlink(tempPath);
    } catch (error) {
      // Preserve the original error.
    }
  }
}

async function pathExists(filePath) {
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

module.exports = {
  BACKUP_DIRECTORY,
  ENCRYPTED_SUFFIX,
  FileConflictError,
  getOutputPath,
  isCompiledFile,
  processAsset,
};

