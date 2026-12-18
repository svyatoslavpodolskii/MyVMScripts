# WoToM ping service

Небольшой ICMP API: только один адрес за запрос, только CIDR из `PING_ALLOWED_CIDRS`, Bearer-токен 32+ символа и до 4 одновременных проб. Команда запускается без shell; отмена HTTP-запроса завершает `ping`. Браузер повторяет запросы, а не оставляет `ping -t` в фоне.

## Без Docker (Debian/Ubuntu)

1. Установите Go и ping: `sudo apt update && sudo apt install -y golang-go iputils-ping`. Скопируйте каталог сервиса на сервер и соберите бинарник из него: `go build -trimpath -ldflags="-s -w" -o wotom-ping-service .`.
2. Установите бинарник и создайте отдельную учётную запись:

   ```sh
   sudo useradd --system --no-create-home --shell /usr/sbin/nologin wotom-ping
   sudo install -o root -g root -m 0755 wotom-ping-service /usr/local/bin/wotom-ping-service
   ```

3. Создайте `/etc/wotom-ping.env` от root с правами `0600`:

   ```env
   PING_TOKEN=СЛУЧАЙНЫЙ_СЕКРЕТ_НЕ_КОРОЧЕ_32_СИМВОЛОВ
   ALLOWED_ORIGIN=https://wotom.net
   PING_ALLOWED_CIDRS=10.8.1.53/32,10.222.33.178/32
   LISTEN_ADDR=127.0.0.1:8080
   ```

4. Скопируйте `wotom-ping.service` в `/etc/systemd/system/`, затем выполните `sudo systemctl daemon-reload && sudo systemctl enable --now wotom-ping`. Проверка: `sudo systemctl status wotom-ping` и `sudo journalctl -u wotom-ping -f`.
5. Как и в Docker-варианте, настройте HTTPS reverse proxy на `http://127.0.0.1:8080`. Сервису выдаётся только `CAP_NET_RAW` для ICMP. Не открывайте порт API непосредственно в интернет.

## Запуск на сервере

1. Скопируйте каталог `wotom-ping-service` на сервер с Docker Compose. Создайте рядом `.env` (не коммитьте его):

   ```env
   PING_TOKEN=СЛУЧАЙНЫЙ_СЕКРЕТ_НЕ_КОРОЧЕ_32_СИМВОЛОВ
   ALLOWED_ORIGIN=https://wotom.net
   PING_ALLOWED_CIDRS=10.8.1.53/32,10.222.33.178/32
   ```

   Укажите только адреса/подсети, которые вы уполномочены диагностировать. Пример выше разрешает исключительно два адреса из примера; не заменяйте его на широкую сеть без необходимости.
2. Выполните `docker compose up -d --build`. Сервис слушает только `127.0.0.1:8787`; наружу его напрямую не публикуйте.
3. Настройте существующий HTTPS reverse proxy на `https://ping.example.org` → `http://127.0.0.1:8787`. Оставьте проверку Bearer-токена в сервисе, не отключайте TLS. Firewall должен разрешать доступ к прокси только ожидаемым клиентам, если это возможно.
4. В карточке WoToM нажмите **Ping**, вручную введите IP коммутатора и/или абонента, затем укажите публичный HTTPS URL и тот же токен. Введённые IP сохраняются в локальном хранилище браузера для `wotom.net`; URL и токен — только в `sessionStorage` вкладки. Введённые адреса должны входить в `PING_ALLOWED_CIDRS`, иначе сервис их отклонит. Закрытие окна/вкладки отменяет активные HTTP-запросы; аварийно оставшийся probe ограничен таймаутом 3 секунды.

Проверьте локально: `go test ./...`; Docker-сборка: `docker compose build`. Сервису требуется ICMP-разрешение `NET_RAW`; остальные Linux capabilities сброшены.
