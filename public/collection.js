const collectionFile = document.getElementById('collection-file');
const dataFile = document.getElementById('data-file');
const dataFilesInput = document.getElementById('data-files');
const dataFilesList = document.getElementById('data-files-list');
const parallelInput = document.getElementById('parallel');
const dataCountEl = document.getElementById('data-count');
const envFileCountEl = document.getElementById('env-file-count');
const dataModeHint = document.getElementById('data-mode-hint');
const runSelectedLabel = document.getElementById('run-selected-label');
const workspaceEl = document.getElementById('workspace');
const sidebarEl = document.getElementById('sidebar');
const sidebarResizer = document.getElementById('sidebar-resizer');
const treeContainer = document.getElementById('tree-container');
const requestEditor = document.getElementById('request-editor');
const runResults = document.getElementById('run-results');
const resultsList = document.getElementById('results-list');
const requestEmpty = document.getElementById('request-empty');
const treeEmpty = document.getElementById('tree-empty');
const runSelectedBtn = document.getElementById('run-selected');
const sendRequestBtn = document.getElementById('send-request');
const selectedCountEl = document.getElementById('selected-count');
const resultsIndicator = document.getElementById('results-indicator');
const variablesTotalCount = document.getElementById('variables-total-count');
const variablesPanel = document.getElementById('variables-panel');
const variablesCount = document.getElementById('variables-count');
const variablesTableBody = document.getElementById('variables-table-body');
const variablesEmptyState = document.getElementById('variables-empty-state');
const addVariableBtn = document.getElementById('add-variable');
const variableSearchInput = document.getElementById('variable-search');
const importVariablesBtn = document.getElementById('import-variables');
const exportVariablesBtn = document.getElementById('export-variables');
const variablesImportFile = document.getElementById('variables-import-file');
const envVariablesPanel = document.getElementById('env-variables-panel');
const envVariablesCount = document.getElementById('env-variables-count');
const envVariablesTableBody = document.getElementById('env-variables-table-body');
const envVariablesEmptyState = document.getElementById('env-variables-empty-state');
const addEnvVariableBtn = document.getElementById('add-env-variable');
const envVariableSearchInput = document.getElementById('env-variable-search');
const importEnvVariablesBtn = document.getElementById('import-env-variables');
const exportEnvVariablesBtn = document.getElementById('export-env-variables');
const envVariablesImportFile = document.getElementById('env-variables-import-file');
const runtimeEnvFileInput = document.getElementById('runtime-env-file');
const runtimeEnvStatus = document.getElementById('runtime-env-status');

let allRequests = [];
let collectionData = null;
let selectedRequest = null;
let dataMode = 'single';
let isRunning = false;
let lastParallelKey = '';
const folderToRequests = new Map();
const requestToFolders = new Map();
let collectionVariables = [];
let environmentVariables = [];
let variableIdCounter = 1;

const variableScopes = {
  collection: {
    panel: variablesPanel,
    countEl: variablesCount,
    tableBody: variablesTableBody,
    emptyState: variablesEmptyState,
    searchInput: variableSearchInput,
    emptyBaseText: 'No collection variables found.<br>Click "Add Variable" to create one.',
    exportFileName: 'collection-variables.json'
  },
  environment: {
    panel: envVariablesPanel,
    countEl: envVariablesCount,
    tableBody: envVariablesTableBody,
    emptyState: envVariablesEmptyState,
    searchInput: envVariableSearchInput,
    emptyBaseText: 'No environment variables found.<br>Click "Add Variable" to create one.',
    exportFileName: 'environment-variables.json'
  }
};

function createVariable(overrides = {}) {
  return {
    id: `var-${Date.now()}-${variableIdCounter++}`,
    key: '',
    value: '',
    description: '',
    secret: false,
    showValue: false,
    ...overrides
  };
}

function getScopeConfig(scope) {
  return variableScopes[scope] || variableScopes.collection;
}

function getVariablesForScope(scope) {
  return scope === 'environment' ? environmentVariables : collectionVariables;
}

function setVariablesForScope(scope, values) {
  if (scope === 'environment') {
    environmentVariables = values;
  } else {
    collectionVariables = values;
  }
}

function showVariablesScope(scope) {
  document.querySelectorAll('.scope-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.scope === scope);
  });
  Object.entries(variableScopes).forEach(([key, config]) => {
    config.panel.classList.toggle('is-active', key === scope);
  });
}

function updateVariablesHeader(scope) {
  const config = getScopeConfig(scope);
  config.countEl.textContent = getVariablesForScope(scope).length;
  variablesTotalCount.textContent = collectionVariables.length + environmentVariables.length;
}

function getFilteredVariables(scope) {
  const config = getScopeConfig(scope);
  const variables = getVariablesForScope(scope);
  const keyword = (config.searchInput?.value || '').trim().toLowerCase();
  if (!keyword) {
    return variables;
  }

  return variables.filter((item) => {
    return [item.key, item.value, item.description].some((field) => String(field || '').toLowerCase().includes(keyword));
  });
}

function moveVariable(scope, id, direction) {
  const variables = getVariablesForScope(scope);
  const index = variables.findIndex((item) => item.id === id);
  if (index < 0) {
    return;
  }

  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= variables.length) {
    return;
  }

  const temp = variables[index];
  variables[index] = variables[nextIndex];
  variables[nextIndex] = temp;
  renderVariablesTable(scope);
}

function removeVariable(scope, id) {
  const variables = getVariablesForScope(scope).filter((item) => item.id !== id);
  setVariablesForScope(scope, variables);
  renderVariablesTable(scope);
}

function addVariableRow(scope, defaults = {}) {
  const variables = getVariablesForScope(scope);
  variables.push(createVariable(defaults));
  renderVariablesTable(scope);

  showVariablesScope(scope);

  const config = getScopeConfig(scope);
  const lastId = variables[variables.length - 1]?.id;
  const nameInput = config.tableBody?.querySelector(`tr[data-id="${lastId}"] input[data-field="key"]`);
  if (nameInput) {
    nameInput.focus();
  }
}

function toVariablesPayload(scope) {
  return getVariablesForScope(scope)
    .filter((item) => item.key && String(item.key).trim())
    .map((item) => ({
      key: String(item.key).trim(),
      value: item.value == null ? '' : String(item.value),
      description: item.description == null ? '' : String(item.description),
      type: item.secret ? 'secret' : 'string'
    }));
}

function toCollectionVariablesPayload() {
  return toVariablesPayload('collection');
}

function toEnvironmentVariablesPayload() {
  return toVariablesPayload('environment');
}

function parseCollectionVariables(value) {
  if (!value) {
    return [];
  }

  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value === 'object' && Array.isArray(value.variable)) {
    return value.variable;
  }

  // Support Postman environment export format where variables are under `values`.
  if (typeof value === 'object' && Array.isArray(value.values)) {
    return value.values;
  }

  if (typeof value === 'object') {
    return Object.entries(value).map(([key, val]) => ({ key, value: val }));
  }

  return [];
}

