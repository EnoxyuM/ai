const testBtn = document.getElementById('testBtn');
const statusBox = document.getElementById('statusBox');

function setStatus(text, ok) {
  statusBox.textContent = text;
  statusBox.className = 'status ' + (ok === true ? 'ok' : ok === false ? 'err' : '');
}

async function checkHealth() {
  setStatus('Проверка 127.0.0.1:47821...');
  chrome.runtime.sendMessage({ type: 'wibecoder_bridge_invoke', tool: 'health_check' }, (res) => {
    if (res && res.ok) {
      setStatus(`Подключено (${res.platform}, PID ${res.pid})`, true);
    } else {
      setStatus(`Недоступен: ${res?.error || 'запустите мост ПК'}`, false);
    }
  });
}

testBtn.onclick = checkHealth;
checkHealth();
