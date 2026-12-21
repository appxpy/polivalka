# Сервер полива

Домен polivalka.appxpy.com ведёт на Worker с единственным секретом WEB_ORIGIN_KEY. Worker передаёт запросы в HTTPS-вход tg.appxpy.com/polivalka/web/. Сервис web отдаёт dist, проверяет JWT и сессии в PostgreSQL и обращается к api по внутренней сети Docker. Браузер работает в пределах одного домена.


ESP32 подключается к wss://tg.appxpy.com/polivalka/device с проверкой сертификата. Первое текстовое сообщение содержит DEVICE_TOKEN. После ready плата отправляет снимки по схеме /api/sync в openapi.yaml, по одному за раз. Каждый ответ содержит command или null в поле command. Сервер принимает один активный контроллер. При пропаже снимков закрывает сокет через шесть секунд. Каждая команда выдаётся максимум один раз. Повторный запрос с прежним id не запускает полив заново.

## Установка

1. Выполни `npm ci && npm run bundle:ru`. Скопируй build/api.cjs, server/schema.sql и server/compose.yaml в /opt/polivalka. На сервере используй имя docker-compose.yml для compose.yaml. Файл api.cjs должен читаться пользователем node.
2. В серверном .env с правами 600 задай разные случайные значения PGPASSWORD, DEVICE_TOKEN, PANEL_KEY длиной от 32 символов. Ключ устройства должен совпадать с прошивкой. Сервис web читает PANEL_KEY из этой же конфигурации.
3. Запусти `docker-compose up -d db`. Когда база готова, выполни `docker-compose exec -T db psql -U polivalka -v ON_ERROR_STOP=1 <schema.sql` и `docker-compose up -d api`. База доступна в приватной сети Docker. Не запускай второй экземпляр API.
4. Добавь правило use_backend в HTTPS frontend HAProxy перед default_backend и секцию backend на верхнем уровне. Проверь конфиг через haproxy -c и выполни reload.

```haproxy
    use_backend polivalka if { path_beg /polivalka/ }

backend polivalka
    server panel 127.0.0.1:18571
```

5. Для проверки на одноразовой базе собери npm run bundle:web и скопируй web.cjs, web.sql, web-test.mjs, test.mjs и test.sh рядом с api.cjs и schema.sql, выполни `sh test.sh`. Тест создаёт изолированную сеть Docker без доступа к рабочей плате.

## Панель и сессии

1. В базе polivalka создай отдельную роль polivalka_web с LOGIN и случайным паролем. Примени server/web.sql от имени владельца базы. В panel.owner.key_hash запиши SHA-256 случайного ключа владельца из 32 случайных байтов в hex-представлении. Хеш вычисляется по строке ключа UTF-8 без перевода строки. Храни сам ключ отдельно.
2. В /opt/polivalka/.web.env с правами 600 задай PGPASSWORD этой роли, JWT_SECRET и WEB_ORIGIN_KEY. Используй независимые случайные значения. Привяжи тот же WEB_ORIGIN_KEY к Worker через Wrangler. Для сохранения существующих JWT нужны прежний JWT_SECRET и активные строки panel.sessions с исходным временем истечения в секундах Unix.
3. Запусти `npm run deploy`. В HAProxy поставь первое правило ниже перед общим маршрутом /polivalka/. Добавь backend на верхнем уровне, проверь конфигурацию и выполни плавный reload.

```haproxy
    use_backend polivalka_web if { path_beg /polivalka/web/ }

backend polivalka_web
    server web 127.0.0.1:18572
```

4. Для первого переключения домена опубликуй worker/relay.ts через `npx wrangler deploy`. В production нет привязки D1. Историческую базу не используй для повторной загрузки сессий после переключения, иначе отозванные сеансы могут снова стать активными.
5. Для отката web восстанови файлы из соответствующего web-release.*/previous в /opt/polivalka и пересоздай только web с обоими файлами Compose. Оставь том pgdata и сервис api запущенными.

## Перенос истории из D1

При отключённом контроллере передай JSON от Wrangler через `node server/import.mjs` в psql. Запрос для экспорта приведён ниже. Старые id импортируются как завершённые, без команд к исполнению. Эта команда переносит только историю.

```sql
SELECT body FROM events UNION ALL SELECT json_object('previousId',id) FROM commands;
```

При обновлении сервера сохрани .env и том pgdata. Перед переключением версии останови полив. При откате возвращай совместимые версии прошивки и Worker вместе с API. Не восстанавливай очередь с незавершёнными командами.

## Доступность контроллера

Перед обновлением API повторно примени schema.sql. Первый снимок после обновления устанавливает monitored_since. GET /polivalka/uptime возвращает интервалы отсутствия хартбитов сверх 60 секунд и вычисляет текущий открытый интервал при чтении. Браузер читает GET /api/uptime через веб-сервис с проверкой сессии. Интервалы старше 31 суток отфильтровываются при чтении и удаляются при записи следующего простоя. Время без хартбитов учитывает также возможную недоступность сервера. Это не диагностика причин пропадания связи.