function normalizeVariableItems(value) {
  return parseCollectionVariables(value).map((item) => ({
    key: item?.key == null ? '' : String(item.key),
    value: item?.value == null ? '' : String(item.value),
    description: item?.description?.content || item?.description || '',
    type: String(item?.type || '').toLowerCase(),
    enabled: item?.enabled !== false
  })).filter((item) => item.key.trim() && item.enabled);
}

function mergePayloadVariables(basePayload, overridePayload) {
  const merged = [];
  const indexByKey = new Map();

  [...basePayload, ...overridePayload].forEach((item) => {
    const key = item?.key == null ? '' : String(item.key).trim();
    if (!key) {
      return;
    }

    const normalized = {
      key,
      value: item?.value == null ? '' : String(item.value),
      description: item?.description == null ? '' : String(item.description),
      type: String(item?.type || 'string').toLowerCase() === 'secret' ? 'secret' : 'string'
    };

    if (indexByKey.has(key)) {
      merged[indexByKey.get(key)] = {
        ...merged[indexByKey.get(key)],
        ...normalized
      };
    } else {
      indexByKey.set(key, merged.length);
      merged.push(normalized);
    }
  });

  return merged;
}

function countCollisions(basePayload, overridePayload) {
  const existingKeys = new Set(basePayload.map((item) => String(item.key || '').trim()).filter(Boolean));
  let collisions = 0;
  overridePayload.forEach((item) => {
    const key = String(item?.key || '').trim();
    if (!key) {
      return;
    }
    if (existingKeys.has(key)) {
      collisions += 1;
    }
  });
  return collisions;
}

function updateRuntimeEnvStatus(message, isWarning = false) {
  if (!runtimeEnvStatus) {
    return;
  }
  runtimeEnvStatus.textContent = message;
  runtimeEnvStatus.classList.toggle('text-warning', isWarning);
}

function loadCollectionVariablesFromCollection(collection) {
  const parsed = parseCollectionVariables(collection?.variable).map((item) => {
    const key = item?.key == null ? '' : String(item.key);
    const value = item?.value == null ? '' : String(item.value);
    const description = item?.description?.content || item?.description || '';
    const type = String(item?.type || '').toLowerCase();
    const secret = type === 'secret';

    return createVariable({
      key,
      value,
      description: String(description || ''),
      secret,
      showValue: !secret
    });
  });

  collectionVariables = parsed;
  renderVariablesTable('collection');

  if (parsed.length > 0) {
    showVariablesScope('collection');
  }
}

function mergeImportedVariables(scope, importedVars) {
  const incoming = normalizeVariableItems(importedVars);

  if (!incoming.length) {
    return;
  }

  const variables = getVariablesForScope(scope);
  const existingPayload = toVariablesPayload(scope);
  const collisions = countCollisions(existingPayload, incoming);
  let added = 0;
  let updated = 0;

  incoming.forEach((entry) => {
    const existing = variables.find((item) => String(item.key).trim() === entry.key.trim());
    if (existing) {
      updated += 1;
      existing.value = entry.value;
      existing.description = String(entry.description || '');
      existing.secret = entry.type === 'secret' ? true : existing.secret;
      if (!existing.secret) {
        existing.showValue = true;
      }
    } else {
      added += 1;
      const secret = entry.type === 'secret';
      variables.push(createVariable({
        key: entry.key,
        value: entry.value,
        description: String(entry.description || ''),
        secret,
        showValue: !secret
      }));
    }
  });

  renderVariablesTable(scope);
  showVariablesScope(scope);

  const scopeLabel = scope === 'environment' ? 'Environment' : 'Collection';
  const summary = `${scopeLabel} import completed: ${added} added, ${updated} updated.`;
  if (collisions > 0) {
    toast(`${summary} ${collisions} key(s) were overridden.`, 'warning');
  } else {
    toast(summary, 'success');
  }
}

async function buildRuntimeEnvironmentVariablesPayload() {
  let runtimePayload = toEnvironmentVariablesPayload();
  const parsedRuntime = await parseRuntimeEnvironmentFile();
  if (!parsedRuntime) {
    updateRuntimeEnvStatus('No environment file selected.');
    return runtimePayload;
  }

  const nonEmptyRuntimePayload = parsedRuntime.payload.filter((item) => String(item?.value ?? '').trim() !== '');
  const ignoredEmptyCount = parsedRuntime.payload.length - nonEmptyRuntimePayload.length;

  const collisions = countCollisions(runtimePayload, nonEmptyRuntimePayload);
  runtimePayload = mergePayloadVariables(runtimePayload, nonEmptyRuntimePayload);
  if (collisions > 0) {
    const ignoredText = ignoredEmptyCount > 0 ? ` ${ignoredEmptyCount} empty value(s) ignored.` : '';
    updateRuntimeEnvStatus(`${parsedRuntime.fileName} selected. ${collisions} key(s) override current environment values.${ignoredText}`, true);
  } else {
    const ignoredText = ignoredEmptyCount > 0 ? ` ${ignoredEmptyCount} empty value(s) ignored.` : '';
    updateRuntimeEnvStatus(`${parsedRuntime.fileName} selected. No key overrides detected.${ignoredText}`);
  }
  return runtimePayload;
}

function getHostPlaceholderKeysFromCollection(collection) {
  const text = JSON.stringify(collection || {});
  const regex = /https?:\/\/\{\{\s*([^}]+?)\s*\}\}/gi;
  const keys = new Set();
  let match;

  while ((match = regex.exec(text)) !== null) {
    const key = String(match[1] || '').trim();
    if (key) {
      keys.add(key);
    }
  }

  return Array.from(keys);
}

function findMissingVariableKeys(variablePayload = [], keysToCheck = []) {
  const map = new Map();
  variablePayload.forEach((item) => {
    const key = String(item?.key || '').trim();
    if (!key) {
      return;
    }
    map.set(key, String(item?.value ?? '').trim());
  });

  return keysToCheck.filter((key) => {
    return !map.has(key) || map.get(key) === '';
  });
}

async function parseRuntimeEnvironmentFile() {
  const runtimeFile = runtimeEnvFileInput?.files && runtimeEnvFileInput.files[0];
  if (!runtimeFile) {
    return null;
  }

  const fileText = await runtimeFile.text();
  let parsed;
  try {
    parsed = JSON.parse(fileText);
  } catch (error) {
    throw new Error('Invalid Environment JSON file. Please provide valid JSON.');
  }

  const payload = normalizeVariableItems(parsed).map((item) => ({
    key: item.key.trim(),
    value: item.value,
    description: String(item.description || ''),
    type: item.type === 'secret' ? 'secret' : 'string'
  }));

  if (!payload.length) {
    throw new Error('Environment JSON file does not contain any valid variable keys.');
  }

  return {
    fileName: runtimeFile.name,
    payload
  };
}

