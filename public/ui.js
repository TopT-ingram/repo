function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function toast(message, variant = 'default') {
  let region = document.getElementById('toast-region');
  if (!region) {
    region = document.createElement('div');
    region.id = 'toast-region';
    region.className = 'toast-region';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.appendChild(region);
  }

  const el = document.createElement('div');
  el.className = `toast toast-${variant}`;
  el.textContent = message;
  region.appendChild(el);

  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 200);
  }, variant === 'danger' ? 6000 : 4000);
}

function bindDropzones(root = document) {
  root.querySelectorAll('.dropzone').forEach((zone) => {
    const input = zone.querySelector('input[type="file"]');
    const output = zone.querySelector('.dropzone-files');
    if (!input || !output) return;

    const emptyText = output.textContent;
    const update = () => {
      const files = Array.from(input.files || []);
      zone.classList.toggle('has-file', files.length > 0);
      if (!files.length) {
        output.textContent = emptyText;
      } else if (files.length === 1) {
        output.textContent = files[0].name;
      } else {
        output.textContent = `${files.length} files selected`;
      }
      output.title = files.map((f) => f.name).join('\n');
    };

    input.addEventListener('change', update);
    ['dragenter', 'dragover'].forEach((type) => zone.addEventListener(type, () => zone.classList.add('is-dragging')));
    ['dragleave', 'drop'].forEach((type) => zone.addEventListener(type, () => zone.classList.remove('is-dragging')));
  });
}

bindDropzones();
