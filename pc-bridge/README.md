# Wibecoder PC Bridge (Windows 10 + Brave)

Архитектура моста:
1. **Локальный демон (`bridge-server.js`)** на Node.js (без сторонних `npm`-пакетов) слушает только `127.0.0.1:47821` с токеном авторизации `X-Bridge-Token`.
   - Работа с файлами/папками (`read_file`, `write_file`, `edit_file`, `create_dir`, `delete_path`, `list_dir`, `search_files`)
   - Выполнение команд (`execute_command` через `cmd.exe`)
   - Поиск и загрузка страниц (`web_search`, `web_fetch`)
   - Скриншоты и Computer Use (`capture_screenshot`, `computer_use` — встроенный PowerShell + .NET `System.Drawing` / `user32.dll`, без компиляции и внешних библиотек)
2. **Расширение Brave / Chromium MV3 (`brave-extension/`)** инжектирует `window.WibecoderBridge` на страницу и проксирует запросы через `background.js` -> `127.0.0.1:47821`, полностью обходя ограничения HTTPS Mixed Content и Private Network Access в Brave.

## Установка и запуск

1. Запустите `start-bridge.bat` (требуется установленный Node.js). В консоли появится строка `Auth Token: ...`.
2. Откройте в Brave страницу `brave://extensions/`.
3. Включите **Режим разработчика** (Developer mode).
4. Нажмите **Загрузить распакованное расширение** (Load unpacked) и выберите папку `pc-bridge/brave-extension`.
5. Нажмите на иконку расширения **Wibecoder PC Bridge**, вставьте `Auth Token` и нажмите **Сохранить**.
6. Обновите вкладку с Wibecoder — в настройках режима агента статус сменится на `PC Bridge: Connected`.