function renderVariablesTable(scope) {
  const config = getScopeConfig(scope);
  if (!config.tableBody || !config.emptyState) {
    return;
  }

  const variables = getVariablesForScope(scope);
  const filtered = getFilteredVariables(scope);
  config.tableBody.innerHTML = '';

  filtered.forEach((item) => {
    const row = document.createElement('tr');
    row.dataset.id = item.id;

    const nameCell = document.createElement('td');
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.value = item.key;
    nameInput.placeholder = 'Variable name';
    nameInput.dataset.field = 'key';
    nameInput.addEventListener('input', (event) => {
      item.key = event.target.value;
      updateVariablesHeader(scope);
    });
    nameCell.appendChild(nameInput);

    const valueCell = document.createElement('td');
    const valueInput = document.createElement('input');
    valueInput.type = item.secret && !item.showValue ? 'password' : 'text';
    valueInput.value = item.value;
    valueInput.placeholder = 'Variable value';
    valueInput.dataset.field = 'value';
    valueInput.addEventListener('input', (event) => {
      item.value = event.target.value;
    });
    valueCell.appendChild(valueInput);

    const descriptionCell = document.createElement('td');
    const descriptionInput = document.createElement('input');
    descriptionInput.type = 'text';
    descriptionInput.value = item.description;
    descriptionInput.placeholder = 'Description';
    descriptionInput.dataset.field = 'description';
    descriptionInput.addEventListener('input', (event) => {
      item.description = event.target.value;
    });
    descriptionCell.appendChild(descriptionInput);

    const secretCell = document.createElement('td');
    const secretToggle = document.createElement('input');
    secretToggle.type = 'checkbox';
    secretToggle.checked = item.secret;
    secretToggle.title = 'Mask variable value';
    secretToggle.addEventListener('change', () => {
      item.secret = secretToggle.checked;
      if (!item.secret) {
        item.showValue = true;
      } else {
        item.showValue = false;
      }
      renderVariablesTable(scope);
    });
    secretCell.appendChild(secretToggle);

    const actionsCell = document.createElement('td');
    const actions = document.createElement('div');
    actions.className = 'variables-actions';

    const showHideBtn = document.createElement('button');
    showHideBtn.type = 'button';
    showHideBtn.className = 'mini-btn';
    showHideBtn.textContent = item.secret && !item.showValue ? 'Show' : 'Hide';
    showHideBtn.addEventListener('click', () => {
      item.showValue = !item.showValue;
      renderVariablesTable(scope);
    });

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'mini-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.value || '');
      } catch (error) {
        console.warn('Failed to copy variable value:', error);
      }
    });

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'mini-btn';
    upBtn.textContent = '↑';
    upBtn.addEventListener('click', () => moveVariable(scope, item.id, -1));

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'mini-btn';
    downBtn.textContent = '↓';
    downBtn.addEventListener('click', () => moveVariable(scope, item.id, 1));

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'mini-btn danger';
    deleteBtn.textContent = 'Delete';
    deleteBtn.addEventListener('click', () => removeVariable(scope, item.id));

    actions.appendChild(showHideBtn);
    actions.appendChild(copyBtn);
    actions.appendChild(upBtn);
    actions.appendChild(downBtn);
    actions.appendChild(deleteBtn);
    actionsCell.appendChild(actions);

    [nameInput, valueInput, descriptionInput].forEach((input) => {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          addVariableRow(scope);
        }
      });
    });

    row.appendChild(nameCell);
    row.appendChild(valueCell);
    row.appendChild(descriptionCell);
    row.appendChild(secretCell);
    row.appendChild(actionsCell);
    config.tableBody.appendChild(row);
  });

  config.tableBody.closest('.table-wrap').hidden = !filtered.length;
  if (!filtered.length) {
    config.emptyState.hidden = false;
    if (variables.length) {
      config.emptyState.innerHTML = 'No variables match your search.';
    } else {
      config.emptyState.innerHTML = config.emptyBaseText;
    }
  } else {
    config.emptyState.hidden = true;
  }

  updateVariablesHeader(scope);
}

function ensureRequestAncestors(requestId, folderId) {
  const ancestors = requestToFolders.get(requestId) || [];
  ancestors.push(folderId);
  requestToFolders.set(requestId, ancestors);
}

function collectRequestIds(items, prefix = []) {
  let ids = [];

  items.forEach((item, idx) => {
    const id = [...prefix, idx].join('.');
    if (item.item && Array.isArray(item.item)) {
      ids = ids.concat(collectRequestIds(item.item, [...prefix, idx]));
    } else {
      ids.push(id);
    }
  });

  return ids;
}

function setFolderState(folderId) {
  const folderCheckbox = document.querySelector(`.folder-checkbox[data-id="${folderId}"]`);
  if (!folderCheckbox) {
    return;
  }

  const childRequestIds = folderToRequests.get(folderId) || [];
  const childCheckboxes = childRequestIds
    .map((id) => document.querySelector(`.request-checkbox[data-id="${id}"]`))
    .filter(Boolean);

  if (!childCheckboxes.length) {
    folderCheckbox.checked = false;
    folderCheckbox.indeterminate = false;
    return;
  }

  const checkedCount = childCheckboxes.filter((cb) => cb.checked).length;
  folderCheckbox.checked = checkedCount === childCheckboxes.length;
  folderCheckbox.indeterminate = checkedCount > 0 && checkedCount < childCheckboxes.length;
}

function refreshAllFolderStates() {
  const folderIds = Array.from(folderToRequests.keys()).sort((a, b) => b.split('.').length - a.split('.').length);
  folderIds.forEach(setFolderState);
}

function toggleFolder(folderId, checked) {
  const childRequestIds = folderToRequests.get(folderId) || [];
  childRequestIds.forEach((requestId) => {
    const requestCheckbox = document.querySelector(`.request-checkbox[data-id="${requestId}"]`);
    if (requestCheckbox) {
      requestCheckbox.checked = checked;
    }
  });
  refreshAllFolderStates();
}

const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>';
const ICON_EXTERNAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>';
const KNOWN_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function methodClass(method) {
  const lower = String(method || '').toLowerCase();
  return KNOWN_METHODS.includes(lower) ? `method method-${lower}` : 'method';
}

