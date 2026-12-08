const express = require('express');
const multer = require('multer');
const newman = require('newman');
const path = require('path');
const fs = require('fs');
const os = require('os');
const readXlsxFile = require('read-excel-file/node');
const { parse: parseCsv } = require('csv-parse/sync');

const app = express();
const upload = multer({ dest: 'uploads/' });

const NEWMAN_REQUEST_TIMEOUT = parseInt(process.env.NEWMAN_REQUEST_TIMEOUT || '300000', 10);
const NEWMAN_SCRIPT_TIMEOUT = parseInt(process.env.NEWMAN_SCRIPT_TIMEOUT || '1800000', 10);
const NEWMAN_RUN_TIMEOUT = parseInt(process.env.NEWMAN_RUN_TIMEOUT || '3600000', 10);

app.use(express.static('public'));
app.use('/reports', express.static(path.join(__dirname, 'reports')));
app.use('/vendor/crypto-js', express.static(path.join(__dirname, 'node_modules', 'crypto-js')));
app.use(express.urlencoded({ extended: true }));

let progress = {
  running: false,
  logs: {},
  results: [],
  pending: [],
  completed: [],
  runningFiles: [],
  system: {},
  totalTime: 0
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getReportBaseName(originalName) {
  return path.parse(originalName).name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_');
}

function flattenCollectionItems(items, prefix = []) {
  const result = [];

  items.forEach((item, idx) => {
    const id = [...prefix, idx].join('.');

    if (item.item && Array.isArray(item.item)) {
      result.push({
        id,
        name: item.name || 'Folder',
        type: 'folder',
        item
      });
      result.push(...flattenCollectionItems(item.item, [...prefix, idx]));
    } else {
      result.push({
        id,
        name: item.name || 'Request',
        type: 'request',
        method: item.request?.method || 'GET',
        url: (item.request?.url && (item.request.url.raw || item.request.url)) || '',
        item
      });
    }
  });

  return result;
}

function buildSubsetItems(items, selectedIds, prefix = []) {
  const filtered = [];

  items.forEach((item, idx) => {
    const id = [...prefix, idx].join('.');

    if (item.item && Array.isArray(item.item)) {
      const children = buildSubsetItems(item.item, selectedIds, [...prefix, idx]);
      if (children.length > 0) {
        const copy = { ...item, item: children };
        filtered.push(copy);
      }
    } else {
      if (selectedIds.includes(id)) {
        filtered.push(item);
      }
    }
  });

  return filtered;
}

function normalizeCollectionVariable(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }

  const key = item.key == null ? '' : String(item.key).trim();
  if (!key) {
    return null;
  }

  const normalized = {
    ...item,
    key,
    value: item.value == null ? '' : String(item.value)
  };

  if (item.description != null) {
    normalized.description = String(item.description);
  }

  if (item.type != null) {
    normalized.type = String(item.type);
  }

  return normalized;
}

function mergeCollectionVariables(baseVariables = [], collectionOverrideVariables = [], environmentOverrideVariables = []) {
  const result = [];
  const indexByKey = new Map();

  const applyVariables = (variables) => {
    variables.forEach((item) => {
      const normalized = normalizeCollectionVariable(item);
      if (!normalized) {
        return;
      }

      if (indexByKey.has(normalized.key)) {
        const idx = indexByKey.get(normalized.key);
        result[idx] = {
          ...result[idx],
          ...normalized
        };
      } else {
        indexByKey.set(normalized.key, result.length);
        result.push(normalized);
      }
    });
  };

  applyVariables(baseVariables);
  applyVariables(collectionOverrideVariables);
  applyVariables(environmentOverrideVariables);

  return result;
}

