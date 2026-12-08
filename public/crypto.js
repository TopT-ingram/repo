const sectionConfig = {
  encrypt: {
    fieldsId: 'encryptFields',
    passphraseId: 'encryptPassphrase',
    resultId: 'encryptCombinedResult',
    emptyMessage: 'Your encrypted values will appear here.',
    placeholder: 'Enter plain text to encrypt',
    actionLabel: 'Encrypt'
  },
  decrypt: {
    fieldsId: 'decryptFields',
    passphraseId: 'decryptPassphrase',
    resultId: 'decryptCombinedResult',
    emptyMessage: 'Your decrypted values will appear here.',
    placeholder: 'Enter encrypted text to decrypt',
    actionLabel: 'Decrypt'
  }
};

const MODE_HINTS = {
  api: 'AES with a passphrase — the same flow as your Postman scripts.',
  ui: 'AES-CBC with the fixed UI key and IV — no passphrase needed.'
};

const UI_AES_KEY = 'aesEncryptionKey';
const UI_AES_IV = 'encryptionIntVec';
const aesKey = CryptoJS.enc.Utf8.parse(UI_AES_KEY);
const aesIv = CryptoJS.enc.Utf8.parse(UI_AES_IV);

let cipherMode = new URLSearchParams(window.location.search).get('mode') === 'ui' ? 'ui' : 'api';

function getSectionElements(mode) {
  const config = sectionConfig[mode];
  return {
    config,
    fields: document.getElementById(config.fieldsId),
    passphrase: document.getElementById(config.passphraseId),
    result: document.getElementById(config.resultId)
  };
}

function encryptWithUiCipher(plainText) {
  const encrypted = CryptoJS.AES.encrypt(plainText, aesKey, {
    iv: aesIv,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7
  });

  return encrypted.ciphertext.toString(CryptoJS.enc.Base64);
}

function decryptWithUiCipher(encryptedText) {
  const normalizedCipherText = encryptedText
    .trim()
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

  const cipherParams = CryptoJS.lib.CipherParams.create({
    ciphertext: CryptoJS.enc.Base64.parse(normalizedCipherText)
  });

  const decrypted = CryptoJS.AES.decrypt(cipherParams, aesKey, {
    iv: aesIv,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7
  });

  return decrypted.toString(CryptoJS.enc.Utf8);
}

function buildRow(mode, rowNumber) {
  const { config } = getSectionElements(mode);
  const row = document.createElement('div');
  row.className = 'field-row';
  row.innerHTML = `
    <div class="field-row-header">
      <span class="field-row-title">${config.actionLabel === 'Encrypt' ? 'Plain text' : 'Encrypted text'} · Value ${rowNumber}</span>
      <button type="button" class="mini-btn danger remove-btn" aria-label="Remove row">Remove</button>
    </div>
    <textarea class="field-input" rows="2" placeholder="${config.placeholder}" spellcheck="false"></textarea>
    <textarea class="field-output" rows="2" readonly placeholder="Output will appear here"></textarea>
  `;

  row.querySelector('.remove-btn').addEventListener('click', () => {
    const { fields } = getSectionElements(mode);
    row.remove();
    if (!fields.children.length) {
      addRow(mode);
    }
    refreshTitles(mode);
  });

  return row;
}

function refreshTitles(mode) {
  const { fields } = getSectionElements(mode);
  const label = mode === 'encrypt' ? 'Plain text' : 'Encrypted text';
  Array.from(fields.children).forEach((row, index) => {
    const title = row.querySelector('.field-row-title');
    if (title) {
      title.textContent = `${label} · Value ${index + 1}`;
    }
  });
}

function addRow(mode) {
  const { fields } = getSectionElements(mode);
  const nextIndex = fields.children.length + 1;
  fields.appendChild(buildRow(mode, nextIndex));
}

function setCombinedResult(mode, lines) {
  const { result, config } = getSectionElements(mode);
  result.textContent = lines.length ? lines.join('\n\n') : config.emptyMessage;
}

function transform(mode, input, secret) {
  if (cipherMode === 'ui') {
    return mode === 'encrypt' ? encryptWithUiCipher(input) : decryptWithUiCipher(input);
  }
  if (mode === 'encrypt') {
    return CryptoJS.AES.encrypt(input, secret).toString();
  }
  return CryptoJS.AES.decrypt(input, secret).toString(CryptoJS.enc.Utf8);
}

function processRows(mode) {
  const { fields, passphrase } = getSectionElements(mode);
  const secret = passphrase.value.trim();

  if (cipherMode === 'api' && !secret) {
    setCombinedResult(mode, ['Enter a passphrase first.']);
    return;
  }

  const failureText = cipherMode === 'api' ? '[Unable to decrypt with this passphrase/value]' : '[Unable to decrypt with this value]';
  const lines = [];

  Array.from(fields.children).forEach((row) => {
    const input = row.querySelector('.field-input').value;
    const output = row.querySelector('.field-output');

    if (!input.trim()) {
      output.value = '';
      return;
    }

    let resultText = '';
    try {
      resultText = transform(mode, input, secret);
    } catch (error) {
      resultText = '';
    }

    if (!resultText) {
      resultText = failureText;
    }

    output.value = resultText;
    lines.push(resultText);
  });

  setCombinedResult(mode, lines);
}

function clearSection(mode) {
  const { fields, result, passphrase, config } = getSectionElements(mode);
  fields.innerHTML = '';
  addRow(mode);
  if (cipherMode === 'api') {
    passphrase.value = '';
  }
  result.textContent = config.emptyMessage;
}

function clearOutputs() {
  Object.keys(sectionConfig).forEach((mode) => {
    const { fields, result, config } = getSectionElements(mode);
    fields.querySelectorAll('.field-output').forEach((output) => { output.value = ''; });
    result.textContent = config.emptyMessage;
  });
}

function setCipherMode(mode) {
  cipherMode = mode;
  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.mode === mode);
  });
  document.querySelectorAll('.api-only').forEach((el) => { el.hidden = mode !== 'api'; });
  document.getElementById('mode-hint').textContent = MODE_HINTS[mode];
  // Outputs from the previous mode would be misleading under the new cipher.
  clearOutputs();

  const url = new URL(window.location.href);
  url.searchParams.set('mode', mode);
  window.history.replaceState(null, '', url);
}

document.querySelectorAll('.mode-tab').forEach((tab) => {
  tab.addEventListener('click', () => setCipherMode(tab.dataset.mode));
});

document.getElementById('addEncryptRow').addEventListener('click', () => addRow('encrypt'));
document.getElementById('addDecryptRow').addEventListener('click', () => addRow('decrypt'));
document.getElementById('encryptAll').addEventListener('click', () => processRows('encrypt'));
document.getElementById('decryptAll').addEventListener('click', () => processRows('decrypt'));
document.getElementById('clearEncrypt').addEventListener('click', () => clearSection('encrypt'));
document.getElementById('clearDecrypt').addEventListener('click', () => clearSection('decrypt'));

addRow('encrypt');
addRow('decrypt');
setCipherMode(cipherMode);