function buildTree(items, container, prefix = []) {
  items.forEach((item, idx) => {
    const id = [...prefix, idx].join('.');
    const div = document.createElement('div');
    div.className = 'request-item';
    div.dataset.id = id;

    if (item.item && Array.isArray(item.item)) {
      div.className += ' folder-item';
      const folderCheckbox = document.createElement('input');
      folderCheckbox.type = 'checkbox';
      folderCheckbox.className = 'folder-checkbox';
      folderCheckbox.dataset.id = id;
      folderCheckbox.checked = true; // Select folder by default

      const icon = document.createElement('span');
      icon.className = 'tree-folder-icon';
      icon.innerHTML = ICON_FOLDER;

      const label = document.createElement('span');
      label.className = 'tree-name';
      label.textContent = item.name || 'Folder';
      label.title = item.name || 'Folder';

      const childRequestIds = collectRequestIds(item.item, [...prefix, idx]);
      folderToRequests.set(id, childRequestIds);
      childRequestIds.forEach((requestId) => ensureRequestAncestors(requestId, id));

      div.appendChild(folderCheckbox);
      div.appendChild(icon);
      div.appendChild(label);
      container.appendChild(div);

      folderCheckbox.addEventListener('change', () => {
        toggleFolder(id, folderCheckbox.checked);
      });

      const subContainer = document.createElement('div');
      subContainer.className = 'tree-children';
      container.appendChild(subContainer);
      buildTree(item.item, subContainer, [...prefix, idx]);
    } else {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'request-checkbox';
      checkbox.dataset.id = id;
      checkbox.checked = true; // Select request by default

      const method = String(item.request?.method || 'GET').toUpperCase();
      const badge = document.createElement('span');
      badge.className = methodClass(method);
      badge.textContent = method === 'DELETE' ? 'DEL' : method;

      const text = document.createElement('span');
      text.className = 'tree-name';
      text.textContent = item.name;
      text.title = item.name;

      div.appendChild(checkbox);
      div.appendChild(badge);
      div.appendChild(text);
      container.appendChild(div);

      div.addEventListener('click', (event) => {
        if (event.target !== checkbox) {
          selectSingle(id, item);
        }
      });

      checkbox.addEventListener('change', () => {
        const ancestorFolders = requestToFolders.get(id) || [];
        ancestorFolders.forEach(setFolderState);
      });
    }
  });
}

function selectSingle(id, item) {
  document.querySelectorAll('.request-item').forEach(el => el.classList.remove('selected'));
  document.querySelector(`.request-item[data-id="${id}"]`).classList.add('selected');
  selectedRequest = { id, item };
  requestEmpty.hidden = true;
  requestEditor.classList.add('active');
  showMainTab('request');
  populateEditor(item);
}

function populateEditor(item) {
  const req = item.request || {};

  // Method and URL - assuming we have inputs for them
  if (document.getElementById('method')) document.getElementById('method').value = req.method || 'GET';
  if (document.getElementById('url')) document.getElementById('url').value = req.url?.raw || '';

  // Params
  populateParams(req.url?.query || [], 'query-params');
  populateParams(req.url?.variable || [], 'path-vars');

  // Auth
  const auth = req.auth || {};
  document.getElementById('auth-type').value = auth.type || 'none';
  populateAuthFields(auth);

  // Headers
  populateHeaders(req.header || []);

  // Body
  const body = req.body || {};
  document.getElementById('body-type').value = body.mode || 'none';
  populateBody(body);

  // Scripts
  document.getElementById('pre-request-script').value = item.event?.find(e => e.listen === 'prerequest')?.script?.exec?.join('\n') || '';
  document.getElementById('tests-script').value = item.event?.find(e => e.listen === 'test')?.script?.exec?.join('\n') || '';
}

function appendKvRow(container, entry = {}, removable = false) {
  container.querySelector('.kv-empty')?.remove();
  const row = document.createElement('div');
  row.className = 'kv-row';
  row.innerHTML = `<input type="text" value="${escapeHtml(entry.key)}" placeholder="Key"><input type="text" value="${escapeHtml(entry.value)}" placeholder="Value"><label class="kv-toggle"><input type="checkbox" ${entry.disabled ? 'checked' : ''}> Disabled</label>${removable ? '<button type="button" class="mini-btn danger">Remove</button>' : '<span></span>'}`;
  if (removable) {
    row.querySelector('button').addEventListener('click', () => row.remove());
  }
  container.appendChild(row);
}

function renderKvRows(container, entries, emptyText, removable = false) {
  container.innerHTML = '';
  if (!entries.length) {
    container.innerHTML = `<div class="kv-empty">${emptyText}</div>`;
    return;
  }
  entries.forEach((entry) => appendKvRow(container, entry, removable));
}

function populateParams(params, containerId) {
  const emptyText = containerId === 'path-vars' ? 'No path variables' : 'No query params';
  renderKvRows(document.getElementById(containerId), params, emptyText);
}

function populateAuthFields(auth) {
  const fields = document.getElementById('auth-fields');
  fields.innerHTML = '';
  if (auth.type === 'basic') {
    fields.innerHTML = '<input type="text" placeholder="Username"><input type="password" placeholder="Password">';
  } else if (auth.type === 'bearer') {
    fields.innerHTML = '<input type="text" placeholder="Token">';
  } else if (auth.type === 'apikey') {
    fields.innerHTML = '<input type="text" placeholder="Key"><input type="text" placeholder="Value"><select><option value="header">Header</option><option value="query">Query</option></select>';
  } else {
    fields.innerHTML = '<div class="kv-empty">This request does not use any authorization.</div>';
  }
}

function populateHeaders(headers) {
  renderKvRows(document.getElementById('headers-list'), headers, 'No headers', true);
}

function populateBody(body) {
  const content = document.getElementById('body-content');
  content.innerHTML = '';
  if (body.mode === 'raw') {
    content.innerHTML = `<textarea rows="12" spellcheck="false">${escapeHtml(body.raw)}</textarea>`;
  } else if (body.mode === 'formdata' || body.mode === 'urlencoded') {
    renderKvRows(content, body[body.mode] || [], 'No fields');
  } else {
    content.innerHTML = '<div class="kv-empty">This request does not have a body.</div>';
  }
}

// Iteration selector state
let parsedRowCount = 0;

function renderIterationSelector(count) {
  parsedRowCount = count;
  const group = document.getElementById('iteration-selector-group');
  const content = document.getElementById('iteration-selector-content');

  if (!group || !content || count === 0) {
    clearIterationSelector();
    return;
  }

  group.style.display = '';

  let html = `<div class="row-between"><span class="text-sm"><strong>${Number(count)}</strong> <span class="muted">rows detected</span></span>`;
  html += `<label class="chip"><input type="checkbox" id="iteration-select-all" checked> Select all</label></div>`;
  html += `<div class="iteration-checkboxes" id="iteration-checkboxes">`;

  for (let i = 1; i <= count; i++) {
    html += `<label class="chip"><input type="checkbox" class="iteration-checkbox" data-index="${i - 1}" checked> Iteration ${i}</label>`;
  }

  html += '</div>';
  content.innerHTML = html;

  document.getElementById('iteration-select-all').addEventListener('change', (e) => {
    document.querySelectorAll('.iteration-checkbox').forEach(cb => { cb.checked = e.target.checked; });
  });

  document.querySelectorAll('.iteration-checkbox').forEach(cb => {
    cb.addEventListener('change', () => {
      const all = document.querySelectorAll('.iteration-checkbox');
      const checked = document.querySelectorAll('.iteration-checkbox:checked');
      const selectAll = document.getElementById('iteration-select-all');
      if (selectAll) {
        selectAll.checked = checked.length === all.length;
        selectAll.indeterminate = checked.length > 0 && checked.length < all.length;
      }
    });
  });
}

function clearIterationSelector() {
  parsedRowCount = 0;
  const group = document.getElementById('iteration-selector-group');
  const content = document.getElementById('iteration-selector-content');
  if (group) group.style.display = 'none';
  if (content) content.innerHTML = '';
}