function createFallbackReport(reportPath, details) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(details.fileName)} Report</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 24px; line-height: 1.5; background: #f7f7f9; color: #222; }
    .card { background: #fff; border: 1px solid #ddd; border-radius: 8px; padding: 20px; max-width: 900px; }
    .meta { margin: 8px 0; }
    .status { font-weight: bold; text-transform: capitalize; }
    .success { color: #1a7f37; }
    .failed { color: #c62828; }
    pre { white-space: pre-wrap; word-break: break-word; background: #111827; color: #f9fafb; padding: 16px; border-radius: 6px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(details.fileName)} Report</h1>
    <div class="meta">Status: <span class="status ${escapeHtml(details.status)}">${escapeHtml(details.status)}</span></div>
    <div class="meta">Duration: ${escapeHtml(details.duration)}s</div>
    <div class="meta">Passed: ${escapeHtml(details.passed)}</div>
    <div class="meta">Failed: ${escapeHtml(details.failed)}</div>
    <div class="meta">Total: ${escapeHtml(details.total)}</div>
    <h2>Notes</h2>
    <pre>${escapeHtml(details.message)}</pre>
  </div>
</body>
</html>`;

  fs.writeFileSync(reportPath, html, 'utf-8');
}

function getAssertionStats(summary) {
  const assertions = summary?.run?.stats?.assertions || {};
  const failures = summary?.run?.failures?.length || 0;
  const total = Number(assertions.total || summary?.run?.stats?.tests?.total || 0);
  const failed = Number(assertions.failed || failures || 0);

  return {
    total,
    failed,
    passed: Math.max(total - failed, 0)
  };
}

function getRunErrorMessage(err) {
  if (!err) {
    return '';
  }

  const rawMessage = String(err.message || err);
  const lowered = rawMessage.toLowerCase();

  if (lowered.includes('callback timed out') || lowered.includes('timeout')) {
    return `${rawMessage}\n\nLikely cause: execution exceeded Newman timeout limits (request/script/run) or an async callback in scripts never completed. Current run timeout is ${NEWMAN_RUN_TIMEOUT}ms.`;
  }

  return rawMessage;
}

function extractFailureDetails(summary, limit = 30) {
  const failures = summary?.run?.failures;
  if (!Array.isArray(failures) || failures.length === 0) {
    return [];
  }

  return failures.slice(0, limit).map((failure) => ({
    source: failure?.source?.name || 'Unknown source',
    parent: failure?.parent?.name || '',
    error: failure?.error?.message || String(failure?.error || 'Unknown error'),
    at: failure?.at || ''
  }));
}

async function parseIterationData(filePath, originalName) {
  // Multer temp files have no extension, so detect the format from the uploaded name.
  const ext = path.extname(originalName || filePath).toLowerCase();

  if (ext === '.xlsx') {
    const parsed = await readXlsxFile(filePath);
    // read-excel-file v9+ returns [{ sheet, data }]; older versions return rows directly.
    const rows = Array.isArray(parsed) && parsed[0] && Array.isArray(parsed[0].data) ? parsed[0].data : parsed;

    if (rows.length === 0) {
      return [];
    }

    const headers = rows[0].map((header) => String(header ?? '').trim());
    return rows.slice(1)
      .filter((values) => values.some((value) => value !== undefined && value !== null && String(value).trim() !== ''))
      .map((values) => {
        const item = {};
        headers.forEach((header, idx) => {
          if (header) {
            item[header] = values[idx] ?? '';
          }
        });
        return item;
      });
  }

  const fileText = fs.readFileSync(filePath, 'utf-8').trim();

  if (ext === '.csv') {
    return parseCsv(fileText, {
      columns: true,
      skip_empty_lines: true,
      trim: true
    });
  }

  if (ext === '.json') {
    return JSON.parse(fileText);
  }

  if (ext === '.xls') {
    throw new Error('Unsupported iteration data format (.xls). Please use .xlsx, .csv, or .json.');
  }

  // Best-effort fallback: try JSON then CSV.
  try {
    return JSON.parse(fileText);
  } catch (jsonError) {
    try {
      return parseCsv(fileText, {
        columns: true,
        skip_empty_lines: true,
        trim: true
      });
    } catch (xlsError) {
      throw new Error(`Unsupported iteration data format${ext ? ` (${ext})` : ''}. JSON error: ${jsonError.message}; CSV error: ${xlsError.message}`);
    }
  }
}

function safeDeleteFile(filePath) {
  if (!filePath) {
    return;
  }

  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.warn(`safeDeleteFile failed for ${filePath}:`, err.message);
  }
}

function cleanupUploadedFiles(files = []) {
  files.forEach(file => safeDeleteFile(file?.path));
}

// SYSTEM STATS
function getSystemStats() {
  return {
    cpuLoad: os.loadavg()[0].toFixed(2),
    totalMem: (os.totalmem() / 1024 / 1024 / 1024).toFixed(2),
    freeMem: (os.freemem() / 1024 / 1024 / 1024).toFixed(2)
  };
}

function createProgressState(dataFiles = []) {
  assignRunNames(dataFiles);
  return {
    running: dataFiles.length > 0,
    logs: {},
    results: [],
    pending: dataFiles.map(f => f.label),
    completed: [],
    runningFiles: [],
    system: {},
    totalTime: 0
  };
}

function parseParallel(value) {
  return Math.max(1, Math.min(parseInt(value, 10) || 7, 20));
}

// Within one run, give every file a unique display label and report file name
// (e.g. data.json + data.csv would otherwise both write data.html).
function assignRunNames(dataFiles) {
  const labels = new Set();
  const reportNames = new Set();
  dataFiles.forEach((file) => {
    let label = file.originalname;
    for (let n = 2; labels.has(label); n++) {
      label = `${file.originalname} (${n})`;
    }
    labels.add(label);

    const base = getReportBaseName(file.originalname) || 'data';
    let reportName = base;
    for (let n = 2; reportNames.has(reportName.toLowerCase()); n++) {
      reportName = `${base}-${n}`;
    }
    reportNames.add(reportName.toLowerCase());

    file.label = label;
    file.reportName = reportName;
  });
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function parseJsonArrayField(value, fieldName) {
  if (!value) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (err) {
    throw httpError(400, `${fieldName} must be valid JSON`);
  }
  if (!Array.isArray(parsed)) {
    throw httpError(400, `${fieldName} must be an array`);
  }
  return parsed;
}

// Runs the collection once per data file, at most maxParallel at a time, writing progress into state.
function runFilesInParallel({ state, collectionData, dataFiles, maxParallel, reportDir, reportUrlBase }) {
  const startAll = Date.now();
  let index = 0;
  let active = 0;

  const runParallel = () => {
    while (active < maxParallel && index < dataFiles.length) {

      const file = dataFiles[index++];
      active++;

      const start = Date.now();
      const label = file.label;
      const name = file.reportName;
      const reportPath = path.join(reportDir, `${name}.html`);

      if (fs.existsSync(reportPath)) {
        fs.unlinkSync(reportPath);
      }

      state.runningFiles.push(label);
      state.logs[label] = [`🚀 Starting ${label}`];

      newman.run({
        collection: collectionData,
        iterationData: file.path,
        timeoutRequest: NEWMAN_REQUEST_TIMEOUT,
        timeoutScript: NEWMAN_SCRIPT_TIMEOUT,
        timeout: NEWMAN_RUN_TIMEOUT,
        insecure: true,
        reporters: ['cli', 'htmlextra'],
        reporter: {
          htmlextra: {
            export: reportPath
          }
        }
      })
      .on('request', (err, args) => {
        if (!err && state.logs[label].length < 200) {
          state.logs[label].push(`→ ${args.item.name}`);
        }
      })
      .on('done', (err, summary) => {

        active--;

        const duration = ((Date.now() - start) / 1000).toFixed(2);

        const failures = summary?.run?.failures?.length || 0;
        const { total, failed, passed } = getAssertionStats(summary);
        const status = err || failed > 0 || failures > 0 ? 'failed' : 'success';
        const fallbackMessage = err
          ? getRunErrorMessage(err)
          : 'The detailed Newman HTML report was not generated, so this fallback summary was created instead.';

        if (!fs.existsSync(reportPath)) {
          createFallbackReport(reportPath, {
            fileName: label,
            status,
            duration,
            passed,
            failed,
            total,
            message: fallbackMessage
          });
        }

        // UPDATE STATE
        state.runningFiles = state.runningFiles.filter(f => f !== label);
        state.completed.push(label);
        state.pending = state.pending.filter(f => f !== label);

        state.results.push({
          file: label,
          status,
          report: `${reportUrlBase}/${name}.html`,
          passed,
          failed,
          total,
          duration
        });

        const logs = state.logs[label];
        logs.push(`⏱ ${duration}s`);
        if (err) {
          logs.push(`❌ ${getRunErrorMessage(err)}`);
        }
        if (failures > 0) {
          logs.push(`⚠ Failure events: ${failures}`);
        }
        if (!summary) {
          logs.push('⚠ Newman finished without a summary.');
        }
        if (fs.existsSync(reportPath)) {
          logs.push(`📝 Report ready: ${name}.html`);
        }
        logs.push(`✅ Finished (${passed}/${total})`);
        safeDeleteFile(file.path);

        // 🔥 stagger
        setTimeout(() => {
          if (index < dataFiles.length) {
            runParallel();
          } else if (active === 0) {
            state.running = false;
            state.totalTime = ((Date.now() - startAll) / 1000).toFixed(2);
          }
        }, 200);
      });
    }
  };

  runParallel();
}

// STATUS
app.get('/status', (req, res) => {
  progress.system = getSystemStats();
  res.json(progress);
});

// RUN
app.post('/run', upload.fields([
  { name: 'collection', maxCount: 1 },
  { name: 'dataFiles', maxCount: 100 }
]), (req, res) => {

  try {
    if (!req.files || !req.files['collection'] || !req.files['dataFiles']) {
      cleanupUploadedFiles([
        ...(req.files?.collection || []),
        ...(req.files?.dataFiles || [])
      ]);
      return res.status(400).json({ error: "Missing files" });
    }

    // Two overlapping runs would write the same report files and share one status view.
    if (progress.running) {
      cleanupUploadedFiles([...req.files.collection, ...req.files.dataFiles]);
      return res.status(409).json({ error: 'A bulk run is already in progress. Wait for it to finish.' });
    }

    const collectionPath = req.files['collection'][0].path;
    const dataFiles = req.files['dataFiles'];

    if (!fs.existsSync('reports')) fs.mkdirSync('reports');

    const collectionData = JSON.parse(fs.readFileSync(collectionPath, 'utf-8'));
    safeDeleteFile(collectionPath);

    // RESET STATE
    progress = createProgressState(dataFiles);

    runFilesInParallel({
      state: progress,
      collectionData,
      dataFiles,
      maxParallel: parseParallel(req.body.parallel),
      reportDir: path.join(__dirname, 'reports'),
      reportUrlBase: '/reports'
    });

    res.json({ message: 'Started' });

  } catch (err) {
    cleanupUploadedFiles([
      ...(req.files?.collection || []),
      ...(req.files?.dataFiles || [])
    ]);
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/count-iterations', upload.fields([
  { name: 'dataFile', maxCount: 1 }
]), async (req, res) => {
  if (!req.files || !req.files['dataFile'] || !req.files['dataFile'][0]) {
    return res.status(400).json({ error: 'dataFile required' });
  }
  const filePath = req.files['dataFile'][0].path;
  try {
    const data = await parseIterationData(filePath, req.files['dataFile'][0].originalname);
    return res.json({ rowCount: Array.isArray(data) ? data.length : 0 });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  } finally {
    safeDeleteFile(filePath);
  }
});

app.post('/run-selected', upload.fields([
  { name: 'collection', maxCount: 1 },
  { name: 'dataFile', maxCount: 1 }
]), async (req, res) => {
  const uploaded = [
    ...(req.files?.collection || []),
    ...(req.files?.dataFile || [])
  ];
  const reject = (error) => {
    cleanupUploadedFiles(uploaded);
    return res.status(400).json({ error });
  };

  try {
    if (!req.files || !req.files['collection']) {
      return reject('Collection required');
    }

    const selectedIds = req.body.selectedIds ? JSON.parse(req.body.selectedIds) : [];
    if (!Array.isArray(selectedIds) || selectedIds.length === 0) {
      return reject('No request IDs selected');
    }

    let runtimeCollectionVariables = [];
    if (req.body.collectionVariables) {
      runtimeCollectionVariables = JSON.parse(req.body.collectionVariables);
      if (!Array.isArray(runtimeCollectionVariables)) {
        return reject('collectionVariables must be an array');
      }
    }

    let runtimeEnvironmentVariables = [];
    if (req.body.environmentVariables) {
      runtimeEnvironmentVariables = JSON.parse(req.body.environmentVariables);
      if (!Array.isArray(runtimeEnvironmentVariables)) {
        return reject('environmentVariables must be an array');
      }
    }

    const collectionPath = req.files['collection'][0].path;
    const collectionData = JSON.parse(fs.readFileSync(collectionPath, 'utf-8'));
    safeDeleteFile(collectionPath);

    const subsetItems = buildSubsetItems(collectionData.item || [], selectedIds);
    if (subsetItems.length === 0) {
      return reject('No matching selected requests found in collection');
    }

    const runCollection = {
      ...collectionData,
      item: subsetItems
    };
    runCollection.variable = mergeCollectionVariables(
      collectionData.variable || [],
      runtimeCollectionVariables,
      runtimeEnvironmentVariables
    );

    let iterationDataPath;
    let iterationData;
    if (req.files['dataFile'] && req.files['dataFile'][0]) {
      iterationDataPath = req.files['dataFile'][0].path;
      iterationData = await parseIterationData(iterationDataPath, req.files['dataFile'][0].originalname);

      if (req.body.selectedIterations) {
        const selectedIdxs = JSON.parse(req.body.selectedIterations);
        if (Array.isArray(selectedIdxs) && selectedIdxs.length > 0 && Array.isArray(iterationData)) {
          iterationData = selectedIdxs
            .filter(idx => Number.isInteger(idx) && idx >= 0 && idx < iterationData.length)
            .map(idx => iterationData[idx]);
        }
      }
    }

    // Create reports directory if it doesn't exist
    if (!fs.existsSync('reports')) fs.mkdirSync('reports');

    // Generate unique report name (suffix guards against two runs in the same millisecond)
    const timestamp = Date.now();
    let reportId = `report-${timestamp}`;
    for (let n = 2; fs.existsSync(path.join(__dirname, 'reports', reportId)); n++) {
      reportId = `report-${timestamp}-${n}`;
    }
    const reportDir = path.join(__dirname, 'reports', reportId);
    const reportPath = path.join(reportDir, 'index.html');
    fs.mkdirSync(reportDir, { recursive: true });
    const runStart = Date.now();

    const requestResults = [];
    const consoleLogs = [];

    newman.run({
      collection: runCollection,
      iterationData: iterationData,
      timeoutRequest: NEWMAN_REQUEST_TIMEOUT,
      timeoutScript: NEWMAN_SCRIPT_TIMEOUT,
      timeout: NEWMAN_RUN_TIMEOUT,
      insecure: true,
      reporters: ['cli', 'htmlextra'],
      reporter: {
        htmlextra: {
          export: reportPath
        }
      }
    })
    .on('console', (err, args) => {
      if (!err && args) {
        consoleLogs.push({
          level: args.level || 'log',
          messages: (args.messages || []).map((m) => (m === null || m === undefined ? '' : (typeof m === 'object' ? JSON.stringify(m) : String(m))))
        });
      }
    })
    .on('request', (err, args) => {
      if (err) {
        return;
      }

      const responseBody = args.response?.stream
        ? args.response.stream.toString('utf8')
        : args.response?.body || '';

      requestResults.push({
        name: args.item?.name || 'Unknown',
        method: args.request?.method || 'N/A',
        url: args.request?.url && args.request.url.toString ? args.request.url.toString() : '',
        status: args.response?.status || 'N/A',
        code: args.response?.code || 'N/A',
        body: typeof responseBody === 'string' ? responseBody.substring(0, 16000) : '',
        assertionCount: args.response ? args.response.responseTime || 0 : 0
      });
    })
    .on('done', (err, summary) => {
      if (iterationDataPath) safeDeleteFile(iterationDataPath);

      const { total, failed, passed } = getAssertionStats(summary);
      const status = err || failed > 0 ? 'failed' : 'success';
      const reportUrl = `/reports/${reportId}/index.html`;
      const duration = ((Date.now() - runStart) / 1000).toFixed(2);
      const failureDetails = extractFailureDetails(summary);

      if (!fs.existsSync(reportPath)) {
        const fallbackMessage = err
          ? getRunErrorMessage(err)
          : `Detailed Newman HTML report was not generated. Assertions failed: ${failed}/${total}.`;

        createFallbackReport(reportPath, {
          fileName: `selected-requests-${reportId}`,
          status,
          duration,
          passed,
          failed,
          total,
          message: fallbackMessage
        });
      }

      const reportExists = fs.existsSync(reportPath);

      return res.json({
        status,
        total,
        failed,
        passed,
        duration,
        requestResults,
        reportUrl,
        reportExists,
        failureDetails,
        consoleLogs,
        error: getRunErrorMessage(err)
      });
    });

  } catch (err) {
    cleanupUploadedFiles([
      ...(req.files?.collection || []),
      ...(req.files?.dataFile || [])
    ]);
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

let selectedBulkProgress = createProgressState();

app.get('/run-selected-bulk/status', (req, res) => {
  selectedBulkProgress.system = getSystemStats();
  res.json(selectedBulkProgress);
});

// Runs only the selected requests once per test data file, in parallel.
app.post('/run-selected-bulk', upload.fields([
  { name: 'collection', maxCount: 1 },
  { name: 'dataFiles', maxCount: 100 }
]), async (req, res) => {
  const uploaded = [
    ...(req.files?.collection || []),
    ...(req.files?.dataFiles || [])
  ];

  try {
    if (selectedBulkProgress.running) {
      throw httpError(409, 'A parallel run is already in progress. Wait for it to finish.');
    }
    if (!req.files?.collection?.[0]) {
      throw httpError(400, 'Collection required');
    }
    const dataFiles = req.files.dataFiles || [];
    if (!dataFiles.length) {
      throw httpError(400, 'At least one test data file is required');
    }

    const selectedIds = parseJsonArrayField(req.body.selectedIds, 'selectedIds');
    if (!selectedIds.length) {
      throw httpError(400, 'No request IDs selected');
    }
    const runtimeCollectionVariables = parseJsonArrayField(req.body.collectionVariables, 'collectionVariables');
    const runtimeEnvironmentVariables = parseJsonArrayField(req.body.environmentVariables, 'environmentVariables');

    let collectionData;
    try {
      collectionData = JSON.parse(fs.readFileSync(req.files.collection[0].path, 'utf-8'));
    } catch (err) {
      throw httpError(400, 'Invalid collection JSON');
    }
    safeDeleteFile(req.files.collection[0].path);

    const subsetItems = buildSubsetItems(collectionData.item || [], selectedIds);
    if (subsetItems.length === 0) {
      throw httpError(400, 'No matching selected requests found in collection');
    }

    // Newman reads JSON/CSV natively; convert Excel files to JSON in place.
    for (const file of dataFiles) {
      const ext = path.extname(file.originalname).toLowerCase();
      if (ext === '.xls') {
        throw httpError(400, `Unsupported iteration data format (.xls) in ${file.originalname}. Please use .xlsx, .csv, or .json.`);
      }
      if (ext === '.xlsx') {
        const xlsxPath = `${file.path}.xlsx`;
        fs.renameSync(file.path, xlsxPath);
        try {
          const rows = await parseIterationData(xlsxPath);
          fs.writeFileSync(file.path, JSON.stringify(rows), 'utf-8');
        } finally {
          safeDeleteFile(xlsxPath);
        }
      }
    }

    const runCollection = {
      ...collectionData,
      item: subsetItems,
      variable: mergeCollectionVariables(
        collectionData.variable || [],
        runtimeCollectionVariables,
        runtimeEnvironmentVariables
      )
    };

    const reportName = `selected-bulk-${Date.now()}`;
    const reportDir = path.join(__dirname, 'reports', reportName);
    fs.mkdirSync(reportDir, { recursive: true });

    selectedBulkProgress = createProgressState(dataFiles);
    runFilesInParallel({
      state: selectedBulkProgress,
      collectionData: runCollection,
      dataFiles,
      maxParallel: parseParallel(req.body.parallel),
      reportDir,
      reportUrlBase: `/reports/${reportName}`
    });

    res.json({ message: 'Started', files: dataFiles.length });
  } catch (err) {
    cleanupUploadedFiles(uploaded);
    if (!err.status) {
      console.error(err);
    }
    res.status(err.status || 500).json({ error: err.message });
  }
});

const PORT = parseInt(process.env.PORT || '3000', 10);
app.listen(PORT, () => {
  console.log(`Running at http://localhost:${PORT}`);
});