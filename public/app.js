const form = document.getElementById('form');
const runBtn = document.getElementById('run-btn');
const runStatusEl = document.getElementById('run-status');
const logsEl = document.getElementById('logs');
const resultsEl = document.getElementById('results');

const RUN_LABEL = runBtn.innerHTML;
const ICON_EXTERNAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>';

let pollTimer;
let starting = false;
let lastResultsKey = '';
let lastLogsKey = '';

form.addEventListener('submit', async (e) => {
  e.preventDefault();

  const formData = new FormData(form);
  formData.append('parallel', document.getElementById('parallel').value || 7);

  starting = true;
  setRunning(true);

  try {
    const res = await fetch('/run', { method: 'POST', body: formData });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    toast('Run started.', 'success');
  } catch (err) {
    toast(`Could not start run: ${err.message}`, 'danger');
    setRunning(false);
  } finally {
    starting = false;
    poll();
  }
});

function setRunning(running) {
  runBtn.disabled = running;
  runBtn.innerHTML = running ? '<span class="spinner"></span> Running…' : RUN_LABEL;
}

function renderStatus(data) {
  if (data.running) {
    runStatusEl.className = 'badge badge-accent badge-dot';
    runStatusEl.textContent = 'Running';
  } else if ((data.results || []).length) {
    const failed = data.results.filter((r) => r.status !== 'success').length;
    runStatusEl.className = `badge badge-dot ${failed ? 'badge-danger' : 'badge-success'}`;
    runStatusEl.textContent = failed ? `Completed · ${failed} failed` : 'Completed';
  } else {
    runStatusEl.className = 'badge badge-muted';
    runStatusEl.textContent = 'Idle';
  }
}

function renderSystem(data) {
  const sys = data.system || {};
  document.getElementById('stat-cpu').textContent = sys.cpuLoad ?? '–';
  document.getElementById('stat-mem').textContent = sys.freeMem ? `${sys.freeMem} / ${sys.totalMem} GB` : '–';
  document.getElementById('stat-active').textContent = (data.runningFiles || []).length;
  document.getElementById('stat-time').textContent = Number(data.totalTime) ? `${data.totalTime}s` : '–';
}

function renderQueueList(id, items) {
  document.getElementById(`${id}-count`).textContent = items.length;
  document.getElementById(id).innerHTML = items.length
    ? items.map((name) => `<li title="${escapeHtml(name)}">${escapeHtml(name)}</li>`).join('')
    : '<li class="none">None</li>';
}

function renderResults(results) {
  const key = JSON.stringify(results);
  if (key === lastResultsKey) return;
  lastResultsKey = key;

  if (!results.length) {
    resultsEl.innerHTML = '<div class="empty">No results yet. Start a run to see reports here.</div>';
    return;
  }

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

  resultsEl.innerHTML = `
    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr><th>File</th><th>Status</th><th class="num">Duration</th><th class="num">Passed</th><th class="num">Failed</th><th></th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function renderLogs(logs) {
  const key = JSON.stringify(logs);
  if (key === lastLogsKey) return;
  lastLogsKey = key;

  const entries = Object.entries(logs);
  if (!entries.length) {
    logsEl.innerHTML = '<div class="empty">Logs will stream here while files run.</div>';
    return;
  }

  // Preserve which file logs the user has expanded across re-renders.
  const openFiles = new Set(Array.from(logsEl.querySelectorAll('details[open]')).map((d) => d.dataset.file));

  logsEl.innerHTML = entries.map(([file, lines]) => `
    <details class="disclosure" data-file="${escapeHtml(file)}" ${openFiles.has(file) ? 'open' : ''}>
      <summary><span class="mono text-xs">${escapeHtml(file)}</span><span class="count">${lines.length}</span></summary>
      <div class="disclosure-body"><pre class="code">${escapeHtml(lines.join('\n'))}</pre></div>
    </details>
  `).join('');
}

function render(data) {
  renderStatus(data);
  renderSystem(data);
  renderQueueList('queue-running', data.runningFiles || []);
  renderQueueList('queue-pending', data.pending || []);
  renderQueueList('queue-completed', data.completed || []);
  renderResults(data.results || []);
  renderLogs(data.logs || {});
  if (!starting) setRunning(Boolean(data.running));
}

async function poll() {
  clearTimeout(pollTimer);
  let running = false;
  try {
    const res = await fetch('/status');
    const data = await res.json();
    render(data);
    running = data.running;
  } catch (err) {
    console.error('Status polling error:', err);
  }
  pollTimer = setTimeout(poll, running ? 1000 : 2000);
}

poll();