function getSelectedIterations() {
  const group = document.getElementById('iteration-selector-group');
  if (!group || group.style.display === 'none') return null;
  return Array.from(document.querySelectorAll('.iteration-checkbox:checked'))
    .map(cb => parseInt(cb.dataset.index, 10));
}

dataFile.addEventListener('change', async () => {
  updateDataIndicators();
  const file = dataFile.files[0];
  if (!file) {
    clearIterationSelector();
    return;
  }
  try {
    const fd = new FormData();
    fd.append('dataFile', file);
    const response = await fetch('/count-iterations', { method: 'POST', body: fd });
    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      renderIterationSelector(data.rowCount || 0);
      if (!data.rowCount) {
        toast(`${file.name} has no data rows.`, 'warning');
      }
    } else {
      clearIterationSelector();
      toast(`Could not read ${file.name}: ${data.error || 'unsupported file'}`, 'danger');
    }
  } catch (err) {
    console.error('Failed to count iterations:', err);
    clearIterationSelector();
  }
});

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function updateDataIndicators() {
  const count = dataMode === 'parallel' ? (dataFilesInput.files || []).length : (dataFile.files[0] ? 1 : 0);
  dataCountEl.textContent = count;
  dataCountEl.hidden = count === 0;
  envFileCountEl.hidden = !(runtimeEnvFileInput.files && runtimeEnvFileInput.files[0]);
  runSelectedLabel.textContent = dataMode === 'parallel' && count > 0
    ? `Run selected × ${count} file${count === 1 ? '' : 's'}`
    : 'Run selected';
}

function setDataMode(mode) {
  dataMode = mode;
  document.querySelectorAll('.data-mode-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.mode === mode);
  });
  document.getElementById('data-single').classList.toggle('is-active', mode === 'single');
  document.getElementById('data-parallel').classList.toggle('is-active', mode === 'parallel');
  dataModeHint.textContent = mode === 'parallel'
    ? 'Run the selected requests once per file, several files at a time.'
    : 'Run the selected requests once, over the iterations you pick.';
  updateDataIndicators();
}

document.querySelectorAll('.data-mode-tab').forEach((tab) => {
  tab.addEventListener('click', () => setDataMode(tab.dataset.mode));
});

dataFilesInput.addEventListener('change', () => {
  const files = Array.from(dataFilesInput.files || []);
  if (files.length > 100) {
    toast('You can run at most 100 test data files at once.', 'warning');
  }
  dataFilesList.hidden = files.length === 0;
  dataFilesList.innerHTML = files.map((file) => `<li>${escapeHtml(file.name)}<span class="file-size">${formatFileSize(file.size)}</span></li>`).join('');
  updateDataIndicators();
});

parallelInput.addEventListener('change', () => {
  const value = parseInt(parallelInput.value, 10);
  parallelInput.value = Number.isFinite(value) ? Math.min(Math.max(value, 1), 20) : 7;
});

function resetCollectionView() {
  collectionData = null;
  allRequests = [];
  selectedRequest = null;
  folderToRequests.clear();
  requestToFolders.clear();
  treeContainer.innerHTML = '';
  treeEmpty.hidden = false;
  requestEditor.classList.remove('active');
  requestEmpty.hidden = false;
  updateSelectionCount();
}

collectionFile.addEventListener('change', async () => {
  const file = collectionFile.files[0];
  if (!file) return;

  const text = await file.text();
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.item)) {
      throw new Error('Not a Postman collection');
    }
    resetCollectionView();
    collectionData = parsed;
    allRequests = traverseCollection(collectionData.item || []);
    buildTree(collectionData.item || [], treeContainer);
    refreshAllFolderStates();
    treeEmpty.hidden = allRequests.length > 0;
    updateSelectionCount();
    loadCollectionVariablesFromCollection(collectionData);
    if (!allRequests.length) {
      toast('This collection has no requests.', 'warning');
    }
  } catch (error) {
    resetCollectionView();
    collectionFile.value = '';
    collectionFile.dispatchEvent(new Event('change'));
    toast('Invalid collection file. Please choose a Postman collection JSON.', 'danger');
  }
});

const SIDEBAR_KEY = 'requestRunner.sidebarWidth';
const SIDEBAR_DEFAULT = 300;
const SIDEBAR_MIN = 220;

function clampSidebarWidth(width) {
  const max = Math.max(SIDEBAR_MIN, Math.min(640, Math.round(window.innerWidth * 0.6)));
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN), max));
}

function setSidebarWidth(width, persist = true) {
  const value = clampSidebarWidth(width);
  workspaceEl.style.setProperty('--sidebar-w', `${value}px`);
  sidebarResizer.setAttribute('aria-valuenow', value);
  if (persist) {
    try { localStorage.setItem(SIDEBAR_KEY, String(value)); } catch (e) { /* storage unavailable */ }
  }
}

sidebarResizer.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  const startX = event.clientX;
  const startWidth = sidebarEl.getBoundingClientRect().width;
  sidebarResizer.setPointerCapture(event.pointerId);
  document.body.classList.add('is-resizing');

  const onMove = (moveEvent) => setSidebarWidth(startWidth + moveEvent.clientX - startX, false);
  const onUp = (upEvent) => {
    setSidebarWidth(startWidth + upEvent.clientX - startX);
    document.body.classList.remove('is-resizing');
    sidebarResizer.removeEventListener('pointermove', onMove);
    sidebarResizer.removeEventListener('pointerup', onUp);
    sidebarResizer.removeEventListener('pointercancel', onUp);
  };

  sidebarResizer.addEventListener('pointermove', onMove);
  sidebarResizer.addEventListener('pointerup', onUp);
  sidebarResizer.addEventListener('pointercancel', onUp);
});

sidebarResizer.addEventListener('dblclick', () => setSidebarWidth(SIDEBAR_DEFAULT));

sidebarResizer.addEventListener('keydown', (event) => {
  const step = event.shiftKey ? 64 : 16;
  const current = sidebarEl.getBoundingClientRect().width;
  if (event.key === 'ArrowLeft') setSidebarWidth(current - step);
  else if (event.key === 'ArrowRight') setSidebarWidth(current + step);
  else if (event.key === 'Home') setSidebarWidth(SIDEBAR_DEFAULT);
  else return;
  event.preventDefault();
});

window.addEventListener('resize', () => {
  setSidebarWidth(sidebarEl.getBoundingClientRect().width, false);
});

(() => {
  let saved = NaN;
  try { saved = parseInt(localStorage.getItem(SIDEBAR_KEY), 10); } catch (e) { /* storage unavailable */ }
  setSidebarWidth(Number.isFinite(saved) ? saved : SIDEBAR_DEFAULT, false);
})();

function traverseCollection(items, prefix = []) {
  let result = [];
  items.forEach((item, idx) => {
    const id = [...prefix, idx].join('.');
    if (item.item && Array.isArray(item.item)) {
      result = result.concat(traverseCollection(item.item, [...prefix, idx]));
    } else {
      result.push({ id, item });
    }
  });
  return result;
}

