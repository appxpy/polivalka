![Polivalka · пять каналов](docs/mark.svg)

[Открыть панель](https://polivalka.appxpy.com/) · [Попробовать демо](https://polivalka.appxpy.com/#demo) · [Собрать устройство](hardware/README.md) · [Скачать STL](hardware/print/) · [Сборки](https://github.com/appxpy/polivalka/actions/workflows/check.yml)

Один насос, пять клапанов и отдельное расписание для каждого растения. В панели можно настроить дозу, откалибровать насос и приводы, проверить связь за месяц и рассмотреть установку в 3D. Контроллер хранит расписание на ESP32.

![Демо панели с фикусом, монстерой, расписанием и поворотом установки в 3D](docs/overview.gif)

На экране [«Датчики»](https://polivalka.appxpy.com/sensors) видны минутные замеры грунта по каждому растению и общие графики температуры и влажности воздуха. На графиках можно выбрать одну минуту, посмотреть историю и выгрузить исходные точки за выбранный период в CSV. [Демо с примерами показаний](https://polivalka.appxpy.com/sensors#demo).

## Попробовать без платы

Нужны Node.js 24 и npm. Запусти команды из корня репозитория.

```sh
npm ci
npm run dev -- --open /#demo
```

Демо работает в памяти вкладки и не отправляет команды на устройство. В рабочем режиме объём рассчитывается по времени. Положение клапана показывает команду приводу. Датчика обратной связи в сборке нет.

## Как устроен проект

| Часть | Где искать |
| --- | --- |
| Панель | [React и TypeScript](src/) · [Экраны](src/ui/) · [Дизайн](docs/design.md) |
| API | [OpenAPI](openapi.yaml) · [Кодогенерация ogen](internal/api/) · [HTTP и WebSocket](internal/httpapi/) |
| Сервер | [Точка входа](cmd/polivalka/) · [Логика полива](internal/watering/) · [PostgreSQL](internal/postgres/) · [Запуск](server/README.md) |
| Устройство | [Прошивка ESP32](firmware/README.md) · [Подключение и печать](hardware/README.md) · [Ключ крышки R3](hardware/print/01-CONTROL/Key.stl) |
| Публикация | [GitHub Actions](.github/workflows/check.yml) · [Деплой и откат](deploy/README.md) |

Браузер обращается к одному домену. HTTPS завершается на HAProxy самого appxpy-ru. Cloudflare обслуживает только DNS. Там Go отдаёт интерфейс и проверяет сессии в PostgreSQL. ESP32 поддерживает отдельное WebSocket-соединение с сервером и получает команды в ответ на обновления состояния.

## Проверки

```sh
npm test
npm run build
go generate ./internal/api
go test ./...
python3 hardware/check.py
```

Для браузерных тестов установи Chromium и WebKit через `npx playwright install chromium webkit`, запусти `npm run preview` и в соседнем терминале выполни `npm run test:e2e`. Интеграционные тесты Go требуют отдельную тестовую базу, см. [инструкцию сервера](server/README.md).

Чтобы обновить GIF, запусти `npm run preview -- --host 127.0.0.1 --port 5197 --strictPort` и в соседнем терминале `npm run demo`. Нужны Chromium и FFmpeg.

После проверок `main` автоматически публикует панель и сервер одним релизом. В артефактах Actions доступны модели для печати, исходники прошивки и бинарник симулятора. Порядок загрузки на физическую плату описан [отдельно](firmware/README.md).
