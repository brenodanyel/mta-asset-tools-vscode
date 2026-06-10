const vscode = require('vscode');
const {
  ENCRYPTED_SUFFIX,
  FileConflictError,
  getOutputPath,
  isCompiledFile,
  processAsset,
} = require('./lib/assetProcessor');

let outputChannel;

function activate(context) {
  outputChannel = vscode.window.createOutputChannel('MTA Asset Tools');

  context.subscriptions.push(
    outputChannel,
    vscode.commands.registerCommand('mtaAssetTools.compile', (resource, selectedResources) =>
      runExplorerCommand('compile', resource, selectedResources),
    ),
    vscode.commands.registerCommand('mtaAssetTools.decompile', (resource, selectedResources) =>
      runExplorerCommand('decompile', resource, selectedResources),
    ),
    vscode.commands.registerCommand('mtaAssetTools.process', (resource, selectedResources) =>
      runExplorerCommand('auto', resource, selectedResources),
    ),
  );
}

function deactivate() {}

async function runExplorerCommand(requestedOperation, resource, selectedResources) {
  const resources = getCommandResources(resource, selectedResources);
  const candidates = await getFileCandidates(resources);
  const targets = candidates
    .map((filePath) => ({ filePath, operation: resolveOperation(requestedOperation, filePath) }))
    .filter((target) => target.operation);

  if (targets.length === 0) {
    vscode.window.showInformationMessage(
      requestedOperation === 'decompile'
        ? `No selected files end with ${ENCRYPTED_SUFFIX}.`
        : `No selected files can be compiled.`,
    );
    return;
  }

  const conflicts = [];
  for (const target of targets) {
    if (await pathExists(getOutputPath(target.filePath, target.operation))) {
      conflicts.push(target);
    }
  }

  const overwrite = await confirmOverwrite(conflicts);
  if (overwrite === undefined) {
    return;
  }

  const key = await promptForKey(targets);
  if (key === undefined) {
    return;
  }

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: formatProgressTitle(targets),
      cancellable: false,
    },
    async (progress) => processTargets(targets, key, overwrite, progress),
  );
}

function getCommandResources(resource, selectedResources) {
  const resources = Array.isArray(selectedResources) && selectedResources.length > 0
    ? selectedResources
    : resource
      ? [resource]
      : [];

  if (resources.length > 0) {
    return uniqueFileResources(resources);
  }

  const activeEditor = vscode.window.activeTextEditor;
  return activeEditor ? [activeEditor.document.uri] : [];
}

function uniqueFileResources(resources) {
  const seen = new Set();
  const unique = [];

  for (const resource of resources) {
    if (!resource || resource.scheme !== 'file') {
      continue;
    }

    const key = resource.fsPath.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(resource);
    }
  }

  return unique;
}

async function getFileCandidates(resources) {
  const files = [];

  for (const resource of resources) {
    try {
      const stat = await vscode.workspace.fs.stat(resource);
      if ((stat.type & vscode.FileType.File) === vscode.FileType.File) {
        files.push(resource.fsPath);
      }
    } catch (error) {
      appendLog(`Skipping ${resource.fsPath}: ${error.message}`);
    }
  }

  return files;
}

function resolveOperation(requestedOperation, filePath) {
  const compiled = isCompiledFile(filePath);

  if (requestedOperation === 'auto') {
    return compiled ? 'decompile' : 'compile';
  }

  if (requestedOperation === 'compile' && !compiled) {
    return 'compile';
  }

  if (requestedOperation === 'decompile' && compiled) {
    return 'decompile';
  }

  return undefined;
}

async function confirmOverwrite(conflicts) {
  if (conflicts.length === 0) {
    return false;
  }

  const choice = await vscode.window.showWarningMessage(
    `${conflicts.length} output file(s) already exist and will be overwritten.`,
    { modal: true },
    'Overwrite',
  );

  return choice === 'Overwrite' ? true : undefined;
}

async function promptForKey(targets) {
  const hasCompile = targets.some((target) => target.operation === 'compile');
  const hasDecompile = targets.some((target) => target.operation === 'decompile');
  const operationLabel = hasCompile && hasDecompile ? 'compile/decompile' : hasCompile ? 'compile' : 'decompile';

  return vscode.window.showInputBox({
    title: 'MTA Asset Tools',
    prompt: `Enter the MTA TEA key to ${operationLabel} ${targets.length} asset(s).`,
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => (value.length === 0 ? 'Key is required.' : undefined),
  });
}

function formatProgressTitle(targets) {
  if (targets.length === 1) {
    return `${capitalize(targets[0].operation)} MTA asset`;
  }

  return `Processing ${targets.length} MTA assets`;
}

async function processTargets(targets, key, overwrite, progress) {
  const failures = [];
  let completed = 0;

  for (const target of targets) {
    progress.report({
      increment: 100 / targets.length,
      message: target.filePath,
    });

    appendLog(`${capitalize(target.operation)}: ${target.filePath}`);

    try {
      const result = await processAsset(target.filePath, target.operation, key, { overwrite });
      appendLog(`  Output: ${result.outputPath}`);
      appendLog(`  Backup: ${result.backupPath}`);
      completed += 1;
    } catch (error) {
      failures.push({ target, error });
      appendLog(`  Failed: ${error.stack || error.message}`);
    }
  }

  reportResult(completed, failures);
}

function reportResult(completed, failures) {
  if (failures.length === 0) {
    vscode.window.showInformationMessage(`Processed ${completed} MTA asset(s).`);
    return;
  }

  const showLog = 'Show Log';
  vscode.window
    .showErrorMessage(
      `Processed ${completed} MTA asset(s); ${failures.length} failed. See the MTA Asset Tools output for details.`,
      showLog,
    )
    .then((choice) => {
      if (choice === showLog) {
        outputChannel.show();
      }
    });
}

async function pathExists(filePath) {
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(filePath));
    return true;
  } catch (error) {
    return false;
  }
}

function appendLog(message) {
  outputChannel.appendLine(`[${new Date().toISOString()}] ${message}`);
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

module.exports = {
  activate,
  deactivate,
};