function getSelectedIds() {
  return Array.from(document.querySelectorAll('.request-checkbox:checked')).map(cb => cb.dataset.id);
}

function updateSelectionCount() {
  const total = document.querySelectorAll('.request-checkbox').length;
  const selected = document.querySelectorAll('.request-checkbox:checked').length;
  selectedCountEl.textContent = total ? `${selected} of ${total} selected` : 'No requests selected';
}

function showMainTab(name) {
  document.querySelectorAll('.main-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.mainTab === name);
  });
  document.querySelectorAll('.main-scroll > .tab-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `panel-${name}`);
  });
}

function setRunning(running, message = 'Running requests…') {
  isRunning = running;
  runSelectedBtn.disabled = running;
  sendRequestBtn.disabled = running;
  if (running) {
    showMainTab('results');
    resultsIndicator.innerHTML = '<span class="spinner spinner-sm"></span>';
    resultsList.innerHTML = `<div class="running-state"><span class="spinner"></span> ${escapeHtml(message)}</div>`;
  }
}

function showRunError(message) {
  resultsIndicator.innerHTML = '<span class="dot dot-danger"></span>';
  resultsList.innerHTML = `<div class="alert alert-danger"><strong>Error:</strong> ${escapeHtml(message || 'Unknown error')}</div>`;
}

function showRunReport(selectedIds, data) {
  const hasIterationData = Boolean(dataFile.files[0]);
  const report = generateManifestReport(selectedIds, data.requestResults || [], hasIterationData, data.reportUrl, {
    error: data.error,
    duration: data.duration,
    reportExists: data.reportExists,
    failureDetails: data.failureDetails,
    consoleLogs: data.consoleLogs
  });

  resultsList.innerHTML = report.html;
  resultsList.dataset.reportData = JSON.stringify(report.data);

  const failed = data.status === 'failed' || report.data.failureCount > 0;
  resultsIndicator.innerHTML = `<span class="dot ${failed ? 'dot-danger' : 'dot-success'}"></span>`;
}

async function startRun(selectedIds, { validateHosts }) {
  if (isRunning) return;

  if (!collectionFile.files[0] || !collectionData) {
    toast('Please upload a collection file first.', 'warning');
    return;
  }

  if (!selectedIds.length) {
    toast('Please select at least one request.', 'warning');
    return;
  }

  const parallelMode = dataMode === 'parallel';
  const bulkFiles = Array.from(dataFilesInput.files || []);
  if (parallelMode && !bulkFiles.length) {
    toast('Add at least one test data file, or switch Test Data to Single file.', 'warning');
    showMainTab('data');
    return;
  }

  const selectedIterations = parallelMode ? null : getSelectedIterations();
  if (!parallelMode && dataFile.files[0] && selectedIterations !== null && selectedIterations.length === 0) {
    toast('Please select at least one iteration to execute.', 'warning');
    return;
  }

  const formData = new FormData();
  formData.append('collection', collectionFile.files[0]);
  if (parallelMode) {
    bulkFiles.forEach((file) => formData.append('dataFiles', file));
  } else if (dataFile.files[0]) {
    formData.append('dataFile', dataFile.files[0]);
  }
  formData.append('selectedIds', JSON.stringify(selectedIds));
  const collectionVariablesPayload = toCollectionVariablesPayload();
  formData.append('collectionVariables', JSON.stringify(collectionVariablesPayload));
  try {
    const runtimeEnvironmentVariables = await buildRuntimeEnvironmentVariablesPayload();
    if (validateHosts) {
      const mergedVariablesPayload = mergePayloadVariables(collectionVariablesPayload, runtimeEnvironmentVariables);
      const hostVariableKeys = getHostPlaceholderKeysFromCollection(collectionData);
      const missingHostVariables = findMissingVariableKeys(mergedVariablesPayload, hostVariableKeys);
      const hasIterationDataFile = parallelMode ? bulkFiles.length > 0 : Boolean(dataFile.files[0]);

      // If iteration data is provided, host values may come from row columns.
      if (missingHostVariables.length > 0 && !hasIterationDataFile) {
        toast(`Missing required host variable value(s): ${missingHostVariables.join(', ')}. Please set them before running.`, 'danger');
        return;
      }
    }

    formData.append('environmentVariables', JSON.stringify(runtimeEnvironmentVariables));
  } catch (error) {
    toast(error.message || 'Invalid environment variables input.', 'danger');
    return;
  }

  if (parallelMode) {
    formData.append('parallel', parallelInput.value || 7);
    await startParallelRun(formData, bulkFiles.length);
    return;
  }

  if (selectedIterations !== null) {
    formData.append('selectedIterations', JSON.stringify(selectedIterations));
  }

  setRunning(true);

  try {
    const response = await fetch('/run-selected', { method: 'POST', body: formData });
    const data = await response.json().catch(() => ({ error: `Request failed (${response.status})` }));

    if (!response.ok) {
      showRunError(data.error);
      return;
    }

    showRunReport(selectedIds, data);
  } catch (err) {
    showRunError(err.message);
  } finally {
    setRunning(false);
  }
}

async function startParallelRun(formData, fileCount) {
  setRunning(true, `Starting ${fileCount} file${fileCount === 1 ? '' : 's'} in parallel…`);
  lastParallelKey = '';
  try {
    const response = await fetch('/run-selected-bulk', { method: 'POST', body: formData });
    const data = await response.json().catch(() => ({ error: `Request failed (${response.status})` }));
    if (!response.ok) {
      showRunError(data.error);
      setRunning(false);
      return;
    }
    pollParallelRun();
  } catch (err) {
    showRunError(err.message);
    setRunning(false);
  }
}

async function pollParallelRun() {
  try {
    const response = await fetch('/run-selected-bulk/status');
    const data = await response.json();
    renderParallelProgress(data);
    if (data.running) {
      setTimeout(pollParallelRun, 1000);
      return;
    }
    const failed = (data.results || []).some((r) => r.status !== 'success');
    resultsIndicator.innerHTML = `<span class="dot ${failed ? 'dot-danger' : 'dot-success'}"></span>`;
    setRunning(false);
  } catch (err) {
    console.error('Parallel status polling error:', err);
    setTimeout(pollParallelRun, 2000);
  }
}

function statCard(label, value, tone = '') {
  return `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value ${tone}">${value}</div></div>`;
}

function queueColumn(title, items) {
  const list = items.length
    ? items.map((name) => `<li title="${escapeHtml(name)}">${escapeHtml(name)}</li>`).join('')
    : '<li class="none">None</li>';
  return `<div class="queue-col"><h4>${title} <span class="count">${items.length}</span></h4><ul class="queue-list">${list}</ul></div>`;
}

