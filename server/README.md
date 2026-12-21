# Сервер полива

Cloudflare Worker проверяет ключ владельца или cookie, затем отправляет GET /polivalka/state и POST /polivalka/commands на tg.appxpy.com с отдельным ключом PANEL_KEY. Вход в Telegram не требуется. Браузер к этому адресу напрямую не обращается.

ESP32 подключается к wss://tg.appxpy.com/polivalka/device с проверкой сертификата. Первое текстовое сообщение содержит DEVICE_TOKEN. После ready плата отправляет снимки по схеме /api/sync в openapi.yaml, по одному за раз. Каждый ответ содержит command или null в поле command. Сервер принимает один активный контроллер. При пропаже снимков закрывает сокет через шесть секунд. Каждая команда выдаётся максимум один раз. Повторный запрос с прежним id не запускает полив заново.

## Установка

1. Выполни `npm ci && npm run bundle:ru`. Скопируй build/api.cjs, server/schema.sql и server/compose.yaml в /opt/polivalka. На сервере используй имя docker-compose.yml для compose.yaml. Файл api.cjs должен читаться пользователем node.
2. В серверном .env с правами 600 задай разные случайные значения PGPASSWORD, DEVICE_TOKEN, PANEL_KEY длиной от 32 символов. Ключ устройства должен совпадать с прошивкой. PANEL_KEY задаётся также в секретах Worker.
3. Запусти `docker-compose up -d db`. Когда база готова, выполни `docker-compose exec -T db psql -U polivalka -v ON_ERROR_STOP=1 <schema.sql` и `docker-compose up -d api`. База доступна в приватной сети Docker. Не запускай второй экземпляр API.
4. Добавь правило use_backend в HTTPS frontend HAProxy перед default_backend и секцию backend на верхнем уровне. Проверь конфиг через haproxy -c и выполни reload.

```haproxy
    use_backend polivalka if { path_beg /polivalka/ }

backend polivalka
    server panel 127.0.0.1:18571
```

5. Для проверки на одноразовой базе скопируй test.mjs и test.sh рядом с api.cjs и schema.sql, выполни `sh test.sh`. Тест создаёт изолированную сеть Docker без доступа к рабочей плате.

## Перенос истории из D1

При отключённом контроллере передай JSON от Wrangler через `node server/import.mjs` в psql. Запрос для экспорта приведён ниже. Старые id импортируются как завершённые, без команд к исполнению. Сессии остаются в D1.

```sql
SELECT body FROM events UNION ALL SELECT json_object('previousId',id) FROM commands;
```

При обновлении сервера сохрани .env и том pgdata. Перед переключением версии останови полив. При откате возвращай совместимые версии прошивки и Worker вместе с API. Не восстанавливай очередь с незавершёнными командами.

## Доступность контроллера

Перед обновлением API повторно примени schema.sql. Первый снимок после обновления устанавливает monitored_since. GET /polivalka/uptime возвращает интервалы отсутствия хартбитов сверх 60 секунд и вычисляет текущий открытый интервал при чтении. Браузер читает GET /api/uptime через авторизованный Worker. Интервалы старше 31 суток отфильтровываются при чтении и удаляются при записи следующего простоя. Время без хартбитов учитывает также возможную недоступность сервера. Это не диагностика причин пропадания связи.