function renderParallelProgress(data) {
  const key = JSON.stringify([data.running, data.results, data.logs, data.pending, data.runningFiles, data.totalTime]);
  if (key === lastParallelKey) return;
  lastParallelKey = key;

  const results = data.results || [];
  const runningFiles = data.runningFiles || [];
  const pending = data.pending || [];
  const completed = data.completed || [];
  const total = runningFiles.length + pending.length + completed.length;
  const failedCount = results.filter((r) => r.status !== 'success').length;
  const passedCount = results.length - failedCount;

  // Preserve which file logs the user has expanded across re-renders.
  const openFiles = new Set(Array.from(resultsList.querySelectorAll('details[open][data-file]')).map((d) => d.dataset.file));

  const statusBadge = data.running
    ? '<span class="badge badge-accent badge-dot">Running</span>'
    : `<span class="badge badge-dot ${failedCount ? 'badge-danger' : 'badge-success'}">${failedCount ? `Completed · ${failedCount} failed` : 'Completed'}</span>`;

  const rows = results.map((r) => {
    const ok = r.status === 'success';
    return `
      <tr>
        <td class="mono text-xs">${escapeHtml(r.file)}</td>
        <td><span class="badge badge-dot ${ok ? 'badge-success' : 'badge-danger'}">${ok ? 'Passed' : 'Failed'}</span></td>
        <td class="num">${escapeHtml(r.duration)}s</td>
        <td class="num">${escapeHtml(r.passed)}</td>
        <td class="num">${escapeHtml(r.failed)}</td>
        <td><a class="link" href="${escapeHtml(r.report)}" target="_blank" rel="noopener noreferrer">Report ${ICON_EXTERNAL}</a></td>
      </tr>`;
  }).join('');

  const resultsTable = results.length
    ? `<div class="table-wrap"><table class="table"><thead><tr><th>File</th><th>Status</th><th class="num">Duration</th><th class="num">Passed</th><th class="num">Failed</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
    : '<div class="kv-empty">Results appear as each file finishes.</div>';

  const logs = Object.entries(data.logs || {}).map(([file, lines]) => `
    <details class="disclosure" data-file="${escapeHtml(file)}" ${openFiles.has(file) ? 'open' : ''}>
      <summary><span class="mono text-xs">${escapeHtml(file)}</span><span class="count">${lines.length}</span></summary>
      <div class="disclosure-body"><pre class="code">${escapeHtml(lines.join('\n'))}</pre></div>
    </details>`).join('');

  resultsList.innerHTML = `
    <div class="stack">
      <div class="panel-head">
        <div>
          <h2>Parallel run</h2>
          <div class="result-meta" style="margin-top: 6px;">
            <span>Files done <strong>${completed.length} / ${total}</strong></span>
            ${Number(data.totalTime) ? `<span>Total time <strong>${escapeHtml(data.totalTime)}s</strong></span>` : ''}
          </div>
        </div>
        ${statusBadge}
      </div>
      <div class="stats">
        ${statCard('Files', total)}
        ${statCard('Passed', passedCount, 'is-success')}
        ${statCard('Failed', failedCount, failedCount ? 'is-danger' : 'is-success')}
        ${statCard('Running', runningFiles.length)}
      </div>
      <div class="queue-grid">
        ${queueColumn('Running', runningFiles)}
        ${queueColumn('Pending', pending)}
        ${queueColumn('Completed', completed)}
      </div>
      <div>
        <h3 class="section-title">Results</h3>
        ${resultsTable}
      </div>
      ${logs ? `<div><h3 class="section-title">Logs</h3>${logs}</div>` : ''}
    </div>`;
}

runSelectedBtn.addEventListener('click', () => startRun(getSelectedIds(), { validateHosts: true }));

// Generate Manifest/Extent Report
function generateManifestReport(selectedIds, results, hasIterationData, reportUrl, runMeta = {}) {
  // Count executed requests (selected × iterations) so totals match the success/failure counts.
  const totalRequests = results.length;
  const successCount = results.filter(r => r.code >= 200 && r.code < 300).length;
  const failureCount = results.filter(r => r.code >= 400).length;
  const warningCount = results.filter(r => r.code >= 300 && r.code < 400).length;

  const reportData = {
    timestamp: new Date().toISOString(),
    totalRequests: totalRequests,
    successCount: successCount,
    failureCount: failureCount,
    warningCount: warningCount,
    hasIterationData: hasIterationData,
    selectedRequestIds: selectedIds,
    results: results
  };

  const reportButtonHtml = reportUrl
    ? `<a href="${escapeHtml(reportUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm">Newman report ${ICON_EXTERNAL}</a>`
    : '';

  const errorSummaryHtml = runMeta.error
    ? `<div class="alert alert-danger"><strong>Run error:</strong> ${escapeHtml(runMeta.error)}</div>`
    : '';

  const reportMissingHtml = runMeta.reportExists === false
    ? '<div class="alert alert-warning"><strong>Report note:</strong> detailed report was not generated; fallback report was created.</div>'
    : '';

  const failureDetails = Array.isArray(runMeta.failureDetails) ? runMeta.failureDetails : [];
  const failureDetailsHtml = failureDetails.length
    ? `<div class="alert"><strong>Top failure details</strong><ul>${failureDetails.map((f) => `<li><strong>${escapeHtml(f.parent ? `${f.parent} / ` : '')}${escapeHtml(f.source)}</strong>: ${escapeHtml(f.error)}</li>`).join('')}</ul></div>`
    : '';

  const consoleLogs = Array.isArray(runMeta.consoleLogs) ? runMeta.consoleLogs : [];
  const consoleLogLines = consoleLogs.map((entry) => {
    const level = String(entry.level || 'log').toLowerCase();
    const prefix = level === 'warn' ? '[WARN]' : level === 'error' ? '[ERROR]' : level === 'info' ? '[INFO]' : level === 'debug' ? '[DEBUG]' : '[LOG]';
    const msg = (entry.messages || []).join(' ');
    return `<div class="log-line ${escapeHtml(level)}"><span class="log-prefix">${prefix}</span>${escapeHtml(msg)}</div>`;
  });
  const consoleLogHtml = `
    <div class="terminal">
      <div class="terminal-head">Console <span class="count">${consoleLogs.length}</span></div>
      <div class="terminal-body">${consoleLogLines.length ? consoleLogLines.join('') : '<div class="log-empty">No console output captured during execution.</div>'}</div>
    </div>`;

  const stat = (label, value, tone = '') => `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value ${tone}">${value}</div></div>`;

  const requestsHtml = results.map((result, index) => {
    const code = Number(result.code);
    const tone = code >= 200 && code < 300 ? 'badge-success' : code >= 400 ? 'badge-danger' : 'badge-warning';
    const statusText = `${result.code ?? ''} ${result.status ?? ''}`.trim() || 'No response';
    const open = results.length === 1 || tone !== 'badge-success';
    return `
      <details class="disclosure"${open ? ' open' : ''}>
        <summary>
          <span class="${methodClass(result.method)}">${escapeHtml(result.method)}</span>
          <span class="grow">${index + 1}. ${escapeHtml(result.name)}</span>
          <span class="badge ${tone}">${escapeHtml(statusText)}</span>
        </summary>
        <div class="disclosure-body">
          <div class="result-url">${escapeHtml(result.url)}</div>
          <pre class="code">${escapeHtml(result.body)}</pre>
        </div>
      </details>`;
  }).join('');

  const html = `
    <div class="stack">
      <div class="panel-head">
        <div>
          <h2>Execution report</h2>
          <div class="result-meta" style="margin-top: 6px;">
            <span>Iteration data <strong>${hasIterationData ? 'Loaded' : 'Not provided'}</strong></span>
            <span>Executed <strong>${escapeHtml(new Date().toLocaleString())}</strong></span>
            ${runMeta.duration ? `<span>Duration <strong>${escapeHtml(runMeta.duration)}s</strong></span>` : ''}
          </div>
        </div>
        <div class="row">
          <button type="button" class="btn btn-outline btn-sm" onclick="downloadReport()">Download JSON</button>
          ${reportButtonHtml}
        </div>
      </div>
      <div class="stats">
        ${stat('Total requests', totalRequests)}
        ${stat('Successful (2xx)', successCount, 'is-success')}
        ${stat('Failed (4xx+)', failureCount, failureCount > 0 ? 'is-danger' : 'is-success')}
        ${stat('Redirects (3xx)', warningCount, warningCount > 0 ? 'is-warning' : 'is-success')}
      </div>
      ${errorSummaryHtml}
      ${reportMissingHtml}
      ${failureDetailsHtml}
      ${consoleLogHtml}
      <div>
        <h3 class="section-title">Request results <span class="count">${results.length}</span></h3>
        ${requestsHtml}
      </div>
    </div>`;

  return {
    html,
    data: reportData
  };
}

// Download report function
function downloadReport() {
  const resultsDiv = document.getElementById('results-list');
  const reportData = JSON.parse(resultsDiv.dataset.reportData || '{}');
  
  const element = document.createElement('a');
  element.setAttribute('href', 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(reportData, null, 2)));
  element.setAttribute('download', `postman-report-${new Date().getTime()}.json`);
  element.style.display = 'none';
  document.body.appendChild(element);
  element.click();
  document.body.removeChild(element);
}

// Tab switching
document.querySelectorAll('.editor-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.editor-tab').forEach(t => t.classList.remove('is-active'));
    document.querySelectorAll('.editor-pane').forEach(c => c.classList.remove('active'));
    tab.classList.add('is-active');
    document.getElementById(tab.dataset.tab + '-tab').classList.add('active');
  });
});

document.querySelectorAll('.main-tab').forEach(tab => {
  tab.addEventListener('click', () => showMainTab(tab.dataset.mainTab));
});

document.querySelectorAll('.scope-tab').forEach(tab => {
  tab.addEventListener('click', () => showVariablesScope(tab.dataset.scope));
});

treeContainer.addEventListener('change', updateSelectionCount);

document.getElementById('add-header').addEventListener('click', () => {
  appendKvRow(document.getElementById('headers-list'), {}, true);
});

document.getElementById('auth-type').addEventListener('change', () => {
  const auth = { type: document.getElementById('auth-type').value };
  populateAuthFields(auth);
});

sendRequestBtn.addEventListener('click', () => {
  if (!selectedRequest) return;
  startRun([selectedRequest.id], { validateHosts: false });
});

// Select All / Unselect All
document.getElementById('select-all').addEventListener('click', () => {
  document.querySelectorAll('.request-checkbox').forEach(cb => cb.checked = true);
  refreshAllFolderStates();
  updateSelectionCount();
});

document.getElementById('unselect-all').addEventListener('click', () => {
  document.querySelectorAll('.request-checkbox').forEach(cb => cb.checked = false);
  refreshAllFolderStates();
  updateSelectionCount();
});

if (addVariableBtn) {
  addVariableBtn.addEventListener('click', () => addVariableRow('collection'));
}

if (variableSearchInput) {
  variableSearchInput.addEventListener('input', () => renderVariablesTable('collection'));
}

if (importVariablesBtn && variablesImportFile) {
  importVariablesBtn.addEventListener('click', () => {
    variablesImportFile.click();
  });

  variablesImportFile.addEventListener('change', async () => {
    const file = variablesImportFile.files && variablesImportFile.files[0];
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      mergeImportedVariables('collection', parsed);
    } catch (error) {
      toast('Invalid variable JSON file.', 'danger');
    } finally {
      variablesImportFile.value = '';
    }
  });
}

if (exportVariablesBtn) {
  exportVariablesBtn.addEventListener('click', () => {
    const exportPayload = toCollectionVariablesPayload();
    const data = JSON.stringify(exportPayload, null, 2);
    const anchor = document.createElement('a');
    anchor.href = `data:application/json;charset=utf-8,${encodeURIComponent(data)}`;
    anchor.download = 'collection-variables.json';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  });
}

if (addEnvVariableBtn) {
  addEnvVariableBtn.addEventListener('click', () => addVariableRow('environment'));
}

if (envVariableSearchInput) {
  envVariableSearchInput.addEventListener('input', () => renderVariablesTable('environment'));
}

if (importEnvVariablesBtn && envVariablesImportFile) {
  importEnvVariablesBtn.addEventListener('click', () => {
    envVariablesImportFile.click();
  });

  envVariablesImportFile.addEventListener('change', async () => {
    const file = envVariablesImportFile.files && envVariablesImportFile.files[0];
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      mergeImportedVariables('environment', parsed);
    } catch (error) {
      toast('Invalid environment variable JSON file.', 'danger');
    } finally {
      envVariablesImportFile.value = '';
    }
  });
}

if (exportEnvVariablesBtn) {
  exportEnvVariablesBtn.addEventListener('click', () => {
    const exportPayload = toEnvironmentVariablesPayload();
    const data = JSON.stringify(exportPayload, null, 2);
    const anchor = document.createElement('a');
    anchor.href = `data:application/json;charset=utf-8,${encodeURIComponent(data)}`;
    anchor.download = 'environment-variables.json';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  });
}

if (runtimeEnvFileInput) {
  runtimeEnvFileInput.addEventListener('change', async () => {
    updateDataIndicators();
    const file = runtimeEnvFileInput.files && runtimeEnvFileInput.files[0];
    if (!file) {
      updateRuntimeEnvStatus('No environment file selected.');
      return;
    }

    try {
      const parsedRuntime = await parseRuntimeEnvironmentFile();
      if (!parsedRuntime) {
        updateRuntimeEnvStatus('No environment file selected.');
        return;
      }
      mergeImportedVariables('environment', parsedRuntime.payload);
      showVariablesScope('environment');
      updateRuntimeEnvStatus(`${parsedRuntime.fileName} selected and auto-populated into Environment Variables.`);
    } catch (error) {
      updateRuntimeEnvStatus('Invalid environment file selected.', true);
    }
  });
}

renderVariablesTable('collection');
renderVariablesTable('environment');
updateRuntimeEnvStatus('No environment file selected.');
updateDataIndicators();
